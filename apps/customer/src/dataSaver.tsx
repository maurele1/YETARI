import { createContext, useContext, type ReactNode } from 'react';
import { usePersistentState } from '@yetari/ui/native';
import { drafts } from './api';

/** Data saver (§2C.1, §12.1): a device-only setting; photos load only when asked. */
const Ctx = createContext<{ on: boolean; set: (v: boolean) => void }>({ on: false, set: () => undefined });

export function DataSaverProvider({ children }: { children: ReactNode }) {
  const [on, set] = usePersistentState<boolean>(drafts, 'yetari.dataSaver', false);
  return <Ctx.Provider value={{ on, set }}>{children}</Ctx.Provider>;
}

export const useDataSaver = () => useContext(Ctx);
