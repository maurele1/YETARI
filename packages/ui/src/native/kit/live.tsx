import { createContext, useContext, useEffect, useRef, type ReactNode } from 'react';
import type { LiveClient, LiveHint } from '@yetari/api-client';

const LiveContext = createContext<LiveClient | null>(null);

export function LiveProvider({ client, children }: { client: LiveClient; children: ReactNode }) {
  useEffect(() => () => client.close(), [client]);
  return <LiveContext.Provider value={client}>{children}</LiveContext.Provider>;
}

/**
 * Subscribe to a live channel while the screen is shown and call `onHint`
 * for the given events. Hints only say "something changed": refetch (§12.4).
 */
export function useLive(channel: string | null, events: string[], onHint: (hint: LiveHint) => void) {
  const live = useContext(LiveContext);
  const cb = useRef(onHint);
  cb.current = onHint;
  const key = events.join(',');
  useEffect(() => {
    if (!live || !channel) return;
    const off = live.subscribe(channel);
    const offs = key.split(',').map((e) => live.on(e, (h) => cb.current(h)));
    return () => {
      off();
      offs.forEach((f) => f());
    };
  }, [live, channel, key]);
}
