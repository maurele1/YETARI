import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

export interface Resource<T> {
  data: T | null;
  error: unknown;
  loading: boolean;
  reload: () => Promise<void>;
}

/**
 * Loads data, keeps the last good copy on failure (weak networks, §12) and
 * reloads when the app comes back to the foreground (resync after a pause).
 */
export function useResource<T>(load: (() => Promise<T>) | null, deps: unknown[]): Resource<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(false);
  const loadRef = useRef(load);
  loadRef.current = load;
  const seq = useRef(0);

  const reload = useCallback(async () => {
    const fn = loadRef.current;
    if (!fn) return;
    const mine = ++seq.current;
    setLoading(true);
    try {
      const d = await fn();
      if (mine === seq.current) {
        setData(d);
        setError(null);
      }
    } catch (e) {
      if (mine === seq.current) setError(e);
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
    const sub = AppState.addEventListener('change', (s) => s === 'active' && void reload());
    return () => sub.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return { data, error, loading, reload };
}

/** Small persistent store (AsyncStorage on phones) used for drafts (§12). */
export interface DraftStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

/**
 * State that survives an app restart or a crash (cart, parcel form, address
 * being typed): restored on open, saved on every change.
 */
export function usePersistentState<T>(storage: DraftStorage, key: string, initial: T): [T, (v: T | ((p: T) => T)) => void, boolean] {
  const [value, setValue] = useState<T>(initial);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let alive = true;
    storage
      .getItem(key)
      .then((raw) => {
        if (alive && raw) setValue(JSON.parse(raw) as T);
      })
      .catch(() => undefined)
      .finally(() => alive && setReady(true));
    return () => {
      alive = false;
    };
  }, [storage, key]);
  const set = useCallback(
    (v: T | ((p: T) => T)) => {
      setValue((prev) => {
        const next = typeof v === 'function' ? (v as (p: T) => T)(prev) : v;
        void (next === null ? storage.removeItem(key) : storage.setItem(key, JSON.stringify(next))).catch(() => undefined);
        return next;
      });
    },
    [storage, key],
  );
  return [value, set, ready];
}

/** Seconds left until `iso` (0 when past), ticking every second. */
export function useSecondsLeft(iso: string | null | undefined): number {
  const calc = () => (iso ? Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 1000)) : 0);
  const [left, setLeft] = useState(calc);
  useEffect(() => {
    setLeft(calc());
    if (!iso) return;
    const id = setInterval(() => setLeft(calc()), 1000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [iso]);
  return left;
}
