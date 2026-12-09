import { describe, it, expect } from 'vitest';
import { modesSentence } from './ai-modes-bar';
import { manualStepLine, type ManualSteps } from './rough-cuts-view';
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

  it('an unscored recording on Manual says why it is not scored', () => {
    const view = { state: 'not_yet' as const, error: '', moments: [], manual: { mode: 'manual' as const, waiting: true, requestedAt: '', cutsReady: true, error: '' } };
    expect(momentsSentence(view)).toMatch(/Manual.*Score moments/);
  });
});
