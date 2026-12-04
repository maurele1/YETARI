import { badRequest } from '../common/errors';

export interface CountryPhoneRules {
  code: string;
  callingCode: string;
  phoneNumberPattern: string;
}

/**
 * Phone number is identity (§2): returns E.164 for the country, validated with
 * the country's national number pattern (Cameroon: 9 digits starting 2 or 6).
 */
export function normalisePhone(input: string, country: CountryPhoneRules): string {
  const compact = input.replace(/[\s().-]/g, '');
  const calling = country.callingCode.replace('+', '');
  let national: string;
  if (compact.startsWith('+')) {
    if (!compact.startsWith(`+${calling}`)) throw badRequest('PHONE_INVALID');
    national = compact.slice(calling.length + 1);
  } else if (compact.startsWith(`00${calling}`)) {
    national = compact.slice(calling.length + '00'.length);
  } else {
    national = compact;
  }
  if (!/^\d+$/.test(national) || !new RegExp(country.phoneNumberPattern).test(national)) throw badRequest('PHONE_INVALID');
  return `+${calling}${national}`;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const EMAIL_MAX = 254; // not-a-rule: RFC 5321 limit

export function normaliseEmail(input: string): string {
  const email = input.trim().toLowerCase();
  if (email.length > EMAIL_MAX || !EMAIL.test(email)) throw badRequest('EMAIL_INVALID');
  return email;
}
