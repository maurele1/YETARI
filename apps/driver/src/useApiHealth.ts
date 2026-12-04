import { useEffect, useState } from 'react';
import { createApiClient } from '@yetari/api-client';

const api = createApiClient({
  baseUrl: process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:4000',
  timeoutMs: 5000,
});

/** Pings GET /health once on mount; explicit 'down' state for weak networks (§12). */
export function useApiHealth(): 'checking' | 'up' | 'down' {
  const [state, setState] = useState<'checking' | 'up' | 'down'>('checking');
  useEffect(() => {
    let active = true;
    api
      .getHealth()
      .then((h) => active && setState(h.status === 'ok' ? 'up' : 'down'))
      .catch(() => active && setState('down'));
    return () => {
      active = false;
    };
  }, []);
  return state;
}
