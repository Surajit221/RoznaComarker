import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { AuthService } from '../../../auth/auth.service';
import { PostAuthNavigationService } from '../../../auth/post-auth-navigation.service';
import { AlertService } from '../../../services/alert.service';
import { TEACHER_CODE_LOADER, TeacherCodePreload } from '../../../services/teacher-code-preload.service';
import { LoginPages } from './login-pages';

// The login page fetches the teacher pages' code while the person types, so the first page after Login does not start from nothing.
// It is only a head start: whatever happens to it, signing in works exactly as without it. Made-up accounts only.
describe('Login page: teacher code in the background', () => {
  let loader: jasmine.Spy;
  let idle: (() => void)[];
  let auth: { getBackendJwt: jasmine.Spy; getBackendRole: jasmine.Spy; loginWithEmail: jasmine.Spy; completeGoogleRedirectIfPresent: jasmine.Spy; ensureQrBackendSession: jasmine.Spy };
  let navigate: jasmine.Spy;
  let alert: jasmine.SpyObj<AlertService>;

  const tick = () => new Promise((done) => setTimeout(done));
  const runIdle = async () => { idle.splice(0).forEach((run) => run()); await tick(); };
  async function open(query: Record<string, string> = {}) {
    await TestBed.configureTestingModule({ imports: [LoginPages], providers: [provideRouter([]),
      { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap(query) } } },
      { provide: AuthService, useValue: auth }, { provide: PostAuthNavigationService, useValue: { navigate } },
      { provide: AlertService, useValue: alert }, { provide: TEACHER_CODE_LOADER, useValue: loader }] }).compileComponents();
    spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    const fixture = TestBed.createComponent(LoginPages);
    fixture.detectChanges();
    await tick();
    return fixture;
  }
  async function signIn(page: LoginPages) {
    page.loginForm.patchValue({ email: 'teacher@example.test', password: 'made-up' });
    await page.onSubmit();
  }

  beforeEach(() => {
    loader = jasmine.createSpy('teacher code').and.resolveTo({});
    idle = [];
    spyOn(window as unknown as { requestIdleCallback(run: () => void): number }, 'requestIdleCallback').and.callFake((run: () => void) => idle.push(run));
    auth = { getBackendJwt: jasmine.createSpy().and.returnValue(null), getBackendRole: jasmine.createSpy().and.returnValue('teacher'),
      loginWithEmail: jasmine.createSpy().and.resolveTo({ user: { role: 'teacher' } }), completeGoogleRedirectIfPresent: jasmine.createSpy().and.resolveTo(null),
      ensureQrBackendSession: jasmine.createSpy().and.resolveTo({ state: 'anonymous' }) };
    navigate = jasmine.createSpy('navigate').and.resolveTo(true);
    alert = jasmine.createSpyObj<AlertService>('AlertService', ['showError', 'showWarning']);
  });

  it('starts once the page is idle, not before, and only once', async () => {
    await open();
    expect(loader).not.toHaveBeenCalled();
    await runIdle();
    expect(loader).toHaveBeenCalledTimes(1);
    TestBed.inject(TeacherCodePreload).start();
    await runIdle();
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it('does not wait for the Google redirect check', async () => {
    auth.completeGoogleRedirectIfPresent.and.returnValue(new Promise(() => undefined));
    await open();
    await runIdle();
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it('a failed download is silent, and signing in still works', async () => {
    const download = Promise.reject(new TypeError('Failed to fetch dynamically imported module'));
    const handlers = spyOn(download, 'then').and.callThrough();
    loader.and.returnValue(download);
    const fixture = await open();
    await runIdle();
    expect(loader).toHaveBeenCalledTimes(1);
    expect(handlers.calls.allArgs().some(([, onRejected]) => typeof onRejected === 'function')).withContext('the failure is handled').toBeTrue();
    expect(alert.showError).not.toHaveBeenCalled();
    await signIn(fixture.componentInstance);
    expect(navigate).toHaveBeenCalledOnceWith({ role: 'teacher' }, null);
  });

  it('signing in never waits for it', async () => {
    loader.and.returnValue(new Promise(() => undefined));
    const fixture = await open();
    await runIdle();
    await signIn(fixture.componentInstance);
    expect(navigate).toHaveBeenCalledOnceWith({ role: 'teacher' }, null);
  });

  it('a student joining by QR code and someone already signed in do not download it', async () => {
    await open({ returnUrl: '/student/join-class?joinCode=ABC123' });
    await runIdle();
    expect(loader).not.toHaveBeenCalled();
    TestBed.resetTestingModule();
    auth.getBackendJwt.and.returnValue('token');
    await open();
    await runIdle();
    expect(loader).not.toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledTimes(1);
  });

  it('respects the browser\'s data saver', async () => {
    const original = Object.getOwnPropertyDescriptor(navigator, 'connection');
    Object.defineProperty(navigator, 'connection', { configurable: true, value: { saveData: true } });
    try {
      await open();
      await runIdle();
      expect(loader).not.toHaveBeenCalled();
    } finally {
      if (original) Object.defineProperty(navigator, 'connection', original); else delete (navigator as unknown as Record<string, unknown>)['connection'];
    }
  });
});
