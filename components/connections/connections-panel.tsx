import React, { useCallback, useEffect, useRef, useState } from 'react';
import { done, end, errorText, failed } from '../admin-messages';
import { confirmDialog } from '../admin-dialog';

/**
 * Settings › Connections — the screen a client uses to let Starcaster post on
 * their own social accounts. Connections 4 of 7 (86bbpz1gd).
 *
 * A React island inside the frozen vanilla admin shell, mounted into
 * #connectionsReactRoot by react-entry.js — the same pattern as the
 * Invitations panel next door.
 *
 * ── One card per platform, and this file names none of them ────────────────
 *
 * Everything rendered here comes from GET /api/connections, which is generated
 * from lib/connections/registry.js. There is no platform list in this
 * component, no per-provider branch and no icon path: adding a registry entry
 * makes a card appear here with nothing in this file edited. That is the
 * slice's central acceptance criterion, and it only stays true while this file
 * stays ignorant — so if a future change wants "except for X", the answer is
 * almost always a new field on the catalogue entry instead.
 *
 * The one thing the component switches on is `authKind`, which is a property of
 * how a platform is connected rather than of which platform it is: `redirect`
 * sends the browser to a consent screen, `app_password` shows the small form
 * the server described. A third kind would arrive as data, not as a branch.
 *
 * ── What is deliberately not here ─────────────────────────────────────────
 *
 * No field for an access token, an app id or a page id. Those are OUR
 * credentials — the ones that used to be pasted into Vercel — and a client can
 * neither obtain them nor should hold them; a platform that cannot be connected
 * by clicking shows as "coming soon" instead. An app password is not one of
 * those: it is the client's own credential, minted in their own account
 * settings, and it is Bluesky's equivalent of a consent screen. The server says
 * which fields to show; this file never invents one.
 */

const LIST_PATH = '/api/connections';

type AppApi = (path: string, options?: RequestInit) => Promise<Record<string, any>>;

type CardState = 'not_connected' | 'connected' | 'needs_attention' | 'coming_soon';

type ConnectionAccount = {
  accountId: string;
  accountLabel: string;
  accountAvatarUrl: string;
};

type ConnectionCard = {
  provider: string;
  displayName: string;
  iconKey: string;
  blurb: string;
  readiness: string;
  authKind: string;
  connectable: boolean;
  cardState: CardState;
  account: ConnectionAccount | null;
  reason: string;
  accounts: ConnectionAccount[];
};

type StartField = {
  name: string;
  label: string;
  type: string;
  placeholder?: string;
  help?: string;
};

/** The small form an app-password platform asks for, once Connect is pressed. */
type PendingForm = {
  provider: string;
  displayName: string;
  fields: StartField[];
  values: Record<string, string>;
  error: string;
  busy: boolean;
};

function getApp(): any {
  return (window as unknown as { App?: any }).App;
}

function getAppApi(): AppApi | null {
  const app = getApp();
  return typeof app?.api === 'function' ? app.api : null;
}

/**
 * The one line under the platform's name, and it changes with the state.
 *
 * A not-connected card says what connecting GETS you (the catalogue's blurb,
 * written for the client); a card needing attention says what went wrong. Those
 * are different sentences answering different questions, and showing the blurb
 * on a broken card is how "reconnect" reads as optional.
 */
function cardMessage(card: ConnectionCard): string {
  if (card.cardState === 'needs_attention') return card.reason || 'This connection is not working.';
  return card.blurb;
}

/**
 * The platform's mark, from its catalogue `iconKey`.
 *
 * Built from the key rather than looked up in a table here, which is the same
 * promise the rest of this file makes: drop `mastodon.svg` into
 * public/images/logos/ alongside a catalogue entry whose iconKey is
 * "mastodon", and the card has its icon with nothing edited. The registry says
 * as much where it defines the field — the key is deliberately not a path, so
 * that moving the icons is a change HERE and not in the catalogue.
 *
 * The key is narrowed to the characters a filename may contain before it is
 * interpolated. A catalogue is repo content rather than user input, so this is
 * not a live injection risk today — but a value that reaches a URL should not
 * be one edit away from becoming one.
 */
