// @vitest-environment jsdom
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import TrimStrengthBar, { trimSentence } from './trim-strength-bar';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let saved: string;
let readFails: boolean;
let puts: string[];

const flush = async () => { for (let i = 0; i < 4; i += 1) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const text = (id: string) => container.querySelector(`[data-testid="${id}"]`)?.textContent || '';

beforeEach(() => {
  saved = 'normal';
  readFails = false;
  puts = [];
  (window as unknown as { App: unknown }).App = {
    api: async (_path: string, init?: { method?: string; body?: string }) => {
      if (init?.method === 'PUT') {
        const { strength } = JSON.parse(String(init.body));
        puts.push(strength);
        saved = strength;
      } else if (readFails) {
        return { ok: false, error: { message: 'column trim_strength does not exist' } };
      }
      return { ok: true, data: { strength: saved } };
    },
  };
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); });

describe('Trimming line', () => {
  it('shows Normal to start, saves a choice, and a reload shows the same choice', async () => {
    await act(async () => { root.render(<TrimStrengthBar />); });
    await flush();
    const select = () => container.querySelector('[data-testid="studio-trim-select"]') as HTMLSelectElement;
    expect(select().value).toBe('normal');
    await act(async () => { select().value = 'gentle'; select().dispatchEvent(new Event('change', { bubbles: true })); });
    await flush();
    expect(puts).toEqual(['gentle']);
    expect(text('studio-trim-status')).toBe(trimSentence('gentle'));
    act(() => root.unmount());
    root = createRoot(container);
    await act(async () => { root.render(<TrimStrengthBar />); });
    await flush();
    expect(select().value).toBe('gentle');
  });

  it('says why when the choice cannot be read, and offers no choice that would not save', async () => {
    readFails = true;
    await act(async () => { root.render(<TrimStrengthBar />); });
    await flush();
    expect(text('studio-trim-status')).toMatch(/could not be read \(column trim_strength does not exist\), so new recordings are cut on Normal/);
    expect((container.querySelector('[data-testid="studio-trim-select"]') as HTMLSelectElement).disabled).toBe(true);
  });
});
