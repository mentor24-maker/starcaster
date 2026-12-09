// @vitest-environment jsdom
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import AiControls from './ai-controls';
import { runningSentence } from './ai-pause-bar';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let modes: Record<string, string>;

const flush = async () => { for (let i = 0; i < 4; i += 1) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const text = (id: string) => container.querySelector(`[data-testid="${id}"]`)?.textContent || '';

beforeEach(() => {
  modes = { moments: 'auto', recut: 'manual', youtube_copy: 'manual' };
  (window as unknown as { App: unknown }).App = {
    api: async (path: string, init?: { method?: string; body?: string }) => {
      if (path === '/api/studio/ai-pause') {
        return { ok: true, data: { paused: false, pausedAt: null, pausedBy: '', waitingJobs: 0, waitingSeenAt: null } };
      }
      if (init?.method === 'PUT') {
        const body = JSON.parse(String(init.body));
        modes = { ...modes, [body.step]: body.mode };
      }
      return { ok: true, data: modes };
    },
  };
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); });

describe('the Pause AI line agrees with the Auto / Manual line', () => {
  it('names only the Auto steps, and follows a change straight away', async () => {
    await act(async () => { root.render(<AiControls />); });
    await flush();
    expect(text('studio-ai-pause-status')).toBe('AI is running: scoring moments starts automatically.');
    const select = container.querySelector('[data-testid="studio-ai-mode-moments"]') as HTMLSelectElement;
    await act(async () => {
      select.value = 'manual';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await flush();
    expect(text('studio-ai-pause-status')).toMatch(/every paid step is Manual/);
  });

  it('writes the sentence for each mix', () => {
    expect(runningSentence({ moments: 'auto', recut: 'auto', youtube_copy: 'auto' }))
      .toBe('AI is running: scoring moments, re-cuts and YouTube text start automatically.');
    expect(runningSentence({ moments: 'manual', recut: 'auto', youtube_copy: 'manual' }))
      .toBe('AI is running: re-cuts start automatically.');
    expect(runningSentence(null)).toBe('AI is not paused.');
  });
});