function platformIconUrl(iconKey: string): string {
  const safe = String(iconKey || '').toLowerCase().replace(/[^a-z0-9_-]/g, '');
  return safe ? `/images/logos/${safe}.svg` : '';
}

/**
 * The sentence a client agrees to before a connection is deleted.
 *
 * This dialog IS the consent for a destructive action, so it has to describe
 * what the code actually does. It did not: DELETE /api/connections/<provider>
 * removes EVERY account stored for that platform, while this message named
 * only `card.account` — the single active one. Three Facebook Pages under one
 * grant meant a client agreed to lose one Page by name and lost three, with no
 * mention that the other two were involved (send-back round 1, 86bbpz1gd).
 *
 * The fix is to tell the truth rather than to narrow the delete. Disconnect
 * sits on a PLATFORM card, so removing the platform is the least surprising
 * reading of it — and the alternative (send `?accountId=` and remove only the
 * named one) would silently break the legacy Facebook bridge: a bridged Page
 * is not a row in project_connections, so an accountId-scoped delete would
 * match nothing AND skip the bridge, and the card would come straight back
 * connected. See the bridge note in routes/connections.js.
 *
 * The count is exact and comes first, because that is the fact consent turns
 * on. The names are the same list the route deletes from — `accounts` is built
 * from the very rows the DELETE filters — so the two cannot drift apart. Long
 * lists are trimmed rather than dumped into a confirm() box; the count stays
 * exact, so nothing is hidden by the trim.
 */
const CONFIRM_NAME_LIMIT = 6;

export function disconnectConfirmMessage(card: {
  displayName: string;
  account: ConnectionAccount | null;
  accounts: ConnectionAccount[];
}): string {
  const accounts = Array.isArray(card.accounts) ? card.accounts : [];
  const labelOf = (a: ConnectionAccount) => a?.accountLabel || a?.accountId || '';
  const names = accounts.map(labelOf).filter(Boolean);

  if (accounts.length > 1) {
    const shown = names.slice(0, CONFIRM_NAME_LIMIT).join(', ');
    const extra = names.length - CONFIRM_NAME_LIMIT;
    const listed = extra > 0 ? `${shown} and ${extra} more` : shown;
    return `Disconnect ${card.displayName}? This removes all ${accounts.length} connected `
      + `accounts: ${listed}. Starcaster stops posting to them straight away. `
      + `You can connect them again at any time.`;
  }

  const who = labelOf(card.account as ConnectionAccount) || card.displayName;
  return `Disconnect ${who}? Starcaster stops posting to it straight away. `
    + `You can connect it again at any time.`;
}

/**
 * A sentence carried back from a connect attempt, and which card it belongs to.
 *
 * A refusal stores NOTHING — there is no row for an amber card to read — so the
 * provider hands its reason to the browser on the return URL and this is the
 * only place it can be rendered from. Connections 6b of 7 (86bbu50mb).
 */
type ConnectNotice = {
  provider: string;
  tone: 'error' | 'notice';
  sentence: string;
};

/**
 * The connect outcome, read off the return URL.
 *
 * `routes/engage.js` appends these to the hash, not the query string
 * (`connectionsReturnUrl` builds `#page=settingsConnectionsPage&connect_...`),
 * which is why this reads through App.readHashParam rather than
 * URLSearchParams — the vanilla shell already owns hash parsing and reusing it
 * means one definition of "a parameter on this screen" instead of two.
 *
 * Pure and passed its reader, so a test can hand it a URL without a browser.
 *
 * ── On `connect_notice` ────────────────────────────────────────────────────
 *
 * Measured on main at 03340bba: NOTHING sets `connect_notice` anywhere in the
 * repo. It is named in this slice's scope, and reading it costs the three lines
 * below, so it is here and tested — but it is inert until a producer exists,
 * and that is recorded on the ticket rather than left for the next reader to
 * discover. `connect_error` is the live half.
 *
 * The two tones are not decoration. A refusal is not a failure of the client's
 * account and must not be dressed as an alarm: nothing was stored, the card is
 * still in its not-connected state, and trying again after fixing the account
 * is exactly the right next move.
 */
export function connectReturnMessage(read: (name: string) => string): ConnectNotice | null {
  const provider = String(read('connect_provider') || '').trim().toLowerCase();
  const error = String(read('connect_error') || '').trim();
  if (error) return { provider, tone: 'error', sentence: error };
  const notice = String(read('connect_notice') || '').trim();
  if (notice) return { provider, tone: 'notice', sentence: notice };
  return null;
}

