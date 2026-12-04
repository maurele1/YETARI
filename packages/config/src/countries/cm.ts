import type { CountrySeed } from './types';

/**
 * Cameroon (§3) — the only enabled country for the Douala pilot (§1A).
 * Cities after Douala stay disabled until the expansion gate (§15).
 */
export const CM: CountrySeed = {
  code: 'CM',
  nameFr: 'Cameroun',
  nameEn: 'Cameroon',
  currency: 'XAF',
  currencyDecimals: 0,
  callingCode: '+237',
  // 9-digit national numbers: mobiles start with 6, fixed lines with 2.
  phoneNumberPattern: '^[26]\\d{8}$',
  timeZone: 'Africa/Douala',
  defaultLanguage: 'fr',
  languages: ['fr', 'en'],
  paymentMethods: ['CASH', 'MTN_MOMO', 'ORANGE_MONEY'],
  enabled: true,
  cities: [
    { slug: 'douala', nameFr: 'Douala', nameEn: 'Douala', enabled: true, centre: { lat: 4.0511, lng: 9.7679 } },
    { slug: 'yaounde', nameFr: 'Yaoundé', nameEn: 'Yaoundé', enabled: false, centre: { lat: 3.848, lng: 11.5021 } },
    { slug: 'bafoussam', nameFr: 'Bafoussam', nameEn: 'Bafoussam', enabled: false, centre: { lat: 5.4781, lng: 10.4176 } },
  ],
  taxes: [
    {
      code: 'VAT',
      // 19.25 % = VAT + additional council tax (§16.1). PLACEHOLDER.
      rateBps: 1925,
      appliesTo: ['ITEMS', 'DELIVERY_FEE', 'SERVICE_FEE', 'COMMISSION'],
      pricesIncludeTax: true,
      confirmed: false,
      note: 'À confirmer par un expert-comptable camerounais avant le lancement : lignes concernées et prix TTC ou HT (§16.1). / To be confirmed by a Cameroonian accountant before launch: which lines it applies to and whether prices include it (§16.1).',
    },
  ],
};
