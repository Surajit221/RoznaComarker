import { ComponentFixture, TestBed } from '@angular/core/testing';

import { LoginPages } from './login-pages';
import { routedComponentProviders, signedOutUserProviders } from '../../../../testing/standalone-test-providers';
import { AuthService } from '../../../auth/auth.service';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { of } from 'rxjs';
import { AlertService } from '../../../services/alert.service';
import { HttpErrorResponse } from '@angular/common/http';
import { EXPECTED_HOME_LOGO_LINK, homeLogoLink } from '../../../../testing/home-logo-link';

describe('LoginPages', () => {
  let component: LoginPages;
  let fixture: ComponentFixture<LoginPages>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [LoginPages], providers: [...routedComponentProviders(), ...signedOutUserProviders()]
    })
    .compileComponents();

    fixture = TestBed.createComponent(LoginPages);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('no account notice on a normal visit', () => {
    expect((fixture.nativeElement as HTMLElement).querySelector('[data-account-blocked]')).toBeNull();
  });

  it('places the existing Google action before email and omits Apple', () => {
    const form = fixture.nativeElement.querySelector('form') as HTMLFormElement;
    const google = form.querySelector('.google-button') as HTMLButtonElement;
    expect(google.textContent).toContain('Continue with Google');
    expect(form.querySelector('.login-divider')?.textContent).toContain('OR');
    expect(form.querySelector('input[type="email"]')).toBeTruthy();
    expect(form.querySelector('input[type="password"]')).toBeTruthy();
    expect(form.querySelector('input[type="checkbox"]')).toBeTruthy();
    expect(form.textContent).toContain('Forgot Password?');
    expect(form.textContent).toContain('Sign Up');
    expect(form.innerHTML).not.toContain('ic_apple');
    const email = form.querySelector('input[type="email"]') as HTMLInputElement;
    expect(google.compareDocumentPosition(email) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const handler = spyOn(component, 'onGoogleLogin');
    google.click();
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('shows the Rubrilo brand and heading, and no old brand anywhere on the page', () => {
    const root = fixture.nativeElement as HTMLElement;
    // The brand is ONE image: the supplied horizontal logo (icon + name), alt "Rubrilo", at its own 512x164 ratio.
    const logo = root.querySelector('header.login-brand img') as HTMLImageElement;
    expect(logo.getAttribute('src')).toBe('logo_and_icon/logo/rubrilo-logo-horizontal-fullcolor@512w.png');
    expect(logo.alt).toBe('Rubrilo');
    expect([logo.getAttribute('width'), logo.getAttribute('height')]).toEqual(['512', '164']);
    expect(root.querySelector('.login-brand__name')).toBeNull();
    expect(root.innerHTML).not.toContain('rubrilo-symbol');
    // The header sits outside the content container, so the logo aligns with the page edge, not the container.
    expect(logo.closest('.login-container')).toBeNull();
    const title = root.querySelector('h1') as HTMLElement;
    expect(title.textContent?.replace(/\s+/g, ' ')).toContain('Supercharged Marking! Just a Few Clicks Away!');
    expect(title.querySelector('.login-title__accent')?.textContent).toBe('Marking!');
    expect(root.innerHTML).not.toMatch(/rozna/i);
    expect(root.textContent).not.toMatch(/\bRH\b/);
  });

  it('the logo in the page header links to the home page (sign in, sign up and forgot password all start on this page)', () => {
    expect(homeLogoLink((fixture.nativeElement as HTMLElement).querySelector('header.login-brand'))).withContext('login').toEqual(EXPECTED_HOME_LOGO_LINK);
  });

  it('labels every field and gives the password toggle an accessible name and state', () => {
    const root = fixture.nativeElement as HTMLElement;
    for (const id of ['email', 'password']) expect(root.querySelector(`label[for="${id}"]`)).withContext(id).toBeTruthy();
    // The original design labels the checkbox by wrapping it in its <label>.
    expect(root.querySelector('#remember')?.closest('label')?.textContent).toContain('Remember Me');
    expect((root.querySelector('#email') as HTMLInputElement).placeholder).toBe('Enter your email');
    expect((root.querySelector('#password') as HTMLInputElement).placeholder).toBe('Password');
    const toggle = root.querySelector('button[aria-controls="password"]') as HTMLButtonElement;
    expect(toggle.getAttribute('aria-label')).toBe('Show password');
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    toggle.click(); fixture.detectChanges();
    expect((root.querySelector('#password') as HTMLInputElement).type).toBe('text');
    expect(toggle.getAttribute('aria-label')).toBe('Hide password');
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
  });

  it('keeps every control wired to the existing handlers and form controls', () => {
    const root = fixture.nativeElement as HTMLElement;
    const submit = spyOn(component, 'onSubmit').and.resolveTo();
    const signup = spyOn(component, 'onSignup').and.resolveTo();
    const forgot = spyOn(component, 'openForgotPassword');
    (root.querySelector('#remember') as HTMLInputElement).click();
    expect(component.loginForm.value.remember).toBeTrue();
    const forgotButton = [...root.querySelectorAll('button')].find(b => b.textContent?.trim() === 'Forgot Password?') as HTMLButtonElement;
    forgotButton.click();
    expect(forgot).toHaveBeenCalledTimes(1);
    (root.querySelector('.login-actions .signup-action') as HTMLButtonElement).click();
    expect(signup).toHaveBeenCalledTimes(1);
    const login = root.querySelector('button[type="submit"]') as HTMLButtonElement;
    expect(login.textContent).toContain('Login');
    login.click();
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('keeps the original login card design inside the new layout', () => {
    const root = fixture.nativeElement as HTMLElement;
    const card = root.querySelector('.login-card') as HTMLElement;
    for (const cls of ['bg-white', 'rounded-[30px]', 'border-4', 'border-[#E2E2E2]', 'shadow-[0px_10px_0_#E2E2E2]', 'p-6']) expect(card.classList).withContext(cls).toContain(cls);
    expect(card.querySelectorAll('input.input-text').length).toBe(2);
    const login = card.querySelector('button[type="submit"]') as HTMLButtonElement;
    expect(login.classList).toContain('btn-primary');
    expect(login.querySelector('.bx')).toBeNull();
    expect(login.textContent?.trim()).toBe('Login');
    const forgot = [...card.querySelectorAll('button')].find(b => b.textContent?.trim() === 'Forgot Password?') as HTMLButtonElement;
    expect(forgot.className).toContain('text-[#EE4E4E]');
    expect(forgot.className).toContain('underline');
    expect(card.querySelector('.login-actions .signup-action')?.textContent?.trim()).toBe('Sign Up');
    expect(card.textContent).not.toContain("Don't have an account?");
    expect(card.querySelector('.bx-envelope, .bx-lock-alt, .bx-right-arrow-alt')).toBeNull();
  });

  it('shows the student photo with alt text and no overlay cards on top of it', () => {
    const visual = fixture.nativeElement.querySelector('.login-visual') as HTMLElement;
    expect(visual.getAttribute('aria-hidden')).toBeNull();
    const img = visual.querySelector('img') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe('img/login/student-desk.png');
    expect(img.alt).toBe('Student writing an essay with AI feedback on screen');
    expect(img.getAttribute('width')).toBe('1536');
    expect(img.getAttribute('height')).toBe('1024');
    expect(visual.querySelector('source[type="image/webp"]')?.getAttribute('srcset')).toBe('img/login/student-desk.webp');
    // The image already contains the Submitted Essay and AI Feedback cards: nothing is drawn over it.
    expect(visual.querySelectorAll('img').length).toBe(1);
    expect(visual.textContent?.trim()).toBe('');
    expect(fixture.nativeElement.innerHTML).not.toContain('student-desk.svg');
  });

  it('does not render or require a role selector', () => {
    expect(component.loginForm.contains('role')).toBeFalse();
    expect(fixture.nativeElement.querySelector('select')).toBeNull();
    expect(fixture.nativeElement.textContent).not.toContain('Select Your Role');
  });

  it('opens the forgot-password dialog and rejects an invalid email', async () => {
    component.openForgotPassword();
    component.forgotEmail = 'not-an-email';
    await component.submitForgotPassword();
    fixture.detectChanges();
    expect(component.showForgotPassword).toBeTrue();
    expect(component.forgotPasswordError).toBe('Please enter a valid email address.');
  });

  it('uses a neutral success message for password reset', async () => {
    const auth = TestBed.inject(AuthService) as any;
    auth.requestPasswordReset = jasmine.createSpy().and.resolveTo();
    component.forgotEmail = ' User@Example.test ';
    await component.submitForgotPassword();
    expect(auth.requestPasswordReset).toHaveBeenCalledWith('user@example.test');
    expect(component.forgotPasswordMessage).toContain('If an account supports password sign-in');
    expect(component.forgotPasswordMessage).toContain('Spam/Junk');
  });

  it('routes an account with failed verification delivery to the resend screen without a signup error', async () => {
    const auth = TestBed.inject(AuthService) as any;
    const router = TestBed.inject(Router);
    const alert = TestBed.inject(AlertService);
    auth.signupWithEmail = jasmine.createSpy().and.resolveTo({
      verificationRequired: true, email: 'person@example.test', deliveryWarning: true
    });
    const navigate = spyOn(router, 'navigate').and.resolveTo(true);
    const showError = spyOn(alert, 'showError');
    component.loginForm.patchValue({ email: 'person@example.test', password: 'secret1' });

    await component.onSignup();

    expect(navigate).toHaveBeenCalledWith(['/verify-email'], jasmine.objectContaining({
      replaceUrl: true, state: { verificationDeliveryWarning: true }
    }));
    expect(showError).not.toHaveBeenCalled();
  });

  // Client request: sign-up with the email of a deleted (removed) account says so; any other "email in use" keeps the old message.
  describe('sign-up with an email that is already in use', () => {
    type AuthStub = Record<'signupWithEmail' | 'isRemovedAccountEmail', jasmine.Spy>;
    const inUse = Object.assign(new Error('in use'), { code: 'auth/email-already-in-use' });
    async function signUp(removed: boolean | 'not-asked', error: unknown = inUse) {
      const auth = TestBed.inject(AuthService) as unknown as AuthStub;   // the signed-out test stub has no sign-up methods
      auth.signupWithEmail = jasmine.createSpy().and.rejectWith(error);
      auth.isRemovedAccountEmail = jasmine.createSpy().and.resolveTo(removed === true);
      const showError = spyOn(TestBed.inject(AlertService), 'showError');
      component.loginForm.patchValue({ email: 'Gone.Person@example.test', password: 'secret1' });
      await component.onSignup();
      return { auth, showError };
    }

    it('reproduction: the email of a deleted account says so and how to restore it', async () => {
      const { auth, showError } = await signUp(true);
      expect(auth.isRemovedAccountEmail).toHaveBeenCalledOnceWith('Gone.Person@example.test');
      expect(showError).toHaveBeenCalledOnceWith('Signup failed', 'This email belongs to a deleted account. Contact your administrator to restore it.');
      expect(component.isLoading).toBeFalse();
    });

    it('an active or suspended account (or a failed check) keeps "An account already exists"', async () => {
      const { showError } = await signUp(false);
      expect(showError).toHaveBeenCalledOnceWith('Signup failed', 'An account already exists for this email. Try logging in instead.');
    });

    it('other sign-up errors do not ask the server', async () => {
      const { auth, showError } = await signUp('not-asked', Object.assign(new Error('weak'), { code: 'auth/weak-password' }));
      expect(auth.isRemovedAccountEmail).not.toHaveBeenCalled();
      expect(showError).toHaveBeenCalledOnceWith('Signup failed', 'Choose a stronger password with at least 6 characters.');
    });
  });

  describe('Google sign-in error title', () => {
    async function google(error: unknown) {
      (TestBed.inject(AuthService) as unknown as Record<'loginWithGoogle', jasmine.Spy>).loginWithGoogle = jasmine.createSpy().and.rejectWith(error);
      const showError = spyOn(TestBed.inject(AlertService), 'showError');
      await component.onGoogleLogin();
      return showError;
    }

    it('a suspended or removed account (Firebase disabled) is titled "Sign-in failed"', async () => {
      expect(await google(Object.assign(new Error('disabled'), { code: 'auth/user-disabled' })))
        .toHaveBeenCalledOnceWith('Sign-in failed', 'This account is suspended or removed. Contact your administrator.');
    });

    it('the server refusing the account (ACCOUNT_INACTIVE) is titled "Sign-in failed"', async () => {
      const refused = new HttpErrorResponse({ status: 403, error: { success: false, code: 'ACCOUNT_INACTIVE', message: 'x' } });
      expect(await google(refused)).toHaveBeenCalledOnceWith('Sign-in failed', 'This account is suspended or removed. Contact your administrator.');
    });

    it('other Google errors keep "Google sign-in failed"', async () => {
      expect(await google(Object.assign(new Error('closed'), { code: 'auth/popup-closed-by-user' })))
        .toHaveBeenCalledOnceWith('Google sign-in failed', 'Google sign-in was cancelled.');
    });
  });

  it('prevents duplicate login submissions while the full authentication chain is pending', async () => {
    const auth = TestBed.inject(AuthService) as any;
    let resolveLogin!: (value: any) => void;
    auth.loginWithEmail = jasmine.createSpy().and.returnValue(new Promise(resolve => resolveLogin = resolve));
    component.loginForm.patchValue({ email: 'person@example.test', password: 'secret1' });

    const first = component.onSubmit();
    await component.onSubmit();
    expect(auth.loginWithEmail).toHaveBeenCalledTimes(1);
    expect(component.activeOperation).toBe('login');
    resolveLogin({ verificationRequired: true });
    await first;
  });

  it('shows stable mobile signup and login loading labels with disabled buttons', () => {
    (component.device as any).width.set(360);
    component.isLoading = true;
    component.activeOperation = 'signup';
    fixture.detectChanges();
    let buttons = Array.from(fixture.nativeElement.querySelectorAll('.auth-button')) as HTMLButtonElement[];
    expect(fixture.nativeElement.textContent).toContain('Creating account...');
    expect(buttons.every(button => button.disabled)).toBeTrue();

    component.activeOperation = 'login';
    fixture.detectChanges();
    buttons = Array.from(fixture.nativeElement.querySelectorAll('.auth-button')) as HTMLButtonElement[];
    expect(fixture.nativeElement.textContent).toContain('Logging in...');
    expect(buttons.every(button => button.disabled)).toBeTrue();
  });
});

describe('LoginPages after an admin suspended or removed the account', () => {
  it('says why the user was signed out (?account=blocked, set by the auth error interceptor)', async () => {
    const alerts = jasmine.createSpyObj<AlertService>('AlertService', ['showError', 'showSuccess']);
    const queryParamMap = convertToParamMap({ account: 'blocked' });
    await TestBed.configureTestingModule({ imports: [LoginPages], providers: [...routedComponentProviders(), ...signedOutUserProviders(),
      { provide: ActivatedRoute, useValue: { snapshot: { params: {}, queryParams: { account: 'blocked' }, paramMap: convertToParamMap({}), queryParamMap },
        queryParamMap: of(queryParamMap), paramMap: of(convertToParamMap({})) } },
      { provide: AlertService, useValue: alerts }] }).compileComponents();
    const fixture = TestBed.createComponent(LoginPages);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const notice = (fixture.nativeElement as HTMLElement).querySelector('[data-account-blocked]')!;
    expect(notice.getAttribute('role')).toBe('alert');
    expect(notice.textContent!.trim()).toBe('This account is suspended or removed. Contact your administrator.');
  });
});

describe('LoginPages after the person deleted their own account', () => {
  it('says the account was deleted (?account=deleted, set by the delete-account dialog), and not that it was blocked', async () => {
    const alerts = jasmine.createSpyObj<AlertService>('AlertService', ['showError', 'showSuccess']);
    const queryParamMap = convertToParamMap({ account: 'deleted' });
    await TestBed.configureTestingModule({ imports: [LoginPages], providers: [...routedComponentProviders(), ...signedOutUserProviders(),
      { provide: ActivatedRoute, useValue: { snapshot: { params: {}, queryParams: { account: 'deleted' }, paramMap: convertToParamMap({}), queryParamMap },
        queryParamMap: of(queryParamMap), paramMap: of(convertToParamMap({})) } },
      { provide: AlertService, useValue: alerts }] }).compileComponents();
    const fixture = TestBed.createComponent(LoginPages);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const notice = root.querySelector('[data-account-deleted]')!;
    expect(notice.getAttribute('role')).toBe('status');
    expect(notice.textContent!.trim()).toBe('Your account has been deleted and you have been signed out. If this was a mistake, contact your administrator to restore it.');
    expect(root.querySelector('[data-account-blocked]')).toBeNull();
  });

  it('asks to sign in again after a role change (?account=role-changed, set by the change-role dialog)', async () => {
    const alerts = jasmine.createSpyObj<AlertService>('AlertService', ['showError', 'showSuccess']);
    const queryParamMap = convertToParamMap({ account: 'role-changed' });
    await TestBed.configureTestingModule({ imports: [LoginPages], providers: [...routedComponentProviders(), ...signedOutUserProviders(),
      { provide: ActivatedRoute, useValue: { snapshot: { params: {}, queryParams: { account: 'role-changed' }, paramMap: convertToParamMap({}), queryParamMap },
        queryParamMap: of(queryParamMap), paramMap: of(convertToParamMap({})) } },
      { provide: AlertService, useValue: alerts }] }).compileComponents();
    const fixture = TestBed.createComponent(LoginPages);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const notice = root.querySelector('[data-role-changed]')!;
    expect(notice.getAttribute('role')).toBe('status');
    expect(notice.textContent!.trim()).toBe('Your role has been changed and you have been signed out. Sign in again to continue with your new role.');
    expect(root.querySelector('[data-account-deleted]')).toBeNull();
    expect(root.querySelector('[data-account-blocked]')).toBeNull();
  });
});

describe('LoginPages after the session ended (?session=, set when an expired or changed session is signed out)', () => {
  async function render(session: string) {
    const alerts = jasmine.createSpyObj<AlertService>('AlertService', ['showError', 'showSuccess']);
    const queryParamMap = convertToParamMap({ session, redirect: '/teacher/page' });
    await TestBed.configureTestingModule({ imports: [LoginPages], providers: [...routedComponentProviders(), ...signedOutUserProviders(),
      { provide: ActivatedRoute, useValue: { snapshot: { params: {}, queryParams: { session, redirect: '/teacher/page' }, paramMap: convertToParamMap({}), queryParamMap },
        queryParamMap: of(queryParamMap), paramMap: of(convertToParamMap({})) } },
      { provide: AlertService, useValue: alerts }] }).compileComponents();
    const fixture = TestBed.createComponent(LoginPages);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('?session=expired: "Your session has expired. Please sign in again." and no other account notice', async () => {
    const root = await render('expired');
    const notice = root.querySelector('[data-session-message]')!;
    expect(notice.getAttribute('role')).toBe('status');
    expect(notice.textContent!.trim()).toBe('Your session has expired. Please sign in again.');
    expect(root.querySelector('[data-account-blocked]')).toBeNull();
    expect(root.querySelector('[data-role-changed]')).toBeNull();
  });

  it('?session=changed: "Your account was changed. Please sign in again."', async () => {
    const root = await render('changed');
    expect(root.querySelector('[data-session-message]')!.textContent!.trim()).toBe('Your account was changed. Please sign in again.');
  });

  it('any other value shows nothing', async () => {
    const root = await render('<b>x</b>');
    expect(root.querySelector('[data-session-message]')).toBeNull();
  });
});
