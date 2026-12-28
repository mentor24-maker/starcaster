// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { confirmDialog, promptDialog } from './admin-dialog';

/**
 * The shared admin question (SC-1180, Alphire UX 9). Loads the real
 * public/js/components.js into a page and drives it the way a screen does:
 * Cancel, the corner x and Escape change nothing; only the named button goes
 * ahead, once; a second press while it is open does nothing.
 */
const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'public/js/components.js'), 'utf8');
const dlg = () => document.querySelector('.c-modal__dialog') as HTMLElement | null;
const footerBtn = (label: string) =>
  Array.from(document.querySelectorAll<HTMLButtonElement>('.c-modal__footer button')).find((b) => b.textContent === label)!;
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  document.body.innerHTML = '<button id="opener">Delete</button><div id="appMessageStrip"></div>';
  (window as any).App = {};
  window.scrollTo = (() => {}) as typeof window.scrollTo;
  (0, eval)(SOURCE);
});

describe('confirmDialog', () => {
  const ask = () => confirmDialog({ title: 'Delete contact', message: 'Delete Ann?', confirmLabel: 'Delete contact' });

  it('goes ahead only on the named button, and the button is red', async () => {
    const p = ask();
    expect(dlg()?.textContent).toContain('Delete Ann?');
    expect(footerBtn('Delete contact').className).toContain('btn-danger');
    footerBtn('Delete contact').click();
    expect(await p).toBe(true);
    expect(dlg()).toBeNull();
  });

  it('Cancel changes nothing', async () => {
    const p = ask();
    footerBtn('Cancel').click();
    expect(await p).toBe(false);
    expect(dlg()).toBeNull();
  });

  it('the corner x changes nothing', async () => {
    const p = ask();
    (document.querySelector('.c-modal__close') as HTMLButtonElement).click();
    expect(await p).toBe(false);
  });

  it('Escape changes nothing', async () => {
    const p = ask();
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(await p).toBe(false);
    expect(dlg()).toBeNull();
  });

  it('a second question while one is open does nothing, and the first still answers once', async () => {
    const first = ask();
    expect(await ask()).toBe(false);
    expect(document.querySelectorAll('.c-modal__dialog')).toHaveLength(1);
    footerBtn('Delete contact').click();
    footerBtn('Delete contact')?.click();
    expect(await first).toBe(true);
  });

  it('keeps the keyboard inside and gives focus back to the opener', async () => {
    const opener = document.getElementById('opener')!;
    opener.focus();
    const p = ask();
    expect(document.activeElement).toBe(footerBtn('Cancel'));
    footerBtn('Delete contact').focus();
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    document.activeElement!.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(true);
    expect(dlg()!.contains(document.activeElement)).toBe(true);
    footerBtn('Cancel').click();
    await p;
    expect(document.activeElement).toBe(opener);
  });

  it('ignores Escape and Enter while an input method is composing a word', async () => {
    const p = promptDialog({ title: 'Rename', label: 'Name', value: 'x', confirmLabel: 'Rename' });
    const input = document.querySelector('.c-ask__input') as HTMLInputElement;
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, isComposing: true });
    input.dispatchEvent(enter);
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, isComposing: true }));
    expect(dlg()).not.toBeNull();
    footerBtn('Cancel').click();
    expect(await p).toBeNull();
  });

  it('says no, and asks nothing, when the dialog is not loaded', async () => {
    (window as any).App = {};
    expect(await confirmDialog({ title: 't', message: 'm', confirmLabel: 'Go' })).toBe(false);
    expect(await promptDialog({ title: 't', label: 'l', confirmLabel: 'Go' })).toBeNull();
  });
});

