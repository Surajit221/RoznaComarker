// "Back to my submissions" on a guest result page opened from the recovery portal: shown only for such a submission, still after a
// refresh (a new app instance reading this tab's storage), and it goes to the list while the portal session is valid, otherwise to /recover.
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { Router, provideRouter } from '@angular/router';
import { BackToSubmissions } from './back-to-submissions';
import { RecoveryPortalService } from '../../services/recovery-portal.service';

const SUB = 'a'.repeat(24), OTHER = 'b'.repeat(24), SESSION_KEY = 'comarker:recovery-session', OPENED_KEY = 'comarker:recovery-opened';
const validSession = () => sessionStorage.setItem(SESSION_KEY, JSON.stringify({ session: 'S'.repeat(43), until: Date.now() + 600000 }));

@Component({ imports: [BackToSubmissions], template: '<app-back-to-submissions [submissionId]="id" />' })
class Host { id = SUB; }

function setup() {
  TestBed.configureTestingModule({ imports: [Host], providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] });
  const fixture = TestBed.createComponent(Host);
  const navigate = spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);
  return { fixture, navigate, portal: TestBed.inject(RecoveryPortalService), link: () => fixture.nativeElement.querySelector('[data-back-to-submissions]') as HTMLAnchorElement | null };
}

describe('BackToSubmissions', () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => sessionStorage.clear());

  it('is not shown for a result that was not opened from the portal (an emailed single link, a QR submission)', () => {
    const { fixture, link } = setup();
    validSession();
    fixture.detectChanges();
    expect(link()).toBeNull();
  });

  it('opened from the portal: a real link to the list, and a click goes to the list while the session is valid', () => {
    const { fixture, navigate, portal, link } = setup();
    validSession();
    portal.rememberOpened(SUB);
    fixture.detectChanges();
    expect(link()?.textContent).toContain('Back to my submissions');
    expect(link()?.getAttribute('href')).toBe('/recover/portal');
    link()!.click();
    expect(navigate).toHaveBeenCalledOnceWith('/recover/portal');
  });

  it('after a refresh (a new app instance) it is still shown, read from this tab\'s storage; only submission ids are stored', () => {
    sessionStorage.setItem(OPENED_KEY, JSON.stringify([OTHER, SUB]));
    validSession();
    const { fixture, link } = setup();
    fixture.detectChanges();
    expect(link()).not.toBeNull();
    expect(sessionStorage.getItem(OPENED_KEY)).not.toContain('S'.repeat(43));
  });

  it('the portal session has expired: the guest is sent to /recover to ask for a new link', () => {
    const { fixture, navigate, portal, link } = setup();
    portal.rememberOpened(SUB);
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({ session: 'S'.repeat(43), until: Date.now() - 1 }));
    fixture.detectChanges();
    expect(link()?.getAttribute('href')).toBe('/recover');
    link()!.click();
    expect(navigate).toHaveBeenCalledOnceWith('/recover');
  });

  it('the session expires while the page is open: the click still decides the target at that moment', () => {
    const { fixture, navigate, portal, link } = setup();
    validSession();
    portal.rememberOpened(SUB);
    fixture.detectChanges();
    sessionStorage.removeItem(SESSION_KEY);
    portal.forget();
    link()!.click();
    expect(navigate).toHaveBeenCalledOnceWith('/recover');
  });

  it('a modified click (new tab) is left to the browser', () => {
    const { fixture, navigate, portal, link } = setup();
    validSession();
    portal.rememberOpened(SUB);
    fixture.detectChanges();
    const event = new MouseEvent('click', { ctrlKey: true, bubbles: true, cancelable: true });
    link()!.addEventListener('click', e => e.preventDefault());   // keep the test page in place
    link()!.dispatchEvent(event);
    expect(navigate).not.toHaveBeenCalled();
  });
});

describe('RecoveryPortalService: remembered portal openings', () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => sessionStorage.clear());

  it('keeps each id once, at most 200, ignores junk storage, and works without storage', () => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    const portal = TestBed.inject(RecoveryPortalService);
    portal.rememberOpened(SUB); portal.rememberOpened(SUB); portal.rememberOpened('');
    expect(JSON.parse(sessionStorage.getItem(OPENED_KEY)!)).toEqual([SUB]);
    for (let i = 0; i < 250; i++) portal.rememberOpened(`id-${i}`);
    expect(JSON.parse(sessionStorage.getItem(OPENED_KEY)!).length).toBe(200);
    sessionStorage.setItem(OPENED_KEY, '{not json');
    expect(portal.openedFromPortal('missing')).toBeFalse();
    expect(portal.openedFromPortal('')).toBeFalse();
    spyOn(Storage.prototype, 'setItem').and.throwError('blocked');
    spyOn(Storage.prototype, 'getItem').and.throwError('blocked');
    portal.rememberOpened(OTHER);
    expect(portal.openedFromPortal(OTHER)).toBeTrue();   // memory copy for this page
  });
});
