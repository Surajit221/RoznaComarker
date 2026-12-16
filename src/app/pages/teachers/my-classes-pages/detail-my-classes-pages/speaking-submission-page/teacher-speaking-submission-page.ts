import { CommonModule } from '@angular/common';
import { Component, ElementRef, Injector, type OnDestroy, type OnInit, afterNextRender, inject } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { Subscription } from 'rxjs';
import { AssignmentApiService } from '../../../../../api/assignment-api.service';
import { SubmissionApiService } from '../../../../../api/submission-api.service';
import { SpeakingApiService, newRecordingRequestId, type SpeakingResult, type TeacherSpeakingSubmission } from '../../../../../api/speaking-api.service';
import { AnalysisProgress, type ProcessingProgress } from '../../../../../components/analysis-progress/analysis-progress';
import { SpeakingAudioPlayer } from '../../../../../components/speaking/speaking-audio-player/speaking-audio-player';
import { SpeakingTranscript } from '../../../../../components/speaking/speaking-transcript/speaking-transcript';
import { SpeakingResultView } from '../../../../../components/speaking/speaking-result-view/speaking-result-view';
import { SpeakingPoller, type SpeakingStatusView, speakingProgress, teacherSpeakingStatus } from '../../../../../utils/speaking-status';
import { isAnswerLost, reevaluationErrorMessage, reevaluationOutcomeMessage, speakingErrorMessage } from '../../../../../utils/speaking-messages';
import { ConfirmDialog } from '../../../../../components/teacher/annotation-controls/confirm-dialog';
import { SpeakingCoachProgress } from '../../../../../components/teacher/speaking-coach-progress/speaking-coach-progress';
import { type StudentIdentity, studentIdentity } from '../../../../../utils/student-identity';
import { SubmissionReviewHeader } from '../../../../../components/teacher/submission-review-header/submission-review-header';
import { GuestEmailEdit } from '../../../../../components/teacher/guest-email-edit/guest-email-edit';
import { GuestRecoveryLinkAction } from '../../../../../components/teacher/guest-recovery-link/guest-recovery-link-action';
import { SpeakingStudentPreview } from '../../../../../components/teacher/speaking-student-preview/speaking-student-preview';
import { ModalDialog } from '../../../../../shared/modal-dialog/modal-dialog';
import { DialogViewSubmissions } from '../dialog-view-submissions/dialog-view-submissions';
import { OLDER_SETTINGS_SPEAKING_NOTE } from '../../../../../components/teacher/settings-reevaluation-dialog/settings-reevaluation-text';

const SPEAKING_ROUTE = '/teacher/my-classes/detail/speaking-submission';

/**
 * The owning teacher's view of one speaking submission. The top is the essay "Student Submissions" header (shared component): the actions,
 * and the bar with Previous / the student (shown as the essay page shows it) / Next over the same list the essay page uses (the assignment's
 * submissions, newest first; only recordings), at every width. Below: the recording card headed by the assignment title and "Recording by
 * <name> · date", its status with the retry that applies, the recording, what was said, the result, and the Speaking Coach progress.
 * Previous / Next and View All open the chosen recording's route; the page follows the route (one load per recording; a late answer for a
 * recording left behind is ignored). Polled every 10 seconds while the recording is being turned into text or marked. 404: one fixed line.
 */
