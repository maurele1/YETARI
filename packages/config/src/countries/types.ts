export type TaxLine = 'ITEMS' | 'DELIVERY_FEE' | 'SERVICE_FEE' | 'COMMISSION' | 'SUBSCRIPTION';

export interface CitySeed {
  slug: string;
  nameFr: string;
  nameEn: string;
  enabled: boolean;
  centre: { lat: number; lng: number };
  timeZone?: string;
}

export interface TaxSeed {
  code: string;
  rateBps: number;
  appliesTo: TaxLine[];
  pricesIncludeTax: boolean;
  confirmed: boolean;
  note: string;
}

/** Country configuration seed (§3). Stored in the database; editable by platform admins only. */
export interface CountrySeed {
  code: string;
  nameFr: string;
  nameEn: string;
  currency: 'XAF' | 'XOF';
  currencyDecimals: number;
  callingCode: string;
  phoneNumberPattern: string;
  timeZone: string;
  defaultLanguage: 'fr' | 'en';
  languages: Array<'fr' | 'en'>;
  paymentMethods: string[];
  enabled: boolean;
  cities: CitySeed[];
  taxes: TaxSeed[];
}
