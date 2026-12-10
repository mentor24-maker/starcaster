import { useEffect, type RefObject } from 'react';

/**
 * Call `load` when the admin page holding `ref` is shown. The admin app mounts
 * these panels before sign-in, so a read made at mount alone can be stuck on
 * "Not authenticated" for good.
 */
export function useReloadOnShow(ref: RefObject<HTMLElement | null>, load: () => void | Promise<void>): void {
  useEffect(() => {
    const page = ref.current?.closest('.app-page') ?? null;
    if (!page || typeof MutationObserver === 'undefined') return undefined;
    let was = !page.classList.contains('hidden');
    const observer = new MutationObserver(() => {
      const now = !page.classList.contains('hidden');
      if (now && !was) void load();
      was = now;
    });
    observer.observe(page, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, [ref, load]);
}