/**
 * Every parameter this screen consumes, cleared together once it has been read.
 *
 * The list must match what `routes/engage.js` actually appends
 * (`connectionsReturnUrl`, engage.js:1636-1644) — a parameter left off is one
 * left on the URL. Harmless today, because the vanilla shell rewrites the hash
 * to bare `#page=<id>` while it boots and drops every key regardless; the point
 * is that this list stops being the thing that is true, and the next reader
 * cannot tell which absences were decisions.
 */
export const CONNECT_PARAMS = [
  'connect_oauth',
  'connect_provider',
  'connect_error',
  'connect_notice',
  'connect_code',
  'connect_account',
  'connect_choose',
];

/**
 * Which card, if any, a return sentence belongs to.
 *
 * Matched case-insensitively because the parameter has been round-tripped
 * through a provider's redirect, and a catalogue key is lower case.
 */
export function noticeForCard(
  notice: ConnectNotice | null,
  provider: string,
): ConnectNotice | null {
  if (!notice) return null;
  return notice.provider === String(provider || '').toLowerCase() ? notice : null;
}

/**
 * When the sentence has to be shown by the PANEL rather than by a card.
 *
 * The rule is that a return sentence is shown somewhere, always. By the time
 * this is asked, the parameter has already been cleared off the URL — so a
 * surface that declines to show it is the last word on the subject, and the
 * client is returned to a screen that says nothing at all about the attempt
 * they just made. An unexplained return reads as the button being broken
 * (landmine 17).
 *
 * Three ways a card cannot carry it, and the third is the one that sent this
 * ticket back on 2026-09-05:
 *   - the refusal named no provider at all
 *   - it named one that is not in the catalogue any more
 *   - `GET /api/connections` FAILED, so there are no cards on screen to
 *     attach it to. The panel used to hide the orphan notice behind the same
 *     `!loadError` guard as the card list, which meant a load failing in the
 *     seconds after a refusal swallowed the sentence permanently.
 *
 * Pure and given its inputs so a test can pin all three without a browser.
 */
export function orphanNoticeFor(
  notice: ConnectNotice | null,
  cards: Pick<ConnectionCard, 'provider'>[],
  view: { loading: boolean; loadError: string },
): ConnectNotice | null {
  if (!notice) return null;
  if (view.loading) return null;
  // The cards are on screen only when the list actually loaded.
  const cardsVisible = !view.loadError;
  const carried = cardsVisible && cards.some((card) => noticeForCard(notice, card.provider));
  return carried ? null : notice;
}

/**
 * The hash, as key/value pairs. Self-contained on purpose — see below.
 */
export function parseConnectHash(hash: string): Record<string, string> {
  const raw = String(hash || '').trim();
  const bare = raw.startsWith('#') ? raw.slice(1) : raw;
  const out: Record<string, string> = {};
  if (!bare) return out;
  for (const pair of bare.split('&')) {
    if (!pair) continue;
    const eq = pair.indexOf('=');
    const key = eq === -1 ? pair : pair.slice(0, eq);
    const value = eq === -1 ? '' : pair.slice(eq + 1);
    if (!key || key in out) continue;
    try { out[key] = decodeURIComponent(value.replace(/\+/g, ' ')); } catch (_) { out[key] = value; }
  }
  return out;
}

/**
 * THE RETURN PARAMETERS, READ AT MODULE LOAD — and it has to be here rather
 * than in an effect.
 *
 * Measured in a real browser on 2026-09-04, which is the only place this shows
 * up: the panel read the hash inside a mount effect, the effect ran, the hash
 * was already `#page=settingsConnectionsPage` and nothing rendered. Every unit
 * test passed, because a test hands the reader a URL and no shell is running.
 *
 * The vanilla shell owns the hash and rewrites it to EXACTLY one parameter:
 *
 *     const nextHash = `#page=${encodeURIComponent(id)}`;   // public/js/core.js
 *     window.history.pushState({ pageId: id }, '', nextHash);
 *
 * That runs while the shell boots — before React mounts — and it drops every
 * other key. (`public/js/builder.js` reads `builderPage` early for the same
 * reason; this is the same trap one screen over.)
 *
 * `/bundle.js` is a plain `<script src>` with no `defer`, so this module's body
 * evaluates during parsing, before DOMContentLoaded and therefore before both
 * the shell's boot and the island's mount. Reading here is the one point that
 * is reliably earlier than the rewrite. It is also why this parser does not go
 * through `App.readHashParam`: at module-evaluation time `window.App` may not
 * be built yet, and depending on it would reintroduce the ordering problem in a
 * quieter form.
 *
 * A connect return is always a fresh page load, so reading once is right.
 */
