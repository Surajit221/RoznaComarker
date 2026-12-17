import { DOCUMENT } from '@angular/common';
import { EnvironmentInjector, Injectable, inject, runInInjectionContext } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom, from, timeout } from 'rxjs';
import { Auth, GoogleAuthProvider, signInWithEmailAndPassword, createUserWithEmailAndPassword, signInWithPopup, signInWithRedirect, getRedirectResult, signOut, sendEmailVerification, sendPasswordResetEmail } from '@angular/fire/auth';

import { environment } from '../../environments/environment';
import { clearPrivateAuthStorage, decodeBackendJwt, isBackendJwtUsable, readUsableBackendJwt } from './backend-token.util';
import { removeStorage, writeStorage } from './safe-browser-storage';
import { AccountScope } from '../core/account-scope/account-scope';
import { qrDiagnostic } from './qr-join-context';
import { authContinuationUrl } from './safe-return-url';

export type QrSession = { state: 'anonymous' } | { state: 'verification' }
  | { state: 'ready'; uid: string; role: string | null };

type BackendLoginResponse = {
  success: boolean;
  token: string;
  user?: {
    id: string;
    email: string;
    role: string | null;
  };
};

export type VerificationRequired = {
  verificationRequired: true;
  email: string;
  deliveryWarning?: boolean;
};

type BackendResponse<T> = {
  success: boolean;
  data: T;
  message?: string;
};

export type BackendMe = {
  id: string;
  email: string;
  displayName?: string;
  photoURL?: string;
  institution?: string;
  bio?: string;
  classroomDefaults?: {
    gradingScale?: 'score_0_100' | 'grade_a_f' | 'pass_fail' | string;
    lateSubmissionPenaltyPercent?: number;
    autoPublishGrades?: boolean;
  };
  role: string | null;
};

export type BackendUser = {
  _id: string;
  email: string;
  displayName?: string;
  photoURL?: string;
  institution?: string;
  bio?: string;
  role?: string;
};

@Injectable({ providedIn: 'root' })
export class AuthService {
  qrAuthState: 'RESOLVING' | 'AUTHENTICATED' | 'ANONYMOUS' | 'RECOVERY_FAILED' = 'RESOLVING';
  hasFirebaseIdentity(): boolean { return !!this.auth.currentUser; }
  private readonly backendJwtKey = 'backend_jwt';
  private readonly injector = inject(EnvironmentInjector);
  private qrSession: Promise<QrSession> | null = null;
  private qrReadyUid: string | null = null;

  private readonly scope = inject(AccountScope);

  constructor(private auth: Auth, private http: HttpClient) {
    // Another tab signed in, out or as someone else (the event never fires in the tab that wrote): drop this tab's state of the
    // previous account at once, and let the notice offer a reload. The same account's refreshed token changes nothing.
    inject(DOCUMENT).defaultView?.addEventListener('storage', (event: StorageEvent) => {
      if (event.key !== this.backendJwtKey && event.key !== null) return;
      const exp = event.key ? decodeBackendJwt(event.oldValue)?.exp : undefined;
      this.syncAccount({ fromOtherTab: true, expired: !event.newValue && typeof exp === 'number' && !isBackendJwtUsable(event.oldValue) });
    });
  }

  ensureQrBackendSession(forceRefresh = false): Promise<QrSession> {
    if (this.qrSession) return this.qrSession;
    this.qrAuthState = 'RESOLVING';
    const started = Date.now();
    this.qrSession = this.restoreQrSession(forceRefresh).then(session => {
      this.qrAuthState = session.state === 'anonymous' ? 'ANONYMOUS' : 'AUTHENTICATED';
      qrDiagnostic('qr_auth_resolved', { state: this.qrAuthState, durationMs: Date.now() - started });
      return session;
    }).catch((error: unknown) => {
      this.qrAuthState = 'RECOVERY_FAILED';
      qrDiagnostic('qr_auth_recovery_failed', { durationMs: Date.now() - started });
      throw error;
    }).finally(() => { this.qrSession = null; });
    return this.qrSession;
  }

  isQrSessionCurrent(uid: string): boolean {
    return this.auth.currentUser?.uid === uid && this.auth.currentUser.emailVerified;
  }

  private async restoreQrSession(forceRefresh: boolean): Promise<QrSession> {
    qrDiagnostic('qr_auth_wait_started');
    await firstValueFrom(from(this.auth.authStateReady()).pipe(timeout(30_000)));
    const user = this.auth.currentUser;
    if (!user) { this.qrReadyUid = null; this.clearSession(); return { state: 'anonymous' }; }
    qrDiagnostic('qr_auth_restored');
    if (!user.emailVerified) {
      this.clearSession(); this.qrReadyUid = null;
      return { state: 'verification' };
    }
    if (forceRefresh || this.qrReadyUid !== user.uid || !this.getBackendJwt()) {
      const token = await firstValueFrom(from(user.getIdToken(forceRefresh)).pipe(timeout(30_000)));
      const response = await this.exchangeWithBackend(token, true);
      if (this.auth.currentUser?.uid !== user.uid) throw new Error('QR authentication changed');
      if (!response?.success || !isBackendJwtUsable(response.token)) {
        this.clearSession();
        throw new Error('QR backend authentication unavailable');
      }
      this.persistBackendSession(response);
      if (!this.getBackendJwt()) throw new Error('QR backend authentication unavailable');
      this.qrReadyUid = user.uid;
    }
    qrDiagnostic('qr_backend_auth_ready');
    return { state: 'ready', uid: user.uid, role: this.getBackendRole() };
  }

