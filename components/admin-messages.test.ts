// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { done, end, failed, saved, working } from './admin-messages';

/**
 * The message strip's own rules (SC-1178, Alphire UX 7.1). The strip is a
 * plain script (public/js/components.js), so this loads the real file into a
 * browser-like page and drives it the way the screens do. Nothing here
 * re-implements the strip: a test that did would pass whatever it did.
 */
const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'public/js/components.js'), 'utf8');

type W = Window & { App: any };
const win = () => window as unknown as W;
const strip = () => document.getElementById('appMessageStrip') as HTMLElement;
const text = () => strip().textContent || '';
const pressClose = () => (strip().querySelector('.c-message-strip__close') as HTMLButtonElement).click();

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = '<div id="appMessageStrip" class="c-message-strip"></div><section id="pageA" class="app-page"><h1>A</h1><div id="line">row</div></section>';
  (window as any).App = {};
  window.scrollTo = (() => {}) as typeof window.scrollTo;
  (0, eval)(SOURCE); // the real file, in the page's own scope
});

describe('the one strip', () => {
  it('keeps an error through a timed refresh and a later success', () => {
    failed('save:a', 'The contact was not saved: offline');
    vi.advanceTimersByTime(60000); // a timed refresh runs; an error has no timer
    expect(text()).toContain('not saved');
    done('other:b', 'Invitation sent');
    expect(text()).toContain('Invitation sent');
    // the error is not lost: it comes back when the success closes
    vi.advanceTimersByTime(4100);
    expect(text()).toContain('The contact was not saved');
  });

  it('takes a message back by its id, never by its words', () => {
    failed('save:a', 'Not saved: offline');
    failed('save:b', 'Not saved: offline'); // the same words on another action
    expect(end('save:a')).toBeUndefined();
    expect(text()).toContain('Not saved: offline'); // b is still there
    expect(win().App.components.Toast.take('save:b')).toBe(true);
    expect(text()).toBe('');
    expect(win().App.components.Toast.take('save:b')).toBe(false);
  });

  it('writes a displaced error again beside the line it belongs to', () => {
    const line = document.getElementById('line')!;
    win().App.components.Toast.show('Row not removed', { id: 'row:1', type: 'error', anchor: line });
    done('x', 'Something else saved');
    const beside = document.querySelector('.c-inline-error');
    expect(beside?.textContent).toContain('Row not removed');
    expect(line.nextElementSibling).toBe(beside);
    // trying the same action again takes it away
    done('row:1', 'Removed');
    expect(document.querySelector('.c-inline-error')).toBeNull();
  });

  it('keeps a progress line until its step ends, and an error clears when the action is tried again', () => {
    failed('save:a', 'Not saved: offline');
    working('save:a', 'Saving…'); // trying again
    expect(text()).toContain('Saving…');
    expect(text()).not.toContain('offline');
    vi.advanceTimersByTime(60000);
    expect(text()).toContain('Saving…'); // no timer on a progress line
    end('save:a'); // the step ended some other way
    expect(text()).toBe('');
  });

  it('does not let a success hide a progress line for another step', () => {
    working('slow', 'Importing…');
    done('quick', 'Copied');
    vi.advanceTimersByTime(4100);
    expect(text()).toContain('Importing…');
  });

  it('only a ×, the same action again, or another screen removes an error', () => {
    failed('a', 'Error A');
    failed('b', 'Error B');
    expect(text()).toContain('Error B');
    pressClose();
    expect(text()).toContain('Error A'); // B was closed; A was waiting, not lost
    vi.advanceTimersByTime(2100); // an error raised as a screen OPENS belongs to it; this one is older
    win().App.components.Toast.screenChanged();
    expect(text()).toBe('');
  });

  it('shows a message raised in a window inside that window, and moves an error to the strip when it closes', () => {
    const modal = win().App.components.Modal({ title: 'Edit', body: 'x', actions: [] });
    modal.open();
    failed('dlg:save', 'Not saved: too long');
    expect(text()).toBe(''); // not on the strip
    expect(document.querySelector('.c-modal__message')?.textContent).toContain('too long');
    modal.close();
    expect(text()).toContain('too long');
  });

  it('never lands in a window that is only sitting closed in the page markup', () => {
    // Found in the real browser 2026-12-27: the app holds closed windows in its own HTML.
    document.body.insertAdjacentHTML('beforeend', '<div class="c-modal__backdrop"><div class="c-modal__dialog"><div class="c-modal__header"></div></div></div>');
    failed('x', 'Not saved: offline');
    expect(text()).toContain('offline');
    expect(document.querySelector('.c-modal__message')).toBeNull();
  });

  it('a Save card takes the strip place, but never an error’s', () => {
    done('x', 'Copied');
    saved('y', 'Saved');
    expect(text()).toBe('');
    failed('e', 'Not saved: offline');
    saved('y', 'Saved');
    expect(text()).toContain('offline');
  });
});

