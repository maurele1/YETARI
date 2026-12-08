import { createContext, useCallback, useContext, useMemo, type ReactNode } from 'react';
import { usePersistentState } from '@yetari/ui/native';
import { drafts } from './api';

export interface CartLine {
  key: string;
  productId: string;
  variantId?: string;
  modifierIds: string[];
  quantity: number;
  /** Display only; the quote gives the real price (§2A.4). */
  name: { fr: string; en: string };
  options: string;
}

export interface Cart {
  storeId: string | null;
  storeName: string;
  lines: CartLine[];
  fulfilment: 'DELIVERY' | 'PICKUP';
  missingItemDefault: 'SUBSTITUTE' | 'REMOVE' | 'CANCEL';
  /** One key per order attempt, reused on retries (§6); cleared once the order exists. */
  attemptKey: string | null;
}

const empty: Cart = { storeId: null, storeName: '', lines: [], fulfilment: 'DELIVERY', missingItemDefault: 'REMOVE', attemptKey: null };

interface CartApi {
  cart: Cart;
  ready: boolean;
  count: number;
  /** Returns false when the item is from another store (one store per order, §2A.13). */
  add: (store: { id: string; name: string }, line: Omit<CartLine, 'key'>, replace?: boolean) => boolean;
  setQuantity: (key: string, quantity: number) => void;
  update: (patch: Partial<Cart>) => void;
  clear: () => void;
}

const CartContext = createContext<CartApi | null>(null);

/** The cart is a draft kept on the phone, so it survives a restart (§12). */
export function CartProvider({ children }: { children: ReactNode }) {
  const [cart, setCart, ready] = usePersistentState<Cart>(drafts, 'yetari.cart', empty);
  const add = useCallback<CartApi['add']>(
    (store, line, replace = false) => {
      if (cart.storeId && cart.storeId !== store.id && cart.lines.length > 0 && !replace) return false;
      setCart((c) => {
        const base = c.storeId === store.id ? c : { ...empty, fulfilment: c.fulfilment, storeId: store.id, storeName: store.name };
        const key = `${line.productId}:${line.variantId ?? ''}:${[...line.modifierIds].sort().join(',')}`;
        const existing = base.lines.find((l) => l.key === key);
        const lines = existing
          ? base.lines.map((l) => (l.key === key ? { ...l, quantity: Math.min(99, l.quantity + line.quantity) } : l))
          : [...base.lines, { ...line, key }];
        return { ...base, storeId: store.id, storeName: store.name, lines, attemptKey: null };
      });
      return true;
    },
    [cart.storeId, cart.lines.length, setCart],
  );
  const value = useMemo<CartApi>(
    () => ({
      cart,
      ready,
      count: cart.lines.reduce((n, l) => n + l.quantity, 0),
      add,
      setQuantity: (key, quantity) =>
        setCart((c) => ({ ...c, attemptKey: null, lines: quantity <= 0 ? c.lines.filter((l) => l.key !== key) : c.lines.map((l) => (l.key === key ? { ...l, quantity: Math.min(99, quantity) } : l)) })),
      update: (patch) => setCart((c) => ({ ...c, ...patch })),
      clear: () => setCart(empty),
    }),
    [cart, ready, add, setCart],
  );
  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart(): CartApi {
  const c = useContext(CartContext);
  if (!c) throw new Error('CartProvider missing');
  return c;
}
