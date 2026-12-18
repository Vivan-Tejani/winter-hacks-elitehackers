import { useEffect } from 'react';

/** Names the page in the browser tab and for screen readers. */
export function usePageTitle(title: string): void {
  useEffect(() => {
    document.title = `${title} · PoshanPass`;
  }, [title]);
}
