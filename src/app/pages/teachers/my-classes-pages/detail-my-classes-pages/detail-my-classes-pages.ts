import { CommonModule } from '@angular/common';
import { Component, ElementRef, HostListener, Injector, ViewChild, afterNextRender, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { ModalDialog } from '../../../../shared/modal-dialog/modal-dialog';
import { ErrorModal } from '../../../../shared/ui/error-modal/error-modal';
import { AssignmentForm } from './assignment-form/assignment-form';
import { DialogQrClasses } from './dialog-qr-classes/dialog-qr-classes';
import { DialogViewSubmissions } from './dialog-view-submissions/dialog-view-submissions';
import { InviteStudentsDialog } from '../../../../components/teacher/invite-students-dialog/invite-students-dialog';
import { DeviceService } from '../../../../services/device.service';
import { AppBarBackButton } from '../../../../shared/app-bar-back-button/app-bar-back-button';
import { BottomsheetDialog } from '../../../../shared/bottomsheet-dialog/bottomsheet-dialog';
import {
  AssignmentApiService,
  type BackendAssignment,
} from '../../../../api/assignment-api.service';
import { RubricApiService, type SavedRubric } from '../../../../api/rubric-api.service';
import { AlertService, sweetAlertDialogOpen } from '../../../../services/alert.service';
import { ClassApiService, type BackendClassStudent, type BackendClassSummary, type ClassSubmissionActivity } from '../../../../api/class-api.service';
import { QrGeneratorService } from '../../../../services/qr-generator.service';
import { RubricDesignerModal } from '../../../../components/teacher/rubric-designer-modal/rubric-designer-modal';
import type { RubricDesigner } from '../../../../models/submission-feedback.model';
import { NotificationRealtimeService } from '../../../../services/notification-realtime.service';
import { Subscription } from 'rxjs';
import { LearningToolsPicker } from '../../../../components/teacher/learning-tools-picker/learning-tools-picker';
import { WorksheetAssignModal } from '../../../../components/teacher/worksheet-assign-modal/worksheet-assign-modal';
import { FlashcardAssignModal } from '../../../../components/teacher/flashcard-assign-modal/flashcard-assign-modal';
import { WorksheetViewerComponent } from '../../../../components/worksheet-viewer/worksheet-viewer';
import { ResourceStateService } from '../../../../services/resource-state.service';
import { AuthService } from '../../../../auth/auth.service';
import { DuplicateAssignmentForm, type AssignmentDuplicatedEvent } from './duplicate-assignment-form/duplicate-assignment-form';
import { getAssignmentCapabilities } from '../../../../utils/assignment-capabilities';
import { aiGradingLabel } from '../../../../utils/ai-grading';
import { RubricLibrarySelector } from '../../../../components/teacher/rubric-library-selector/rubric-library-selector';
import { RubricLibraryStateService } from '../../../../services/rubric-library-state.service';
import { designerToRubricData, rubricDataToDesigner } from '../../../../utils/rubric-library.util';
import { UploadStudentWorkDialog } from '../../../../components/teacher/upload-student-work/upload-student-work-dialog';
import { SpeakingTeacherUploadDialog } from '../../../../components/teacher/speaking-teacher-upload-dialog/speaking-teacher-upload-dialog';
import { AudioConfigService } from '../../../../services/audio-config.service';
import type { SpeakingLimits } from '../../../../api/speaking-api.service';
import { AssignmentTypeChoice } from '../../../../components/teacher/assignment-type-choice/assignment-type-choice';
import { SpeakingAssignmentForm } from '../../../../components/teacher/speaking-assignment-form/speaking-assignment-form';
import { SettingsReevaluationDialog } from '../../../../components/teacher/settings-reevaluation-dialog/settings-reevaluation-dialog';
import { SpeakingRubricEditor } from '../../../../components/teacher/speaking-rubric-editor/speaking-rubric-editor';
import { SpeakingAssignmentsFacade } from '../../../../services/speaking-assignments.facade';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';

@Component({
  selector: 'app-detail-my-classes-pages',
  imports: [
    CommonModule,
    FormsModule,
    ModalDialog,
    AssignmentForm,
    AssignmentTypeChoice,
    SpeakingAssignmentForm,
    SpeakingRubricEditor,
    DialogQrClasses,
    DialogViewSubmissions,
    InviteStudentsDialog,
    AppBarBackButton,
    BottomsheetDialog,
    RubricDesignerModal,
    LearningToolsPicker,
    WorksheetAssignModal,
    FlashcardAssignModal,
    WorksheetViewerComponent,
    ErrorModal,
    DuplicateAssignmentForm,
    RubricLibrarySelector,
    UploadStudentWorkDialog,
    SpeakingTeacherUploadDialog,
    SettingsReevaluationDialog,
  ],
  templateUrl: './detail-my-classes-pages.html',
  styleUrl: './detail-my-classes-pages.css',
})
export class DetailMyClassesPages {
  showLearningTools = false;
  showWorksheetModal = false;
  showFlashcardModal = false;
  showWorksheetPreview = false;
  previewWorksheetIdForViewer: string | null = null;
  /** Preselected flashcard set ID when returning from create-flow */
  flashcardPreselectedSetId: string | null = null;
  /** Preselected worksheet ID when returning from worksheet create page */
  preselectedWorksheetId: string | null = null;

  showDialog = false;
  showDialogSubmission = false;
  showDialogQRClasses = false;
  showDialogQRAssignment = false;
  showInviteDialog = false;
  showDuplicateDialog = false;
  device = inject(DeviceService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private assignmentApi = inject(AssignmentApiService);
  private rubricApi = inject(RubricApiService);
  private alert = inject(AlertService);
  private classApi = inject(ClassApiService);
  private qrGenerator = inject(QrGeneratorService);
  private realtime = inject(NotificationRealtimeService);
  private auth = inject(AuthService);
  private rubricLibraryState = inject(RubricLibraryStateService);

  private realtimeSub: Subscription | null = null;
  private pollId: number | null = null;
  private pollingRefreshInFlight = false;
  /** Minutes between background refreshes: 1, or longer after a 429 (2, 4, 8, then 15) until a refresh has none. */
  private pollMinutes = 1;
  private pollMinutesToSkip = 0;
  private refreshRateLimited = false;
  private destroyed = false;
  private pendingSubmissionCountRefresh = false;
  isButtonFabOpen = false;
  openSheetAssignment = false;
  openSheetQr = false;
  openSheetAssignmentQr = false;
  openSheetSubmission = false;

  showRubricDialog = false;
  selectedRubricAssignmentId: string | null = null;
  selectedRubricDesigner: RubricDesigner | null = null;
  selectedRubricDefaultTitle = 'Rubric';
  isRubricGenerating = false;
  isRubricAttaching = false;
  isRubricSaving = false;
  isRubricSelectorOpen = false;
  isSaveRubricToLibraryOpen = false;
  isSavingRubricToLibrary = false;
  libraryRubricName = '';
  libraryRubricDescription = '';
  private libraryRubricDraft: RubricDesigner | null = null;

  classId: string | null = null;
  isLoading = false;

  errorModal = { open: false, title: '', message: '' };

  isBannerUploading = false;

  classSummary: BackendClassSummary | null = null;

  get classTitle(): string {
    return this.classSummary?.name || '';
  }

  get classDescription(): string {
    return this.classSummary?.description || '';
  }

  get classCode(): string {
    const code = this.classSummary?.joinCode;
    return typeof code === 'string' ? code : '';
  }

  get shareLink(): string {
    const code = this.classCode;
    if (!code) return '';
    return this.qrGenerator.generateClassJoinUrl(code);
  }

  get qrValue(): string {
    const code = this.classCode;
    if (!code) return '';
    return this.qrGenerator.generateQrValue(code, true);
  }

  get selectedAssignmentTitle(): string {
    const id = this.selectedAssignmentId;
    if (!id) return '';
    const found = (this.assignments || []).find((a) => a.id === id);
    return found?.title || '';
  }

  get selectedAssignmentQrValue(): string {
    const assignment = this.selectedQrAssignmentId
      ? this.assignmentsById[this.selectedQrAssignmentId]
      : null;
    if (!assignment?.qrToken) return '';
    // A speaking assignment's QR code and link open the guest speaking page (stage 10b).
    return assignment.resourceType === 'speaking' ? this.qrGenerator.generateSpeakingAssignmentUrl(assignment.qrToken)
      : this.qrGenerator.generateAssignmentUrl(assignment.qrToken);
  }

  get selectedQrInstruction(): string {
    const assignment = this.selectedQrAssignmentId ? this.assignmentsById[this.selectedQrAssignmentId] : null;
    return assignment?.resourceType === 'speaking' ? 'Students can scan this QR code to record and upload their answer. No account needed.'
      : 'Students can scan this QR code to open the assignment.';
  }

  /** The QR button of a card: every essay card; a speaking card only while guests are allowed (its QR code is the guest link). */
  showAssignmentQr(item: { id: string; resourceType?: string }): boolean {
    return item.resourceType !== 'speaking' || this.assignmentsById[item.id]?.allowGuestSubmission === true;
  }

  get selectedQrAssignmentTitle(): string {
    return this.selectedQrAssignmentId
      ? this.assignmentsById[this.selectedQrAssignmentId]?.title || ''
      : '';
  }

  selectedAssignmentId: string | null = null;
  selectedQrAssignmentId: string | null = null;

  selectedAssignmentForEdit: BackendAssignment | null = null;
  selectedAssignmentForDuplicate: BackendAssignment | null = null;

  private assignmentsById: Record<string, BackendAssignment> = {};
  get assignmentRecords(): BackendAssignment[] { return Object.values(this.assignmentsById); }

  get assignmentDialogTitle(): string {
    return this.speaking.dialogTitle(this.selectedAssignmentForEdit ? getAssignmentCapabilities(this.selectedAssignmentForEdit).editTitle : 'Create Writing Assignment');
  }

  /** Speaking assignments (audio + speech-to-text): everything lives in the facade; the page only branches on it. */
  readonly speaking = inject(SpeakingAssignmentsFacade);
  private readonly speakingRubricChanges = this.speaking.assignmentChanged.pipe(takeUntilDestroyed())
    .subscribe((updated) => { this.assignmentsById = { ...this.assignmentsById, [updated._id]: updated }; });
  onSpeakingRubric(assignmentId: string): void {
    const found = this.assignmentsById[assignmentId];
    if (found) void this.speaking.openRubric(found);
  }

  // ---- Closing the Create/Edit Assignment dialog (desktop modal, phone/tablet sheet): one rule for backdrop, Esc, X and Cancel ----
  @ViewChild('createModalBody') private createModalBody?: ElementRef<HTMLElement>;
  @ViewChild('createSheetBody') private createSheetBody?: ElementRef<HTMLElement>;
  @ViewChild('modalWritingForm') private modalWritingForm?: AssignmentForm;
  @ViewChild('assignmentSheetForm') private sheetWritingForm?: AssignmentForm;
  @ViewChild('modalSpeakingForm') private modalSpeakingForm?: SpeakingAssignmentForm;
  @ViewChild('sheetSpeakingForm') private sheetSpeakingForm?: SpeakingAssignmentForm;
  @ViewChild(SettingsReevaluationDialog) private settingsReevaluation?: SettingsReevaluationDialog;
  /** The "Discard changes?" SweetAlert is open: further close requests (a second click, Esc) are ignored. */
  private confirmingCreateClose = false;
  /** Where focus goes back to when the dialog closes (the button that opened it). */
  private createReturnFocus: HTMLElement | null = null;
  private readonly injector = inject(Injector);

  private createDialogOpen(container: 'modal' | 'sheet'): boolean { return container === 'modal' ? this.showDialog : this.openSheetAssignment; }

  /** The form showing in that dialog: none on the choice step, the speaking form, or the writing form. */
  private createDialogForm(container: 'modal' | 'sheet'): { hasUnsavedChanges(): boolean; discardChanges(): void; busy?: () => boolean } | null {
    const step = this.speaking.step();
    if (step === 'choice' || step === 'idle') return null;
    if (step === 'speaking') return (container === 'modal' ? this.modalSpeakingForm : this.sheetSpeakingForm) ?? null;
    return (container === 'modal' ? this.modalWritingForm : this.sheetWritingForm) ?? null;
  }

  private createDialogBusy(container: 'modal' | 'sheet'): boolean {
    const writing = container === 'modal' ? this.modalWritingForm : this.sheetWritingForm;
    return Boolean(writing?.busy()) || this.speaking.busy();
  }

  /** A dialog opened from inside the form (rubric library, rubric editor) or a SweetAlert: Esc and the backdrop belong to it. */
  private createDialogCovered(container: 'modal' | 'sheet'): boolean {
    if (sweetAlertDialogOpen()) return true;
    const body = (container === 'modal' ? this.createModalBody : this.createSheetBody)?.nativeElement;
    return Boolean(body?.querySelector('[aria-modal="true"], .fixed.inset-0'));
  }

  /**
   * Backdrop, Esc and X (source 'dismiss'), or a form's Cancel ('cancel'). Nothing typed or chosen: closes at once. Unsaved input: the
   * "Discard changes?" SweetAlert, closing only on Discard. While saving, the backdrop, Esc and X do nothing (Cancel is disabled then).
   */
  async requestCloseCreateAssignment(container: 'modal' | 'sheet', source: 'dismiss' | 'cancel' = 'dismiss'): Promise<void> {
    if (!this.createDialogOpen(container) || this.confirmingCreateClose) return;
    if (source === 'dismiss' && (this.createDialogBusy(container) || this.createDialogCovered(container))) return;
    const form = this.createDialogForm(container);
    if (form?.hasUnsavedChanges()) {
      this.confirmingCreateClose = true;
      // SweetAlert's own focus restore runs 100 ms after it closes and would undo the focus return below, so this page moves focus itself.
      const focusedBefore = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      let discard = false;
      try {
        discard = await this.alert.showConfirm('Discard changes?', 'You have unsaved changes to this assignment. If you close now, they will be lost.',
          'Discard', 'Keep editing', { returnFocus: false });
      } finally {
        this.confirmingCreateClose = false;
      }
      if (!this.createDialogOpen(container)) return;
      if (!discard) {
        // Another bottom sheet's Esc handler may have unlocked the page meanwhile (every sheet listens to Esc): keep it locked.
        document.body.classList.add('overflow-hidden');
        if (focusedBefore?.isConnected) focusedBefore.focus();
        return;
      }
    }
    form?.discardChanges();
    if (container === 'modal') this.closeDialog(); else this.onCloseCreateAssignment();
  }

  /** Keeps Tab and Shift+Tab inside the open Create Assignment dialog (not while a SweetAlert has the focus). */
  @HostListener('document:keydown', ['$event'])
  onCreateDialogKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Tab' || sweetAlertDialogOpen()) return;
    const body = this.showDialog ? this.createModalBody?.nativeElement : this.openSheetAssignment ? this.createSheetBody?.nativeElement : null;
    if (!body) return;
    const focusable = Array.from(body.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'))
      .filter(el => el.offsetParent !== null || el === document.activeElement);
    if (!focusable.length) return;
    const first = focusable[0], last = focusable[focusable.length - 1];
    const inside = body.contains(document.activeElement);
    if (event.shiftKey && (document.activeElement === first || !inside)) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && (document.activeElement === last || !inside)) { event.preventDefault(); first.focus(); }
  }

  /** Opening: remember the opener, lock the page behind, and move focus to the dialog title. */
  private openCreateDialog(container: 'modal' | 'sheet'): void {
    this.createReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    document.body.classList.add('overflow-hidden');
    // After the dialog is rendered: with event coalescing (app.config) a setTimeout can run before the dialog exists.
    afterNextRender(() => document.getElementById(`create-assignment-title-${container}`)?.focus(), { injector: this.injector });
  }

  /** Closing: unlock the page and give focus back to the button that opened the dialog. */
  private releaseCreateDialog(): void {
    document.body.classList.remove('overflow-hidden');
    const target = this.createReturnFocus;
    this.createReturnFocus = null;
    if (target) setTimeout(() => target.focus());
  }

  assignments: Array<{
    id: string;
    title: string;
    dueDate: string;
    submitted: number;
    total: number;
    guestSubmitted?: number;
    status: 'pending' | 'in-progress' | 'completed';
    resourceType?: 'essay' | 'flashcard' | 'worksheet' | 'speaking';
    resourceId?: string;
    instructions?: string;
    /** Writing and speaking: e.g. "AI: Balanced"; null otherwise. */
    aiGradingLabel?: string | null;
  }> = [];

  /** The last submission activity read for this class. Kept when a refresh fails, so known numbers never drop to 0. */
  private classActivity: ClassSubmissionActivity[] = [];
  private studentSubmissionStatsById: Record<string, { assignmentIds: Set<string>; lastActivityMs: number }> = {};

  async ngOnInit() {
    void this.speaking.load();
    this.destroyed = false;
    this.classId = this.route.snapshot.paramMap.get('slug');
    const RESERVED = ['student-profile', 'student-submissions'];
    if (!this.classId || RESERVED.includes(this.classId)) {
      this.classId = null;
      return;
    }
    const viewer = await this.auth.getMeProfile().catch(() => null);
    if (this.destroyed) return;
    if (viewer?.role !== 'teacher') {
      if (viewer?.role === 'student' && this.classId) {
        await this.router.navigate(['/student/classroom', this.classId]);
      }
      return;
    }
    await this.loadClassSummary();
    await this.loadStudents();
    await this.loadAssignments();

    /** Auto-open flashcard assign modal when returning from flashcard library */
    const openAssign = this.route.snapshot.queryParamMap.get('openFlashcardAssignModal') === 'true';
    const presetId = this.route.snapshot.queryParamMap.get('preselectedSetId') || null;
    if (openAssign) {
      this.flashcardPreselectedSetId = presetId;
      this.showFlashcardModal = true;
    }

    /** Auto-open worksheet assign modal when returning from worksheet library */
    const openWorksheetAssign = this.route.snapshot.queryParamMap.get('openWorksheetAssignModal') === 'true';
    const presetWorksheetId = this.route.snapshot.queryParamMap.get('preselectedWorksheetId') || null;
    if (openWorksheetAssign) {
      this.preselectedWorksheetId = presetWorksheetId;
      this.showWorksheetModal = true;
    }

    if (this.destroyed) return;
    this.realtime.connect();

    this.realtimeSub?.unsubscribe();
    this.realtimeSub = this.realtime.notifications$.subscribe((n: any) => {
      if (!n) return;
      
      if (n.type === 'assignment_submitted') {
        const classId = this.classId;
        const eventClassId = n?.data?.classId ? String(n.data.classId) : '';
        if (!classId || !eventClassId || eventClassId !== classId) return;
        const assignmentId = n?.data?.assignmentId ? String(n.data.assignmentId) : '';
        this.scheduleSubmissionCountRefresh(assignmentId);
      }
      
      if (n.type === 'student_joined' || n.event === 'student_joined') {
        const classId = this.classId;
        const eventClassId = n?.data?.classId || n?.classId ? String(n?.data?.classId || n?.classId) : '';
        if (!classId || !eventClassId || eventClassId !== classId) return;
        
        // Refresh students list and class summary when a student joins
        void this.loadStudents(true);
        void this.loadClassSummary(true);
        void this.loadAssignments();
      }
    });

    if (!this.destroyed) this.startPolling();
  }

  ngOnDestroy() {
    this.destroyed = true;
    this.realtimeSub?.unsubscribe();
    this.realtimeSub = null;

    if (this.pollId !== null) {
      window.clearInterval(this.pollId);
      this.pollId = null;
    }
  }

  private scheduleSubmissionCountRefresh(assignmentId: string): void {
    if (this.pendingSubmissionCountRefresh) return;
    this.pendingSubmissionCountRefresh = true;

    window.setTimeout(() => {
      this.pendingSubmissionCountRefresh = false;
      if (this.destroyed) return;
      if (assignmentId) {
        void this.refreshAssignmentSubmissionCount(assignmentId);
        return;
      }
      void this.loadAssignments();
    }, 600);
  }

  private startPolling(): void {
    if (this.pollId !== null) return;
    this.pollId = window.setInterval(() => {
      if (this.pollMinutesToSkip > 0) {
        this.pollMinutesToSkip -= 1;
        return;
      }
      try {
        if (document.visibilityState !== 'visible') return;
      } catch {
        // ignore
      }
      if (this.destroyed || this.pollingRefreshInFlight) return;
      this.pollingRefreshInFlight = true;
      this.refreshRateLimited = false;
      void Promise.all([this.loadClassSummary(true), this.loadStudents(true, true), this.loadAssignments(true)])
        .finally(() => {
          this.pollingRefreshInFlight = false;
          this.pollMinutes = this.refreshRateLimited ? Math.min(this.pollMinutes * 2, 15) : 1;
          this.pollMinutesToSkip = this.pollMinutes - 1;
        });
    }, 60000);
  }

  /** Remembers a 429, so the background refresh slows down (the browser cannot read the server's Retry-After). */
  private noteRateLimit(err: unknown): boolean {
    const limited = err instanceof HttpErrorResponse && err.status === 429;
    if (limited) this.refreshRateLimited = true;
    return limited;
  }

  private async refreshAssignmentSubmissionCount(assignmentId: string): Promise<void> {
    const classId = this.classId;
    if (!classId || !assignmentId) return;

    const idx = (this.assignments || []).findIndex((a) => a.id === assignmentId);
    if (idx < 0) {
      await this.loadAssignments();
      return;
    }

    // The backend owns the current-roster numerator and denominator for every
    // resource type. Historical submission endpoints must not overwrite it.
    await this.loadAssignments();
  }

  private async loadClassSummary(forceRefresh = false) {
    const classId = this.classId;
    if (!classId) return;
    try {
      this.classSummary = await this.classApi.getClassSummary(classId, { forceRefresh });
    } catch (err: any) {
      this.noteRateLimit(err);
      if (err instanceof HttpErrorResponse && err.status === 404) {
        const errorMessage = err?.error?.message || err?.message || '';
        if (errorMessage.toLowerCase().includes('class not found')) {
          this.alert.showError('Class not found', 'Your class data was reset. Please navigate to My Classes.');
          this.router.navigate(['/teacher/my-classes']);
          return;
        }
      }
      if (!this.classSummary) {
        this.classSummary = null;
      }
    }
  }

  async onBannerSelected(event: Event): Promise<void> {
    const classId = this.classId;
    if (!classId) return;

    const input = event && event.target ? (event.target as HTMLInputElement) : null;
    const file = input && input.files && input.files.length ? input.files[0] : null;
    if (!file) return;

    const prevUrl = this.classSummary?.bannerUrl || '';
    const previewUrl = URL.createObjectURL(file);

    if (this.classSummary) {
      this.classSummary = { ...this.classSummary, bannerUrl: previewUrl };
    }

    this.isBannerUploading = true;
    try {
      const uploaded = await this.classApi.uploadBanner(classId, file);

      this.classApi.invalidateTeacherClassesList();
      if (this.classId) {
        this.classApi.invalidateClassSummary(this.classId);
      }

      await this.loadClassSummary(true);
      this.alert.showToast('Banner updated', 'success');
    } catch (err: any) {
      if (this.classSummary) {
        this.classSummary = { ...this.classSummary, bannerUrl: prevUrl };
      }
      this.errorModal = { open: true, title: 'Failed to update banner', message: err?.message || 'Please try again' };
    } finally {
      this.isBannerUploading = false;
      try {
        URL.revokeObjectURL(previewUrl);
      } catch {
        // ignore
      }
      if (input) {
        input.value = '';
      }
    }
  }

  async onAssignmentRubricAttachFile(file: File) {
    const assignmentId = this.selectedRubricAssignmentId;
    if (!assignmentId) return;
    if (!file) return;
    if (this.isRubricAttaching) return;

    const name = String((file as any)?.name || '').toLowerCase();
    const ext = name.includes('.') ? name.slice(name.lastIndexOf('.')) : '';
    if (ext !== '.docx' && ext !== '.xlsx') {
      this.alert.showWarning('Unsupported file', 'Please upload a DOCX or XLSX rubric template.');
      return;
    }

    this.isRubricAttaching = true;
    try {
      this.alert.showToast('Analyzing rubric file...', 'info');
      const parsed = await this.rubricApi.parseRubricTemplate(file);

      const levels = Array.isArray(parsed?.levels) ? parsed.levels : [];
      const criteria = Array.isArray(parsed?.criteria) ? parsed.criteria : [];

      this.selectedRubricDesigner = {
        title: typeof parsed?.title === 'string' && parsed.title.trim().length
          ? parsed.title
          : (this.selectedRubricDefaultTitle || 'Rubric'),
        levels: levels.map((l: any) => ({
          title: String(l?.name || ''),
          maxPoints: Number(l?.score) || 0
        })),
        criteria: criteria.map((c: any) => ({
          title: String(c?.title || ''),
          weight: c?.weight,
          cells: (Array.isArray(c?.descriptions) ? c.descriptions : []).map((x: any) => String(x ?? ''))
        }))
      };

      this.alert.showToast('Rubric parsed', 'success');
    } catch (err: any) {
      this.errorModal = { open: true, title: 'Attach rubric failed', message: err?.error?.message || err?.message || 'Please try again' };
    } finally {
      this.isRubricAttaching = false;
    }
  }

  private mapAssignment(a: BackendAssignment) {
    const deadline = a.deadline ? new Date(a.deadline) : null;
    const dueDate = deadline ? deadline.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: '2-digit' }) : '';
    const status: 'pending' | 'in-progress' | 'completed' = deadline && deadline.getTime() < Date.now() ? 'completed' : 'pending';

    return {
      id: a._id,
      title: a.title,
      dueDate,
      // Use backend-computed count (correct for essay, flashcard, and worksheet)
      submitted: typeof a.submitted === 'number' ? a.submitted : 0,
      total: typeof a.total === 'number' ? a.total : this.studentsCount,
      status,
      resourceType: a.resourceType,
      resourceId: a.resourceId,
      instructions: a.instructions?.trim() || undefined,
      aiGradingLabel: aiGradingLabel(a),
    };
  }

  /** "Upload student work" dialog: the assignment it is open for (null when closed). */
  uploadWorkAssignmentId: string | null = null;
  get uploadWorkAssignmentTitle(): string {
    return this.uploadWorkAssignmentId ? this.assignmentsById[this.uploadWorkAssignmentId]?.title || '' : '';
  }
  openUploadWork(assignmentId: string): void { this.uploadWorkAssignmentId = assignmentId; }
  onUploadWorkClosed(event: { saved: number }): void {
    const assignmentId = this.uploadWorkAssignmentId;
    this.uploadWorkAssignmentId = null;
    if (event.saved > 0 && assignmentId) void this.refreshAssignmentSubmissionCount(assignmentId);
  }

  // ---- Stage 9: a teacher uploads students' recordings (the speaking card's "Upload work") ----
  private readonly audioConfig = inject(AudioConfigService);
  speakingUploadAssignmentId: string | null = null;
  get speakingUploadTitle(): string {
    return this.speakingUploadAssignmentId ? this.assignmentsById[this.speakingUploadAssignmentId]?.title || '' : '';
  }
  /** The assignment's own maximum length (or the policy's) and the file limit, for the recording picker. */
  get speakingUploadLimits(): SpeakingLimits | null {
    if (!this.speakingUploadAssignmentId) return null;
    const own = this.assignmentsById[this.speakingUploadAssignmentId]?.speaking?.maxRecordingSeconds;
    return { maxRecordingSeconds: own ?? this.audioConfig.maxMinutes() * 60, minDurationSeconds: 5, maxFileBytes: this.audioConfig.maxFileBytes() };
  }
  /** The submissions dialog of a speaking assignment reads the speaking uploads. */
  get selectedIsSpeaking(): boolean {
    return !!this.selectedAssignmentId && this.assignmentsById[this.selectedAssignmentId]?.resourceType === 'speaking';
  }
  openSpeakingUpload(assignmentId: string): void { this.speakingUploadAssignmentId = assignmentId; }
  onSpeakingUploadClosed(event: { saved: number }): void {
    const assignmentId = this.speakingUploadAssignmentId;
    this.speakingUploadAssignmentId = null;
    if (event.saved > 0 && assignmentId) void this.refreshAssignmentSubmissionCount(assignmentId);
  }

  openAssignmentQr(assignmentId: string): void {
    const assignment = this.assignmentsById[assignmentId];
    if (!assignment?.qrToken) {
      this.alert.showWarning('QR unavailable', 'Please refresh the assignment list and try again.');
      return;
    }

    this.selectedQrAssignmentId = assignmentId;
    if (this.device.isMobile() || this.device.isTablet()) {
      document.body.classList.add('overflow-hidden');
      this.openSheetAssignmentQr = true;
      return;
    }
    this.showDialogQRAssignment = true;
  }

  closeAssignmentQr(): void {
    document.body.classList.remove('overflow-hidden');
    this.showDialogQRAssignment = false;
    this.openSheetAssignmentQr = false;
    this.selectedQrAssignmentId = null;
  }

  /** background: the minute refresh. Its 429s keep the page as it is, without a popup. */
  async loadAssignments(background = false) {
    const classId = this.classId;
    if (!classId) return;

    if (this.isLoading) return;
    this.isLoading = true;
    try {
      const assignments = await this.assignmentApi.getClassAssignments(classId);

      this.assignmentsById = (assignments || []).reduce((acc, a) => {
        acc[a._id] = a;
        return acc;
      }, {} as Record<string, BackendAssignment>);

      this.assignments = (assignments || []).map((a) => this.mapAssignment(a));

      // The last known numbers first, then the new ones: nothing drops to 0 while they load or when they fail.
      this.applyClassActivity();
      try {
        this.classActivity = await this.classApi.getSubmissionActivity(classId);
        this.applyClassActivity();
      } catch (err) {
        this.noteRateLimit(err);
      }
    } catch (err: any) {
      if (err instanceof HttpErrorResponse && err.status === 404) {
        const errorMessage = err?.error?.message || err?.message || '';
        if (errorMessage.toLowerCase().includes('class not found')) {
          this.alert.showError('Class not found', 'Your class data was reset. Please navigate to My Classes.');
          this.router.navigate(['/teacher/my-classes']);
          return;
        }
      }
      if (this.noteRateLimit(err) && background) return;
      this.errorModal = { open: true, title: 'Failed to load assignments', message: err?.message || 'Please try again' };
    } finally {
      this.isLoading = false;
    }
  }

  /** rubricPostponed: the teacher was told that an uploaded file gave no rubric, and chose "Not now". */
  async onAssignmentCreated(created: BackendAssignment, rubricPostponed = false) {
    this.closeDialog();
    this.onCloseCreateAssignment();
    if (this.classId) {
      this.classApi.invalidateClassSummary(this.classId);
    }
    this.classApi.invalidateTeacherClassesList();
    await this.loadAssignments();

    const assignmentId = created?._id ? String(created._id) : '';
    // A rubric applied from a reference file while creating is already reviewed: no editor to open.
    const hasRubric = Array.isArray(created?.rubrics?.criteria) && created.rubrics.criteria.length > 0;
    if (assignmentId && getAssignmentCapabilities(created).writingControls && !hasRubric && !rubricPostponed) {
      const chosen = this.rubricLibraryState.consumeForAssignment();
      if (chosen) {
        // "Use" in the rubric library: a copy to review, saved when the teacher applies it.
        this.showRubricEditor(created, structuredClone(rubricDataToDesigner(chosen.rubricData, chosen.name)));
      } else await this.openRubricForAssignment(assignmentId);
    }
  }

  onOpenRubric(assignmentId: string) {
    this.openRubricForAssignment(assignmentId);
  }

  private async openRubricForAssignment(assignmentId: string) {
    let a = this.assignmentsById[assignmentId];

    try {
      const fresh = await this.assignmentApi.getAssignmentByIdForTeacher(assignmentId);
      if (fresh && fresh._id) {
        this.assignmentsById[fresh._id] = fresh;
        a = fresh;
      }
    } catch (err: any) {
      const msg = err?.error?.message || err?.message || 'Please try again';
      this.errorModal = { open: true, title: 'Failed to load rubric', message: msg };
      return;
    }

    if (!a) {
      this.alert.showWarning('Not found', 'Assignment not found.');
      return;
    }

    this.showRubricEditor(a, this.parseRubricDesignerFromAssignment(a));
  }

  private showRubricEditor(a: BackendAssignment, designer: RubricDesigner | null): void {
    this.selectedRubricAssignmentId = a._id;
    this.selectedRubricDefaultTitle = a.title ? `Rubric: ${a.title}` : 'Rubric';
    this.selectedRubricDesigner = designer;
    this.showRubricDialog = true;
  }

  closeRubricDialog() {
    this.showRubricDialog = false;
    this.selectedRubricAssignmentId = null;
    this.selectedRubricDesigner = null;
    this.isRubricGenerating = false;
    this.isRubricSelectorOpen = false;
    this.isSaveRubricToLibraryOpen = false;
  }

  async onAssignmentRubricGenerateAi(prompt: string) {
    const assignmentId = this.selectedRubricAssignmentId;
    if (!assignmentId) return;
    if (this.isRubricGenerating) return;

    const p = String(prompt || '').trim();
    if (!p) {
      this.alert.showWarning('Prompt required', 'Please enter a prompt to generate a rubric.');
      return;
    }

    this.isRubricGenerating = true;
    try {
      const designer = await this.assignmentApi.generateRubricDesignerFromPrompt(assignmentId, p);
      this.selectedRubricDesigner = this.normalizeRubricDesigner(designer, this.selectedRubricDefaultTitle);
      this.alert.showToast('Rubric generated', 'success');
    } catch (err: any) {
      this.errorModal = { open: true, title: 'Generate Rubric failed', message: err?.error?.message || err?.message || 'Please try again' };
    } finally {
      this.isRubricGenerating = false;
    }
  }

  async onSaveAssignmentRubric(designer: RubricDesigner) {
    const assignmentId = this.selectedRubricAssignmentId;
    if (!assignmentId) return;
    if (!designer) return;

    if (this.isRubricSaving) return;
    this.isRubricSaving = true;
    try {
      const normalizedDesigner = this.normalizeRubricDesigner(designer, this.selectedRubricDefaultTitle);
      const rubrics = this.toAssignmentRubrics(normalizedDesigner);

      const updated = await this.assignmentApi.updateAssignment(assignmentId, {
        rubrics,
        rubric: normalizedDesigner
      });
      if (updated && updated._id) {
        this.assignmentsById[updated._id] = updated;
      }
      this.alert.showToast('Rubric saved', 'success');
      this.closeRubricDialog();
      await this.loadAssignments();
    } catch (err: any) {
      this.errorModal = { open: true, title: 'Save rubric failed', message: err?.error?.message || err?.message || 'Please try again' };
    } finally {
      this.isRubricSaving = false;
    }
  }

  openExistingRubricSelector(): void {
    this.isRubricSelectorOpen = true;
  }

  async useExistingRubric(saved: SavedRubric): Promise<void> {
    if (this.selectedRubricDesigner) {
      const confirmed = await this.alert.showConfirm(
        'Replace assignment rubric?',
        `This assignment already has a rubric. Replace it with “${saved.name}”?`
      );
      if (!confirmed) return;
    }
    this.selectedRubricDesigner = structuredClone(rubricDataToDesigner(saved.rubricData, saved.name));
    this.isRubricSelectorOpen = false;
    this.alert.showToast('Saved rubric copied into assignment', 'success');
  }

  openSaveRubricToLibrary(designer: RubricDesigner): void {
    this.libraryRubricDraft = structuredClone(designer);
    this.libraryRubricName = this.selectedRubricDefaultTitle.replace(/^Rubric:\s*/, '').trim() || 'Assignment Rubric';
    this.libraryRubricDescription = '';
    this.isSaveRubricToLibraryOpen = true;
  }

  async saveCurrentRubricToLibrary(): Promise<void> {
    if (this.isSavingRubricToLibrary || !this.libraryRubricDraft || !this.libraryRubricName.trim()) return;
    this.isSavingRubricToLibrary = true;
    try {
      const saved = await this.rubricApi.createSavedRubric({
        name: this.libraryRubricName.trim(),
        description: this.libraryRubricDescription.trim() || undefined,
        rubricData: designerToRubricData(this.libraryRubricDraft)
      });
      this.rubricLibraryState.upsert(saved);
      this.isSaveRubricToLibraryOpen = false;
      this.libraryRubricDraft = null;
      this.alert.showToast('Rubric saved to library', 'success');
    } catch (err: any) {
      this.alert.showError('Unable to save rubric', err?.error?.message || 'Please review the rubric and try again.');
    } finally {
      this.isSavingRubricToLibrary = false;
    }
  }

  private parseRubricDesignerFromAssignment(a: BackendAssignment): RubricDesigner | null {
    const fromRubrics = this.parseRubricDesignerFromRubricsField((a as any)?.rubrics, a.title);
    if (fromRubrics) return this.normalizeRubricDesigner(fromRubrics, a.title ? `Rubric: ${a.title}` : 'Rubric');
    const legacy = this.parseLegacyRubricDesigner((a as any)?.rubric, a.title);
    return legacy ? this.normalizeRubricDesigner(legacy, a.title ? `Rubric: ${a.title}` : 'Rubric') : null;
  }

  private normalizeRubricDesigner(input: any, defaultTitle: string): RubricDesigner {
    const d = input && typeof input === 'object' ? input : {};
    const titleRaw = typeof d.title === 'string' ? d.title : '';
    const title = titleRaw.trim().length ? titleRaw.trim() : String(defaultTitle || 'Rubric');

    const levelsCandidate = Array.isArray(d.levels)
      ? d.levels
      : (d.levels && typeof d.levels === 'object' ? Object.values(d.levels) : null);

    const criteriaCandidate = Array.isArray(d.criteria)
      ? d.criteria
      : (d.criteria && typeof d.criteria === 'object' ? Object.values(d.criteria) : null);

    const safeCriteriaRaw = Array.isArray(criteriaCandidate) ? criteriaCandidate : [];

    let inferredLevelCount = 0;
    if (safeCriteriaRaw.length) {
      const firstRow: any = safeCriteriaRaw[0] && typeof safeCriteriaRaw[0] === 'object' ? safeCriteriaRaw[0] : {};
      const cellsCandidate = Array.isArray(firstRow.cells)
        ? firstRow.cells
        : (firstRow.cells && typeof firstRow.cells === 'object' ? Object.values(firstRow.cells) : null);
      inferredLevelCount = Array.isArray(cellsCandidate) ? cellsCandidate.length : 0;
    }

    const levelCount = Array.isArray(levelsCandidate)
      ? levelsCandidate.length
      : (inferredLevelCount > 0 ? inferredLevelCount : 4);

    const levelsRaw = Array.isArray(levelsCandidate)
      ? levelsCandidate
      : Array.from({ length: Math.min(6, Math.max(1, levelCount)) }).map(() => ({ title: '', maxPoints: 0 }));

    const levels = levelsRaw
      .map((l: any) => ({
        title: typeof l?.title === 'string' ? String(l.title) : String(l?.title || ''),
        maxPoints: Number(l?.maxPoints) || 0
      }))
      .slice(0, 6);

    const criteria = (safeCriteriaRaw.length ? safeCriteriaRaw : [{ title: '', cells: [] }])
      .map((c: any) => {
        const rawCells = Array.isArray(c?.cells)
          ? c.cells
          : (c?.cells && typeof c.cells === 'object' ? Object.values(c.cells) : []);
        const cells = Array.isArray(rawCells) ? rawCells.map((x: any) => String(x ?? '')) : [];
        const padded = Array.from({ length: levels.length }).map((_, i) => String(cells[i] ?? ''));
        return {
          ...(c?.id ? { id: String(c.id) } : {}),
          title: typeof c?.title === 'string' ? String(c.title) : String(c?.title || ''),
          weight: Number(c?.weight) || 0,
          cells: padded
        };
      })
      .slice(0, 50);

    return { title, totalPoints: Number(d.totalPoints) || 100, levels, criteria };
  }

  private parseRubricDesignerFromRubricsField(value: any, assignmentTitle: string): RubricDesigner | null {
    const obj = value && typeof value === 'object' ? value : null;
    const criteriaRaw = Array.isArray(obj?.criteria) ? obj.criteria : null;
    if (!criteriaRaw) return null;

    // Collect a stable ordered list of level titles from the first criteria row.
    const first = criteriaRaw[0] && typeof criteriaRaw[0] === 'object' ? criteriaRaw[0] : null;
    const levelsRaw = Array.isArray((first as any)?.levels) ? (first as any).levels : [];
    if (!levelsRaw.length) return null;

    const levels = levelsRaw.map((l: any) => ({
      title: typeof l?.title === 'string' ? String(l.title) : '',
      maxPoints: Number(l?.score) || 0
    }));

    const criteria = criteriaRaw.map((c: any) => {
      const rowLevels = Array.isArray(c?.levels) ? c.levels : [];
      return {
        ...(c?.id ? { id: String(c.id) } : {}),
        title: typeof c?.name === 'string' ? String(c.name) : '',
        weight: Number(c?.weight) || 0,
        cells: levels.map((_lvl: any, i: number) => String(rowLevels[i]?.description ?? ''))
      };
    });

    return {
      title: assignmentTitle ? `Rubric: ${assignmentTitle}` : 'Rubric',
      totalPoints: Number(obj.totalPoints) || 100,
      levels,
      criteria
    };
  }

  private parseLegacyRubricDesigner(value: any, assignmentTitle: string): RubricDesigner | null {
    if (!value) return null;
    const obj = typeof value === 'string' ? this.safeJsonParse(value) : value;
    if (!obj || typeof obj !== 'object') return null;

    const title = typeof (obj as any).title === 'string'
      ? String((obj as any).title)
      : (assignmentTitle ? `Rubric: ${assignmentTitle}` : 'Rubric');
    const levels = Array.isArray((obj as any).levels) ? (obj as any).levels : null;
    const criteria = Array.isArray((obj as any).criteria) ? (obj as any).criteria : null;
    if (!levels || !criteria) return null;

    return {
      title,
      totalPoints: Number((obj as any).totalPoints) || 100,
      levels: levels.map((l: any) => ({
        title: typeof l?.title === 'string' ? String(l.title) : '',
        maxPoints: Number(l?.maxPoints) || 0
      })),
      criteria: criteria.map((c: any) => ({
        ...(c?.id ? { id: String(c.id) } : {}),
        title: typeof c?.title === 'string' ? String(c.title) : '',
        weight: Number(c?.weight) || 0,
        cells: Array.isArray(c?.cells) ? c.cells.map((x: any) => String(x ?? '')) : []
      }))
    };
  }

  private toAssignmentRubrics(designer: RubricDesigner): any {
    const levels = Array.isArray(designer?.levels) ? designer.levels : [];
    const criteria = Array.isArray(designer?.criteria) ? designer.criteria : [];

    return {
      totalPoints: 100,
      criteria: criteria.map((row: any) => ({
        ...(row?.id ? { id: String(row.id) } : {}),
        name: typeof row?.title === 'string' ? row.title : '',
        weight: Number(row?.weight) || 0,
        levels: levels.map((lvl: any, i: number) => ({
          title: typeof lvl?.title === 'string' ? lvl.title : '',
          score: Number(lvl?.maxPoints) || 0,
          description: String(Array.isArray(row?.cells) ? (row.cells[i] ?? '') : '')
        }))
      }))
    };
  }

  private safeJsonParse(value: string): any {
    try {
      return JSON.parse(value);
    } catch {
      return null;
    }
  }

  /** An edit saved changed AI settings: offer to re-evaluate what was graded with the old ones (nothing opens when there is none). */
  onAiGradingSaved(assignmentId: string): void {
    void this.settingsReevaluation?.offer(assignmentId);
  }

  async onAssignmentUpdated(_updated: BackendAssignment) {
    this.closeDialog();
    this.onCloseCreateAssignment();

    if (this.classId) {
      this.classApi.invalidateClassSummary(this.classId);
    }
    this.classApi.invalidateTeacherClassesList();

    if (_updated?._id) {
      this.assignmentsById[_updated._id] = _updated;
      const mapped = this.mapAssignment(_updated);
      const idx = (this.assignments || []).findIndex((a) => a.id === _updated._id);
      if (idx >= 0) {
        this.assignments[idx] = {
          ...this.assignments[idx],
          ...mapped
        };
      }
    }

    await this.loadAssignments();
  }

  students: Array<{
    id: string;
    name: string;
    image: string;
    status: 'ACTIVE' | 'INVITED';
    submitted: number;
    total: number;
    lastActivity: string;
    progress: BackendClassStudent['progress'];
  }> = [];

  get studentsCount(): number {
    return this.students.length;
  }

  get assignmentsCount(): number {
    return this.assignments.length;
  }

  get totalSubmissions(): number {
    const sum = (this.assignments || []).reduce((acc, a) => acc + (Number.isFinite(a.submitted) ? a.submitted : 0), 0);
    return Number.isFinite(sum) ? sum : 0;
  }

  private mapStudent(s: BackendClassStudent) {
    const joined = s.joinedAt ? new Date(s.joinedAt) : null;
    const lastActivity = joined ? joined.toLocaleDateString() : '';
    return {
      id: s.id,
      name: s.name,
      image: 'img/default-img.png',
      status: (joined ? 'ACTIVE' : 'INVITED') as 'ACTIVE' | 'INVITED',
      submitted: 0,
      total: 0,
      lastActivity,
      progress: s.progress || null
    };
  }

  /** Guests per assignment, and each student's assignments and latest activity, for the assignments on the page. */
  private applyClassActivity(): void {
    const byAssignment = new Map(this.classActivity.map((entry) => [entry.assignmentId, entry]));
    const stats: typeof this.studentSubmissionStatsById = {};
    for (const item of this.assignments) {
      const activity = byAssignment.get(item.id);
      // Guests are separate submission records; the class fraction stays the server's current-roster progress.
      item.guestSubmitted = activity?.guestSubmissions;
      for (const { studentId, lastActivityAt } of activity?.students ?? []) {
        const student = (stats[studentId] ??= { assignmentIds: new Set<string>(), lastActivityMs: 0 });
        student.assignmentIds.add(item.id);
        student.lastActivityMs = Math.max(student.lastActivityMs, lastActivityAt ? new Date(lastActivityAt).getTime() : 0);
      }
    }
    this.studentSubmissionStatsById = stats;
    this.applyStudentStats();
  }

  private applyStudentStats() {
    const totalAssignments = (this.assignments || []).length;
    const stats = this.studentSubmissionStatsById || {};

    this.students = (this.students || []).map((s) => {
      const st = stats[s.id];
      const submitted = st ? st.assignmentIds.size : 0;
      const lastActivity = st && st.lastActivityMs
        ? new Date(st.lastActivityMs).toLocaleDateString()
        : s.lastActivity;

      return {
        ...s,
        submitted,
        total: totalAssignments,
        lastActivity
      };
    });
  }

  private async loadStudents(forceRefresh = false, background = false) {
    const classId = this.classId;
    if (!classId) return;
    try {
      const students = await this.classApi.getClassStudents(classId, { forceRefresh });
      this.students = (students || []).map((s) => this.mapStudent(s));
      this.applyStudentStats();
    } catch (err: any) {
      if (err instanceof HttpErrorResponse && err.status === 404) {
        const errorMessage = err?.error?.message || err?.message || '';
        if (errorMessage.toLowerCase().includes('class not found')) {
          this.alert.showError('Class not found', 'Your class data was reset. Please navigate to My Classes.');
          this.router.navigate(['/teacher/my-classes']);
          return;
        }
      }
      if (this.noteRateLimit(err) && background) return;
      this.alert.showError('Failed to load students', err?.error?.message || err?.message || 'Please try again');
    }
  }

  async onRemoveStudent(studentId: string, studentName: string) {
    const classId = this.classId;
    if (!classId) return;

    const ok = await this.alert.showConfirm(
      'Remove student?',
      `This will remove ${studentName} from this class.`,
      'Yes, remove',
      'Cancel'
    );
    if (!ok) return;

    const prevStudents = [...(this.students || [])];

    try {
      await this.classApi.removeStudentFromClass(classId, studentId);

      this.students = (this.students || []).filter((s) => s.id !== studentId);

      await this.loadClassSummary();
      await this.loadStudents();
      await this.loadAssignments();

      this.alert.showSuccess('Removed', 'Student removed from the class.');
    } catch (err: any) {
      this.students = prevStudents;
      this.errorModal = { open: true, title: 'Failed to remove student', message: err?.error?.message || err?.message || 'Please try again' };
    }
  }

  private resourceState = inject(ResourceStateService);

  constructor() {}

  toMyClasses() {
    this.router.navigate(['/teacher/my-classes']);
  }

  toStudentProfile(studentId: string) {
    this.router.navigate(['/teacher/my-classes/detail/student-profile', studentId], {
      queryParams: {
        classId: this.classId || undefined
      }
    });
  }

  openLearningTools() {
    this.showLearningTools = true;
  }

  onToolSelected(tool: string) {
    if (tool === 'flashcards:create') {
      this.showLearningTools = false;
      this.router.navigate(['/flashcards/create'], {
        queryParams: { returnToClassId: this.classId ?? undefined },
      });
      return;
    }

    if (tool === 'flashcards') {
      this.showLearningTools = false;
      this.flashcardPreselectedSetId = null;
      this.showFlashcardModal = true;
      return;
    }

    if (tool === 'worksheet:create') {
      this.showLearningTools = false;
      this.router.navigate(['/worksheets/create'], {
        queryParams: { returnToClassId: this.classId ?? undefined },
      });
      return;
    }

    if (tool === 'worksheet:assign' || tool === 'worksheet') {
      this.showLearningTools = false;
      this.preselectedWorksheetId = null;
      this.showWorksheetModal = true;
    }
  }

  onAddAssignment() {
    this.selectedAssignmentForEdit = null;
    this.speaking.startCreate();
    this.showDialog = true;
    this.openCreateDialog('modal');
  }

  onEditAssignment(assignmentId: string) {
    const found = this.assignmentsById[assignmentId];
    if (!found) return;
    this.selectedAssignmentForEdit = found;
    this.speaking.startEdit(found);
    this.showDialog = true;
    this.openCreateDialog('modal');
  }

  onOpenEditAssignmentSheet(assignmentId: string) {
    const found = this.assignmentsById[assignmentId];
    if (!found) return;
    this.selectedAssignmentForEdit = found;
    this.speaking.startEdit(found);
    this.openSheetAssignment = true;
    this.openCreateDialog('sheet');
  }

  async onDeleteAssignment(assignmentId: string) {
    const ok = await this.alert.showConfirm(
      'Delete assignment?',
      'This will remove the assignment from your class.',
      'Yes, delete',
      'Cancel'
    );
    if (!ok) return;

    const prevAssignments = [...(this.assignments || [])];
    const prevAssignmentsById = { ...this.assignmentsById };

    try {
      await this.assignmentApi.deleteAssignment(assignmentId);

      this.assignments = (this.assignments || []).filter((a) => a.id !== assignmentId);
      delete this.assignmentsById[assignmentId];

      if (this.classId) {
        this.classApi.invalidateClassSummary(this.classId);
      }
      this.classApi.invalidateTeacherClassesList();

      this.alert.showSuccess('Deleted', 'Assignment deleted successfully.');
      this.resourceState.notifyAssignmentDeleted(assignmentId);
    } catch (err: any) {
      this.assignments = prevAssignments;
      this.assignmentsById = prevAssignmentsById;
      this.errorModal = { open: true, title: 'Failed to delete assignment', message: err?.error?.message || err?.message || 'Please try again' };
    }
  }

  onOpenSubmission(assignmentId: string) {
    const assignment = this.assignmentsById[assignmentId];
    if (assignment?.resourceType === 'flashcard' && assignment.resourceId) {
      this.router.navigate(['/flashcards', assignment.resourceId, 'report'], {
        queryParams: { assignmentId }
      });
      return;
    }
    if (assignment?.resourceType === 'worksheet' && assignment.resourceId) {
      this.router.navigate(['/worksheets', assignment.resourceId, 'report'], {
        queryParams: { assignmentId }
      });
      return;
    }

    this.selectedAssignmentId = assignmentId;
    this.showDialogSubmission = true;
  }

  /** The whole-assignment report (essay assignments only; the button is not shown for worksheets or flashcards). */
  openAssignmentReport(assignmentId: string) {
    void this.router.navigate(['/teacher/assignment-report', assignmentId]);
  }

  onOpenQRClasses() {
    this.showDialogQRClasses = true;
  }

  closeDialog() {
    const wasOpen = this.showDialog;
    this.showDialog = false;
    this.selectedAssignmentForEdit = null;
    this.speaking.reset();
    if (wasOpen) this.releaseCreateDialog();
  }

  closeDialogSubmission() {
    this.showDialogSubmission = false;
    this.selectedAssignmentId = null;
  }

  openDuplicateAssignment(assignmentId: string): void {
    const assignment = this.assignmentsById[assignmentId];
    if (!assignment) {
      this.alert.showWarning('Assignment unavailable', 'Refresh the class and try again.');
      return;
    }
    this.selectedAssignmentForDuplicate = assignment;
    this.showDuplicateDialog = true;
  }

  closeDuplicateAssignment(): void {
    this.showDuplicateDialog = false;
    this.selectedAssignmentForDuplicate = null;
  }

  async onAssignmentDuplicated(event: AssignmentDuplicatedEvent): Promise<void> {
    const { assignment, targetClassId } = event;
    this.closeDuplicateAssignment();
    this.classApi.invalidateClassSummary(targetClassId);
    this.classApi.invalidateTeacherClassesList();
    this.alert.showToast('Assignment duplicated successfully.', 'success');

    if (targetClassId !== this.classId) {
      await this.router.navigate(['/teacher/my-classes/detail', targetClassId]);
      return;
    }

    this.assignmentsById = { ...this.assignmentsById, [assignment._id]: assignment };
    this.assignments = [{ ...this.mapAssignment(assignment), total: this.studentsCount }, ...this.assignments];
  }

  async onSubmissionRemoved(): Promise<void> {
    if (this.classId) this.classApi.clearClassCache(this.classId);
    await Promise.all([this.loadAssignments(), this.loadClassSummary(true)]);
  }

  closeDialogQRClasses() {
    this.showDialogQRClasses = false;
  }

  onCloseCreateAssignment() {
    const wasOpen = this.openSheetAssignment;
    document.body.classList.remove('overflow-hidden');
    this.openSheetAssignment = false;
    this.selectedAssignmentForEdit = null;
    this.speaking.reset();
    if (wasOpen) this.releaseCreateDialog();
  }

  onOpenCreateNewAssignment() {
    this.speaking.startCreate();
    this.openSheetAssignment = true;
    this.openCreateDialog('sheet');
  }

  onCloseQR() {
    document.body.classList.remove('overflow-hidden');
    this.openSheetQr = false;
  }

  onOpenQR() {
    document.body.classList.add('overflow-hidden');
    this.openSheetQr = true;
  }

  onCloseSubmission() {
    document.body.classList.remove('overflow-hidden');
    this.openSheetSubmission = false;
    this.selectedAssignmentId = null;
  }

  onOpenSheetSubmission(assignmentId?: string) {
    const resolvedAssignmentId = assignmentId || null;
    if (resolvedAssignmentId) {
      const assignment = this.assignmentsById[resolvedAssignmentId];
      if (assignment?.resourceType === 'flashcard' && assignment.resourceId) {
        document.body.classList.remove('overflow-hidden');
        this.router.navigate(['/flashcards', assignment.resourceId, 'report'], {
          queryParams: { assignmentId: resolvedAssignmentId }
        });
        return;
      }
      if (assignment?.resourceType === 'worksheet' && assignment.resourceId) {
        document.body.classList.remove('overflow-hidden');
        this.router.navigate(['/worksheets', assignment.resourceId, 'report'], {
          queryParams: { assignmentId: resolvedAssignmentId }
        });
        return;
      }
    }

    document.body.classList.add('overflow-hidden');
    this.selectedAssignmentId = resolvedAssignmentId;
    this.openSheetSubmission = true;
  }

  handleGoBack() {
    this.router.navigate(['/student/my-classes']);
  }

  async copyToClipboard(text: string, successMessage = 'Copied to clipboard!') {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      this.alert.showSuccess('Success', successMessage);
    } catch {
      // Fallback for older browsers
      const textArea = document.createElement('textarea');
      textArea.value = text;
      document.body.appendChild(textArea);
      try {
        textArea.select();
        if (!document.execCommand('copy')) throw new Error('COPY_FAILED');
        this.alert.showSuccess('Success', successMessage);
      } catch {
        this.alert.showError('Copy failed', 'Please select and copy the value manually.');
      } finally {
        document.body.removeChild(textArea);
      }
    }
  }

  copyClassLink() {
    this.copyToClipboard(this.shareLink, 'Class link copied');
  }

  copyClassCode() {
    this.copyToClipboard(this.classCode, 'Class code copied');
  }

  onInviteStudents() {
    this.showInviteDialog = true;
  }

  onCloseInviteDialog() {
    this.showInviteDialog = false;
  }

  openWorksheetPreview(resourceId: string): void {
    this.previewWorksheetIdForViewer = resourceId;
    this.showWorksheetPreview = true;
  }

  onPreviewFlashcard(resourceId: string): void {
    // Navigate to flashcard detail page for preview
    this.router.navigate(['/flashcards', resourceId]);
  }

  isInvitingStudents = false;
  async onSendInvitations(emails: string[]) {
    if (this.isInvitingStudents) return;
    const classId = this.classId;
    if (!classId) {
      this.errorModal = { open: true, title: 'Missing class', message: 'Unable to invite students: class id is missing.' };
      return;
    }

    this.isInvitingStudents = true;
    try {
      const result = await this.classApi.inviteStudents(classId, emails);
      
      const { summary } = result;
      let message = `Invitation process completed:\n`;
      message += `• ${summary.total} unique addresses submitted\n`;
      message += `• ${summary.invited} invited successfully\n`;
      message += `• ${summary.already_joined} already joined\n`;
      message += `• ${summary.already_invited} already invited\n`;
      message += `• ${summary.errors} errors`;
      for (const item of result.results.filter(item => item.status === 'error'))
        message += `\n• ${item.email}: ${item.message}`;

      if (summary.errors === summary.total && summary.total > 0) {
        this.alert.showError('Invitations could not be sent', message);
      } else if (summary.errors > 0) {
        this.alert.showWarning('Invitations partially sent', message);
      } else if (summary.invited === 0) {
        this.alert.showWarning('No new invitations sent', message);
      } else {
        this.alert.showSuccess('Invitations sent', message);
      }

      if (summary.errors === 0) this.onCloseInviteDialog();

      // Refresh students list to get updated data
      await this.loadStudents();
      await this.loadClassSummary();

    } catch (err: any) {
      const message = err?.error?.message || err?.message || 'Please try again';
      this.errorModal = { open: true, title: 'Failed to send invitations', message };
    } finally { this.isInvitingStudents = false; }
  }
}
