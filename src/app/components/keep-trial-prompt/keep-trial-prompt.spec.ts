import { HttpErrorResponse } from '@angular/common/http';
import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { NavigationEnd, Router } from '@angular/router';
import { Subject } from 'rxjs';
import { removeStorage } from '../../auth/safe-browser-storage';
import { FreeTrialApi, TRIAL_TOKEN_KEY, TRIAL_VISITOR_KEY, type TrialState } from '../../pages/free-trial/free-trial-api';
import { KEEP_INTENT_KEY, KEEP_INTENT_MS, claimKeepIntent, forgetKeepIntent, rememberKeepIntent } from '../../pages/free-trial/keep-intent';
import { KEEP_POLL_MS, KEEP_RETRY_MS, KeepTrialPrompt } from './keep-trial-prompt';

const jwt = (id: string) => `x.${btoa(JSON.stringify({ sub: id, exp: Math.floor(Date.now() / 1000) + 3600 }))}.x`;
const signIn = (id: string) => localStorage.setItem('backend_jwt', jwt(id));
const status = (value: TrialState['status']) => () => Promise.resolve({ status: value } as TrialState);
const refused = (code: string, http = 409) => () => Promise.reject(new HttpErrorResponse({ status: http, error: { code } }));
const offline = () => Promise.reject(new HttpErrorResponse({ status: 0 }));
type Answer = () => Promise<unknown>;

