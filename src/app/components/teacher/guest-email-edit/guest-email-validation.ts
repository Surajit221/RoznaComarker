const FORMAT = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;

/** As the server stores it. */
export const normalizeGuestEmail = (value: string): string => value.trim().toLowerCase();

/** The guest form's rules (the backend's guestAccess.identity). The server checks again. */
export function isValidGuestEmail(value: string): boolean {
  const email = normalizeGuestEmail(value), local = email.split('@')[0];
  return email.length <= 254 && local.length <= 64 && !local.startsWith('.') && !local.endsWith('.') && !local.includes('..') && FORMAT.test(email);
}
