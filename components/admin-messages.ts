/**
 * The one way a React admin panel says what happened (SC-1178, Alphire UX 7.1).
 *
 * The message strip's own script (`public/js/components.js`, `App.components.Toast`)
 * owns showing, keeping, burying and taking back a message. A panel never keeps
 * its own copy of that: it names the ACTION with an id and calls one of these.
 *
 *   working(id, text)   "Saving…" — stays until the step ends
 *   saved(id, text)     the small card after a Save (it takes the strip's place)
 *   done(id, text)      a result that is not a Save
 *   failed(id, text, anchor?)  an error: stays until its ×, or the same action tried again
 *   end(id)             the step ended some other way (a redraw failed, signed out)
 *
 * Every function returns false when the strip is not there (before the shell
 * has loaded, or in a test), so the caller keeps its own in-panel line and a
 * failure never goes silent.
 */
type ToastApi = {
  show: (text: string, opts?: Record<string, unknown>) => unknown;
  working: (text: string, opts?: Record<string, unknown>) => unknown;
  take: (id: string) => boolean;
  takePrefix?: (prefix: string) => boolean;
};
type AppLike = {
  components?: {
    Toast?: ToastApi;
    SavedNotice?: { show: (text: string, opts?: Record<string, unknown>) => unknown };
  };
};

function app(): AppLike | null {
  if (typeof window === 'undefined') return null;
  return ((window as unknown as { App?: AppLike }).App) || null;
}

export function errorText(err: unknown, fallback: string): string {
  const message = (err as { message?: unknown } | null | undefined)?.message;
  return typeof message === 'string' && message.trim() ? message.trim() : fallback;
}

export function working(id: string, text: string): boolean {
  const toast = app()?.components?.Toast;
  if (!toast) return false;
  toast.working(text, { id });
  return true;
}

export function saved(id: string, text: string): boolean {
  const a = app()?.components;
  if (!a?.SavedNotice) return done(id, text);
  a.Toast?.take(id);
  a.SavedNotice.show(text);
  return true;
}

export function done(id: string, text: string): boolean {
  const toast = app()?.components?.Toast;
  if (!toast) return false;
  toast.show(text, { id, type: 'success' });
  return true;
}

export function failed(id: string, text: string, anchor?: Element | null): boolean {
  const toast = app()?.components?.Toast;
  if (!toast) return false;
  toast.show(text, { id, type: 'error', anchor: anchor || null });
  return true;
}

export function end(id: string): void {
  app()?.components?.Toast?.take(id);
}

/** Drop every message of one panel (its ids share a prefix): a project switch. */
export function endAll(prefix: string): void {
  app()?.components?.Toast?.takePrefix?.(prefix);
}
