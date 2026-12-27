import { Component, input } from '@angular/core';
import { ComponentFixture, TestBed, fakeAsync, flush, tick } from '@angular/core/testing';
import { ActivatedRoute, Router, provideRouter } from '@angular/router';
import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { environment } from '../../../../environments/environment';
import { AdaptivePracticeApiService } from '../../../api/adaptive-practice-api.service';
import { PdfApiService } from '../../../api/pdf-api.service';
import { SimilarityPercentApiService } from '../../../api/similarity-percent-api.service';
import { SubmissionApiService } from '../../../api/submission-api.service';
import { WritingModelApiService } from '../../../api/writing-model-api.service';
import { classifyBackendRequest } from '../../../auth/backend-request.util';
import { GuestStudentAccess } from '../../../services/guest-student-access.service';
import { FreeTrialApi, type FullCheck, type KeptTrial, type TrialResult } from '../free-trial-api';
import { FREE_TRIAL_FULL } from '../free-trial-consent';
import { KEPT_TRIAL_PROVIDERS, KeptTrialFull } from './kept-trial-full';
import { FULL_POLL_MS, FULL_WAIT_MS, KeptTrialPage } from './kept-trial-page';

// Invented text, not a student's.
const ID = 'a'.repeat(24), OTHER = 'b'.repeat(24);
const result: TrialResult = { text: 'First part words', corrections: [], correctionsAvailable: true, words: { total: 40, shown: 3, locked: 37, label: '+37 more words not marked in the free try' },
  photo: { status: 'unavailable', pages: [{ page: 1, width: 400, height: 500, locked: false }], words: [] } };
const NONE: FullCheck = { state: 'none', automatic: false, available: true, canRetry: false };
const CHECKING: FullCheck = { ...NONE, state: 'checking', progress: { stage: 'corrections', percent: 40, message: 'Checking the corrections' } };
const READY: FullCheck = { ...NONE, state: 'ready' };
const FAILED: FullCheck = { ...NONE, state: 'failed', canRetry: true };
const refusal = (code: string, status = 429) => new HttpErrorResponse({ status, error: { code } });

/** Stands in for the real result page, which has its own specs: only where it is put and for which try is checked here. */
@Component({ selector: 'app-kept-trial-full', template: '<p data-full-stub>{{ trialId() }}|{{ role() }}</p>' })
class FullStub { readonly trialId = input(''); readonly role = input(''); }