const RETURN_NOTICE: ConnectNotice | null = (() => {
  if (typeof window === 'undefined') return null;
  const params = parseConnectHash(window.location?.hash || '');
  return connectReturnMessage((name) => params[name] || '');
})();

const STATE_LABEL: Record<CardState, string> = {
  connected: 'Connected',
  not_connected: 'Not connected',
  needs_attention: 'Needs attention',
  coming_soon: 'Coming soon',
};

/**
 * One card, and nothing else.
 *
 * Split out of the panel deliberately, not for tidiness: the panel talks to
 * `window.App`, loads on mount and re-loads on reveal, so a test that renders
 * it gets the "Loading…" line and nothing to assert about. This component is
 * pure — props in, markup out — so the four states are testable as the four
 * things a client actually sees, which is the acceptance criterion this slice
 * turns on. `components/connections/connections-panel.test.tsx` renders it.
 *
 * `children` is the app-password form, which the panel owns because it holds
 * the in-flight values.
 */
export function ConnectionCardRow({
  card,
  busy,
  notice,
  onConnect,
  onDisconnect,
  onPickAccount,
  children,
}: {
  card: ConnectionCard;
  busy: boolean;
  notice?: ConnectNotice | null;
  onConnect: (card: ConnectionCard) => void;
  onDisconnect: (card: ConnectionCard) => void;
  onPickAccount: (card: ConnectionCard, accountId: string) => void;
  children?: React.ReactNode;
}): JSX.Element {
  const comingSoon = card.cardState === 'coming_soon';
  const connected = card.cardState === 'connected';
  const needsAttention = card.cardState === 'needs_attention';
  const account = card.account;
  const headingId = `connectionCard-${card.provider}`;

  // A platform with no logo file yet falls back to the plain tile rather than
  // to a browser's broken-image glyph, which reads as a fault in the client's
  // account rather than as an icon we have not drawn.
  const [markFailed, setMarkFailed] = React.useState(false);
  const markUrl = platformIconUrl(card.iconKey);
  const avatarUrl = account?.accountAvatarUrl || '';

  return (
    <li
      className={`connections-card connections-card-${card.cardState}`}
      data-provider={card.provider}
      data-card-state={card.cardState}
    >
      <div className="connections-card-main">
        <div className="connections-card-identity">
          {avatarUrl || (markUrl && !markFailed)
            ? (
              <img
                className="connections-card-avatar"
                src={avatarUrl || markUrl}
                alt=""
                width={36}
                height={36}
                onError={avatarUrl ? undefined : () => setMarkFailed(true)}
              />
            )
            : <span className={`connections-card-avatar connections-card-avatar-${card.iconKey}`} aria-hidden="true" />}
          <div className="connections-card-text">
            <h4 className="connections-card-name" id={headingId}>{card.displayName}</h4>
            {connected && account && (
              <p className="connections-card-account">{account.accountLabel}</p>
            )}
            <p className="connections-card-message">{cardMessage(card)}</p>
          </div>
        </div>

        <div className="connections-card-side">
          <span className={`connections-card-badge connections-card-badge-${card.cardState}`}>
            {STATE_LABEL[card.cardState]}
          </span>
          {/* A coming-soon card has no button at all — not a disabled one.
              A greyed button still takes a Tab stop and still invites a press,
              and there is nothing behind it to press. */}
          {!comingSoon && (
            <div className="connections-card-actions">
              {connected
                ? (
                  <button
                    type="button"
                    className="btn btn-danger connections-card-button"
                    onClick={() => onDisconnect(card)}
                    disabled={busy}
                    aria-describedby={headingId}
                  >
                    {busy ? 'Working…' : 'Disconnect'}
                  </button>
                )
                : (
                  <button
                    type="button"
                    className="btn connections-card-button"
                    onClick={() => onConnect(card)}
                    disabled={busy}
                    aria-describedby={headingId}
                  >
                    {busy ? 'Working…' : (needsAttention ? 'Reconnect' : 'Connect')}
                  </button>
                )}
            </div>
          )}
        </div>
      </div>

      {/* What came back from the last connect attempt, in the provider's own
          words. It sits under the card's own line rather than replacing it: the
          card is describing the connection's stored state, which a refusal did
          not change, and this is describing what just happened. Not an alert
          box — a client who has to dismiss a dialog before they can read the
          card is being asked to remember the sentence. */}
      {notice && (
        <p
          className={`connections-card-notice connections-card-notice-${notice.tone}`}
          data-notice-tone={notice.tone}
          role="status"
        >
          {notice.sentence}
        </p>
      )}

      {/* A grant can cover several accounts — several Facebook Pages behind one
          sign-in. The chooser only appears when there is a real choice. */}
      {card.accounts.length > 1 && (
        <div className="connections-card-accounts">
          <label htmlFor={`connectionsAccount-${card.provider}`}>Post to</label>
          <select
            id={`connectionsAccount-${card.provider}`}
            value={account?.accountId || ''}
            disabled={busy}
            onChange={(event) => onPickAccount(card, event.target.value)}
          >
            {card.accounts.map((option) => (
              <option key={option.accountId} value={option.accountId}>
                {option.accountLabel}
              </option>
            ))}
          </select>
        </div>
      )}

      {children}
    </li>
  );
}

