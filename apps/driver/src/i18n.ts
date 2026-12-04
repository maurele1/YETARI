import { getLocales } from 'expo-localization';

/** Device languages, used until the person chooses one at first launch (§12.8). */
export const deviceLocales = getLocales().map((l) => l.languageTag);
