'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

/**
 * Re-renders the page from the server on a timer and when the tab comes
 * back into view, so live boards stay current without a manual reload.
 */
export function AutoRefresh({ seconds, label }: { seconds: number; label: string }) {
  const router = useRouter();
  useEffect(() => {
    const id = setInterval(() => document.visibilityState === 'visible' && router.refresh(), seconds * 1000);
    const onShow = () => document.visibilityState === 'visible' && router.refresh();
    document.addEventListener('visibilitychange', onShow);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onShow);
    };
  }, [router, seconds]);
  return (
    <button type="button" onClick={() => router.refresh()} className="border-brand-navy text-brand-navy rounded-md border px-3 py-1 text-bodySmall">
      {label}
    </button>
  );
}
