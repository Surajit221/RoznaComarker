import { ComponentFixture, TestBed, fakeAsync, flushMicrotasks, tick } from '@angular/core/testing';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { SpeakingStudentPreview } from './speaking-student-preview';
import { AuthService } from '../../../auth/auth.service';
import { DeviceService } from '../../../services/device.service';
import { WritingCorrectionsApiService } from '../../../api/writing-corrections-api.service';
import { SpeakingCoach } from '../../speaking/speaking-coach/speaking-coach';
import { SpeakingResultView } from '../../speaking/speaking-result-view/speaking-result-view';

// "Student preview" for a speaking submission: the real student speaking page, fed by GET /api/speaking/submissions/:id/student-preview
// (read only: it never posts), with every action hidden (no upload, replace, retry or Back) and the Speaking Coach read only.
const API = 'http://localhost:5000/api';
const LIMITS = { maxRecordingSeconds: 180, minDurationSeconds: 5, maxFileBytes: 41943040 };
const BLOCK = { criteria: [{ criterionId: 'speaking-task', title: 'Task and content', level: 'Good', weightPercent: 25, comment: 'Clear answer.' }], categories: [],
  summary: 'Summary.', strengths: [], improvements: [], actionSteps: [], teacherComments: '', scoreNote: null, assessedAt: null };
const PREVIEW = (over: Record<string, unknown> = {}) => ({ audience: 'student',
  status: { submission: { id: 's1', assignmentId: 'a1', status: 'submitted', submittedAt: '2026-11-01T10:00:00Z', isLate: false, canReplace: true,
    recording: { state: 'ready', durationSeconds: 42, contentType: 'audio/mpeg', canRetry: true } }, limits: LIMITS },
  result: { submissionId: 's1', state: 'ready', reason: null, message: null, marksVisible: false, assessedText: 'My town is small.', fluency: null, fillers: [],
    result: BLOCK, corrections: [] },
  assignment: { id: 'a1', title: 'Describe your town', instructions: 'Talk about your town.', deadline: null },
  coach: { state: 'idle', session: null, overview: null }, ...over });

