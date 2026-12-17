import { CountryCode, parsePhoneNumberFromString } from 'libphonenumber-js';

export interface NormalizedPhoneResult {
  valid: boolean;
  e164: string | null;
  waId: string | null; // Digits without leading '+' as expected by Meta WhatsApp Cloud API
  reason?: string;
}

export function normalizeGuestPhone(
  rawPhone: string | null | undefined,
  defaultCountry: string = 'IN',
  propertyPhone?: string | null,
): NormalizedPhoneResult {
  if (!rawPhone || !rawPhone.trim()) {
    return { valid: false, e164: null, waId: null, reason: 'Guest mobile number is missing' };
  }

  const trimmed = rawPhone.trim();
  const country = (defaultCountry || 'IN').toUpperCase() as CountryCode;
  const parsed = trimmed.startsWith('+')
    ? parsePhoneNumberFromString(trimmed)
    : parsePhoneNumberFromString(trimmed, country);

  if (!parsed || !parsed.isValid()) {
    return {
      valid: false,
      e164: null,
      waId: null,
      reason: 'Guest mobile number is not a valid international phone number',
    };
  }

  const e164 = parsed.number; // e.g. +919876543210
  const waId = e164.replace(/^\+/, '');

  if (propertyPhone) {
    const parsedProp = propertyPhone.trim().startsWith('+')
      ? parsePhoneNumberFromString(propertyPhone.trim())
      : parsePhoneNumberFromString(propertyPhone.trim(), country);
    if (parsedProp && parsedProp.isValid() && parsedProp.number === e164) {
      return {
        valid: false,
        e164: null,
        waId: null,
        reason: 'Recipient phone matches the property phone number and cannot be used',
      };
    }
  }

  return { valid: true, e164, waId };
}

export function maskPhoneNumber(phone: string | null | undefined): string {
  if (!phone) return '[NONE]';
  const clean = phone.trim();
  if (clean.length <= 4) return '****';
  return `${clean.slice(0, 3)}****${clean.slice(-4)}`;
}
