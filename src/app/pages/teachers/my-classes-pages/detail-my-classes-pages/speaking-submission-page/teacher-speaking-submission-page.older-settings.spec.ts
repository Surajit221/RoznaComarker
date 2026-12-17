import { ComponentFixture, TestBed, fakeAsync, flushMicrotasks, tick } from '@angular/core/testing';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideHttpClient } from '@angular/common/http';
import { ActivatedRoute, convertToParamMap, provideRouter, type ParamMap } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { TeacherSpeakingSubmissionPage } from './teacher-speaking-submission-page';
import { AuthService } from '../../../../../auth/auth.service';
import { WritingCorrectionsApiService } from '../../../../../api/writing-corrections-api.service';
import { OLDER_SETTINGS_SPEAKING_NOTE } from '../../../../../components/teacher/settings-reevaluation-dialog/settings-reevaluation-text';

// After an AI settings change: the speaking page says when this recording was marked with older AI settings, next to Re-evaluate (read only;
// nothing is written). It goes away once a re-evaluation is accepted.
const API = 'http://localhost:5000/api';
const SUMMARY = `${API}/assignments/a1/evaluations/settings-summary`;
const job = (id: string) => ({ id, assignmentId: 'a1', studentId: 'u1', studentName: 'Student One', studentDisplayName: 'Student One', studentEmail: 'one@example.com',
  submissionMode: 'registered', status: 'submitted', submittedAt: '2026-11-01T10:00:00Z', isLate: false,
  recording: { status: 'ready', attempts: 1, lastErrorCode: null, durationSeconds: 64, sizeBytes: 1000, contentType: 'audio/mpeg', audioAvailable: true } });
const result = (state: string, over: Record<string, unknown> = {}) => ({ submissionId: 's1', state, reason: null, message: 'SERVER TEXT', marksVisible: true,
  assessedText: null, fluency: null, fillers: [], result: null, corrections: [], errorCode: null, canRetryAssessment: false, offTopicCap: null,
  canReevaluate: true, reevaluationOutcome: null, ...over });
const summary = (ids: string[]) => ({ assignmentId: 'a1', kind: 'speaking', settingsVersion: 'v1', outdatedCount: ids.length, eligibleCount: ids.length, reviewedCount: 0,
  overriddenCount: 0, notReadyCount: 0, creditsNeeded: ids.length, creditsNeededWithReviewed: ids.length, availableCredits: 3, outdatedSubmissionIds: ids,
  needsRetrySubmissionIds: [] });

describe('TeacherSpeakingSubmissionPage: marked with older AI settings', () => {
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
  const note = () => root().querySelector<HTMLElement>('[data-older-settings-note]');
  const settle = () => { flushMicrotasks(); fixture.detectChanges(); tick(); fixture.detectChanges(); };
  function load(ids: string[] | 'error', first = result('ready')) {
    fixture.detectChanges();
    http.expectOne(`${API}/speaking/submissions/s1`).flush({ success: true, data: job('s1') });
    flushMicrotasks();
    const read = http.expectOne(SUMMARY);
    expect(read.request.method).toBe('GET');
    if (ids === 'error') read.flush({}, { status: 500, statusText: 'x' }); else read.flush({ success: true, data: summary(ids) });
    http.expectOne(`${API}/speaking/submissions/s1/result`).flush({ success: true, data: first });
    flushMicrotasks(); fixture.detectChanges();
    http.match(r => r.url.includes('/media')).forEach(r => r.flush(new Blob(['ID3'], { type: 'audio/mpeg' })));
    http.match(r => r.url.includes('/assignments/') || r.url.includes('/assignment/')).forEach(r => r.flush({ success: true, data: [] }));
    settle();
  }

  it('a recording marked with other settings shows the note as status text, beside Re-evaluate', fakeAsync(() => {
    load(['s1']);
    expect(note()!.textContent).toContain(OLDER_SETTINGS_SPEAKING_NOTE);
    expect(note()!.getAttribute('role')).toBe('status');
    expect(root().querySelector('[data-reevaluate]')).not.toBeNull();
    http.expectNone(r => r.method !== 'GET');
  }));

  it('no note for a recording marked with the current settings', fakeAsync(() => {
    load(['s2']);
    expect(note()).toBeNull();
    fixture.destroy();
  }));
  it('no note when the count cannot be read', fakeAsync(() => { load('error'); expect(note()).toBeNull(); fixture.destroy(); }));
  it('no note when the recording cannot be re-evaluated', fakeAsync(() => { load(['s1'], result('ready', { canReevaluate: false })); expect(note()).toBeNull(); fixture.destroy(); }));

  it('gone once a re-evaluation is accepted', fakeAsync(() => {
    load(['s1']);
    root().querySelector<HTMLButtonElement>('[data-reevaluate]')!.click(); settle();
    root().querySelector<HTMLButtonElement>('[data-reevaluate-confirm] dialog [data-confirm-ok]')!.click(); settle();
    http.expectOne(`${API}/speaking/submissions/s1/reevaluate`).flush({ success: true, data: result('ready') }, { status: 202, statusText: 'Accepted' });
    settle();
    http.match(`${API}/speaking/submissions/s1/result`).forEach(r => r.flush({ success: true, data: result('ready') }));
    settle();
    expect(note()).toBeNull();
    fixture.destroy();
  }));
});
