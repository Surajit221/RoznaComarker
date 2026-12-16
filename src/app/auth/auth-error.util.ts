export type AuthErrorContext = 'signup' | 'login' | 'verification' | 'forgot-password' | 'google';

/** An admin suspended or removed the account: Firebase says auth/user-disabled, the server ACCOUNT_INACTIVE (the same words). */
export const ACCOUNT_BLOCKED_MESSAGE = 'This account is suspended or removed. Contact your administrator.';
/** Shown on the login page after the person deleted their own account (delete-account component). */
export const ACCOUNT_DELETED_MESSAGE = 'Your account has been deleted and you have been signed out. If this was a mistake, contact your administrator to restore it.';

/** Shown on the login page after the person changed their own role (change-role component). */
export const ROLE_CHANGED_MESSAGE = 'Your role has been changed and you have been signed out. Sign in again to continue with your new role.';

/** The session ran out or is no longer valid (login page ?session=expired, and the notice when typed input is kept). */
export const SESSION_EXPIRED_MESSAGE = 'Your session has expired. Please sign in again.';
/** The server refused a token still in its time: an admin changed the role or ended the sessions (?session=changed). */
export const ACCOUNT_CHANGED_MESSAGE = 'Your account was changed. Please sign in again.';

/** Sign-up with the email of a removed account (deleted by its owner or removed by an admin): POST /auth/signup-email-status said so. */
export const DELETED_ACCOUNT_EMAIL_MESSAGE = 'This email belongs to a deleted account. Contact your administrator to restore it.';

/** The account is suspended or removed: Firebase disabled it (auth/user-disabled) or the server refused it (ACCOUNT_INACTIVE). */
export function isAccountBlockedError(error: unknown): boolean {
  const e = error as { code?: unknown; error?: { code?: unknown } } | null;
  const code = String(e?.code || e?.error?.code || '');
  return code === 'auth/user-disabled' || code === 'ACCOUNT_INACTIVE';
}

const messages: Record<string, string> = {
  'auth/email-already-in-use': 'An account already exists for this email. Try logging in instead.',
  'auth/weak-password': 'Choose a stronger password with at least 6 characters.',
  'auth/invalid-email': 'Please enter a valid email address.',
  'auth/invalid-credential': 'The email or password is incorrect.',
  'auth/user-not-found': 'The email or password is incorrect.',
  'auth/wrong-password': 'The email or password is incorrect.',
  'auth/user-disabled': ACCOUNT_BLOCKED_MESSAGE,
  ACCOUNT_INACTIVE: ACCOUNT_BLOCKED_MESSAGE,
  'auth/too-many-requests': 'Too many attempts. Please wait a while and try again.',
  'auth/network-request-failed': 'We could not reach the server. Check your connection and try again.',
  'auth/popup-closed-by-user': 'Google sign-in was cancelled.',
  'auth/cancelled-popup-request': 'Google sign-in was cancelled.',
  'auth/popup-blocked': 'Your browser blocked the Google sign-in window. Allow pop-ups and try again.',
  'auth/no-current-user': 'Your sign-in session has expired. Please log in again.'
};

export function authErrorMessage(error: any, context: AuthErrorContext): string {
  const code = String(error?.code || error?.error?.code || error?.error?.error?.code || '');
  if (messages[code]) return messages[code];

  const status = Number(error?.status || 0);
  if (status === 429) return messages['auth/too-many-requests'];
  if (status === 0) return messages['auth/network-request-failed'];
  if (status === 401 && context === 'login') return messages['auth/invalid-credential'];

  if (context === 'verification') return "We couldn't resend the verification email. Please try again shortly.";
  if (context === 'forgot-password') return 'We could not send reset instructions right now. Please try again.';
  if (context === 'google') return 'Google sign-in could not be completed. Please try again.';
  if (context === 'signup') return 'We could not create your account. Please try again.';
  return 'We could not log you in. Please try again.';
}
