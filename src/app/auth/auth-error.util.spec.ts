import { authErrorMessage } from './auth-error.util';

describe('authErrorMessage', () => {
  it('maps Firebase signup errors without exposing raw provider text', () => {
    expect(authErrorMessage({ code: 'auth/email-already-in-use', message: 'Firebase: internal detail' }, 'signup'))
      .toContain('already exists');
  });

  it('a suspended or removed account: the same message from Firebase (auth/user-disabled) and from the server (403 ACCOUNT_INACTIVE)', () => {
    const message = 'This account is suspended or removed. Contact your administrator.';
    expect(authErrorMessage({ code: 'auth/user-disabled' }, 'login')).toBe(message);
    expect(authErrorMessage({ status: 403, error: { code: 'ACCOUNT_INACTIVE', message: 'RAW' } }, 'login')).toBe(message);
    expect(authErrorMessage({ status: 403, error: { code: 'ACCOUNT_INACTIVE' } }, 'google')).toBe(message);
  });

  it('maps invalid credentials to a neutral login message', () => {
    expect(authErrorMessage({ code: 'auth/user-not-found' }, 'login'))
      .toBe('The email or password is incorrect.');
  });

  it('maps throttled backend responses', () => {
    expect(authErrorMessage({ status: 429 }, 'verification')).toContain('Too many attempts');
  });
});