describe('KeepTrialPrompt', () => {
  let fixture: ComponentFixture<KeepTrialPrompt>;
  let events: Subject<unknown>, router: { url: string; events: Subject<unknown>; navigate: jasmine.Spy };
  let api: { result: jasmine.Spy; keep: jasmine.Spy; forgetTry: jasmine.Spy; accountFullUsed: jasmine.Spy };
  const root = () => fixture.nativeElement as HTMLElement;
  const find = (selector: string) => root().querySelector<HTMLElement>(selector);
  const banner = () => find('[data-keep-trial]');
  const button = () => find('[data-keep-trial-yes]') as HTMLButtonElement | null;
  const settle = () => { tick(); fixture.detectChanges(); };
  const wait = (ms: number) => { tick(ms); fixture.detectChanges(); };
  const press = () => { button()!.click(); settle(); };
  const goTo = (url: string) => { router.url = url; events.next(new NavigationEnd(1, url, url)); settle(); };

  /** Each answer list is used in order; the last one repeats. */
  function start({ results = [status('ready')], keeps = [() => Promise.resolve({ id: 'a' })], used = [() => Promise.resolve(false)], role = 'student' as string | null, url = '/student/my-classes', hasTry = true }
  : { results?: Answer[]; keeps?: Answer[]; used?: Answer[]; role?: string | null; url?: string; hasTry?: boolean } = {}): void {
    if (hasTry) { localStorage.setItem(TRIAL_VISITOR_KEY, 'v'.repeat(32)); localStorage.setItem(TRIAL_TOKEN_KEY, 't'.repeat(43)); }
    const next = (list: Answer[]) => { let i = 0; return () => list[Math.min(i++, list.length - 1)](); };
    api = { result: jasmine.createSpy('result').and.callFake(next(results)), keep: jasmine.createSpy('keep').and.callFake(next(keeps)), forgetTry: jasmine.createSpy('forgetTry'),
      accountFullUsed: jasmine.createSpy('accountFullUsed').and.callFake(next(used)) };
    events = new Subject(); router = { url, events, navigate: jasmine.createSpy('navigate').and.resolveTo(true) };
    TestBed.configureTestingModule({ imports: [KeepTrialPrompt], providers: [{ provide: Router, useValue: router }, { provide: FreeTrialApi, useValue: api }] });
    fixture = TestBed.createComponent(KeepTrialPrompt);
    fixture.componentRef.setInput('role', role);
    fixture.detectChanges();
    settle();
  }
  const clear = () => { removeStorage(TRIAL_TOKEN_KEY); removeStorage(TRIAL_VISITOR_KEY); removeStorage('backend_jwt'); forgetKeepIntent(); };
  beforeEach(() => { clear(); signIn('me'); });
  afterEach(() => { fixture?.destroy(); clear(); });

  describe('after a normal sign-in', () => {
    it('keeps nothing by itself: the banner offers it, on My Classes and the Dashboard only', fakeAsync(() => {
      start();
      expect(banner()!.textContent).toContain('Keep your free try?');
      expect(banner()!.textContent).toContain('they stay until you delete them or delete your account');
      expect(button()!.textContent!.trim()).toBe('Keep in my account');
      goTo('/student/reports'); expect(banner()).toBeNull();
      goTo('/student/dashboard'); expect(banner()).not.toBeNull();
      goTo('/student/my-classes?x=1'); expect(banner()).not.toBeNull();
      expect(api.keep).not.toHaveBeenCalled();
    }));

    it('an account that used its full check on another try is offered the first part only, and the server records those words', fakeAsync(() => {
      start({ used: [() => Promise.resolve(true)] });
      const said = banner()!.textContent!.replace(/\s+/g, ' ');
      expect(said).toContain('A free try made on this browser is not in your account yet. Keep the essay, its picture and its result in your account: they stay until you delete them or delete your account. Your account has already used its one full check on another free try, so this one shows the first part of your writing only. If you do not keep them, they are deleted 7 days after the try.');
      expect(said).not.toMatch(/see the full result|whole text/);
      press();
      expect(api.keep).toHaveBeenCalledOnceWith('banner_preview');
    }));

    it('nothing is offered until it is known whether the full check is used: a failed call is made again', fakeAsync(() => {
      start({ used: [offline, () => Promise.resolve(true)] });
      expect(banner()).toBeNull();
      wait(KEEP_RETRY_MS[0]);
      expect(banner()!.textContent).toContain('already used its one full check');
    }));

    it('lasts: it is there again after the page is opened anew, and has no button that hides it', fakeAsync(() => {
      start();
      expect(root().querySelectorAll('button').length).toBe(1);
      fixture.destroy(); TestBed.resetTestingModule();
      start();
      expect(banner()).not.toBeNull();
    }));

    it('a press keeps it and opens "Your free try"', fakeAsync(() => {
      start({ role: 'teacher', url: '/teacher/dashboard' });
      press();
      expect(api.keep).toHaveBeenCalledOnceWith('banner_full');
      expect(router.navigate).toHaveBeenCalledOnceWith(['/', 'teacher', 'free-try']);
    }));

    it('still being marked: says so and offers it as soon as it is ready, without a reload', fakeAsync(() => {
      start({ results: [status('processing'), status('processing'), status('ready')] });
      expect(banner()!.textContent).toContain('still being marked');
      expect(button()).toBeNull();
      wait(KEEP_POLL_MS); expect(button()).toBeNull();
      wait(KEEP_POLL_MS); expect(button()).not.toBeNull();
    }));

    it('a status check that failed is made again', fakeAsync(() => {
      start({ results: [offline, refused('X', 503), status('ready')] });
      expect(banner()).toBeNull();
      wait(KEEP_RETRY_MS[0]); expect(banner()).toBeNull();
      wait(KEEP_RETRY_MS[1]); expect(button()).not.toBeNull();
      expect(api.forgetTry).not.toHaveBeenCalled();
    }));

    it('a lost connection while keeping: says so and can be pressed again', fakeAsync(() => {
      start({ keeps: [offline, () => Promise.resolve({ id: 'a' })] });
      press();
      expect(find('[data-keep-trial-message]')!.getAttribute('role')).toBe('alert');
      expect(find('[data-keep-trial-message]')!.textContent).toContain('We could not keep your free try. Please try again.');
      expect(api.forgetTry).not.toHaveBeenCalled();
      press();
      expect(router.navigate).toHaveBeenCalledTimes(1);
    }));

    it('a try that is gone, failed or was never sent is not offered', fakeAsync(() => {
      for (const [result, forgotten] of [[refused('TRIAL_EXPIRED'), 1], [refused('TRIAL_SESSION_INVALID', 401), 1], [status('failed'), 1], [status('reserved'), 0]] as [Answer, number][]) {
        start({ results: [result] });
        expect(banner()).toBeNull();
        expect(api.forgetTry).toHaveBeenCalledTimes(forgotten);
        fixture.destroy(); TestBed.resetTestingModule();
      }
    }));

    it('offers it while the free trial is switched off (the server decides)', fakeAsync(() => {
      start({ results: [refused('TRIAL_NOT_FOUND', 404)] });
      expect(button()).not.toBeNull();
    }));

    it('makes no call without a try on this browser or for another role', fakeAsync(() => {
      start({ hasTry: false }); expect(api.result).not.toHaveBeenCalled();
      fixture.destroy(); TestBed.resetTestingModule();
      start({ role: 'admin' }); expect(api.result).not.toHaveBeenCalled();
    }));

    for (const [code, message] of [['TRIAL_ALREADY_KEPT', 'already kept in another account'], ['TRIAL_EXPIRED', 'Free tries that are not kept in an account are deleted after 7 days.'],
      ['TRIAL_FAILED', 'nothing to keep']]) {
      it(`${code}: says why, lets the key go, and can be closed`, fakeAsync(() => {
        start({ keeps: [refused(code)] });
        press();
        expect(find('[data-keep-trial-message]')!.textContent).toContain(message);
        expect(api.forgetTry).toHaveBeenCalledTimes(1);
        find('[data-keep-trial-close]')!.click(); settle();
        expect(banner()).toBeNull();
      }));
    }

    it('another tab kept it: the banner goes', fakeAsync(() => {
      start();
      window.dispatchEvent(new StorageEvent('storage', { key: TRIAL_TOKEN_KEY, newValue: null })); settle();
      expect(banner()).toBeNull();
    }));
  });

  describe('after "Create a free account to see your full result"', () => {
    it('keeps it by itself, on any page, and says where it is', fakeAsync(() => {
      rememberKeepIntent();
      start({ url: '/student/my-classes' });
      expect(api.keep).toHaveBeenCalledOnceWith('account_button_full');
      expect(router.navigate).not.toHaveBeenCalled();
      expect(banner()!.textContent).toContain('Your free try is saved in your account.');
      find('[data-keep-trial-open]')!.click(); settle();
      expect(router.navigate).toHaveBeenCalledOnceWith(['/', 'student', 'free-try']);
      goTo('/student/dashboard'); expect(banner()).toBeNull();
    }));

    it('says that the full result is there, or, when the account used its full check on another try, that this one shows the first part only', fakeAsync(() => {
      const said = () => banner()!.textContent!.replace(/\s+/g, ' ');
      rememberKeepIntent();
      start();
      expect(said()).toContain('Open it to see your full result.');
      fixture.destroy(); TestBed.resetTestingModule();
      rememberKeepIntent();
      start({ keeps: [() => Promise.resolve({ id: 'a', fullUsed: true })] });
      expect(said()).toContain('Your free try is saved in your account. It shows the first part of your writing only, because your account has already used its one full check on another free try. It stays until you delete it or delete your account.');
      expect(said()).not.toContain('see your full result');
      expect(find('[data-keep-trial-open]')).not.toBeNull();
    }));

    it('kept on a page without the banner: said on the next page that has one', fakeAsync(() => {
      rememberKeepIntent();
      start({ url: '/student/join-class' });
      expect(api.keep).toHaveBeenCalledTimes(1);
      expect(banner()).toBeNull();
      goTo('/student/my-classes'); expect(banner()!.textContent).toContain('saved in your account');
    }));

    it('still being marked: waits, then keeps it, also when that takes longer than the press counts', fakeAsync(() => {
      rememberKeepIntent();
      start({ results: [status('processing'), status('ready')] });
      expect(banner()!.textContent).toContain('It is saved in your account when it is ready.');
      expect(api.keep).not.toHaveBeenCalled();
      expect(claimKeepIntent('me', Date.now() + 5 * KEEP_INTENT_MS)).toBeTrue();
      wait(KEEP_POLL_MS);
      expect(api.keep).toHaveBeenCalledOnceWith('account_button_full');
    }));

    it('a failed keep is tried again by itself', fakeAsync(() => {
      rememberKeepIntent();
      start({ keeps: [offline, () => Promise.resolve({ id: 'a' })] });
      expect(button()).not.toBeNull();
      wait(KEEP_RETRY_MS[0]);
      expect(api.keep).toHaveBeenCalledTimes(2);
      expect(banner()!.textContent).toContain('saved in your account');
    }));

    it('a failed keep in an account that used its full check does not promise a full result either', fakeAsync(() => {
      rememberKeepIntent();
      start({ keeps: [offline], used: [() => Promise.resolve(true)] });
      expect(banner()!.textContent).toContain('We could not keep your free try.');
      expect(banner()!.textContent).not.toMatch(/see the full result|whole text/);
    }));

    it('when it is gone already, says so', fakeAsync(() => {
      rememberKeepIntent();
      start({ results: [refused('TRIAL_EXPIRED')] });
      expect(find('[data-keep-trial-message]')!.textContent).toContain('no longer available');
    }));

    it('never keeps it in the account of somebody who signed in meanwhile', fakeAsync(() => {
      rememberKeepIntent();
      start({ results: [status('processing'), status('ready')] });
      signIn('somebody-else');
      wait(KEEP_POLL_MS);
      expect(api.keep).not.toHaveBeenCalled();
      fixture.destroy(); TestBed.resetTestingModule();
      start();
      expect(api.keep).not.toHaveBeenCalled();
      expect(button()).not.toBeNull();
    }));
  });

  describe('the press on /try (keep-intent)', () => {
    it('counts for one hour, for the first account that signs in, and for nobody without a press', () => {
      const now = Date.now();
      expect(claimKeepIntent('a', now)).toBeFalse();
      rememberKeepIntent(now);
      expect(claimKeepIntent(null, now)).toBeFalse();
      expect(claimKeepIntent('a', now + KEEP_INTENT_MS)).toBeTrue();
      expect(claimKeepIntent('b', now + KEEP_INTENT_MS)).toBeFalse();
      expect(claimKeepIntent('a', now + 10 * KEEP_INTENT_MS)).toBeTrue();
      rememberKeepIntent(now);
      expect(claimKeepIntent('a', now + KEEP_INTENT_MS + 1)).toBeFalse();
      expect(localStorage.getItem(KEEP_INTENT_KEY)).toBeNull();
      // A press on the button of an earlier version did not agree to the whole text being checked.
      localStorage.setItem(KEEP_INTENT_KEY, JSON.stringify({ at: now }));
      expect(claimKeepIntent('a', now)).toBeFalse();
      expect(localStorage.getItem(KEEP_INTENT_KEY)).toBeNull();
      localStorage.setItem(KEEP_INTENT_KEY, 'not json');
      expect(claimKeepIntent('a', now)).toBeFalse();
    });
  });
});