  private getApiBaseUrl(): string {
    return environment.apiUrl;
  }

  private logHttpError(context: string, err: unknown) {
    if (err instanceof HttpErrorResponse) {
      console.error(`[${context}] HTTP error`, {
        url: err.url,
        status: err.status,
        statusText: err.statusText,
        message: err.message,
        error: err.error
      });
      return;
    }

    console.error(`[${context}] Unknown error`, err);
  }

  async loginWithEmail(email: string, password: string) {
    const cred = await signInWithEmailAndPassword(this.auth, email, password);
    await cred.user.reload();
    if (!cred.user.emailVerified) {
      this.clearSession();
      return { verificationRequired: true, email: cred.user.email || email } as VerificationRequired;
    }
    const token = await cred.user.getIdToken(true);
    if (!token) {
      throw new Error('Failed to get Firebase ID token');
    }
    const resp = await this.exchangeWithBackend(token);
    this.persistBackendSession(resp);
    return resp;
  }

  async signupWithEmail(email: string, password: string, qrReturnUrl?: string | null) {
    const cred = await createUserWithEmailAndPassword(this.auth, email, password);
    this.clearSession();
    let deliveryWarning = false;
    try {
      await sendEmailVerification(cred.user, this.actionCodeSettings('/verify-email', qrReturnUrl));
    } catch (error) {
      deliveryWarning = true;
      console.error('[signupWithEmail] Account created but verification delivery failed', error);
    }
    return { verificationRequired: true, email: cred.user.email || email, deliveryWarning } as VerificationRequired;
  }

  /** Whether an email Firebase already has (sign-up said auth/email-already-in-use) belongs to a removed account. Never throws: any
   *  failure answers false, so the page keeps its usual "An account already exists" message. */
  async isRemovedAccountEmail(email: string): Promise<boolean> {
    try {
      const resp = await firstValueFrom(this.http.post<{ success?: boolean; data?: { removedAccount?: unknown } }>(
        `${this.getApiBaseUrl()}/auth/signup-email-status`, { email }).pipe(timeout(10_000)));
      return resp?.data?.removedAccount === true;
    } catch {
      return false;
    }
  }

  async requestPasswordReset(email: string): Promise<void> {
    await sendPasswordResetEmail(this.auth, email.trim().toLowerCase(), this.actionCodeSettings('/login'));
  }

  async resendVerificationEmail(qrReturnUrl?: string | null): Promise<string> {
    await this.auth.authStateReady();
    const user = this.auth.currentUser;
    if (!user) throw Object.assign(new Error('Authentication is required'), { code: 'auth/no-current-user' });
    await user.reload();
    if (!user.emailVerified) await sendEmailVerification(user, this.actionCodeSettings('/verify-email', qrReturnUrl));
    return user.email || '';
  }

  async completeEmailVerification(): Promise<BackendLoginResponse | null> {
    await this.auth.authStateReady();
    const user = this.auth.currentUser;
    if (!user) throw Object.assign(new Error('Authentication is required'), { code: 'auth/no-current-user' });
    await user.reload();
    if (!user.emailVerified) return null;
    const token = await user.getIdToken(true);
    const response = await this.exchangeWithBackend(token);
    this.persistBackendSession(response);
    return response;
  }

  async pendingVerificationEmail(): Promise<string | null> {
    await this.auth.authStateReady();
    return this.auth.currentUser?.email || null;
  }

  async loginWithGoogle() {
    const provider = new GoogleAuthProvider();
    const cred = await runInInjectionContext(this.injector, () => signInWithPopup(this.auth, provider));
    const token = await cred.user.getIdToken(true);
    if (!token) {
      throw new Error('Failed to get Firebase ID token');
    }
    const resp = await this.exchangeWithBackend(token);
    this.persistBackendSession(resp);
    return resp;
  }

  async startGoogleRedirect() {
    const provider = new GoogleAuthProvider();
    await runInInjectionContext(this.injector, () => signInWithRedirect(this.auth, provider));
  }

  async completeGoogleRedirectIfPresent() {
    const result = await runInInjectionContext(this.injector, () => getRedirectResult(this.auth));
    if (!result?.user) return null;

    const token = await result.user.getIdToken(true);
    if (!token) {
      throw new Error('Failed to get Firebase ID token');
    }
    const resp = await this.exchangeWithBackend(token);
    this.persistBackendSession(resp);
    return resp;
  }