describe('KeptTrialPage: the full check of the whole text', () => {
  let fixture: ComponentFixture<KeptTrialPage>;
  let api: Record<'kept' | 'keptResult' | 'keptPhoto' | 'deleteKept' | 'fullCheck' | 'startFullCheck', jasmine.Spy>;
  const root = () => fixture.nativeElement as HTMLElement;
  const find = (selector: string) => root().querySelector<HTMLElement>(selector);
  const words = (selector: string) => find(selector)?.textContent?.replace(/\s+/g, ' ').trim() ?? null;
  const settle = () => { for (let i = 0; i < 4; i += 1) { tick(); fixture.detectChanges(); } };

  function open(full: FullCheck | Error, list: KeptTrial[] = [{ id: ID, submittedAt: null }], role = 'student'): void {
    api = { kept: jasmine.createSpy().and.resolveTo(list), keptResult: jasmine.createSpy().and.callFake((id: string) => Promise.resolve({ id, submittedAt: null, result })),
      keptPhoto: jasmine.createSpy().and.returnValue(new Promise(() => undefined)), deleteKept: jasmine.createSpy(),
      fullCheck: jasmine.createSpy().and.callFake(() => (full instanceof Error ? Promise.reject(full) : Promise.resolve(full))),
      startFullCheck: jasmine.createSpy().and.resolveTo(CHECKING) };
    TestBed.configureTestingModule({ imports: [KeptTrialPage], providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting(),
      { provide: FreeTrialApi, useValue: api }, { provide: ActivatedRoute, useValue: { snapshot: { data: { role } } } }] });
    TestBed.overrideComponent(KeptTrialPage, { remove: { imports: [KeptTrialFull] }, add: { imports: [FullStub] } });
    fixture = TestBed.createComponent(KeptTrialPage);
    document.body.appendChild(fixture.nativeElement);
    fixture.detectChanges(); settle();
  }
  const close = () => { fixture.destroy(); flush(); };

  it('a try kept earlier: the button with what it does next to it; nothing starts before the press, and two presses start one', fakeAsync(() => {
    open(NONE);
    expect(words('[data-kept-full-text]')).toBe(FREE_TRIAL_FULL.note);
    expect(words('[data-kept-full-start]')).toBe('Check my whole text');
    expect(api.startFullCheck).not.toHaveBeenCalled();
    find('[data-kept-full-start]')!.click(); find('[data-kept-full-start]')!.click();
    settle();
    expect(api.startFullCheck).toHaveBeenCalledOnceWith(ID, true);
    expect(words('[data-kept-full-text]')).toBe(FREE_TRIAL_FULL.checking);
    expect(find('[data-kept-full-start]')).toBeNull();
    expect(words('app-analysis-progress .stage')).toBe('Checking the corrections 40%');
    close();
  }));

  it('a try kept with the new words starts by itself, once, without the button', fakeAsync(() => {
    open({ ...NONE, automatic: true });
    expect(api.startFullCheck).toHaveBeenCalledOnceWith(ID, false);
    expect(words('[data-kept-full-text]')).toBe(FREE_TRIAL_FULL.checking);
    close();
  }));

  it('while it is checked the preview stays; then the full result takes its place, is announced, and nothing more is asked', fakeAsync(() => {
    open(CHECKING, undefined, 'teacher');
    expect(find('[data-trial-result]')).not.toBeNull();
    api.fullCheck.and.resolveTo(READY);
    tick(FULL_POLL_MS); settle();
    expect(find('[data-trial-result]')).toBeNull();
    expect(words('[data-full-stub]')).toBe(`${ID}|teacher`);
    expect(words('[data-kept-notice]')).toBe('Your full result is ready.');
    expect(words('[data-kept-full-text]')).toBe('This is the full result of your free try: your whole text was checked. It used none of your credits.');
    expect(find('[data-kept-delete]')).not.toBeNull();
    const asked = api.fullCheck.calls.count();
    tick(10 * FULL_POLL_MS);
    expect(api.fullCheck.calls.count()).toBe(asked);
    close();
  }));

  it('a lost connection while it is checked is asked about again', fakeAsync(() => {
    open(CHECKING);
    api.fullCheck.and.rejectWith(new HttpErrorResponse({ status: 0 }));
    tick(FULL_POLL_MS); settle();
    api.fullCheck.and.resolveTo(READY);
    tick(FULL_WAIT_MS); settle();
    expect(find('[data-full-stub]')).not.toBeNull();
    close();
  }));

  it('a failed check says so with Try again; after the last one there is no button and the preview stays', fakeAsync(() => {
    open(FAILED);
    expect(words('[data-kept-full-text]')).toBe(FREE_TRIAL_FULL.failed);
    expect(words('[data-kept-full-start]')).toBe('Try again');
    expect(api.startFullCheck).not.toHaveBeenCalled();
    find('[data-kept-full-start]')!.click(); settle();
    expect(api.startFullCheck).toHaveBeenCalledOnceWith(ID, true);
    api.fullCheck.and.resolveTo({ ...FAILED, canRetry: false });
    tick(FULL_POLL_MS); settle();
    expect(words('[data-kept-full-text]')).toBe(FREE_TRIAL_FULL.failedForGood);
    expect(find('[data-kept-full-start]')).toBeNull();
    expect(find('[data-trial-result]')).not.toBeNull();
    close();
  }));

  it("another try of an account whose full check is used, and a full check that is switched off, say why, without a button", fakeAsync(() => {
    open({ ...NONE, state: 'used' });
    expect([words('[data-kept-full-text]'), find('[data-kept-full-start]')]).toEqual([FREE_TRIAL_FULL.used, null]);
    close(); TestBed.resetTestingModule();
    open({ ...NONE, automatic: true, available: false });
    expect([words('[data-kept-full-text]'), find('[data-kept-full-start]')]).toEqual([FREE_TRIAL_FULL.off, null]);
    expect(api.startFullCheck).not.toHaveBeenCalled();
    close();
  }));

  it("a refused start says why in an alert and keeps the button; an automatic one asks again by itself while every place is taken", fakeAsync(() => {
    open(NONE);
    for (const [code, text] of [['TRIAL_FULL_DAY', "Today's full checks are used up. Please try again tomorrow."], ['TRIAL_BUSY', 'Other texts are being checked right now. Please try again in a few minutes.'],
      ['OTHER', 'We could not start the full check. Please try again.']]) {
      api.startFullCheck.and.rejectWith(refusal(code, 409));
      find('[data-kept-full-start]')!.click(); settle();
      expect(words('[role="alert"][data-kept-full-error]')).toBe(text);
      expect((find('[data-kept-full-start]') as HTMLButtonElement).disabled).toBeFalse();
    }
    close(); TestBed.resetTestingModule();
    open({ ...NONE, automatic: true });
    close(); TestBed.resetTestingModule();
    open({ ...NONE, state: 'used' }); // sets the spies
    api.fullCheck.and.resolveTo({ ...NONE, automatic: true });
    api.startFullCheck.and.rejectWith(refusal('TRIAL_BUSY', 503));
    void fixture.componentInstance.refresh(); settle();
    expect(api.startFullCheck).toHaveBeenCalledTimes(1);
    api.startFullCheck.and.resolveTo(CHECKING);
    tick(FULL_WAIT_MS); settle();
    expect(api.startFullCheck).toHaveBeenCalledTimes(2);
    expect(words('[data-kept-full-text]')).toBe(FREE_TRIAL_FULL.checking);
    close();
  }));

  it('when the full check cannot be asked about (an older server, no connection), the preview opens as before', fakeAsync(() => {
    open(new Error('404'));
    expect(find('[data-trial-result]')).not.toBeNull();
    expect(words('[data-kept-full-text]')).toBe('This is the result of the first part of your writing.');
    expect(find('[data-kept-full-start]')).toBeNull();
    close();
  }));

  it('an answer that comes after another try was opened, or after the page was closed, changes nothing', fakeAsync(() => {
    open(CHECKING, [{ id: ID, submittedAt: null }, { id: OTHER, submittedAt: null }]);
    let answer: (full: FullCheck) => void = () => undefined;
    api.fullCheck.and.callFake((id: string) => (id === ID ? new Promise<FullCheck>(resolve => { answer = resolve; }) : Promise.resolve({ ...NONE, state: 'used' })));
    tick(FULL_POLL_MS);
    root().querySelectorAll<HTMLButtonElement>('[data-kept-choice]')[1].click(); settle();
    answer(READY); settle();
    expect(words('[data-kept-full-text]')).toBe(FREE_TRIAL_FULL.used);
    const asked = api.fullCheck.calls.count();
    close(); tick(10 * FULL_WAIT_MS);
    expect(api.fullCheck.calls.count()).toBe(asked);
  }));
});

