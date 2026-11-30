import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, ElementRef, Injectable, Injector, afterNextRender, inject, input, signal, viewChild } from '@angular/core';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { of, throwError } from 'rxjs';
import { AssignmentApiService } from '../../../api/assignment-api.service';
import { SpeakingApiService, type SpeakingStudentPreviewPayload } from '../../../api/speaking-api.service';
import { type CoachClient, SpeakingCoachApiService } from '../../../api/speaking-coach-api.service';
import { StudentSpeakingSubmissionPage } from '../../../pages/students/my-class-student-pages/detail-my-class-student-pages/speaking-submission-page/speaking-submission-page';
import { SPEAKING_STUDENT_PREVIEW } from '../../../services/speaking-student-preview';

const clone = <T>(value: T): T => (value === undefined || value === null ? value : JSON.parse(JSON.stringify(value)));
const readOnly = () => Promise.reject({ status: 405 });

/** What one opening of the preview shows. */
@Injectable()
export class SpeakingPreviewStore {
  payload: SpeakingStudentPreviewPayload | null = null;
}

/**
 * The real student speaking page, on the preview payload: its API services are swapped for read-only ones over the store (the recording
 * itself is played through the teacher's own signed-in audio request). Nothing here can upload, retry or start practice.
 */
@Component({
  selector: 'app-speaking-student-preview-frame',
  imports: [StudentSpeakingSubmissionPage],
  template: '<app-student-speaking-submission-page />',
  providers: [
    { provide: SPEAKING_STUDENT_PREVIEW, useValue: true },
    { provide: SpeakingApiService, useFactory: () => {
      const store = inject(SpeakingPreviewStore), real = inject(SpeakingApiService, { skipSelf: true });
      return { getMyStatus: async () => clone(store.payload!.status), getResult: async () => clone(store.payload!.result),
        getRecordingBlob: (id: string) => real.getRecordingBlob(id), retryTranscription: readOnly };
    } },
    { provide: AssignmentApiService, useFactory: () => {
      const store = inject(SpeakingPreviewStore);
      return { getAssignmentById: async () => clone(store.payload!.assignment) };
    } },
    { provide: SpeakingCoachApiService, useFactory: () => {
      const store = inject(SpeakingPreviewStore);
      const client: CoachClient = { getSession: async () => clone(store.payload!.coach), start: readOnly, getAttempt: readOnly, retry: readOnly,
        uploadAttempt: () => throwError(() => ({ status: 405 })) };
      return { forStudent: () => client };
    } },
    { provide: ActivatedRoute, useFactory: () => {
      const store = inject(SpeakingPreviewStore);
      return { snapshot: { paramMap: convertToParamMap({ assignmentId: store.payload?.assignment?.id ?? '' }), queryParamMap: convertToParamMap({}) },
        queryParamMap: of(convertToParamMap({})) };
    } },
  ],
})
export class SpeakingStudentPreviewFrame {}

export type SpeakingPreviewState = 'closed' | 'loading' | 'ready' | 'error';

/**
 * "Student preview" for a speaking submission: the student speaking page as the student (or the guest, on the guest page) sees it, built by
 * the server for that audience. Read only, GET requests only. Same shell as the essay preview (app-student-preview): a fixed overlay
 * (not showModal) with Esc, the focus trap and focus return here.
 */
@Component({
  selector: 'app-speaking-student-preview',
  imports: [SpeakingStudentPreviewFrame],
  changeDetection: ChangeDetectionStrategy.Default,
  providers: [SpeakingPreviewStore],
  templateUrl: './speaking-student-preview.html',
  styleUrl: '../student-preview/student-preview.css',
})
export class SpeakingStudentPreview {
  readonly submissionId = input.required<string>();

  private readonly store = inject(SpeakingPreviewStore);
  private readonly api = inject(SpeakingApiService);
  private readonly injector = inject(Injector);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private request = 0;
  private opener: HTMLElement | null = null;

  readonly state = signal<SpeakingPreviewState>('closed');
  readonly error = signal('');
  readonly guest = signal(false);
  /** Replaces the page on each load, so it starts from the new data. */
  readonly generation = signal(0);

  open(): void {
    if (this.dialog().nativeElement.open) return;
    this.opener = document.activeElement as HTMLElement | null;
    this.dialog().nativeElement.show();
    afterNextRender(() => this.dialog().nativeElement.querySelector<HTMLElement>('[data-preview-title]')?.focus(), { injector: this.injector });
    void this.load();
  }
  close(): void { const dialog = this.dialog().nativeElement; if (dialog.open) dialog.close(); }
  /** The dialog closed: the page inside goes away and focus returns to what opened it. */
  onClosed(): void {
    this.request++; this.state.set('closed');
    this.opener?.focus(); this.opener = null;
  }
  /** Esc closes; Tab stays inside. */
  onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') { event.preventDefault(); this.close(); return; }
    if (event.key !== 'Tab') return;
    const dialog = this.dialog().nativeElement;
    const focusable = [...dialog.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, audio[controls], [tabindex]:not([tabindex="-1"])')]
      .filter(el => !el.hasAttribute('disabled') && el.offsetParent !== null);
    if (!focusable.length) return;
    const first = focusable[0], last = focusable[focusable.length - 1], active = document.activeElement;
    if (event.shiftKey && (active === first || active === dialog || active?.hasAttribute('data-preview-title'))) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && active === last) { event.preventDefault(); first.focus(); }
  }

  async load(): Promise<void> {
    const request = ++this.request;
    this.state.set('loading'); this.error.set('');
    try {
      const payload = await this.api.studentPreview(this.submissionId());
      if (request !== this.request) return;
      this.store.payload = payload;
      this.guest.set(payload.audience === 'guest');
      this.generation.update(n => n + 1);
      this.state.set('ready');
    } catch (failure) {
      if (request !== this.request) return;
      const status = failure instanceof HttpErrorResponse ? failure.status : 0;
      this.error.set(status === 404 ? 'This submission was not found, or you do not have access to it.'
        : status === 429 ? 'Too many requests. Wait a moment, then try again.'
          : 'The preview could not be loaded. Check your connection and try again.');
      this.state.set('error');
    }
  }
}
