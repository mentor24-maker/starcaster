import { describe, it, expect } from 'vitest';
import { pausedSentence, mountainTime } from './ai-pause-bar';

describe('Pause AI sentence', () => {
  it('names the time in Mountain time, who, and how many jobs wait', () => {
    const s = pausedSentence({ paused: true, pausedAt: '2026-12-09T18:28:00Z', pausedBy: 'Dane', waitingJobs: 3, waitingSeenAt: null });
    expect(s).toBe('AI paused since Dec 9, 2026, 11:28 AM MT by Dane: 3 jobs waiting');
  });
  it('says one job, and an unknown time plainly', () => {
    expect(pausedSentence({ paused: true, pausedAt: null, pausedBy: '', waitingJobs: 1, waitingSeenAt: null }))
      .toBe('AI paused since an unknown time: 1 job waiting');
    expect(mountainTime('nonsense')).toBe('an unknown time');
  });
});
