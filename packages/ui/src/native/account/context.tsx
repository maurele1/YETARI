import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { AuthClient, KeyValueStore } from '@yetari/api-client';
import { createTranslator, isLocale, resolveLocale, supportedLocales, type Translate } from '@yetari/i18n';

const LANGUAGE_KEY = 'yetari.language';

export interface AccountContextValue {
  /** null until the stored language has been read. */
  ready: boolean;
  locale: string;
  /** false on the very first launch, until the person picks a language (§12.8). */
  languageChosen: boolean;
  t: Translate;
  /** Applies at once, remembers it on this device and, when signed in, on the server. */
  setLanguage: (code: string) => Promise<void>;
  signedIn: boolean;
  setSignedIn: (v: boolean) => void;
  auth: AuthClient;
  country: string;
}

const Ctx = createContext<AccountContextValue | null>(null);

/**
 * Language and session for a mobile app: the chosen language is kept on the
 * device and saved on the server (`preferredLanguage`), so SMS and
 * notifications use it too; the server value wins after sign-in.
 */
export function AccountProvider({
  auth,
  store,
  deviceLocales,
  country,
  children,
}: {
  auth: AuthClient;
  store: KeyValueStore;
  deviceLocales: readonly string[];
  country: string;
  children: ReactNode;
}) {
  const [ready, setReady] = useState(false);
  const [locale, setLocale] = useState(() => resolveLocale(deviceLocales));
  const [languageChosen, setLanguageChosen] = useState(false);
  const [signedIn, setSignedIn] = useState(false);

  useEffect(() => {
    void (async () => {
      const saved = await store.get(LANGUAGE_KEY).catch(() => null);
      if (saved && isLocale(saved)) {
        setLocale(saved);
        setLanguageChosen(true);
      }
      const isIn = await auth.isSignedIn().catch(() => false);
      setSignedIn(isIn);
      setReady(true);
      if (isIn) {
        // The account's language (chosen on another device or in the admin) wins.
        const me = await auth.me().catch(() => null);
        if (me && isLocale(me.user.preferredLanguage) && me.user.preferredLanguage !== saved) {
          setLocale(me.user.preferredLanguage);
          setLanguageChosen(true);
          await store.set(LANGUAGE_KEY, me.user.preferredLanguage).catch(() => undefined);
        }
      }
    })();
  }, [auth, store]);

  const setLanguage = useCallback(
    async (code: string) => {
      if (!supportedLocales.includes(code)) return;
      setLocale(code);
      setLanguageChosen(true);
      await store.set(LANGUAGE_KEY, code).catch(() => undefined);
      if (signedIn) await auth.updateMe({ preferredLanguage: code }).catch(() => undefined);
    },
    [auth, signedIn, store],
  );

  const value = useMemo<AccountContextValue>(
    () => ({ ready, locale, languageChosen, t: createTranslator(locale), setLanguage, signedIn, setSignedIn, auth, country }),
    [ready, locale, languageChosen, setLanguage, signedIn, auth, country],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAccount(): AccountContextValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAccount must be used inside AccountProvider');
  return v;
}

/** Message for an API error code (`errors.<code>`), never a raw code. */
export function errorText(t: Translate, e: unknown): string {
  const code = (e as { code?: string })?.code;
  if (code === 'network') return t('errors.network');
  const key = `errors.${code ?? 'generic'}`;
  const text = t(key as Parameters<Translate>[0]);
  return text || t('errors.generic');
}