describe('SpeakingStudentPreview', () => {
  let fixture: ComponentFixture<SpeakingStudentPreview>;
  let http: HttpTestingController;
  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [SpeakingStudentPreview], providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting(),
      { provide: AuthService, useValue: { getBackendJwt: () => null } },
      { provide: DeviceService, useValue: { isDesktop: () => true, isMobile: () => false, isTablet: () => false } },
      { provide: WritingCorrectionsApiService, useValue: { getLegend: () => Promise.resolve({ version: 'v', groups: [] }) } }] });
    fixture = TestBed.createComponent(SpeakingStudentPreview);
    fixture.componentRef.setInput('submissionId', 's1');
    http = TestBed.inject(HttpTestingController);
    document.body.appendChild(fixture.nativeElement);
    fixture.detectChanges();
  });
  afterEach(() => { fixture.destroy(); (fixture.nativeElement as HTMLElement).remove(); });
  const root = () => fixture.nativeElement as HTMLElement;
  const dialog = () => root().querySelector<HTMLDialogElement>('dialog')!;
  const buttons = () => [...root().querySelectorAll<HTMLButtonElement>('dialog button')].map(b => b.textContent!.trim());
  function open(data: unknown = PREVIEW(), status = 200) {
    root().querySelector<HTMLButtonElement>('[data-preview-open]')!.click();
    fixture.detectChanges();
    const req = http.expectOne(`${API}/speaking/submissions/s1/student-preview`);
    expect(req.request.method).toBe('GET');
    if (status === 200) req.flush({ success: true, data }); else req.flush({ code: 'X' }, { status, statusText: 'x' });
    flushMicrotasks(); fixture.detectChanges(); tick(); flushMicrotasks(); fixture.detectChanges();
    http.match(`${API}/audio/submissions/s1/media`).forEach(r => r.flush(new Blob(['ID3'], { type: 'audio/mpeg' })));
    flushMicrotasks(); fixture.detectChanges();
  }

  it('the button: "Student preview" with the essay page\'s look; nothing is loaded before it is opened', fakeAsync(() => {
    const button = root().querySelector<HTMLButtonElement>('[data-preview-open]')!;
    expect(button.textContent!.trim()).toBe('Student preview');
    expect(button.className).toBe('btn-info');
    expect(button.getAttribute('aria-haspopup')).toBe('dialog');
    http.expectNone(() => true);
  }));

  it('open: the student page with the student\'s result (marks hidden as for the student), its actions hidden, the coach read only', fakeAsync(() => {
    open();
    expect(dialog().open).toBeTrue();
    expect(root().querySelector('[data-preview-title]')!.textContent).toContain('Preview: this is what the student sees');
    expect(root().querySelector('app-student-speaking-submission-page')).not.toBeNull();
    const result = fixture.debugElement.query(el => el.componentInstance instanceof SpeakingResultView).componentInstance as SpeakingResultView;
    expect(result.marksVisible).toBeFalse();
    expect(result.audience).toBe('student');
    const coach = fixture.debugElement.query(el => el.componentInstance instanceof SpeakingCoach).componentInstance as SpeakingCoach;
    expect(coach.readOnly).toBeTrue();
    for (const label of ['Upload Recording', 'Replace recording', 'Retry transcription', 'Back To Class']) expect(buttons()).not.toContain(label);
    expect(root().querySelector('app-speaking-upload-dialog')).toBeNull();
    expect(root().textContent).not.toContain('Guests see the same result');
    http.match(() => true).forEach(r => expect(r.request.method).toBe('GET'));
    http.match(() => true).forEach(r => r.flush({ success: true, data: null }));
  }));

  it('a failed transcription the student could retry or replace: the status shows, the Retry / Replace buttons do not', fakeAsync(() => {
    open(PREVIEW({ result: { submissionId: 's1', state: 'transcription_failed', reason: null, message: null, marksVisible: false, assessedText: null, fluency: null,
      fillers: [], result: null, corrections: [] } }));
    expect(root().querySelector('app-analysis-progress')).not.toBeNull();
    expect(buttons()).not.toContain('Retry transcription');
    expect(buttons()).not.toContain('Replace recording');
    expect(root().querySelector('.speaking-status-actions')).toBeNull();
    http.match(() => true).forEach(r => r.flush({ success: true, data: null }));
  }));

  it('no recording yet: the empty state without the Upload button', fakeAsync(() => {
    open(PREVIEW({ status: { submission: null, limits: LIMITS }, result: null }));
    expect(root().textContent).toContain("You haven't uploaded a recording yet.");
    expect(buttons()).not.toContain('Upload Recording');
    expect(root().querySelector('app-speaking-upload-dialog')).toBeNull();
  }));

  it('phone width: the title without the app bar\'s Back button', fakeAsync(() => {
    const device = TestBed.inject(DeviceService) as unknown as { isDesktop: () => boolean };
    device.isDesktop = () => false;
    open();
    expect(root().querySelector('app-app-bar-back-button')).toBeNull();
    expect(root().querySelector('app-student-speaking-submission-page h1')!.textContent).toContain('Describe your town');
    http.match(() => true).forEach(r => r.flush({ success: true, data: null }));
  }));

  it('a guest\'s submission: the short note that guests see the same result on the guest page', fakeAsync(() => {
    open(PREVIEW({ audience: 'guest' }));
    expect(root().querySelector('[data-preview-guest-note]')!.textContent!.trim()).toBe('Guests see the same result on their guest page.');
    http.match(() => true).forEach(r => r.flush({ success: true, data: null }));
  }));

  it('errors: 404, 429 and anything else each have their message and Retry', fakeAsync(() => {
    for (const [status, text] of [[404, 'This submission was not found, or you do not have access to it.'], [429, 'Too many requests. Wait a moment, then try again.'],
      [503, 'The preview could not be loaded. Check your connection and try again.']] as const) {
      if (dialog().open) { dialog().close(); fixture.detectChanges(); }
      open(null, status);
      expect(root().querySelector('[data-preview-error]')!.textContent).toContain(text);
      expect(buttons()).toContain('Retry');
    }
  }));

  it('Esc closes it and focus goes back to the button; Refresh loads again', fakeAsync(() => {
    const button = root().querySelector<HTMLButtonElement>('[data-preview-open]')!;
    button.focus();
    open();
    const focus = spyOn(button, 'focus').and.callThrough();   // the component's own focus return, not only the browser's
    root().querySelector<HTMLButtonElement>('[data-preview-refresh]')!.click();
    fixture.detectChanges();
    http.expectOne(`${API}/speaking/submissions/s1/student-preview`).flush({ success: true, data: PREVIEW() });
    flushMicrotasks(); fixture.detectChanges();
    http.match(() => true).forEach(r => r.flush(new Blob(['ID3'], { type: 'audio/mpeg' })));
    dialog().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges(); flushMicrotasks();
    dialog().dispatchEvent(new Event('close'));
    fixture.detectChanges();
    expect(dialog().open).toBeFalse();
    expect(document.activeElement).toBe(button);
    expect(focus).toHaveBeenCalled();
    expect(root().querySelector('app-student-speaking-submission-page')).toBeNull();
  }));

  it('the coach gets the session view of the payload, and its client cannot start, upload or retry', fakeAsync(() => {
    open();
    const coach = fixture.debugElement.query(el => el.componentInstance instanceof SpeakingCoach).componentInstance as SpeakingCoach;
    expect(coach.view?.state).toBe('idle');
    const refused: string[] = [];
    void coach.client.start().catch(() => refused.push('start'));
    void coach.client.retry('p1', 't1').catch(() => refused.push('retry'));
    coach.client.uploadAttempt('p1', 't1', new Blob(), 'a.webm', 'r1').subscribe({ error: () => refused.push('upload') });
    flushMicrotasks();
    expect(refused.sort()).toEqual(['retry', 'start', 'upload']);
    http.expectNone(r => r.method !== 'GET');
  }));

  it('a late answer of an older load never replaces the newer one', fakeAsync(() => {
    root().querySelector<HTMLButtonElement>('[data-preview-open]')!.click();
    fixture.detectChanges();
    const first = http.expectOne(`${API}/speaking/submissions/s1/student-preview`);
    root().querySelector<HTMLButtonElement>('[data-preview-refresh]')!.click();
    const second = http.expectOne(`${API}/speaking/submissions/s1/student-preview`);
    second.flush({ success: true, data: PREVIEW() });
    flushMicrotasks();
    first.flush({ success: true, data: PREVIEW({ audience: 'guest' }) });
    flushMicrotasks(); fixture.detectChanges(); tick(); fixture.detectChanges();
    expect(fixture.componentInstance.generation()).toBe(1);
    expect(root().querySelector('[data-preview-guest-note]')).toBeNull();
    http.match(() => true).forEach(r => r.flush(new Blob(['ID3'], { type: 'audio/mpeg' })));
    flushMicrotasks();
  }));

  it('Tab stays inside: from the last control to the first, and Shift+Tab back', fakeAsync(() => {
    open(null, 503);
    const all = [...root().querySelectorAll<HTMLButtonElement>('dialog button')];
    const first = all[0], last = all[all.length - 1];
    last.focus();
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    last.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBeTrue();
    expect(document.activeElement).toBe(first);
    const back = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true });
    first.dispatchEvent(back);
    expect(back.defaultPrevented).toBeTrue();
    expect(document.activeElement).toBe(last);
  }));
});
