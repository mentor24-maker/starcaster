import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  EMPTY_SENTENCE, EMPTY_STATE, RedirectsView, destinationOptions, readRedirectsState, testUrl,
  type RedirectsState,
} from './redirects-panel';

function state(o: Partial<RedirectsState> = {}): RedirectsState {
  return {
    ...EMPTY_STATE,
    canEdit: true,
    domain: 'delraytennis.com',
    pages: ['about', 'home'],
    posts: ['spring-clinic'],
    redirects: [{ id: 'r1', from: '/old-about', to: '/about' }],
    ...o,
  };
}

const html = (s: RedirectsState, extra: object = {}) => renderToStaticMarkup(<RedirectsView state={s} {...extra} />);

describe('readRedirectsState', () => {
  it('reads a missing canEdit as read-only and drops rows without an id', () => {
    const s = readRedirectsState({ data: { redirects: [{ id: 'a', from: '/x', to: '/y' }, { from: '/z' }] } });
    expect(s.canEdit).toBe(false);
    expect(s.redirects).toEqual([{ id: 'a', from: '/x', to: '/y' }]);
  });
});

describe('destinationOptions', () => {
  it('sends a blog post to /blog-post?post=<slug>, never /<slug>', () => {
    const values = destinationOptions(state()).map((o) => o.value);
    expect(values).toContain('/blog-post?post=spring-clinic');
    expect(values).not.toContain('/spring-clinic');
    expect(values).toContain('/about');
    expect(values).toContain('/');
  });
});

describe('testUrl', () => {
  it('opens the old address on the custom domain, and nothing without one', () => {
    expect(testUrl('delraytennis.com', '/old-about')).toBe('https://delraytennis.com/old-about');
    expect(testUrl('', '/old-about')).toBe('');
  });
});

describe('RedirectsView', () => {
  it('lists the rows with a Test link and Edit / Remove', () => {
    const out = html(state());
    expect(out).toContain('/old-about');
    expect(out).toContain('href="https://delraytennis.com/old-about"');
    expect(out).toContain('Edit');
    expect(out).toContain('Remove');
  });

  it('says why an empty list is empty', () => {
    expect(html(state({ redirects: [] }))).toContain(EMPTY_SENTENCE);
  });

  it('shows a refusal on its row', () => {
    const out = html(state(), { rowErrors: { r1: '/About differs from /about only by capitals' } });
    expect(out).toContain('differs from /about only by capitals');
  });

  it('asks before removing', () => {
    const out = html(state(), { confirmingId: 'r1' });
    expect(out).toContain('Remove the redirect from /old-about?');
  });

  it('hides every control from someone who cannot edit, and says why', () => {
    const out = html(state({ canEdit: false }));
    expect(out).toContain('Only a project owner or admin can change redirects.');
    expect(out).not.toContain('Add redirect');
    expect(out).not.toContain('>Edit<');
  });

  it('does not call a failed read an empty list', () => {
    const out = html(state({ redirects: [] }), { loadError: 'Could not read this project\'s redirects: boom' });
    expect(out).toContain('boom');
    expect(out).not.toContain(EMPTY_SENTENCE);
  });

  it('folds like the other sections', () => {
    expect(html(state())).toContain('<details class="card settings-fold redirects-card" open="">');
  });
});
