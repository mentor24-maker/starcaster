import { describe, it, expect } from 'vitest';
import { modesSentence } from './ai-modes-bar';
import { manualStepLine, youtubeMissingNote, type ManualSteps } from './rough-cuts-view';
import { momentsSentence } from './moments-view';

const auto = { mode: 'auto' as const, requested: [] };

describe('Auto / Manual sentences', () => {
  it('says plainly what is waiting for a button', () => {
    expect(modesSentence({ moments: 'auto', recut: 'auto', youtube_copy: 'auto' })).toBe('Every paid step starts by itself.');
    expect(modesSentence({ moments: 'manual', recut: 'auto', youtube_copy: 'manual' }))
      .toBe('Waiting for your button: scoring moments, YouTube text.');
  });

  it('a sent-back cut on Manual re-cut says it waits for you, then that it was asked', () => {
    const edit = { id: 'E1', status: 'sent_back' };
    const manual: ManualSteps = { recut: { mode: 'manual', requested: [] }, youtubeCopy: auto, error: '' };
    expect(manualStepLine(edit as any, manual, 'recut')).toEqual({ text: 'Re-cut: waiting for you.', button: 'Re-cut now', waiting: true });
    const asked = { ...manual, recut: { mode: 'manual' as const, requested: ['e1'] } };
    expect(manualStepLine(edit as any, asked, 'recut')?.button).toBe('');
    expect(manualStepLine(edit as any, asked, 'recut')?.text).toMatch(/asked/);
  });

  it('on Auto, or on a card that is not sent back, there is nothing to say', () => {
    const manual: ManualSteps = { recut: { mode: 'manual', requested: [] }, youtubeCopy: auto, error: '' };
    expect(manualStepLine({ id: 'E1', status: 'sent_back' } as any, { ...manual, recut: auto }, 'recut')).toBeNull();
    expect(manualStepLine({ id: 'E1', status: 'review' } as any, manual, 'recut')).toBeNull();
    expect(manualStepLine({ id: 'E1', status: 'review' } as any, undefined, 'recut')).toBeNull();
  });

  it('YouTube text on Manual shows only while a box is empty', () => {
    const manual: ManualSteps = { recut: auto, youtubeCopy: { mode: 'manual', requested: [] }, error: '' };
    const empty = { id: 'E1', status: 'approved', youtube: { title: '', description: 'd', tags: ['t'], missing: '' } };
    const full = { id: 'E1', status: 'approved', youtube: { title: 'T', description: 'd', tags: ['t'], missing: '' } };
    expect(manualStepLine(empty as any, manual, 'youtube_copy')?.button).toBe('Write YouTube text');
    expect(manualStepLine(full as any, manual, 'youtube_copy')).toBeNull();
  });

  it('never promises YouTube text soon on a card that is on Manual', () => {
    const promise = 'YouTube text not written yet: the Mac Mini writes it within a few minutes of a rough cut being made.';
    const card = (missing: string, status = 'review') => ({ id: 'E1', status, youtube: { title: '', description: '', tags: [], missing } }) as any;
    const manual: ManualSteps = { recut: auto, youtubeCopy: { mode: 'manual', requested: [] }, error: '' };
    expect(youtubeMissingNote(card(promise), manual)).toBe('');
    expect(youtubeMissingNote(card(promise), { ...manual, youtubeCopy: { mode: 'manual', requested: ['e1'] } })).toBe('');
    expect(youtubeMissingNote(card(promise, 'sent_back'), manual)).toMatch(/set to Manual/);
    expect(youtubeMissingNote(card(promise), { ...manual, youtubeCopy: auto, error: 'unreadable' })).toMatch(/could not be read/);
    const reason = 'YouTube text not written yet: no end card for DEO';
    expect(youtubeMissingNote(card(reason), manual)).toBe(reason);
    expect(youtubeMissingNote(card(promise), { ...manual, youtubeCopy: auto })).toBe(promise);
  });

  it('after Score moments is pressed, no longer says to press it', () => {
    const view = { state: 'not_yet' as const, error: '', moments: [], manual: { mode: 'manual' as const, waiting: false, requestedAt: '2026-12-09T20:00:00Z', cutsReady: true, error: '' } };
    expect(momentsSentence(view)).toMatch(/You asked/);
    expect(momentsSentence(view)).not.toMatch(/press/);
  });

  it('an unscored recording on Manual says why it is not scored', () => {
    const view = { state: 'not_yet' as const, error: '', moments: [], manual: { mode: 'manual' as const, waiting: true, requestedAt: '', cutsReady: true, error: '' } };
    expect(momentsSentence(view)).toMatch(/Manual.*Score moments/);
  });
});