describe('promptDialog', () => {
  it('answers the typed text on the named button and on Enter, null otherwise', async () => {
    let p = promptDialog({ title: 'Rename', label: 'Name', value: 'Old', confirmLabel: 'Rename' });
    const input = document.querySelector('.c-ask__input') as HTMLInputElement;
    expect(input.value).toBe('Old');
    input.value = 'New';
    footerBtn('Rename').click();
    expect(await p).toBe('New');

    p = promptDialog({ title: 'Rename', label: 'Name', value: 'Old', confirmLabel: 'Rename' });
    (document.querySelector('.c-ask__input') as HTMLInputElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(await p).toBe('Old');

    p = promptDialog({ title: 'Rename', label: 'Name', confirmLabel: 'Rename' });
    footerBtn('Cancel').click();
    expect(await p).toBeNull();
    await flush();
  });
});

describe('the CRM delete-contact question names the contact (SC-1180 review)', () => {
  it('puts the contact\'s email in the question', async () => {
    const crm = fs.readFileSync(path.join(__dirname, '..', 'public/js/crm.js'), 'utf8');
    const m = crm.match(/async function deleteContact\(id\) \{([\s\S]*?)\n    try \{/);
    expect(m).not.toBeNull();
    const asked: string[] = [];
    const run = new Function('currentContacts', 'App', 'id', `return (async () => {${m![1]}})();`);
    const App = { components: { confirmDialog: async (o: { message: string }) => { asked.push(o.message); return false; } } };
    await run([{ id: 'c1', email: 'ann@example.test' }, { id: 'c2', email: 'bob@example.test' }], App, 'c2');
    expect(asked[0]).toContain('bob@example.test');
    expect(asked[0]).not.toContain('ann@example.test');
  });
});

/**
 * SC-1181: the call sites. The vanilla screens are closures that cannot be
 * loaded on their own, so this reads their source for the two cases that
 * matter: a question that PUBLISHES, and a BULK delete. In each, the question
 * is asked before any request is sent, and a "no" returns first.
 */
describe('call sites ask before they act', () => {
  const read = (f: string) => fs.readFileSync(path.join(__dirname, '..', 'public/js', f), 'utf8');
  // Pull one named function out of a frozen screen's source and run it for
  // real, with stand-ins for everything it reaches, so "No" is exercised
  // rather than read.
  const load = (file: string, name: string, stubs: Record<string, unknown>) => {
    const src = read(file);
    const start = src.indexOf(`async function ${name}(`);
    expect(start).toBeGreaterThan(-1);
    const end = src.indexOf('\n  }\n', start);
    const fn = src.slice(start, end + 4);
    const keys = Object.keys(stubs);
    return new Function(...keys, `${fn}\n return ${name};`)(...keys.map((k) => stubs[k]));
  };
  const answering = (yes: boolean) => ({ components: { confirmDialog: async () => yes } });

  it('publishing to Facebook: answering No sends no request; Yes sends one', async () => {
    for (const yes of [false, true]) {
      const sent: string[] = [];
      const run = load('promoteSocial.js', 'approveFacebookPersonalPost', {
        App: answering(yes),
        promoteSocialApi: async (u: string) => { sent.push(u); },
        notify: () => {},
        refresh: async () => {},
      });
      await run({ id: 'p1' });
      expect(sent.length).toBe(yes ? 1 : 0);
    }
  });

  it('deleting selected assets: answering No sends no request and keeps the selection', async () => {
    for (const yes of [false, true]) {
      const sent: string[] = [];
      const selected = new Set(['1', '2']);
      let exited = false;
      const run = load('assets.js', 'deleteSelectedAssets', {
        App: answering(yes),
        selectedAssetIds: selected,
        api: async (u: string) => { sent.push(u); },
        notify: () => {},
        exitBulkMode: () => { exited = true; },
        refresh: async () => {},
      });
      await run();
      expect(sent.length).toBe(yes ? 2 : 0);
      expect(exited).toBe(yes);
      expect(selected.size).toBe(2);
    }
  });

  it('a question asked from inside a window that is already open is mounted above it', async () => {
    document.body.insertAdjacentHTML('beforeend', '<dialog open id="native"><button>inside</button></dialog>');
    const p = confirmDialog({ title: 't', message: 'Delete it?', confirmLabel: 'Delete' });
    const backdrop = document.querySelector('.c-ask-backdrop') as HTMLElement;
    expect(backdrop).not.toBeNull();
    // inside the open native <dialog>, whose top layer nothing outside can reach
    expect(document.getElementById('native')!.contains(backdrop)).toBe(true);
    footerBtn('Cancel').click();
    expect(await p).toBe(false);
  });

  it('the question layer is above every other admin window', () => {
    const css = ['legacy.css', '_builder-react-overrides.css', '_builder-react.css', '_layout.css']
      .map((f) => fs.readFileSync(path.join(__dirname, '..', 'src/css', f), 'utf8')).join('\n');
    const rule = css.match(/\.c-modal__backdrop\.c-ask-backdrop\s*\{[^}]*z-index:\s*(\d+)/);
    expect(rule).not.toBeNull();
    const all = Array.from(css.matchAll(/z-index:\s*(\d+)/g)).map((m) => Number(m[1])).filter((n) => n < 900000);
    const others = [...all];
    others.splice(others.indexOf(Number(rule![1])), 1); // the rule itself, once
    expect(Number(rule![1])).toBeGreaterThan(Math.max(...others));
  });

  it('excerpt shortens long text to one line', async () => {
    const ex = (window as any).App.components.excerpt as (t: string, n?: number) => string;
    expect(ex('  a\n\n b  ')).toBe('a b');
    expect(ex('x'.repeat(100), 10)).toBe('xxxxxxxxx…');
    expect(ex(null)).toBe('');
  });
});
