/**
 * The teleprompter's saved scripts — the browser's side of
 * routes/studioTeleprompterScripts.js (SC-984).
 *
 * Every call answers `{ ok: true, data }` or `{ ok: false, kind, message }`,
 * and the three kinds are the three things the screen must not blur:
 *
 *   not-set-up  the table is absent (docs/SQL/teleprompter_scripts_setup.sql
 *               not run). The ONLY failure the screen answers by carrying on
 *               from the box alone.
 *   offline     the request never got an answer (no network, or the admin app
 *               is still loading). Nothing was written; trying again is fine.
 *   refused     the server answered and said no. A save that comes back like
 *               this was NOT saved, whatever the browser holds (CLAUDE.md
 *               landmine 15) — it is never softened into "kept in this
 *               browser" and reported as success.
 */

export type SavedScript = {
  id: string;
  title: string;
  body: string;
  createdAt: string;
  updatedAt: string;
};

export type LibraryFailureKind = 'not-set-up' | 'offline' | 'refused';
export type LibraryResult<T> = { ok: true; data: T } | { ok: false; kind: LibraryFailureKind; message: string };

export const SCRIPTS_PATH = '/api/studio/teleprompter-scripts';

type Api = (path: string, options?: RequestInit) => Promise<{ ok?: boolean; data?: unknown; error?: { message?: string } }>;

function getApi(): Api | null {
  const app = (window as unknown as { App?: { api?: Api } }).App;
  return typeof app?.api === 'function' ? app.api.bind(app) : null;
}

async function call<T>(path: string, options?: RequestInit): Promise<LibraryResult<T>> {
  const api = getApi();
  if (!api) return { ok: false, kind: 'offline', message: 'The admin app is still loading — try again in a moment.' };
  try {
    const body = await api(path, options);
    if (!body?.ok) return { ok: false, kind: 'refused', message: body?.error?.message || 'The server did not accept it.' };
    return { ok: true, data: body.data as T };
  } catch (err) {
    const e = err as { status?: number; code?: string; message?: string };
    const message = (e && e.message) || 'The request failed.';
    if (e && e.code === 'NOT_SET_UP') return { ok: false, kind: 'not-set-up', message };
    // A structured refusal carries a status; a request that died carries none.
    if (e && typeof e.status === 'number') return { ok: false, kind: 'refused', message };
    return { ok: false, kind: 'offline', message: `Could not reach the server (${message}).` };
  }
}

const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });

export async function listSavedScripts(): Promise<LibraryResult<SavedScript[]>> {
  const res = await call<{ scripts?: SavedScript[] }>(SCRIPTS_PATH);
  if (!res.ok) return res;
  return { ok: true, data: Array.isArray(res.data?.scripts) ? res.data.scripts : [] };
}

export function createSavedScript(title: string, body: string): Promise<LibraryResult<SavedScript>> {
  return call<SavedScript>(SCRIPTS_PATH, json('POST', { title, body }));
}

export function updateSavedScript(
  id: string,
  change: { title?: string; body?: string },
): Promise<LibraryResult<SavedScript>> {
  return call<SavedScript>(`${SCRIPTS_PATH}/${encodeURIComponent(id)}`, json('POST', change));
}

export function deleteSavedScript(id: string): Promise<LibraryResult<{ id: string }>> {
  return call<{ id: string }>(`${SCRIPTS_PATH}/${encodeURIComponent(id)}`, { method: 'DELETE' });
}
