import { CommonModule } from '@angular/common';
import { Component, OnInit, inject } from '@angular/core';
import { FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AuthService } from '../../../auth/auth.service';
import { PostAuthNavigationService } from '../../../auth/post-auth-navigation.service';
import { AlertService } from '../../../services/alert.service';
import { DeviceService } from '../../../services/device.service';
import { TeacherCodePreload } from '../../../services/teacher-code-preload.service';
import { ACCOUNT_BLOCKED_MESSAGE, ACCOUNT_DELETED_MESSAGE, DELETED_ACCOUNT_EMAIL_MESSAGE, ROLE_CHANGED_MESSAGE, AuthErrorContext, authErrorMessage,
  isAccountBlockedError, SESSION_EXPIRED_MESSAGE, ACCOUNT_CHANGED_MESSAGE } from '../../../auth/auth-error.util';
import { isQrJoinUrl, safeInternalReturnUrl } from '../../../auth/safe-return-url';

@Component({ selector: 'app-login-pages', imports: [CommonModule, ReactiveFormsModule, RouterLink],
  templateUrl: './login-pages.html', styleUrl: './login-pages.css' })
export class LoginPages implements OnInit {
  loginForm: FormGroup;
  showPassword = false;
  device = inject(DeviceService);
  private readonly teacherCode = inject(TeacherCodePreload);
  isLoading = false;
  activeOperation: 'login' | 'signup' | 'google' | null = null;
  showForgotPassword = false;
  forgotEmail = '';
  forgotPasswordLoading = false;
  forgotPasswordMessage = '';
  forgotPasswordError = '';

  constructor(private fb: FormBuilder, private alert: AlertService, private route: ActivatedRoute,
    private router: Router,
    private auth: AuthService, private postAuth: PostAuthNavigationService) {
    this.loginForm = this.fb.group({
      email: ['', [Validators.required, Validators.email]],
      password: ['', Validators.required],
      remember: [false],
    });
  }

  /** Shown above the sign-in form after a suspended or removed account was signed out. */
  accountBlocked = false;
  readonly accountBlockedMessage = ACCOUNT_BLOCKED_MESSAGE;
  /** Shown after the person deleted their own account (?account=deleted). */
  accountDeleted = false;
  readonly accountDeletedMessage = ACCOUNT_DELETED_MESSAGE;
  /** Shown after the person changed their own role (?account=role-changed). */
  roleChanged = false;
  /** Why the session ended (?session=expired|changed, set by SessionEnd); null on a normal visit. */
  sessionMessage: string | null = null;
  readonly roleChangedMessage = ROLE_CHANGED_MESSAGE;

  async ngOnInit(): Promise<void> {
    // Signed out because an admin suspended or removed the account (auth-error.interceptor.ts): said on the page itself, so a late error
    // alert from the page the person was on cannot hide it.
    this.accountBlocked = this.route.snapshot.queryParamMap.get('account') === 'blocked';
    this.accountDeleted = this.route.snapshot.queryParamMap.get('account') === 'deleted';
    this.roleChanged = this.route.snapshot.queryParamMap.get('account') === 'role-changed';
    const session = this.route.snapshot.queryParamMap.get('session');
    this.sessionMessage = session === 'expired' ? SESSION_EXPIRED_MESSAGE : session === 'changed' ? ACCOUNT_CHANGED_MESSAGE : null;
    try {
      const qrReturn = this.returnUrl();
      if (isQrJoinUrl(qrReturn)) {
        const session = await this.auth.ensureQrBackendSession();
        if (session.state === 'ready') {
          await this.postAuth.navigate({ role: session.role }, qrReturn);
          return;
        }
        if (session.state === 'verification') {
          await this.router.navigate(['/verify-email'], { queryParams: { returnUrl: qrReturn }, replaceUrl: true });
          return;
        }
        const response = await this.auth.completeGoogleRedirectIfPresent();
        if (response) await this.finishAuthentication(response);
        return;
      }
      if (this.auth.getBackendJwt()) {
        await this.postAuth.navigate({ role: this.auth.getBackendRole() }, this.returnUrl());
        return;
      }
      this.teacherCode.start();
      const response = await this.auth.completeGoogleRedirectIfPresent();
      if (response) await this.finishAuthentication(response);
    } catch (err: any) {
      this.handleLoginError(err, 'Google sign-in failed', 'google');
    }
  }

  togglePassword(): void { this.showPassword = !this.showPassword; }

  openForgotPassword(): void {
    this.forgotEmail = String(this.loginForm.value.email || '').trim();
    this.forgotPasswordMessage = '';
    this.forgotPasswordError = '';
    this.showForgotPassword = true;
  }

  closeForgotPassword(): void {
    if (!this.forgotPasswordLoading) this.showForgotPassword = false;
  }

