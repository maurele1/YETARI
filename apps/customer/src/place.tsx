import { createContext, useContext, type ReactNode } from 'react';
import { usePersistentState } from '@yetari/ui/native';
import { drafts } from './api';

/** Where the customer is ordering to: the city decides which stores show (§1A). */
export interface Place {
  cityId: string;
  zoneName: string | null;
  addressId: string | null;
  label: string;
}

const PlaceContext = createContext<{ place: Place | null; setPlace: (p: Place | null) => void; ready: boolean }>({ place: null, setPlace: () => undefined, ready: false });

export function PlaceProvider({ children }: { children: ReactNode }) {
  const [place, setPlace, ready] = usePersistentState<Place | null>(drafts, 'yetari.place', null);
  return <PlaceContext.Provider value={{ place, setPlace, ready }}>{children}</PlaceContext.Provider>;
}

export const usePlace = () => useContext(PlaceContext);
