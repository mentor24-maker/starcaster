import { describe, expect, it } from 'vitest';
import { spendSentence, type DailyLimit } from './daily-limit-bar';
import { runningSentence } from './ai-pause-bar';

const base: DailyLimit = {
  limitUsd: 1, limitCalls: 20, canSave: true, spentUsd: 0.3, calls: 2,
  unpricedCalls: 0, unpricedModels: [], reached: '', spendError: '',
};

describe('daily AI limit sentences', () => {
  it('shows today against the limit', () => {
    expect(spendSentence(base)).toBe('Today: $0.30 of $1.00, 2 of 20 AI calls.');
  });
  it('says paid jobs wait once the limit is reached, and names unpriced calls', () => {
    const said = spendSentence({ ...base, reached: 'usd', limitUsd: 0.01, unpricedCalls: 1, unpricedModels: ['gpt-9'] });
    expect(said).toContain('waiting until tomorrow');
    expect(said).toContain('1 call is unpriced (gpt-9)');
  });
  it('never shows an unread spend as $0', () => {
    const said = spendSentence({ ...base, spentUsd: null, calls: null, spendError: 'timeout' });
    expect(said).toContain('could not be read (timeout)');
    expect(said).not.toContain('$0');
  });
  it('does not let the Pause AI line claim AI is running while the limit holds', () => {
    expect(runningSentence(null, true)).toContain('daily limit');
  });
});
