import { ComponentFixture, TestBed, fakeAsync, flushMicrotasks, tick } from '@angular/core/testing';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideHttpClient } from '@angular/common/http';
import { ActivatedRoute, convertToParamMap, provideRouter, type ParamMap } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { TeacherSpeakingSubmissionPage } from './teacher-speaking-submission-page';
import { AuthService } from '../../../../../auth/auth.service';
import { WritingCorrectionsApiService } from '../../../../../api/writing-corrections-api.service';
import { SPEAKING_REMARKING_MESSAGE } from '../../../../../utils/speaking-status';

// Re-evaluate on the teacher's speaking page: only when the server allows it, confirmed (the cost, what happens to the current result and to the
// practice), one Idempotency-Key per confirmed click (kept when the answer was lost, so a repeat is never a second run), fixed texts only.
const API = 'http://localhost:5000/api';
const job = (id: string) => ({ id, assignmentId: 'a1', studentId: 'u1', studentName: 'Ana Lima', studentDisplayName: 'Ana Lima', studentEmail: 'ana@example.com',
  submissionMode: 'registered', status: 'submitted', submittedAt: '2026-11-01T10:00:00Z', isLate: false,
  recording: { status: 'ready', attempts: 1, lastErrorCode: null, durationSeconds: 64, sizeBytes: 1000, contentType: 'audio/mpeg', audioAvailable: true } });
const result = (state: string, over: Record<string, unknown> = {}) => ({ submissionId: 's1', state, reason: null, message: 'SERVER TEXT', marksVisible: true,
  assessedText: null, fluency: null, fillers: [], result: null, corrections: [], errorCode: null, canRetryAssessment: false, offTopicCap: null,
  canReevaluate: false, reevaluationOutcome: null, ...over });