describe('a failed save on a contact and on a project', () => {
  const read = (f: string) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

  it('says so under the action id and leaves the form alone (contact edit, contact create)', () => {
    const src = read('public/js/contacts.js');
    const edit = src.slice(src.indexOf('els.contactEditForm.addEventListener'));
    const catchBlock = edit.slice(edit.indexOf('} catch (err) {'), edit.indexOf('});', edit.indexOf('} catch (err) {')));
    expect(catchBlock).toContain("id: saveId");
    expect(catchBlock).toContain('still in the form');
    expect(catchBlock).not.toMatch(/\.reset\(\)|innerHTML|value\s*=/); // typed values are not cleared
    expect(edit).toContain('Toast.take(saveId)'); // trying again clears its old error
    expect(src).toContain("{ id: 'contact:create' }");
  });

  it('says so under the action id and leaves the form alone (project)', () => {
    const src = read('public/js/settings.js');
    const at = src.indexOf("Toast.take('project:save')");
    expect(at).toBeGreaterThan(0);
    const block = src.slice(at, src.indexOf("els.settingsProjectLogoChooseBtn", at));
    expect(block.match(/\{ id: 'project:save' \}/g)?.length).toBeGreaterThanOrEqual(2);
    expect(block).toContain('still in the form');
    expect(block).not.toMatch(/renderProjectDetails\(\);\s*\n\s*applyProjectToHeader\(\);\s*\n\s*notify/);
  });
});

describe('review fixes (SC-1178 round 2)', () => {
  const T = () => win().App.components.Toast;

  it('a fixed failure with no action id does not come back after the retry works', () => {
    for (let i = 0; i < 3; i += 1) T().show('the poll could not be stored', { type: 'error' });
    T().show('Poll created', { type: 'success' });
    vi.advanceTimersByTime(60000);
    expect(text()).toBe('');
  });

  it('an error that was open for a moment before a screen opened stays; an older one goes', () => {
    failed('late', 'Could not load projects: offline');
    T().screenChanged(); // the same instant: it belongs to the screen being opened
    expect(text()).toContain('Could not load projects');
    vi.advanceTimersByTime(2100);
    T().screenChanged();
    expect(text()).toBe('');
  });

  it('a progress line survives opening another screen even when another message displaced it', () => {
    working('slow', 'Importing…');
    done('quick', 'Copied');
    vi.advanceTimersByTime(2100);
    T().screenChanged();
    vi.advanceTimersByTime(4100);
    expect(text()).toContain('Importing…');
  });

  it('inside a window, an error a success replaced comes back in that window when the success fades', () => {
    const modal = win().App.components.Modal({ title: 'Edit', body: 'x', actions: [] });
    modal.open();
    failed('dlg:a', 'Not saved: too long');
    done('dlg:b', 'Copied');
    const line = () => document.querySelector('.c-modal__message')?.textContent || '';
    expect(line()).toContain('Copied');
    vi.advanceTimersByTime(4100);
    expect(line()).toContain('too long');
  });

  it('a failure that carries a problem is kept as an error (the reason was not saved)', () => {
    const src = fs.readFileSync(path.join(__dirname, 'youtube-outreach/youtube-outreach-panel.tsx'), 'utf8');
    expect(src).toContain('rejectProblem(');
    expect(src).toContain('sayOutcome(');
    const sub = fs.readFileSync(path.join(__dirname, 'substack-notes/substack-notes-panel.tsx'), 'utf8');
    expect(sub).toContain('rejectProblem(');
  });

  it('a project save raises every refusal under project:save so the next try takes them back', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'public/js/settings.js'), 'utf8');
    const at = src.indexOf("Toast.take('project:save')");
    const block = src.slice(at, src.indexOf('const res = await api', at));
    expect(block).not.toMatch(/notify\('[^']*', true\)/); // every refusal carries the id
  });

  it('a progress line is finished when a window says its result under the same id', () => {
    const T = win().App.components.Toast;
    T.working('Importing...', { id: 'imp' });
    document.body.insertAdjacentHTML('beforeend', '<div class="c-modal__backdrop" data-dialog-open><div class="c-modal__dialog"><div class="c-modal__header">H</div></div></div>');
    T.show('Imported', { id: 'imp', type: 'success' });
    const backdrop = document.querySelector('.c-modal__backdrop') as HTMLElement;
    expect(backdrop.textContent).toContain('Imported');
    expect(text()).not.toContain('Importing');
    backdrop.remove();
    T.dialogClosed(backdrop);
    expect(text()).not.toContain('Importing');
  });

  it('a success said just before its window closes is still seen in the strip', () => {
    document.body.insertAdjacentHTML('beforeend', '<div class="c-modal__backdrop" data-dialog-open><div class="c-modal__dialog"><div class="c-modal__header">H</div></div></div>');
    const T = win().App.components.Toast;
    T.success('Image uploaded successfully!');
    const backdrop = document.querySelector('.c-modal__backdrop') as HTMLElement;
    backdrop.remove();
    T.dialogClosed(backdrop);
    expect(text()).toContain('Image uploaded successfully!');
  });

  it('a new pipeline move takes back the old History warning', () => {
    const src = fs.readFileSync(path.join(__dirname, 'crm-pipeline/crm-pipeline-board.tsx'), 'utf8');
    expect(src).toContain('end(`crm-pipeline:history:${dealId}`)');
  });

  it('a project switch drops the old client\'s messages by prefix', () => {
    failed('youtube-outreach:setStatus:1', 'Could not pause "A": offline');
    done('other:x', 'Saved something else');
    win().App.components.Toast.takePrefix('youtube-outreach:');
    vi.advanceTimersByTime(4100);
    expect(text()).not.toContain('Could not pause');
    failed('keep:me', 'Stays');
    win().App.components.Toast.takePrefix('youtube-outreach:');
    expect(text()).toContain('Stays');
  });

});
