import { HttpErrorResponse } from '@angular/common/http';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { FreeTrialApi, type TrialState } from '../../pages/free-trial/free-trial-api';
import { KEEP_ASKED_KEY, KeepTrialPrompt } from './keep-trial-prompt';
import { removeStorage } from '../../auth/safe-browser-storage';
import { TRIAL_TOKEN_KEY, TRIAL_VISITOR_KEY } from '../../pages/free-trial/free-trial-api';

/** A fake of the trial calls: this browser's try key, the status answer and the keep answer. */
function fakeApi(over: { hasTry?: boolean; result?: () => Promise<TrialState>; keep?: () => Promise<{ id: string }> } = {}) {
  return {
    hasTry: over.hasTry ?? true,
    result: jasmine.createSpy('result').and.callFake(over.result ?? (() => Promise.resolve({ status: 'ready' } as TrialState))),
    keep: jasmine.createSpy('keep').and.callFake(over.keep ?? (() => Promise.resolve({ id: 'a'.repeat(24) }))),
    forgetTry: jasmine.createSpy('forgetTry'),
  };
}
const refused = (code: string, status = 409) => () => Promise.reject(new HttpErrorResponse({ status, error: { code } }));

describe('KeepTrialPrompt', () => {
  let fixture: ComponentFixture<KeepTrialPrompt>, api: ReturnType<typeof fakeApi>, router: Router;
  const root = () => fixture.nativeElement as HTMLElement;
  const dialog = () => root().querySelector('dialog') as HTMLDialogElement;
  const find = (selector: string) => root().querySelector<HTMLElement>(selector);
  const settle = async () => { for (let i = 0; i < 5; i += 1) { await fixture.whenStable(); fixture.detectChanges(); } };

  async function start(fake = fakeApi(), role: string | null = 'student'): Promise<void> {
    api = fake;
    if (fake.hasTry) { localStorage.setItem(TRIAL_VISITOR_KEY, 'v'.repeat(32)); localStorage.setItem(TRIAL_TOKEN_KEY, 't'.repeat(43)); }
    else { removeStorage(TRIAL_TOKEN_KEY); removeStorage(TRIAL_VISITOR_KEY); }
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ imports: [KeepTrialPrompt], providers: [provideRouter([]), { provide: FreeTrialApi, useValue: api }] });
    router = TestBed.inject(Router);
    spyOn(router, 'navigate').and.resolveTo(true);
    fixture = TestBed.createComponent(KeepTrialPrompt);
    document.body.appendChild(fixture.nativeElement);
    fixture.componentRef.setInput('role', role);
    fixture.detectChanges();
    await settle();
  }
  beforeEach(() => sessionStorage.removeItem(KEEP_ASKED_KEY));
  afterEach(() => { if (dialog()?.open) dialog().close(); fixture?.destroy(); sessionStorage.removeItem(KEEP_ASKED_KEY); removeStorage(TRIAL_TOKEN_KEY); removeStorage(TRIAL_VISITOR_KEY); });

  it('asks a signed-in student about a finished try, with the approved words, focus on Keep', async () => {
    await start();
    expect(dialog().open).toBeTrue();
    expect(find('#keep-trial-title')!.textContent!.trim()).toBe('Keep your free try?');
    expect(find('#keep-trial-text')!.textContent!.trim()).toBe('Keep this essay, its picture and its result in your account. They stay until you delete them or delete your account.');
    expect(find('[data-keep-trial-yes]')!.textContent!.trim()).toBe('Keep in my account');
    expect(find('[data-keep-trial-later]')!.textContent!.trim()).toBe('Not now');
    expect(document.activeElement).toBe(find('[data-keep-trial-yes]'));
  });

  it('Keep: keeps the try and opens "Your free try" for the role', async () => {
    await start(fakeApi(), 'teacher');
    find('[data-keep-trial-yes]')!.click();
    await settle();
    expect(api.keep).toHaveBeenCalledTimes(1);
    expect(router.navigate).toHaveBeenCalledWith(['/', 'teacher', 'free-try']);
    expect(dialog().open).toBeFalse();
  });

  it('a second press while keeping sends nothing more', async () => {
    let finish!: (value: { id: string }) => void;
    await start(fakeApi({ keep: () => new Promise(resolve => { finish = resolve; }) }));
    find('[data-keep-trial-yes]')!.click();
    fixture.detectChanges();
    expect((find('[data-keep-trial-yes]') as HTMLButtonElement).disabled).toBeTrue();
    void fixture.componentInstance.keep();
    expect(api.keep).toHaveBeenCalledTimes(1);
    expect(find('[data-keep-trial-status]')!.textContent!.trim()).toBe('Keeping your free try.');
    finish({ id: 'a'.repeat(24) });
    await settle();
  });

  it('Not now and Escape close it and do not ask again in this session', async () => {
    await start();
    find('[data-keep-trial-later]')!.click();
    fixture.detectChanges();
    expect(dialog().open).toBeFalse();
    expect(sessionStorage.getItem(KEEP_ASKED_KEY)).toBe('1');
    expect(api.keep).not.toHaveBeenCalled();
    expect(api.forgetTry).not.toHaveBeenCalled();
    fixture.destroy();
    await start();
    expect(api.result).not.toHaveBeenCalled();
    expect(dialog().open).toBeFalse();
  });

  it('Escape is "Not now"', async () => {
    await start();
    dialog().dispatchEvent(new Event('cancel', { cancelable: true }));
    fixture.detectChanges();
    expect(dialog().open).toBeFalse();
    expect(sessionStorage.getItem(KEEP_ASKED_KEY)).toBe('1');
  });

  it('asks nothing without a try on this browser, for another role, or while the try is not finished', async () => {
    await start(fakeApi({ hasTry: false }));
    expect(api.result).not.toHaveBeenCalled();
    fixture.destroy();
    await start(fakeApi(), 'admin');
    expect(api.result).not.toHaveBeenCalled();
    fixture.destroy();
    await start(fakeApi({ result: () => Promise.resolve({ status: 'processing' } as TrialState) }));
    expect(dialog().open).toBeFalse();
    expect(api.forgetTry).not.toHaveBeenCalled();
    fixture.destroy();
    await start(fakeApi({ result: () => Promise.resolve({ status: 'reserved' } as TrialState) }));
    expect(dialog().open).toBeFalse();
  });

  it('a try that failed, expired or is unknown is forgotten without asking', async () => {
    for (const fake of [fakeApi({ result: () => Promise.resolve({ status: 'failed' } as TrialState) }), fakeApi({ result: refused('TRIAL_EXPIRED') }),
      fakeApi({ result: refused('TRIAL_SESSION_INVALID', 401) })]) {
      await start(fake);
      expect(dialog().open).toBeFalse();
      expect(api.forgetTry).toHaveBeenCalled();
      fixture.destroy();
    }
  });

  it('asks while the free trial is switched off (the server decides), and stays quiet without a connection', async () => {
    await start(fakeApi({ result: refused('TRIAL_NOT_FOUND', 404) }));
    expect(dialog().open).toBeTrue();
    dialog().close(); fixture.destroy();
    await start(fakeApi({ result: () => Promise.reject(new HttpErrorResponse({ status: 0 })) }));
    expect(dialog().open).toBeFalse();
    expect(api.forgetTry).not.toHaveBeenCalled();
  });

  const cases: [string, string, boolean][] = [
    ['TRIAL_ALREADY_KEPT', 'This free try is already kept in another account.', true],
    ['TRIAL_EXPIRED', 'Your free try is no longer available. Free tries are deleted after 7 days.', true],
    ['TRIAL_FAILED', 'Your free try could not be marked, so there is nothing to keep.', true],
    ['TRIAL_NOT_READY', 'Your free try is still being marked. We will ask you again later.', false],
  ];
  for (const [code, message, forget] of cases) {
    it(`${code}: says "${message}" in an alert${forget ? ' and forgets the try' : ''}`, async () => {
      await start(fakeApi({ keep: refused(code) }));
      find('[data-keep-trial-yes]')!.click();
      await settle();
      expect(find('[data-keep-trial-message]')!.textContent!.trim()).toBe(message);
      expect(find('[data-keep-trial-message]')!.getAttribute('role')).toBe('alert');
      expect(api.forgetTry).toHaveBeenCalledTimes(forget ? 1 : 0);
      expect(find('[data-keep-trial-retry]')).toBeNull();
      expect(router.navigate).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(find('[data-keep-trial-close]'));
    });
  }

  it('a lost connection offers Try again, and keeps the try', async () => {
    let calls = 0;
    await start(fakeApi({ keep: () => (++calls === 1 ? Promise.reject(new HttpErrorResponse({ status: 0 })) : Promise.resolve({ id: 'a'.repeat(24) })) }));
    find('[data-keep-trial-yes]')!.click();
    await settle();
    expect(find('[data-keep-trial-message]')!.textContent!.trim()).toBe('We could not keep your free try. Please try again.');
    expect(api.forgetTry).not.toHaveBeenCalled();
    find('[data-keep-trial-retry]')!.click();
    await settle();
    expect(router.navigate).toHaveBeenCalledWith(['/', 'student', 'free-try']);
  });
});