describe('TeacherSpeakingSubmissionPage: Re-evaluate', () => {
  let fixture: ComponentFixture<TeacherSpeakingSubmissionPage>;
  let http: HttpTestingController;
  let params: BehaviorSubject<ParamMap>;
  beforeEach(() => {
    params = new BehaviorSubject(convertToParamMap({ submissionId: 's1' }));
    TestBed.configureTestingModule({ imports: [TeacherSpeakingSubmissionPage], providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting(),
      { provide: ActivatedRoute, useValue: { paramMap: params.asObservable(), snapshot: { paramMap: convertToParamMap({}), queryParamMap: convertToParamMap({}) } } },
      { provide: AuthService, useValue: { getBackendJwt: () => null } },
      { provide: WritingCorrectionsApiService, useValue: { getLegend: () => Promise.resolve({ version: 'v', groups: [] }) } }] });
    fixture = TestBed.createComponent(TeacherSpeakingSubmissionPage);
    http = TestBed.inject(HttpTestingController);
    document.body.appendChild(fixture.nativeElement);
  });
  afterEach(() => { fixture.destroy(); (fixture.nativeElement as HTMLElement).remove(); });
  const root = () => fixture.nativeElement as HTMLElement;
  const status = () => root().querySelector('app-analysis-progress [role=status]')?.textContent?.trim() ?? '';
  const open = () => root().querySelector<HTMLButtonElement>('[data-reevaluate]');
  const dialog = () => root().querySelector<HTMLDialogElement>('[data-reevaluate-confirm] dialog')!;
  const settle = () => { flushMicrotasks(); fixture.detectChanges(); tick(); fixture.detectChanges(); };
  const quiet = () => {
    http.match(r => r.url.includes('/media')).forEach(r => r.flush(new Blob(['ID3'], { type: 'audio/mpeg' })));
    http.match(r => r.url.includes('/assignments/') || r.url.includes('/assignment/')).forEach(r => r.flush({ success: true, data: [] }));
  };
  function load(first: unknown, id = 's1') {
    fixture.detectChanges();
    http.expectOne(`${API}/speaking/submissions/${id}`).flush({ success: true, data: job(id) });
    flushMicrotasks();
    http.expectOne(`${API}/speaking/submissions/${id}/result`).flush({ success: true, data: first });
    flushMicrotasks(); fixture.detectChanges(); quiet(); settle();
  }
  function confirm() {
    open()!.click(); settle();
    dialog().querySelector<HTMLButtonElement>('[data-confirm-ok]')!.click(); settle();
    return http.expectOne(`${API}/speaking/submissions/s1/reevaluate`);
  }

  it('shown only when the server allows it', fakeAsync(() => {
    load(result('ready'));
    expect(open()).toBeNull();
    fixture.componentInstance.result = result('ready', { canReevaluate: true }) as never;
    fixture.detectChanges();
    expect(open()!.textContent!.trim()).toBe('Re-evaluate (1 credit)');
    fixture.destroy();
  }));

  it('not beside Retry marking (a failed marking keeps its own retry)', fakeAsync(() => {
    load(result('failed', { canRetryAssessment: true }));
    expect(root().querySelector('.speaking-status-actions')!.textContent).toContain('Retry marking');
    expect(open()).toBeNull();
    fixture.destroy();
  }));

  it('a later re-evaluation, after one was accepted, is a new request with a new key', fakeAsync(() => {
    load(result('ready', { canReevaluate: true }));
    const first = confirm();
    first.flush({ success: true, data: result('ready', { canReevaluate: true }) }, { status: 202, statusText: 'Accepted' });
    settle();
    http.match(`${API}/speaking/submissions/s1/result`).forEach(r => r.flush({ success: true, data: result('ready', { canReevaluate: true }) }));
    settle();
    expect(confirm().request.headers.get('Idempotency-Key')).not.toBe(first.request.headers.get('Idempotency-Key'));
    fixture.destroy();
  }));

  it('asks first: the cost and whose wallet, what happens to the current result, the practice; Cancel sends nothing', fakeAsync(() => {
    load(result('ready', { canReevaluate: true }));
    open()!.click(); settle();
    expect(dialog().open).toBeTrue();
    const text = dialog().textContent!.replace(/\s+/g, ' ');
    expect(text).toContain('1 Assessment Credit');
    expect(text).toContain("this class's credits");
    expect(text).toContain('only when the new result is ready');
    expect(text).toContain('current result comes back');
    expect(text).toContain('Speaking Coach');
    dialog().querySelector<HTMLButtonElement>('[data-confirm-cancel]')!.click(); settle();
    expect(dialog().open).toBeFalse();
    http.expectNone(r => r.method === 'POST');
    fixture.destroy();
  }));

  it('confirmed: one POST with an Idempotency-Key, "being marked again" until the new result, focus kept on the status', fakeAsync(() => {
    load(result('ready', { canReevaluate: true }));
    const req = confirm();
    expect(req.request.method).toBe('POST');
    expect(req.request.headers.get('Idempotency-Key')).toMatch(/^[A-Za-z0-9._:-]{16,64}$/);
    expect(open()!.disabled).toBeTrue();
    expect(open()!.getAttribute('aria-busy')).toBe('true');
    void fixture.componentInstance.reevaluate();   // a second call while it is being sent
    http.expectNone(`${API}/speaking/submissions/s1/reevaluate`);
    req.flush({ success: true, data: result('assessing', { message: SPEAKING_REMARKING_MESSAGE }) }, { status: 202, statusText: 'Accepted' });
    settle();
    http.expectOne(`${API}/speaking/submissions/s1/result`).flush({ success: true, data: result('assessing', { message: SPEAKING_REMARKING_MESSAGE }) });
    settle();
    expect(status()).toBe('Marking the recording again…');
    expect(open()).toBeNull();
    expect(document.activeElement).toBe(root().querySelector('[data-recording-status]'));
    tick(10000);
    http.expectOne(`${API}/speaking/submissions/s1/result`).flush({ success: true, data: result('ready', { canReevaluate: true }) });
    settle();
    expect(status()).toBe('This recording has been marked.');
    expect(open()).not.toBeNull();
  }));

  it('each refusal has its own fixed text; a refused click uses a new key next time', fakeAsync(() => {
    load(result('ready', { canReevaluate: true }));
    const keys = new Set<string>();
    const cases = [[403, 'INSUFFICIENT_ASSESSMENT_CREDITS', 'There are not enough Assessment Credits to mark this recording again.'],
      [409, 'SPEAKING_REEVALUATION_IN_PROGRESS', 'This recording is already being marked. Refresh the page to see its status.'],
      [409, 'SPEAKING_REEVALUATION_NOT_ALLOWED', 'Only a marked recording can be marked again. Refresh the page.'],
      [409, 'SPEAKING_REEVALUATION_NOT_READY', "This recording isn't ready to be marked again. Refresh the page."],
      [409, 'SPEAKING_REEVALUATION_OVERRIDDEN', 'You changed this result yourself, so it cannot be marked again automatically.'],
      [404, 'NOT_FOUND', "This recording isn't available."],
      [429, 'X', 'Too many requests. Please wait a few minutes and try again.']] as const;
    for (const [code, name, text] of cases) {
      const req = confirm();
      keys.add(req.request.headers.get('Idempotency-Key')!);
      req.flush({ code: name, message: 'SERVER TEXT' }, { status: code, statusText: 'x' });
      settle();
      expect(root().querySelector('[data-action-error]')!.textContent!.trim()).toBe(text);
      expect(open()!.disabled).toBeFalse();
    }
    expect(keys.size).toBe(cases.length);
    expect(root().textContent).not.toContain('SERVER TEXT');
    fixture.destroy();
  }));

  it('the answer was lost (network, 503): the next click repeats the SAME key, so it can never be a second run', fakeAsync(() => {
    load(result('ready', { canReevaluate: true }));
    const first = confirm();
    const key = first.request.headers.get('Idempotency-Key');
    first.error(new ProgressEvent('error'));
    settle();
    expect(root().querySelector('[data-action-error]')!.textContent)
      .toContain('We could not confirm this. Check your connection and try again. You will not be charged twice.');
    const second = confirm();
    expect(second.request.headers.get('Idempotency-Key')).toBe(key);
    second.flush({}, { status: 503, statusText: 'x' });
    settle();
    expect(confirm().request.headers.get('Idempotency-Key')).toBe(key);
    fixture.destroy();
  }));

  it('the last re-evaluation did not finish: the previous result was kept, nothing was charged, and why when it was the credits', fakeAsync(() => {
    load(result('ready', { canReevaluate: true, reevaluationOutcome: 'AI_OUTPUT_VALIDATION_FAILED' }));
    const note = () => root().querySelector('[data-reevaluation-outcome]')?.textContent?.trim() ?? null;
    expect(note()).toBe("The last re-evaluation didn't finish, so the previous result was kept. No credit was used.");
    fixture.componentInstance.result = result('ready', { reevaluationOutcome: 'INSUFFICIENT_ASSESSMENT_CREDITS' }) as never;
    fixture.detectChanges();
    expect(note()).toBe('There were not enough Assessment Credits for the last re-evaluation, so the previous result was kept. No credit was used.');
    fixture.componentInstance.result = result('assessing', { reevaluationOutcome: 'X' }) as never;
    fixture.detectChanges();
    expect(note()).toBeNull();
    expect(root().textContent).not.toContain('AI_OUTPUT');
    fixture.destroy();
  }));

  for (const [name, start, url] of [['Re-evaluate', 'reevaluate', 'reevaluate'], ['Retry marking', 'retryMarking', 'retry-assessment']] as const) {
    it(`${name}: an answer that arrives after Next belongs to the recording left behind and never shows on the new one`, fakeAsync(() => {
      load(result('ready', { canReevaluate: true }));
      void fixture.componentInstance[start]();
      const late = http.expectOne(`${API}/speaking/submissions/s1/${url}`);
      params.next(convertToParamMap({ submissionId: 's2' }));
      load(result('ready', { submissionId: 's2', canReevaluate: true }), 's2');
      late.flush({ success: true, data: result('assessing') });
      settle();
      expect(fixture.componentInstance.result!.submissionId).toBe('s2');
      expect(status()).toBe('This recording has been marked.');
      http.expectNone(`${API}/speaking/submissions/s2/result`);
      fixture.destroy();
    }));
  }

  it('Retry transcription: a late refusal never touches the recording stepped to', fakeAsync(() => {
    load(result('ready'));
    void fixture.componentInstance.retryTranscription();
    const late = http.expectOne(`${API}/speaking/submissions/s1/retry-transcription`);
    params.next(convertToParamMap({ submissionId: 's2' }));
    load(result('ready', { submissionId: 's2' }), 's2');
    late.flush({ code: 'TRANSCRIPTION_NOT_FAILED' }, { status: 409, statusText: 'x' });
    settle();
    expect(fixture.componentInstance.actionError).toBeNull();
    fixture.destroy();
  }));

  it('Retry transcription: a late success never touches the recording stepped to', fakeAsync(() => {
    load(result('ready'));
    void fixture.componentInstance.retryTranscription();
    const late = http.expectOne(`${API}/speaking/submissions/s1/retry-transcription`);
    params.next(convertToParamMap({ submissionId: 's2' }));
    load(result('ready', { submissionId: 's2' }), 's2');
    late.flush({ success: true });
    settle();
    expect(fixture.componentInstance.view!.recording!.status).toBe('ready');
    fixture.destroy();
  }));
});
