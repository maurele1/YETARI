import { io, type Socket } from 'socket.io-client';

/** A change hint from the server: the app refetches over REST (messages never carry data, §12.4). */
export interface LiveHint {
  /** Sent locally after a reconnect: hints may have been missed, refetch. */
  resync?: boolean;
  orderId?: string;
  version?: number;
  change?: string;
  [k: string]: unknown;
}

export interface LiveClientOptions {
  baseUrl: string;
  /** Called on every (re)connect so an expired token is replaced. */
  token: () => Promise<string | null>;
  /** Called after a reconnect: apps refetch what they show, since hints may have been missed. */
  onReconnect?: () => void;
}

/**
 * Live updates over Socket.IO (`/live`). Subscriptions are remembered and
 * renewed after every reconnect, so a weak network only delays hints.
 */
export function createLiveClient(o: LiveClientOptions) {
  const channels = new Map<string, number>();
  const listeners = new Map<string, Set<(hint: LiveHint) => void>>();
  let socket: Socket | null = null;
  let connectedOnce = false;

  function ensure(): Socket {
    if (socket) return socket;
    const s = io(`${o.baseUrl.replace(/\/$/, '')}/live`, {
      transports: ['websocket'],
      auth: (cb) => void o.token().then((token) => cb({ token })),
    });
    s.on('ready', () => {
      for (const c of channels.keys()) s.emit('subscribe', { channel: c });
      if (connectedOnce) {
        o.onReconnect?.();
        for (const set of listeners.values()) for (const l of set) l({ resync: true });
      }
      connectedOnce = true;
    });
    s.onAny((event: string, payload: LiveHint) => {
      for (const l of listeners.get(event) ?? []) l(payload ?? {});
    });
    socket = s;
    return s;
  }

  return {
    /** Subscribe to a channel (`order:<id>`, `store:<id>:orders`, `user:<id>`, `cityorders:<id>`); returns an unsubscribe. */
    subscribe(channel: string): () => void {
      const s = ensure();
      const n = channels.get(channel) ?? 0;
      channels.set(channel, n + 1);
      if (n === 0 && s.connected) s.emit('subscribe', { channel });
      return () => {
        const left = (channels.get(channel) ?? 1) - 1;
        if (left > 0) return void channels.set(channel, left);
        channels.delete(channel);
        if (s.connected) s.emit('unsubscribe', { channel });
      };
    },
    /** Listen to an event name (`order.changed`, `offer.new`, `job.changed`, `store.order`…). */
    on(event: string, fn: (hint: LiveHint) => void): () => void {
      ensure();
      const set = listeners.get(event) ?? new Set();
      set.add(fn);
      listeners.set(event, set);
      return () => void set.delete(fn);
    },
    close() {
      socket?.close();
      socket = null;
      connectedOnce = false;
    },
  };
}

export type LiveClient = ReturnType<typeof createLiveClient>;