@Component({
  selector: 'app-teacher-speaking-submission-page',
  imports: [CommonModule, AnalysisProgress, SpeakingAudioPlayer, SpeakingTranscript, SpeakingResultView, SpeakingCoachProgress, SubmissionReviewHeader, ModalDialog,
    DialogViewSubmissions, ConfirmDialog, GuestEmailEdit, GuestRecoveryLinkAction, SpeakingStudentPreview],
  templateUrl: './teacher-speaking-submission-page.html',
  styleUrl: './teacher-speaking-submission-page.css'
})
export class TeacherSpeakingSubmissionPage implements OnInit, OnDestroy {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly assignmentApi = inject(AssignmentApiService);
  private readonly submissionApi = inject(SubmissionApiService);
  private readonly speakingApi = inject(SpeakingApiService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  submissionId = '';
  classId: string | null = null;
  loading = true;
  loadError: string | null = null;
  assignmentTitle = '';
  view: TeacherSpeakingSubmission | null = null;
  result: SpeakingResult | null = null;
  statusView: SpeakingStatusView | null = null;
  busy: 'transcription' | 'marking' | 'reevaluation' | null = null;
  actionError: string | null = null;
  /** Re-evaluate: the confirm dialog, and the key of a click whose answer was lost, by recording (repeated with the same key). */
  confirmingReevaluation = false;
  /** "Marked with older AI settings" for this recording (read at open; nothing is written), else null. */
  olderSettingsNote: string | null = null;
  /** Goes up when the guest's address changed, so Send recovery link checks again. */
  guestEmailChanges = 0;
  private readonly lostKeys = new Map<string, string>();
  /** View All Submission (the essay page's dialog, for a speaking assignment). */
  openSheetSubmission = false;
  /** The assignment's recordings in the essay page's order (newest first), for Previous / Next. */
  recordings: string[] = [];
  private listFor: string | null = null;
  private version = 0;
  private destroyed = false;
  private routeSub: Subscription | null = null;
  private readonly poller = new SpeakingPoller(() => this.refresh());

  get title(): string { return this.assignmentTitle || 'Speaking assignment'; }
  /** "Recording by …": the same name as in the bar; without one, what it already said (never an email address). */
  get studentName(): string { return this.identity?.named ? this.identity.name : this.isGuest ? 'Guest' : 'Student'; }
  get recordingLabel(): string { return `Recording by ${this.studentName}`; }
  get progress(): ProcessingProgress { return speakingProgress(this.statusView ?? { tone: 'progress', message: 'Checking the recording…' }); }
  /** Why the last re-evaluation kept the previous result (only next to that result). */
  get reevaluationNote(): string | null { return this.result?.state === 'ready' ? reevaluationOutcomeMessage(this.result.reevaluationOutcome) : null; }
  get isGuest(): boolean { return this.view?.submissionMode === 'guest'; }
  /** The name and email lines, the same as on the essay page; null until the recording is loaded. */
  get identity(): StudentIdentity | null {
    return this.view ? studentIdentity({ guest: this.isGuest, serverName: this.view.teacherStudentName, storedName: this.view.studentDisplayName === undefined ? this.view.studentName : this.view.studentDisplayName,
      email: this.view.studentEmail }) : null;
  }
  get headerId(): string { return this.view?.studentId || ''; }
  private get index(): number { return this.recordings.indexOf(this.submissionId); }
  get canGoPrev(): boolean { return this.index > 0; }
  get canGoNext(): boolean { return this.index >= 0 && this.index < this.recordings.length - 1; }

  ngOnInit(): void {
    this.classId = this.route.snapshot.queryParamMap.get('classId');
    this.routeSub = this.route.paramMap.subscribe(map => void this.open(map.get('submissionId') || ''));
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.version++;
    this.poller.stop();
    this.routeSub?.unsubscribe();
  }

  /** Loads the recording the route names (again when the route changes). */
  private async open(id: string): Promise<void> {
    if (this.destroyed || (id === this.submissionId && this.view)) return;
    const version = ++this.version;
    this.poller.stop();
    this.submissionId = id;
    this.loading = true; this.loadError = null; this.view = null; this.result = null; this.statusView = null; this.busy = null; this.actionError = null;
    this.confirmingReevaluation = false;
    this.olderSettingsNote = null;
    let view: TeacherSpeakingSubmission;
    try {
      view = await this.speakingApi.getTeacherSubmission(id);
    } catch (error) {
      if (version !== this.version) return;
      this.loadError = error instanceof HttpErrorResponse && error.status === 404 ? "This recording isn't available." : speakingErrorMessage(error);
      this.loading = false;
      return;
    }
    if (version !== this.version || this.destroyed) return;
    this.view = view;
    this.loading = false;
    void this.loadTitle(view.assignmentId, version);
    void this.loadOlderSettings(view.assignmentId, id, version);
    void this.loadList(view.assignmentId);
    this.poller.start();
  }

  private async loadTitle(assignmentId: string, version: number): Promise<void> {
    let title = '';
    try { title = (await this.assignmentApi.getAssignmentByIdForTeacher(assignmentId))?.title || ''; } catch { title = ''; }
    if (version === this.version) this.assignmentTitle = title;
  }

  private async loadOlderSettings(assignmentId: string, submissionId: string, version: number): Promise<void> {
    try {
      const summary = await this.assignmentApi.getSettingsReevaluationSummary(assignmentId);
      if (version === this.version && summary.outdatedSubmissionIds.includes(submissionId)) this.olderSettingsNote = OLDER_SETTINGS_SPEAKING_NOTE;
    } catch { /* no note when it cannot be read */ }
  }

  /** The assignment's submissions as the essay page reads them (cards: newest first, ties by id), recordings only. Once per assignment. */
  private async loadList(assignmentId: string): Promise<void> {
    if (this.listFor === assignmentId) return;
    this.listFor = assignmentId;
    try {
      const list = await this.submissionApi.getSubmissionsByAssignment(assignmentId, null, 'cards');
      if (this.listFor === assignmentId) this.recordings = list.filter(s => (s as { sourceKind?: string }).sourceKind === 'audio').map(s => String(s._id));
    } catch {
      if (this.listFor === assignmentId) { this.recordings = []; this.listFor = null; }
    }
  }

  /** One status check; true when nothing more will change on its own. A recording that has just failed reloads the job state (its reason). */
  private async refresh(): Promise<boolean> {
    const version = this.version, id = this.submissionId;
    if (this.destroyed || !id) return true;
    const result = await this.speakingApi.getResult(id);
    if (this.destroyed || version !== this.version) return true;
    if (result.state === 'transcription_failed' && this.view?.recording?.status !== 'failed') {
      const view = await this.speakingApi.getTeacherSubmission(id);
      if (version !== this.version) return true;
      this.view = view;
    }
    this.result = result;
    this.statusView = teacherSpeakingStatus(result, this.view?.recording ?? null);
    return this.statusView.final;
  }

  async retryTranscription(): Promise<void> {
    if (this.busy) return;
    this.busy = 'transcription';
    this.actionError = null;
    const version = this.version;   // an answer for a recording left behind (Previous / Next) is ignored
    try {
      await this.speakingApi.retryTranscription(this.submissionId);
      if (version !== this.version) return;
      if (this.view?.recording) this.view = { ...this.view, recording: { ...this.view.recording, status: 'queued', lastErrorCode: null } };
      this.statusView = null;
      this.poller.start();
    } catch (error) {
      if (version === this.version) this.actionError = speakingErrorMessage(error);
    } finally {
      if (version === this.version) this.busy = null;
    }
  }

  async retryMarking(): Promise<void> {
    if (this.busy) return;
    this.busy = 'marking';
    this.actionError = null;
    const version = this.version;
    try {
      const result = await this.speakingApi.retryAssessment(this.submissionId);
      if (version === this.version) this.queued(result);
    } catch (error) {
      if (version === this.version) this.actionError = speakingErrorMessage(error);
    } finally {
      if (version === this.version) this.busy = null;
    }
  }

  /** The confirmed Re-evaluate. A refusal ends its key; a lost answer keeps it, so the next click repeats the same request. */
  async reevaluate(): Promise<void> {
    this.confirmingReevaluation = false;
    if (this.busy) return;
    this.busy = 'reevaluation';
    this.actionError = null;
    const version = this.version, id = this.submissionId, key = this.lostKeys.get(id) ?? newRecordingRequestId();
    this.lostKeys.set(id, key);
    let focus = '[data-recording-status]';
    try {
      const result = await this.speakingApi.reevaluate(id, key);
      this.lostKeys.delete(id);
      if (version === this.version) { this.olderSettingsNote = null; this.queued(result); }
    } catch (error) {
      if (!isAnswerLost(error)) this.lostKeys.delete(id);
      focus = '[data-reevaluate]';
      if (version === this.version) this.actionError = reevaluationErrorMessage(error);
    } finally {
      if (version === this.version) { this.busy = null; this.focusIfLost(focus); }
    }
  }

  /** Queued for marking: the result as it now stands, checked until it is final. */
  private queued(result: SpeakingResult): void {
    this.result = result;
    this.statusView = teacherSpeakingStatus(result, this.view?.recording ?? null);
    this.poller.start();
  }

  /** The clicked button was disabled or went away: focus moves on only when nothing else has it. */
  private focusIfLost(selector: string): void {
    afterNextRender(() => {
      if (!document.activeElement || document.activeElement === document.body) this.host.nativeElement.querySelector<HTMLElement>(selector)?.focus();
    }, { injector: this.injector });
  }

  /** The guest's address is now this one (an answer for another recording changes nothing here: that page loads its own). */
  onGuestEmailChanged({ submissionId, email }: { submissionId: string; email: string }): void {
    if (!this.view || this.view.id !== submissionId) return;
    this.view = { ...this.view, studentEmail: email };
    this.guestEmailChanges++;
  }

  /** Previous / Next: the neighbouring recording's page (the route's unsaved-work guard runs on the way). */
  step(delta: -1 | 1): void {
    const target = this.recordings[this.index + delta];
    if (this.index < 0 || !target) return;
    this.openRecording(target);
  }

  /** A recording chosen in View All Submission: open it here; the current one only closes the dialog. */
  onSubmissionSelected(id: string): void {
    this.openSheetSubmission = false;
    if (id && id !== this.submissionId) this.openRecording(id);
  }

  private openRecording(id: string): void {
    void this.router.navigate([SPEAKING_ROUTE, id], { queryParams: { classId: this.classId } });
  }

  back(): void {
    void this.router.navigate(this.classId ? ['/teacher/my-classes/detail', this.classId] : ['/teacher/my-classes']);
  }
}
