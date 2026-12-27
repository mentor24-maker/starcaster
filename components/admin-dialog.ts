/**
 * The one "are you sure?" a React admin panel asks (SC-1180, Alphire UX 9).
 *
 * The dialog itself lives in `public/js/components.js`
 * (`App.components.confirmDialog` / `promptDialog`), the same one the vanilla
 * screens use. It answers LATER than the browser's own box did, so callers
 * `await` it. When it is not there (before the shell has loaded, or in a test
 * that did not install one) the answer is "no" and nothing goes ahead: a
 * delete that could not ask must not run.
 */
export type ConfirmOptions = {
  title: string;
  message: string;
  confirmLabel: string;
  /** 'danger' red (a delete), 'save' green, 'primary' blue. Default 'danger'. */
  tone?: 'danger' | 'save' | 'primary';
  cancelLabel?: string;
};

export type PromptOptions = {
  title: string;
  label: string;
  value?: string;
  confirmLabel: string;
  tone?: 'danger' | 'save' | 'primary';
};

type DialogApi = {
  confirmDialog?: (opts: ConfirmOptions) => Promise<boolean>;
  promptDialog?: (opts: PromptOptions) => Promise<string | null>;
};

function dialogs(): DialogApi | null {
  if (typeof window === 'undefined') return null;
  const app = (window as unknown as { App?: { components?: DialogApi } }).App;
  return app?.components || null;
}

export async function confirmDialog(opts: ConfirmOptions): Promise<boolean> {
  const fn = dialogs()?.confirmDialog;
  if (typeof fn !== 'function') return false;
  return (await fn(opts)) === true;
}

export async function promptDialog(opts: PromptOptions): Promise<string | null> {
  const fn = dialogs()?.promptDialog;
  if (typeof fn !== 'function') return null;
  const answer = await fn(opts);
  return typeof answer === 'string' ? answer : null;
}