describe('KeptTrialFull: the owner\'s access to the full result', () => {
  const base = `${environment.apiUrl}/trial/kept/${ID}/full`;
  let http: HttpTestingController;
  const setUp = () => {
    sessionStorage.clear();
    TestBed.configureTestingModule({ providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting(), ...KEPT_TRIAL_PROVIDERS] });
    TestBed.inject(GuestStudentAccess).submissionId = ID;
    http = TestBed.inject(HttpTestingController);
  };
  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it('asks for everything at the try\'s own address, as the signed-in account, with no guest or recovery key', () => {
    setUp();
    void TestBed.inject(SubmissionApiService).getMySubmissions();
    void TestBed.inject(PdfApiService).downloadSubmissionPdf(ID);
    TestBed.inject(AdaptivePracticeApiService).getSession(ID).subscribe();
    for (const name of ['presentation', 'pdf', 'practice']) {
      const { request } = http.expectOne(`${base}/${name}`);
      expect([request.headers.has('X-Guest-Token'), request.headers.has('X-Recovery-Session')]).toEqual([false, false]);
      expect(classifyBackendRequest(request.url).access).toBe('authenticated');
    }
  });

  it('never asks for a writing model or a similarity check', async () => {
    setUp();
    expect(await (TestBed.inject(WritingModelApiService) as { forSubmission(id: string): Promise<unknown> }).forSubmission(ID)).toBeNull();
    expect(await (TestBed.inject(SimilarityPercentApiService) as { forSubmission(id: string): Promise<unknown> }).forSubmission(ID)).toBeNull();
  });

  it('sets the try\'s id and a Back button to My Classes before the result page starts', () => {
    TestBed.overrideComponent(KeptTrialFull, { set: { imports: [], template: '' } });
    TestBed.configureTestingModule({ providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()] });
    const fixture = TestBed.createComponent(KeptTrialFull);
    fixture.componentRef.setInput('trialId', OTHER); fixture.componentRef.setInput('role', 'teacher');
    fixture.detectChanges();
    const access = fixture.debugElement.injector.get(GuestStudentAccess), navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    expect(access.url('pdf')).toBe(`${environment.apiUrl}/trial/kept/${OTHER}/full/pdf`);
    expect(access.back!.label).toBe('Back to My Classes');
    access.back!.go();
    expect(navigate).toHaveBeenCalledOnceWith(['/', 'teacher', 'my-classes']);
  });
});