/**
 * The small form a platform with no consent screen asks for.
 *
 * Every field here was described by the server (GET /api/connections →
 * /start), never chosen by this file. That is what keeps the Non-goal true:
 * the screen cannot invent a box for a credential, because it does not know
 * what boxes exist until the catalogue tells it.
 */
export function AppPasswordForm({
  pending,
  onChange,
  onSubmit,
  onCancel,
}: {
  pending: PendingForm;
  onChange: (name: string, value: string) => void;
  onSubmit: (event: React.FormEvent) => void;
  onCancel: () => void;
}): JSX.Element {
  return (
    <form className="connections-card-form" onSubmit={onSubmit}>
      <p className="connections-card-form-lead">
        {pending.displayName} has no sign-in screen, so it uses an app password you create
        yourself. It is not your account password, and you can revoke it from
        {' '}{pending.displayName} at any time.
      </p>
      {pending.fields.map((field) => {
        const inputId = `connectionsField-${pending.provider}-${field.name}`;
        return (
          <div className="form-row connections-card-form-row" key={field.name}>
            <label htmlFor={inputId}>{field.label}</label>
            <input
              id={inputId}
              type={field.type === 'password' ? 'password' : 'text'}
              value={pending.values[field.name] || ''}
              placeholder={field.placeholder || ''}
              autoComplete="off"
              aria-describedby={field.help ? `${inputId}-help` : undefined}
              onChange={(event) => onChange(field.name, event.target.value)}
            />
            {field.help && <p className="meta" id={`${inputId}-help`}>{field.help}</p>}
          </div>
        );
      })}
      {pending.error && <p className="connections-card-form-error">{pending.error}</p>}
      <div className="connections-card-form-actions">
        <button type="submit" className="btn connections-card-button" disabled={pending.busy}>
          {pending.busy ? 'Connecting…' : `Connect ${pending.displayName}`}
        </button>
        <button
          type="button"
          className="btn connections-card-button"
          onClick={onCancel}
          disabled={pending.busy}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

export default function ConnectionsPanel(): JSX.Element {
  const [cards, setCards] = useState<ConnectionCard[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [pending, setPending] = useState<PendingForm | null>(null);
  const [busyProvider, setBusyProvider] = useState('');
  const [connectNotice, setConnectNotice] = useState<ConnectNotice | null>(null);

  const hostRef = useRef<HTMLDivElement | null>(null);

  const load = useCallback(async () => {
    const api = getAppApi();
    if (!api) {
      setLoadError('The app is still starting up. Reload the page.');
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError('');
    try {
      const res = await api(LIST_PATH, { method: 'GET' });
      const list = Array.isArray(res?.connections)
        ? res.connections
        : (Array.isArray(res?.data) ? res.data : []);
      setCards(list as ConnectionCard[]);
    } catch (err) {
      setLoadError((err as Error)?.message || 'Could not load your connections');
    } finally {
      setLoading(false);
    }
  }, []);

  // react-entry.js mounts every island at DOMContentLoaded, which is before
  // anyone has signed in — loading regardless would make this panel's first act
  // a 401 behind a screen nobody has opened. Wait for a session.
  useEffect(() => {
    if (!getApp()?.auth?.user) {
      setLoading(false);
      return;
    }
    load();
  }, [load]);

  /**
   * What the last connect attempt said, taken off the URL and then removed
   * from it.
   *
   * Held in state BEFORE the hash is cleared, which is the whole of acceptance
   * criterion 3: reading it out of the URL at render time would mean a reload
   * shows it again, and clearing it without capturing it first would mean it
   * flashes and vanishes. It survives here until the client navigates away.
   *
   * The reading itself happened at module load (see RETURN_NOTICE) because the
   * shell wipes the hash before this effect could run. What is left here is
   * moving it into state, which has to happen inside the component.
   */
  useEffect(() => {
    if (!RETURN_NOTICE) return;
    setConnectNotice(RETURN_NOTICE);
    // Usually a no-op by now — the shell has already rewritten the hash — but
    // correct when it has not, which is the case where this screen was already
    // the active page. Cheap, and the alternative is a URL a client can reload
    // or share that still reports a refusal.
    const app = getApp();
    if (typeof app?.clearHashParam === 'function') {
      CONNECT_PARAMS.forEach((name) => app.clearHashParam(name));
    }
  }, []);

  // The vanilla shell shows and hides pages by toggling a class rather than
  // mounting them, so this component exists long before anyone looks at it.
  // Reload on reveal — which is also what refreshes the cards when a client
  // comes back from a provider's consent screen.
  useEffect(() => {
    const section = hostRef.current?.closest('.app-page');
    if (!section) return undefined;
    let wasHidden = section.classList.contains('hidden');
    const observer = new MutationObserver(() => {
      const hidden = section.classList.contains('hidden');
      if (wasHidden && !hidden) load();
      wasHidden = hidden;
    });
    observer.observe(section, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, [load]);

  // One shared rule for showing, keeping and taking back a message: the
  // strip's own script. A result names its ACTION (SC-1178).
  const notify = (id: string, text: string, isError = false) => {
    if (isError) failed(id, text); else done(id, text);
  };

  const onConnect = async (card: ConnectionCard) => {
    const api = getAppApi();
    if (!api) return;
    setBusyProvider(card.provider);
    end(`connect:${card.provider}`); // trying it again clears its old error
    try {
      const res = await api(`${LIST_PATH}/${encodeURIComponent(card.provider)}/start`, { method: 'POST' });
      const data = res?.data || res;

      if (String(data?.authKind) === 'app_password') {
        const fields = (Array.isArray(data?.fields) ? data.fields : []) as StartField[];
        const values: Record<string, string> = {};
        fields.forEach((field) => { values[field.name] = ''; });
        setPending({
          provider: card.provider,
          displayName: card.displayName,
          fields,
          values,
          error: '',
          busy: false,
        });
        return;
      }

      const authorizeUrl = String(data?.authorizeUrl || '');
      if (!authorizeUrl) {
        notify(`connect:${card.provider}`, `${card.displayName} did not return a sign-in link. Try Connect again.`, true);
        return;
      }
      // A full navigation rather than a popup: a popup is blocked by default in
      // most browsers when it is not opened directly from the click, and a
      // client who sees nothing happen concludes the button is broken.
      window.location.assign(authorizeUrl);
    } catch (err) {
      notify(`connect:${card.provider}`, errorText(err, `Could not start connecting ${card.displayName}. Try Connect again.`), true);
    } finally {
      setBusyProvider('');
    }
  };

  const onSubmitPending = async (event: React.FormEvent) => {
    event.preventDefault();
    const api = getAppApi();
    if (!api || !pending) return;

    const missing = pending.fields.find((field) => !String(pending.values[field.name] || '').trim());
    if (missing) {
      setPending({ ...pending, error: `${missing.label} is required` });
      return;
    }

    setPending({ ...pending, busy: true, error: '' });
    try {
      const res = await api(`${LIST_PATH}/${encodeURIComponent(pending.provider)}/finish`, {
        method: 'POST',
        body: JSON.stringify(pending.values),
      });
      const data = res?.data || res;
      notify(`connect:${pending.provider}`, `${pending.displayName} connected`);
      if (data?.needsAccountChoice) {
        notify(`account:${pending.provider}`, `${pending.displayName} covers more than one account — choose which one posts.`);
      }
      setPending(null);
      await load();
    } catch (err) {
      setPending((current) => (current
        ? { ...current, busy: false, error: (err as Error)?.message || 'Could not connect' }
        : current));
    }
  };

  const onDisconnect = async (card: ConnectionCard) => {
    const api = getAppApi();
    if (!api) return;
    if (!(await confirmDialog({ title: `Disconnect ${card.displayName}`, message: disconnectConfirmMessage(card), confirmLabel: 'Disconnect' }))) return;

    setBusyProvider(card.provider);
    end(`disconnect:${card.provider}`);
    try {
      await api(`${LIST_PATH}/${encodeURIComponent(card.provider)}`, { method: 'DELETE' });
      notify(`disconnect:${card.provider}`, `${card.displayName} disconnected`);
      await load();
    } catch (err) {
      notify(`disconnect:${card.provider}`, errorText(err, `Could not disconnect ${card.displayName}. Try Disconnect again.`), true);
    } finally {
      setBusyProvider('');
    }
  };

  const onPickAccount = async (card: ConnectionCard, accountId: string) => {
    const api = getAppApi();
    if (!api || !accountId) return;
    setBusyProvider(card.provider);
    end(`account:${card.provider}`);
    try {
      await api(`${LIST_PATH}/${encodeURIComponent(card.provider)}/account`, {
        method: 'POST',
        body: JSON.stringify({ accountId }),
      });
      await load();
    } catch (err) {
      notify(`account:${card.provider}`, errorText(err, 'Could not switch accounts. Choose the account again.'), true);
    } finally {
      setBusyProvider('');
    }
  };

  // Both decisions are pure functions above, so a test pins them directly
  // rather than through a rendered panel with a mocked fetch.
  const noticeFor = (card: ConnectionCard): ConnectNotice | null => (
    noticeForCard(connectNotice, card.provider)
  );
  const orphanNotice = orphanNoticeFor(connectNotice, cards, { loading, loadError });

  return (
    <div ref={hostRef} className="connections-panel">
      <div className="card">
        <h3 style={{ marginTop: 0 }}>Your accounts</h3>
        <p className="meta">
          Connect the accounts you want Starcaster to post to. Nothing is posted without your
          say-so, and you can disconnect any of them at any time.
        </p>

        {loading && <p className="meta">Loading your connections…</p>}
        {!loading && loadError && <p className="connections-panel-error">{loadError}</p>}

        {/* A sentence that names a provider with no card — a platform dropped
            from the catalogue between the redirect leaving and coming back, or
            a refusal that named none. Showing it unattached is worse than
            showing it on a card and far better than swallowing it: an
            unexplained return to this screen reads as the button being broken
            (landmine 17). */}
        {!loading && orphanNotice && (
          <p
            className={`connections-panel-notice connections-card-notice-${orphanNotice.tone}`}
            data-notice-tone={orphanNotice.tone}
            role="status"
          >
            {orphanNotice.sentence}
          </p>
        )}

        {!loading && !loadError && (
          <ul className="connections-card-list">
            {cards.map((card) => (
              <ConnectionCardRow
                key={card.provider}
                card={card}
                busy={busyProvider === card.provider}
                notice={noticeFor(card)}
                onConnect={onConnect}
                onDisconnect={onDisconnect}
                onPickAccount={onPickAccount}
              >
                {pending?.provider === card.provider && (
                  <AppPasswordForm
                    pending={pending}
                    onChange={(name, value) => setPending((current) => (current
                      ? { ...current, values: { ...current.values, [name]: value } }
                      : current))}
                    onSubmit={onSubmitPending}
                    onCancel={() => setPending(null)}
                  />
                )}
              </ConnectionCardRow>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