  async setMyRole(role: 'teacher' | 'student') {
    const apiBaseUrl = this.getApiBaseUrl();
    const resp = await firstValueFrom(
      this.http.patch<BackendLoginResponse>(
        `${apiBaseUrl}/users/me/role`,
        { role },
        {
          headers: {
            Authorization: `Bearer ${this.getBackendJwt() || ''}`
          }
        }
      )
    );

    this.persistBackendSession(resp);
    return resp;
  }

  async logout() {
    this.endSession();
    try {
      await runInInjectionContext(this.injector, () => signOut(this.auth));
    } finally {
      this.endSession();
    }
  }

  getBackendJwt(): string | null {
    return readUsableBackendJwt();
  }

  private buildBackendAuthHeaders(): { Authorization: string } | undefined {
    const token = this.getBackendJwt();
    if (!token) return undefined;
    return {
      Authorization: `Bearer ${token}`
    };
  }

  getBackendRole(): string | null {
    const token = this.getBackendJwt();
    if (!token) return null;
    const payload = decodeBackendJwt(token);
    const role = payload && payload.role;
    return typeof role === 'string' ? role : null;
  }

  async getMeProfile(): Promise<BackendMe> {
    const apiBaseUrl = this.getApiBaseUrl();
    try {
      const resp = await firstValueFrom(
        this.http.get<BackendResponse<BackendMe>>(`${apiBaseUrl}/users/me`, {
          headers: this.buildBackendAuthHeaders()
        })
      );
      return resp.data;
    } catch (err: unknown) {
      this.logHttpError('getMeProfile', err);
      throw err;
    }
  }

  async updateMeProfile(payload: {
    displayName?: string;
    institution?: string;
    bio?: string;
    classroomDefaults?: BackendMe['classroomDefaults'];
  }): Promise<BackendMe> {
    const apiBaseUrl = this.getApiBaseUrl();
    try {
      const resp = await firstValueFrom(
        this.http.patch<BackendResponse<BackendMe>>(`${apiBaseUrl}/users/me`, payload, {
          headers: this.buildBackendAuthHeaders()
        })
      );
      return resp.data;
    } catch (err: unknown) {
      this.logHttpError('updateMeProfile', err);
      throw err;
    }
  }

  async uploadMyAvatar(file: File): Promise<{ photoURL: string }> {
    const apiBaseUrl = this.getApiBaseUrl();
    const formData = new FormData();
    formData.append('file', file);

    try {
      const resp = await firstValueFrom(
        this.http.post<BackendResponse<{ photoURL: string }>>(`${apiBaseUrl}/users/me/avatar`, formData, {
          headers: this.buildBackendAuthHeaders()
        })
      );
      return resp.data;
    } catch (err: unknown) {
      this.logHttpError('uploadMyAvatar', err);
      throw err;
    }
  }

  async getUserById(userId: string): Promise<BackendUser> {
    const apiBaseUrl = this.getApiBaseUrl();
    try {
      const resp = await firstValueFrom(
        this.http.get<BackendResponse<BackendUser>>(`${apiBaseUrl}/users/${encodeURIComponent(userId)}`, {
          headers: this.buildBackendAuthHeaders()
        })
      );
      return resp.data;
    } catch (err: unknown) {
      this.logHttpError('getUserById', err);
      throw err;
    }
  }

  private persistBackendSession(resp: BackendLoginResponse | null | undefined) {
    if (resp?.token) {
      writeStorage(this.backendJwtKey, resp.token);
      this.qrReadyUid = this.auth.currentUser?.uid ?? null;
      this.syncAccount();
    }
  }

  /** The session is gone (signed out in Firebase, not verified, sign-up started, exchange failed): forget it and its account's state. */
  private clearSession(): void {
    clearPrivateAuthStorage();
    this.syncAccount();
  }

  /** Sign-out: the session, where the previous account was going, and its account's state. */
  private endSession(): void {
    clearPrivateAuthStorage();
    removeStorage('post_login_redirect');
    this.syncAccount();
  }

  /** The one place the per-account reset runs from (AccountScope.sync). */
  private syncAccount(options?: { fromOtherTab?: boolean; expired?: boolean }): void {
    this.scope.sync(options);
  }

  private actionCodeSettings(path: '/verify-email' | '/login', qrReturnUrl?: string | null) {
    return { url: authContinuationUrl(environment.FRONTEND_URL, path, qrReturnUrl), handleCodeInApp: false };
  }

  private async exchangeWithBackend(firebaseToken: string, qrOwned = false): Promise<BackendLoginResponse> {
    const apiBaseUrl = this.getApiBaseUrl();
    try {
      const request = this.http.post<BackendLoginResponse>(
          `${apiBaseUrl}/auth/login`,
          {},
          {
            headers: {
              Authorization: `Bearer ${firebaseToken}`
            }
          }
        );
      const resp = await firstValueFrom(qrOwned ? request.pipe(timeout(30_000)) : request);
      return resp;
    } catch (err: unknown) {
      if (!qrOwned) this.logHttpError('exchangeWithBackend', err);
      throw err;
    }
  }
}
