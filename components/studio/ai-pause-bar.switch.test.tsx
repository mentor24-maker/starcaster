// @vitest-environment jsdom
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import AiPauseBar from './ai-pause-bar';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let reads: string[];
let pausedByProject: Record<string, boolean>;
let active: string;
let signedIn: boolean;

const flush = async () => { for (let i = 0; i < 4; i += 1) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const status = () => container.querySelector('[data-testid="studio-ai-pause-status"]')?.textContent || '';
const button = () => container.querySelector('[data-testid="studio-ai-pause-toggle"]');

beforeEach(() => {
  reads = []; active = 'A'; signedIn = false;
  pausedByProject = { A: true, B: false };
  (window as unknown as { App: unknown }).App = {
    api: async () => {
      reads.push(active);
      if (!signedIn) return { ok: false, error: { message: 'Not authenticated' } };
      return { ok: true, data: { paused: pausedByProject[active], pausedAt: '2026-12-09T18:28:00Z', pausedBy: 'Dane', waitingJobs: 0, waitingSeenAt: null } };
    },
  };
  const page = document.createElement('div');
  page.className = 'app-page hidden';
  container = document.createElement('div');
  page.appendChild(container);
  document.body.appendChild(page);
  root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.closest('.app-page')?.remove(); });

describe('Pause AI bar loading', () => {
  it('reads when the page is shown after sign-in, not only at mount', async () => {
    await act(async () => { root.render(<AiPauseBar />); });
    await flush();
    expect(reads.length).toBe(0); // page hidden: no read yet
    signedIn = true;
    await act(async () => { container.closest('.app-page')!.classList.remove('hidden'); });
    await flush();
    expect(button()?.textContent).toBe('Resume AI');
  });

  it('drops the old project state on a project switch and reads the new one', async () => {
    signedIn = true;
    container.closest('.app-page')!.classList.remove('hidden');
    await act(async () => { root.render(<AiPauseBar />); });
    await flush();
    expect(button()?.textContent).toBe('Resume AI');
    active = 'B';
    await act(async () => { window.dispatchEvent(new Event('projectContext:session-changed')); });
    await flush();
    expect(button()?.textContent).toBe('Pause AI');
    expect(status()).toContain('AI is running');
  });
});