  updateForgotEmail(event: Event): void {
    this.forgotEmail = (event.target as HTMLInputElement).value;
  }

  async submitForgotPassword(): Promise<void> {
    if (this.forgotPasswordLoading) return;
    const email = this.forgotEmail.trim().toLowerCase();
    this.forgotPasswordMessage = '';
    this.forgotPasswordError = '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      this.forgotPasswordError = 'Please enter a valid email address.';
      return;
    }
    this.forgotPasswordLoading = true;
    try {
      await this.auth.requestPasswordReset(email);
      this.forgotPasswordMessage = 'If an account supports password sign-in, reset instructions have been sent. Please check your inbox and Spam/Junk folder.';
    } catch (err: any) {
      const code = String(err?.code || err?.error?.code || '');
      if (code === 'auth/invalid-email') this.forgotPasswordError = authErrorMessage(err, 'forgot-password');
      else if (code === 'auth/too-many-requests' || code === 'auth/network-request-failed' || err?.status === 429 || err?.status === 0) {
        this.forgotPasswordError = authErrorMessage(err, 'forgot-password');
      } else this.forgotPasswordMessage = 'If an account supports password sign-in, reset instructions have been sent. Please check your inbox and Spam/Junk folder.';
    } finally {
      this.forgotPasswordLoading = false;
    }
  }

  async onSubmit(): Promise<void> {
    if (this.isLoading || this.loginForm.invalid) return;
    this.isLoading = true;
    this.activeOperation = 'login';
    try {
      const response = await this.auth.loginWithEmail(this.loginForm.value.email, this.loginForm.value.password);
      await this.finishAuthentication(response);
    } catch (err: any) {
      this.handleLoginError(err, 'Login failed', 'login');
    } finally { this.isLoading = false; this.activeOperation = null; }
  }

  async onSignup(): Promise<void> {
    if (this.isLoading || this.loginForm.invalid) return;
    this.isLoading = true;
    this.activeOperation = 'signup';
    try {
      const returnUrl = this.returnUrl();
      const response = isQrJoinUrl(returnUrl)
        ? await this.auth.signupWithEmail(this.loginForm.value.email, this.loginForm.value.password, returnUrl)
        : await this.auth.signupWithEmail(this.loginForm.value.email, this.loginForm.value.password);
      await this.finishAuthentication(response);
    } catch (err: any) {
      // The email of a removed account: say so (only removed accounts; active and suspended keep "An account already exists").
      if (String(err?.code || '') === 'auth/email-already-in-use' && await this.auth.isRemovedAccountEmail(this.loginForm.value.email)) {
        this.alert.showError('Signup failed', DELETED_ACCOUNT_EMAIL_MESSAGE);
        return;
      }
      this.handleLoginError(err, 'Signup failed', 'signup');
    } finally { this.isLoading = false; this.activeOperation = null; }
  }

  async onGoogleLogin(): Promise<void> {
    if (this.isLoading) return;
    this.isLoading = true;
    this.activeOperation = 'google';
    try {
      const response = await this.auth.loginWithGoogle();
      await this.finishAuthentication(response);
    } catch (err: any) {
      const raw = String(err?.message || err?.code || err || '').toLowerCase();
      if (raw.includes('cross-origin-opener-policy') || raw.includes('window.close')) {
        try { await this.auth.startGoogleRedirect(); return; }
        catch (redirectError: any) { this.handleLoginError(redirectError, 'Google sign-in failed', 'google'); return; }
      }
      this.handleLoginError(err, 'Google sign-in failed', 'google');
    } finally { this.isLoading = false; this.activeOperation = null; }
  }

  private finishAuthentication(response: { verificationRequired?: boolean; deliveryWarning?: boolean; user?: { role?: unknown } }): Promise<boolean> {
    if (response?.verificationRequired) {
      return this.router.navigate(['/verify-email'], {
        replaceUrl: true,
        ...(isQrJoinUrl(this.returnUrl()) ? { queryParams: { returnUrl: this.returnUrl() } } : {}),
        state: { verificationDeliveryWarning: response.deliveryWarning === true }
      });
    }
    return this.postAuth.navigate(response?.user, this.returnUrl());
  }

  private returnUrl(): string | null {
    return safeInternalReturnUrl(this.route.snapshot.queryParamMap.get('redirect'))
      || safeInternalReturnUrl(this.route.snapshot.queryParamMap.get('returnUrl'));
  }

  private handleLoginError(err: any, title: string, context: AuthErrorContext): void {
    // A suspended or removed account is not a Google problem: the title says so.
    const shown = context === 'google' && isAccountBlockedError(err) ? 'Sign-in failed' : title;
    this.alert.showError(shown, authErrorMessage(err, context));
  }
}
