import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Auth } from '@angular/fire/auth';
import { AccountChangedNotice } from './account-changed-notice';
import { UnsavedWorkRegistry } from '../app-update/unsaved-work';
import { UPDATE_ENVIRONMENT } from '../app-update/update-environment';
import { AuthService } from '../../auth/auth.service';
import { environment } from '../../../environments/environment';

// Option (b) of the account switch fix: another tab switched or ended the account. This tab says so and offers a reload; it never
// blocks the page, and unsaved input is only lost when the person agrees. Made-up accounts only.
const tokenFor = (account: string) =>
  'e30.' + btoa(JSON.stringify({ sub: account, id: account, role: 'teacher', exp: Math.floor(Date.now() / 1000) + 3600 })) + '.sig';

describe('AccountChangedNotice (another tab)', () => {
  let reload: jasmine.Spy;
  let http: HttpTestingController;

  beforeEach(() => {
    localStorage.removeItem('backend_jwt');
    reload = jasmine.createSpy('reload');
    TestBed.configureTestingModule({
      imports: [AccountChangedNotice],
      providers: [provideHttpClient(), provideHttpClientTesting(), { provide: Auth, useValue: { signOut: jasmine.createSpy().and.resolveTo() } },
        { provide: UPDATE_ENVIRONMENT, useValue: { reload } }],
    });
    http = TestBed.inject(HttpTestingController);
    TestBed.inject(AuthService); // a page's first API call creates it (AuthErrorInterceptor); it listens for other tabs
  });
  afterEach(() => { http.verify(); localStorage.removeItem('backend_jwt'); TestBed.inject(UnsavedWorkRegistry).clear('typed'); });

  async function signedInAs(account: string) {
    const done = TestBed.inject(AuthService).setMyRole('teacher');
    http.expectOne(`${environment.apiUrl}/users/me/role`).flush({ success: true, token: tokenFor(account) });
    await done;
  }
  function otherTab(account: string | null) {
    const token = account ? tokenFor(account) : null;
    if (token) localStorage.setItem('backend_jwt', token); else localStorage.removeItem('backend_jwt');
    window.dispatchEvent(new StorageEvent('storage', { key: 'backend_jwt', newValue: token }));
  }
  function render() {
    const fixture = TestBed.createComponent(AccountChangedNotice);
    fixture.detectChanges();
    return { fixture, notice: () => (fixture.nativeElement as HTMLElement).querySelector('[data-account-changed-notice]') as HTMLElement | null };
  }

  it('says so, without blocking, when another tab signs in as another account; Reload reloads', async () => {
    const { fixture, notice } = render();
    await signedInAs('A');
    expect(notice()).toBeNull();
    otherTab('B');
    fixture.detectChanges();
    expect(notice()?.getAttribute('role')).toBe('alert');
    expect(notice()?.textContent).toContain('The signed-in account changed in another tab.');
    (notice()!.querySelector('button') as HTMLButtonElement).click();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('also when another tab signs out', async () => {
    const { fixture, notice } = render();
    await signedInAs('A');
    otherTab(null);
    fixture.detectChanges();
    expect(notice()).not.toBeNull();
  });

  it('keeps unsaved input when the person declines to discard it', async () => {
    const { fixture, notice } = render();
    await signedInAs('A');
    TestBed.inject(UnsavedWorkRegistry).register('typed', 'You have an unsaved comment. Leave and discard it?');
    const confirm = spyOn(window, 'confirm').and.returnValue(false);
    otherTab('B');
    fixture.detectChanges();
    (notice()!.querySelector('button') as HTMLButtonElement).click();
    expect(confirm).toHaveBeenCalledWith('You have an unsaved comment. Leave and discard it?');
    expect(reload).not.toHaveBeenCalled();
    expect(TestBed.inject(UnsavedWorkRegistry).has('typed')).toBeTrue();
  });

  it('stays hidden for this tab\'s own sign-in, the same account\'s refreshed token in another tab, and a tab that had no account', async () => {
    const { fixture, notice } = render();
    otherTab('A'); // this tab was signed out: nothing of a previous account is on screen
    fixture.detectChanges();
    expect(notice()).toBeNull();
    await signedInAs('B');
    otherTab('B');
    fixture.detectChanges();
    expect(notice()).toBeNull();
  });
});
