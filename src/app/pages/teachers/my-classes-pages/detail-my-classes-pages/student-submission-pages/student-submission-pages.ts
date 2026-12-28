import { SimilarityReportPanel } from '../../../../../components/teacher/similarity-report/similarity-report';
import { SimilarityApiService, isReport, type SimilarityView } from '../../../../../api/similarity-api.service';
import { overallText } from '../../../../../utils/similarity-display';
import { SourceFidelityComponent, type SourceFidelity } from '../../../../../components/source-fidelity/source-fidelity';
import { GuestEmailEdit } from '../../../../../components/teacher/guest-email-edit/guest-email-edit';
import { GuestRecoveryLinkAction } from '../../../../../components/teacher/guest-recovery-link/guest-recovery-link-action';
import { AnnotationControls } from '../../../../../components/teacher/annotation-controls/annotation-controls';
import { AnnotationMarkMenu } from '../../../../../components/teacher/annotation-controls/annotation-mark-menu';
import { AnnotationEditFields } from '../../../../../components/teacher/annotation-controls/annotation-edit-fields';
import { TeacherEvaluationEditor } from '../../../../../components/teacher/evaluation-editor/teacher-evaluation-editor';
import { ASSESSMENT_CATEGORY_LABELS } from '../../../../../constants/assessment-categories';
import { WritingModelEditor } from '../../../../../components/teacher/writing-model-editor/writing-model-editor';
import { StudentPreview } from '../../../../../components/teacher/student-preview/student-preview';
import { commentStatusLine, commentSubmitBlocked, sameComment } from '../../../../../utils/teacher-comment-status';
import { SubmitStatus, type SubmitStatusLine } from '../../../../../components/teacher/submit-status/submit-status';
import { ConfirmDialog } from '../../../../../components/teacher/annotation-controls/confirm-dialog';
import { newRequestId } from '../../../../../components/teacher/annotation-controls/annotation-editor.logic';
import { type StudentIdentity, studentIdentity } from '../../../../../utils/student-identity';
import { SubmissionReviewHeader } from '../../../../../components/teacher/submission-review-header/submission-review-header';
import { UnsavedWorkRegistry } from '../../../../../core/app-update/unsaved-work';
import { SubmissionPageReview } from '../../../../../components/submission-page-review/submission-page-review';
import { SharedPageImages } from '../../../../../components/submission-page-review/shared-page-images';
import { Component, ElementRef, EventEmitter, Injector, afterNextRender, inject, Output, ViewChild } from '@angular/core';



import { ActivatedRoute, Router } from '@angular/router';









import { CommonModule } from '@angular/common';



import { FormBuilder, FormGroup, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';



import { HttpClient } from '@angular/common/http';



import { SubmissionApiService, type BackendSubmission } from '../../../../../api/submission-api.service';



import { FeedbackApiService, type BackendFeedback, type TeacherCommentResponse } from '../../../../../api/feedback-api.service';

import { RubricApiService } from '../../../../../api/rubric-api.service';



import { PdfApiService } from '../../../../../api/pdf-api.service';
import { AssignmentApiService, type BackendAssignment } from '../../../../../api/assignment-api.service';
import { OLDER_SETTINGS_ESSAY_NOTE } from '../../../../../components/teacher/settings-reevaluation-dialog/settings-reevaluation-text';



import { AlertService } from '../../../../../services/alert.service';



import { ClassApiService } from '../../../../../api/class-api.service';






import { firstValueFrom } from 'rxjs';



import { environment } from '../../../../../../environments/environment';



import { WritingCorrectionsApiService, type WritingCorrectionIssue } from '../../../../../api/writing-corrections-api.service';



import type { CorrectionLegend } from '../../../../../models/correction-legend.model';



import { buildWritingCorrectionsHtml } from '../../../../../utils/writing-corrections-highlight.util';
import { buildCanonicalWritingIssues } from '../../../../../utils/canonical-writing-corrections-display.util';



import { applyLegendToAnnotations, applyLegendToIssues } from '../../../../../utils/correction-legend-mapping.util';



import { buildLegendAlignedFeedback, type LegendAlignedFeedback } from '../../../../../utils/legend-aligned-feedback.util';
import { triggerBlobDownload } from '../../../../../utils/file-download.util';
import { submissionPdfErrorMessage } from '../../../../../utils/pdf-download-error.util';
import { normalizeAssetUrls, normalizeToHttps } from '../../../../../utils/url-normalizer.util';



import { TokenizedTranscript } from '../../../../../components/submission-details/tokenized-transcript/tokenized-transcript';
import { CorrectionOverlay, type MediaLoadState } from '../../../../../components/correction-overlay/correction-overlay';
import { WritingCorrectionsLegendComponent } from '../../../../../components/writing-corrections-legend/writing-corrections-legend';
import { CanonicalDetailedFeedbackComponent } from '../../../../../components/canonical-detailed-feedback/canonical-detailed-feedback';
import { AnalysisProgress } from '../../../../../components/analysis-progress/analysis-progress';
import { TeacherUploadStatusBanner } from '../../../../../components/teacher/upload-student-work/teacher-upload-status-banner';



import { TeacherDashboardStateService } from '../../../../../services/teacher-dashboard-state.service';
import { TeacherActivityStateService } from '../../../../../services/teacher-activity-state.service';



import type { FeedbackAnnotation } from '../../../../../models/feedback-annotation.model';



import type { OcrWord } from '../../../../../models/ocr-token.model';
import { annotationsForFileId, correctionGeometryTargets, normalizeCorrectionBboxList } from '../../../../../utils/correction-bbox.util';



import { ModalDialog } from '../../../../../shared/modal-dialog/modal-dialog';



import { DialogViewSubmissions } from '../dialog-view-submissions/dialog-view-submissions';



import { RubricDesignerModal } from '../../../../../components/teacher/rubric-designer-modal/rubric-designer-modal';



import { customRubricScoresToFeedbackItems, hasRubricPoints, rubricScoresToFeedbackItems,
  type CustomRubricFeedbackItem, type RubricFeedbackItem } from '../../../../../utils/dynamic-ai-feedback.util';



import { formatGradingDisplay, type GradingScale } from '../../../../../utils/grading-display.util';


import type { RubricItem } from '../../../../../models/submission-feedback.model';


import { DEFAULT_CORRECTION_LEGEND } from '../../../../../constants/correction-legend.default';



import type { SubmissionFeedback, RubricDesigner, TeacherCommentStatus } from '../../../../../models/submission-feedback.model';
import type { AiRubricStructuredResponse } from '../../../../../api/feedback-api.service';
import { AdaptivePracticeProgress } from '../../../../../components/teacher/adaptive-practice-progress/adaptive-practice-progress';
import { DraftComparisonComponent } from '../../../../../components/draft-comparison/draft-comparison';
import { CorrectionStatistics } from '../../../../../components/correction-statistics/correction-statistics';
import { canonicalFailureMessage, canonicalRetryLabel, categoryDisplay, normalizeCanonicalResult,
  type CanonicalResultViewState, evaluationHeading } from '../../../../../utils/canonical-result-state.util';
import { buildDetailedFeedbackDisplayModel } from '../../../../../utils/detailed-feedback-display.util';
import { buildEvaluationStatusPresentation } from '../../../../../utils/evaluation-status-presentation.util';
import { hasMeaningfulAssignmentRubric } from '../../../../../utils/assignment-rubric-presence.util';
import { CanonicalSubmissionResultCoordinator, shouldPollCanonicalResult, type ResultRefreshSnapshot } from '../../../../../services/canonical-submission-result-coordinator.service';
import { buildTranscriptPageViews, type TranscriptPageView } from '../../../../../utils/transcript-page-views.util';
import { categoryTone } from '../../../../../constants/category-palette';

type SectionLoadState = 'idle' | 'loading' | 'processing' | 'partial' | 'loaded' | 'empty' | 'stale' | 'error';







const TEACHER_COMMENT_KEY = 'teacher-comment';
const COMMENT_CONFLICTS = new Set(['TEACHER_COMMENTS_REVISION_CONFLICT', 'TEACHER_COMMENTS_REQUEST_REUSED']);
interface CommentSave { text: string; revision: number; requestId: string }

@Component({



  selector: 'app-student-submission-pages',



  imports: [SimilarityReportPanel,CorrectionStatistics,SourceFidelityComponent,SubmissionPageReview,GuestEmailEdit,GuestRecoveryLinkAction,AnnotationControls,AnnotationMarkMenu,AnnotationEditFields,TeacherEvaluationEditor,WritingModelEditor,StudentPreview,SubmissionReviewHeader,SubmitStatus,ConfirmDialog,



    CommonModule,



    FormsModule,



    ReactiveFormsModule,






    TokenizedTranscript,
    CorrectionOverlay,
    WritingCorrectionsLegendComponent,
    CanonicalDetailedFeedbackComponent, AnalysisProgress, TeacherUploadStatusBanner,



    ModalDialog,



    DialogViewSubmissions,

    RubricDesignerModal,
    AdaptivePracticeProgress,
    DraftComparisonComponent



  ],



  templateUrl: './student-submission-pages.html',



  styleUrl: './student-submission-pages.css',



})



export class StudentSubmissionPages {
  /** The teacher's correction editor (Phase A): the page's own image and transcript open its action menu for a chosen mark. */
  @ViewChild(AnnotationControls) annotationControls?: AnnotationControls;
  @ViewChild(SimilarityReportPanel) similarityPanel?: SimilarityReportPanel;
  @ViewChild('similarityToggle') similarityToggle?: ElementRef<HTMLButtonElement>;
  private readonly similarityApi = inject(SimilarityApiService);
  private readonly injector = inject(Injector);
  private readonly pageHost = inject(ElementRef);
  private similaritySeq = 0;
  /** The similarity button shows only when the server answers for this essay (feature on, the owning teacher, an essay). */
  similarityAvailable = false;
  /** The similarity view is open (in place of the uploaded image or the transcribed text); never together with the correction editor. */
  similarityOpen = false;
  /** "12%" when a finished report exists (shown on the button), else null. */
  similarityPercent: string | null = null;

  get similarityButtonLabel(): string {
    if (this.similarityOpen) return 'Close';
    return this.similarityPercent ? `Similarity ${this.similarityPercent}` : 'Check similarity';
  }
  /** The longest label the button can show (a hidden twin keeps its width steady, as Review corrections does). */
  get similaritySpacerLabel(): string { return this.similarityPercent ? `Similarity ${this.similarityPercent}` : 'Check similarity'; }

  /** Reads whether this essay has a similarity panel (and a finished report's percentage). Closes the view of the previous essay. */
  async loadSimilarity(submissionId: string | null): Promise<void> {
    const seq = ++this.similaritySeq;
    this.similarityOpen = false; this.similarityAvailable = false; this.similarityPercent = null;
    if (!submissionId) return;
    try {
      const view = await this.similarityApi.get(submissionId);
      if (seq === this.similaritySeq) this.onSimilarityView(view);
    } catch { /* no button when it cannot be read */ }
  }

  /** "Evaluated with older AI settings" for the open essay (read at open; nothing is written), else null. */
  olderSettingsNote: string | null = null;
  private olderSettingsSeq = 0;

  async loadOlderSettings(submission: BackendSubmission | null): Promise<void> {
    const seq = ++this.olderSettingsSeq;
    this.olderSettingsNote = null;
    const assignment = submission?.assignment;
    const assignmentId = typeof assignment === 'string' ? assignment : assignment?._id || this.assignmentId;
    if (!submission?._id || !assignmentId) return;
    try {
      const summary = await this.assignmentApi.getSettingsReevaluationSummary(String(assignmentId));
      if (seq === this.olderSettingsSeq && summary.outdatedSubmissionIds.includes(submission._id)) this.olderSettingsNote = OLDER_SETTINGS_ESSAY_NOTE;
    } catch { /* no note when it cannot be read */ }
  }

  onSimilarityView(view: SimilarityView | null): void {
    this.similarityAvailable = Boolean(view);
    this.similarityPercent = isReport(view) && (view.state === 'completed' || view.state === 'expired') ? overallText(view.overallPercent, view.matchedWords) : null;
  }

  async toggleSimilarity(): Promise<void> {
    if (this.similarityOpen) {
      this.similarityOpen = false;
      afterNextRender(() => this.similarityToggle?.nativeElement.focus(), { injector: this.injector });
      return;
    }
    if (this.annotationControls?.open()) await this.annotationControls.toggle();
    this.similarityOpen = true;
    // after the view has rendered (whatever schedules rendering), not on a timer that can run first
    afterNextRender(() => {
      if (this.similarityPanel) this.similarityPanel.focusHeading();
      else (this.pageHost.nativeElement as HTMLElement).querySelector<HTMLElement>('#similarity-title')?.focus();
    }, { injector: this.injector });
  }

  /** Review corrections, as before; opening it closes the similarity view (one view at a time). */
  async toggleReviewCorrections(): Promise<void> {
    if (this.similarityOpen && !this.annotationControls?.open()) this.similarityOpen = false;
    await this.annotationControls?.toggle();
  }
  @ViewChild(TeacherEvaluationEditor) evaluationEditor?: TeacherEvaluationEditor;
  onHumanSourceReviewed(source:SourceFidelity):void {
    if(!this.currentSubmission)return;
    this.currentSubmission.sourceFidelity=source;
    if(source.assessmentAllowed)this.resultCoordinator.start(this.currentSubmission._id,(id,sequence)=>this.refreshRetriedAnalysis(id,sequence));
  }
  canonicalResultState: CanonicalResultViewState | null = null;
  get canonicalDetailedFeedback() { return this.canonicalResultState?.detailedFeedback || null; }
  get detailedFeedbackDisplay() { return buildDetailedFeedbackDisplayModel(this.canonicalResultState, this.currentFeedback); }
  get analysisFailureMessage() { return canonicalFailureMessage(this.canonicalResultState); }
  get retryAnalysisLabel() { return canonicalRetryLabel(this.canonicalResultState); }
  isRetryingAnalysis = false;







  showDialog = false;



  openSheetSubmission = false;

  isRubricDialogOpen = false;

  rubricDesignerForModal: RubricDesigner | null = null;



  @Output() closed = new EventEmitter<void>();



  isUploadedFile = true;










  private route = inject(ActivatedRoute);



  private submissionApi = inject(SubmissionApiService);
  private resultCoordinator = inject(CanonicalSubmissionResultCoordinator);



  private feedbackApi = inject(FeedbackApiService);

  private rubricApi = inject(RubricApiService);



  private pdfApi = inject(PdfApiService);

  private assignmentApi = inject(AssignmentApiService);



  private alert = inject(AlertService);



  private classApi = inject(ClassApiService);



  private http = inject(HttpClient);
  /** PDF page images, shared by this page and the review workspace so each is downloaded once. */
  readonly pageImages = new SharedPageImages(this.http);






  private writingCorrectionsApi = inject(WritingCorrectionsApiService);



  private teacherDashboardState = inject(TeacherDashboardStateService);
  private unsavedWork = inject(UnsavedWorkRegistry);
  private teacherActivityState = inject(TeacherActivityStateService);







  private readonly defaultCorrectionLegend: any = DEFAULT_CORRECTION_LEGEND;
  hasAssignmentRubric = false;
  private assignmentRubricPresenceId: string | null = null;
  /** The check for a rubric failed and found none, so "no rubric" may be wrong: check again before opening an empty editor. */
  private rubricCheckFailed = false;
  draftComparisonRefreshKey = 0;
  private draftComparisonCompletionIdentity: string | null = null;



  private normalizeLegendKey(value: any): string {

    return String(value || '')

      .trim()

      .toUpperCase()

      .replace(/\s+/g, '_');

  }

  /** Rejects when the assignment can't be read: what the editor holds then stays, never replaced by an older or empty copy. */
  private async hydrateRubricDesignerFromAssignmentThenFeedback(): Promise<void> {
    const submission: any = this.currentSubmission;
    const assignmentRaw: any = submission && submission.assignment;
    const assignmentId = typeof assignmentRaw === 'string'
      ? assignmentRaw
      : (assignmentRaw && typeof assignmentRaw === 'object' ? String(assignmentRaw._id || assignmentRaw.id || '') : '');

    if (assignmentId && assignmentId.trim().length) {
      const a: BackendAssignment = await this.assignmentApi.getAssignmentByIdForTeacher(assignmentId.trim());
      this.hasAssignmentRubric = hasMeaningfulAssignmentRubric(a);
      this.assignmentRubricPresenceId = assignmentId.trim();
      const d = this.parseRubricDesignerFromRubricsField((a as any)?.rubrics, (a as any)?.title)
        || this.parseLegacyRubricDesigner((a as any)?.rubric, (a as any)?.title);
      if (d) {
        this.applyRubricDesignerToState(d);
        return;
      }
    }

    // fallback for legacy submission-based rubric designer
    this.hydrateRubricDesignerFromFeedback();
  }

  private async loadAssignmentRubricPresence(submission: BackendSubmission | null): Promise<void> {
    const assignmentRaw: any = submission?.assignment;
    const assignmentId = typeof assignmentRaw === 'string'
      ? assignmentRaw.trim()
      : String(assignmentRaw?._id || assignmentRaw?.id || this.assignmentId || '').trim();
    if (!assignmentId) {
      this.hasAssignmentRubric = false;
      this.rubricCheckFailed = false;
      this.assignmentRubricPresenceId = null;
      return;
    }
    if (this.assignmentRubricPresenceId === assignmentId) return;

    this.hasAssignmentRubric = false;
    this.rubricCheckFailed = false;
    this.assignmentRubricPresenceId = assignmentId;
    try {
      const assignment = await this.assignmentApi.getAssignmentByIdForTeacher(assignmentId);
      if (this.assignmentRubricPresenceId !== assignmentId) return;
      this.hasAssignmentRubric = hasMeaningfulAssignmentRubric(assignment);
    } catch {
      if (this.assignmentRubricPresenceId !== assignmentId) return;
      this.hasAssignmentRubric = hasMeaningfulAssignmentRubric(assignmentRaw);
      this.rubricCheckFailed = !this.hasAssignmentRubric;
      this.assignmentRubricPresenceId = null;   // checked again with the next submission
    }
  }

  private tryRevokeObjectUrl(url: string | null | undefined): void {
    const u = typeof url === 'string' ? url : '';
    if (!u.startsWith('blob:')) return;
    try {
      URL.revokeObjectURL(u);
    } catch {
      // ignore
    }
  }

  openRubricDesignerDialog() {
    this.isRubricDialogOpen = true;
    this.showDialog = true;
  }

  private applyRubricDesignerToState(designer: RubricDesigner | null): void {
    if (!designer) {
      this.resetRubricDesigner();
      return;
    }

    const levelsRaw = Array.isArray(designer.levels) ? designer.levels : [];
    const criteriaRaw = Array.isArray(designer.criteria) ? designer.criteria : [];

    this.rubricDesignerTitle = typeof designer.title === 'string' ? designer.title : `Rubric: ${this.submissionTitle}`;
    this.rubricTotalPoints = designer.totalPoints;
    this.rubricLevels = levelsRaw.length
      ? levelsRaw.map((l: any) => ({
        title: String(l?.title || ''),
        maxPoints: Number(l?.maxPoints) || 0
      }))
      : Array.from({ length: 4 }).map(() => ({ title: '', maxPoints: null }));

    this.rubricCriteriaRows = criteriaRaw.length
      ? criteriaRaw.map((c: any) => ({
        ...(c?.id ? { id: String(c.id) } : {}),
        title: String(c?.title || ''),
        weight: c.weight,
        cells: this.rubricLevels.map((_, i) => String(Array.isArray(c?.cells) ? (c.cells[i] || '') : ''))
      }))
      : [{ title: '', cells: this.rubricLevels.map(() => '') }];

    this.rubricDesignerForModal = this.rubricDesignerFromState;
  }

  private safeJsonParse(value: string): any {
    const raw = typeof value === 'string' ? value.trim() : '';
    if (!raw.length) return null;
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }

  private parseRubricDesignerFromRubricsField(value: any, assignmentTitle: any): RubricDesigner | null {
    const obj = value && typeof value === 'object' ? value : null;
    const criteriaRaw = Array.isArray(obj?.criteria) ? obj.criteria : null;
    if (!criteriaRaw) return null;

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
        weight: c.weight,
        cells: levels.map((_lvl: any, i: number) => String(rowLevels[i]?.description ?? ''))
      };
    });

    const at = typeof assignmentTitle === 'string' ? assignmentTitle : '';
    return {
      title: at.trim().length ? `Rubric: ${at}` : `Rubric: ${this.submissionTitle}`,
      totalPoints: obj.totalPoints,
      levels,
      criteria
    };
  }

  private parseLegacyRubricDesigner(value: any, assignmentTitle: any): RubricDesigner | null {
    if (!value) return null;
    const obj = typeof value === 'string' ? this.safeJsonParse(value) : value;
    if (!obj || typeof obj !== 'object') return null;

    const at = typeof assignmentTitle === 'string' ? assignmentTitle : '';
    const title = typeof (obj as any).title === 'string'
      ? String((obj as any).title)
      : (at.trim().length ? `Rubric: ${at}` : `Rubric: ${this.submissionTitle}`);
    const levels = Array.isArray((obj as any).levels) ? (obj as any).levels : null;
    const criteria = Array.isArray((obj as any).criteria) ? (obj as any).criteria : null;
    if (!levels || !criteria) return null;

    return {
      title,
      totalPoints: obj.totalPoints,
      levels: levels.map((l: any) => ({
        title: typeof l?.title === 'string' ? String(l.title) : '',
        maxPoints: Number(l?.maxPoints) || 0
      })),
      criteria: criteria.map((c: any) => ({
        ...(c?.id ? { id: String(c.id) } : {}),
        title: typeof c?.title === 'string' ? String(c.title) : '',
        weight: c.weight,
        cells: Array.isArray(c?.cells) ? c.cells.map((x: any) => String(x ?? '')) : []
      }))
    };
  }

  closeRubricDesignerDialog() {
    this.isRubricDialogOpen = false;
    this.showDialog = false;
  }

  async onRubricDesignerSave(designer: RubricDesigner) {
    const submissionId = this.currentSubmission?._id;
    if (!submissionId) return;

    if (this.isRubricSaving) return;
    if (!designer) return;

    this.isRubricSaving = true;
    try {
      const submission: any = this.currentSubmission;
      const assignmentRaw: any = submission && submission.assignment;
      const assignmentId = typeof assignmentRaw === 'string'
        ? assignmentRaw
        : (assignmentRaw && typeof assignmentRaw === 'object' ? String(assignmentRaw._id || assignmentRaw.id || '') : '');

      if (assignmentId && assignmentId.trim().length) {
        // Update assignment rubrics in the same format as assignment creation
        const rubricsPayload = {
          rubrics: {
            totalPoints: designer.totalPoints,
            criteria: designer.criteria.map(c => ({
              ...(c.id ? { id: c.id } : {}),
              name: c.title,
              weight: c.weight,
              levels: designer.levels.map((lvl, i) => ({
                title: lvl.title,
                score: lvl.maxPoints,
                description: c.cells[i] || ''
              }))
            }))
          }
        };

        const updated = await this.assignmentApi.updateAssignmentRubrics(assignmentId.trim(), rubricsPayload);
        if (updated && updated._id) {
          this.hasAssignmentRubric = hasMeaningfulAssignmentRubric(updated);
          this.assignmentRubricPresenceId = updated._id;
          const state: any = this.teacherDashboardState as any;
          if (!state.assignmentsById || typeof state.assignmentsById !== 'object') {
            state.assignmentsById = {};
          }
          state.assignmentsById[updated._id] = updated as any;
        }
      }

      if (!assignmentId.trim()) throw new Error('Assignment is required to save a rubric.');
      this.applyRubricDesignerToState(designer);
      // The rubric is saved. If only a reload fails, the saved rubric stays and it is not reported as a failed save.
      await this.hydrateRubricDesignerFromAssignmentThenFeedback().catch(() => undefined);
      const refreshed = await this.refreshRetriedAnalysis(submissionId)
        .then(() => true, () => this.currentSubmission?._id !== submissionId);

      this.recomputeRubricFeedbackItems();
      if (refreshed) this.alert.showToast('Rubric saved', 'success');
      else this.alert.showWarning('Rubric saved', "The results on this page couldn't be refreshed. Reload the page to see the latest.");
      this.closeRubricDesignerDialog();
    } catch (err: any) {
      this.alert.showError('Save rubric failed', err?.error?.message || err?.message || 'Please try again');
    } finally {
      this.isRubricSaving = false;
    }
  }

  async onRubricDesignerGenerateAi(prompt: string) {
    const submissionId = this.currentSubmission?._id;
    if (!submissionId) return;
    if (this.isLoading) return;

    const p = String(prompt || '').trim();
    if (!p) {
      this.alert.showWarning('Prompt required', 'Please enter a prompt to generate a rubric.');
      return;
    }

    this.isLoading = true;
    try {
      const submission: any = this.currentSubmission;
      const assignmentRaw: any = submission && submission.assignment;
      const assignmentId = typeof assignmentRaw === 'string'
        ? assignmentRaw
        : (assignmentRaw && typeof assignmentRaw === 'object' ? String(assignmentRaw._id || assignmentRaw.id || '') : '');

      if (!assignmentId || !assignmentId.trim().length) {
        throw new Error('Assignment not found for this submission');
      }

      const tryGenerate = async () => {
        const designer = await this.assignmentApi.generateRubricDesignerFromPrompt(assignmentId.trim(), p);
        this.rubricDesignerForModal = designer;
        if (!this.currentFeedback) {
          this.currentFeedback = this.buildEmptyFeedback(submissionId);
        }
        (this.currentFeedback as any).rubricDesigner = designer;
        this.recomputeRubricFeedbackItems();
      };

      try {
        await tryGenerate();
      } catch (err1: any) {
        const status = err1?.status ?? err1?.error?.status ?? err1?.error?.statusCode;
        const msg = String(err1?.error?.message || err1?.message || '').toLowerCase();
        if (status === 422 && msg.includes('incomplete rubric')) {
          // Auto-retry once; backend already retries too but this covers transient provider truncation.
          await tryGenerate();
        } else {
          throw err1;
        }
      }
      this.alert.showToast('Rubric generated', 'success');
    } catch (err: any) {
      this.alert.showError('Generate Rubric failed', err?.error?.message || err?.message || 'Please try again');
    } finally {
      this.isLoading = false;
    }
  }

  async onRubricDesignerAttachFile(file: File) {
    const submissionId = this.currentSubmission?._id;
    if (!submissionId) return;
    if (!file) return;
    if (this.isRubricUploading) return;

    const name = String((file as any)?.name || '').toLowerCase();
    const ext = name.includes('.') ? name.slice(name.lastIndexOf('.')) : '';
    if (ext !== '.docx' && ext !== '.xlsx') {
      this.alert.showWarning('Unsupported file', 'Please upload a DOCX or XLSX rubric template.');
      return;
    }

    this.isRubricUploading = true;
    try {
      this.alert.showToast('Analyzing rubric file...', 'info');
      const parsed = await this.rubricApi.parseRubricTemplate(file);

      const levels = Array.isArray(parsed?.levels) ? parsed.levels : [];
      const criteria = Array.isArray(parsed?.criteria) ? parsed.criteria : [];

      const designer: RubricDesigner = {
        totalPoints: parsed.totalPoints,
        title: typeof parsed?.title === 'string' && parsed.title.trim().length
          ? parsed.title
          : `Rubric: ${this.submissionTitle}`,
        levels: levels.map((l: any) => ({
          title: String(l?.name || ''),
          maxPoints: Number(l?.score) || 0
        })),
        criteria: criteria.map((c: any) => ({
          title: String(c?.title || ''),
          weight: c.weight,
          cells: (Array.isArray(c?.descriptions) ? c.descriptions : []).map((x: any) => String(x ?? ''))
        }))
      };

      this.applyRubricDesignerToState(designer);
      this.alert.showToast('Rubric parsed', 'success');
    } catch (err: any) {
      this.alert.showError('Attach rubric failed', err?.error?.message || err?.message || 'Please try again');
    } finally {
      this.isRubricUploading = false;
    }
  }



  toRgba(color: string | null | undefined, alpha: number): string {

    const c = typeof color === 'string' ? color.trim() : '';

    const a = Number.isFinite(Number(alpha)) ? Number(alpha) : 0.18;



    if (!c.startsWith('#')) {

      return `rgba(255, 193, 7, ${a})`;

    }



    const hex = c.slice(1);

    const full = hex.length === 3 ? hex.split('').map((ch) => ch + ch).join('') : hex;

    if (full.length !== 6) {

      return `rgba(255, 193, 7, ${a})`;

    }



    const r = parseInt(full.slice(0, 2), 16);

    const g = parseInt(full.slice(2, 4), 16);

    const b = parseInt(full.slice(4, 6), 16);

    if (![r, g, b].every((v) => Number.isFinite(v))) {

      return `rgba(255, 193, 7, ${a})`;

    }



    return `rgba(${r}, ${g}, ${b}, ${a})`;

  }



  private parseHexColor(color: string | null | undefined): { r: number; g: number; b: number } | null {

    const c = typeof color === 'string' ? color.trim() : '';

    if (!c.startsWith('#')) return null;



    const hex = c.slice(1);

    const full = hex.length === 3 ? hex.split('').map((ch) => ch + ch).join('') : hex;

    if (full.length !== 6) return null;



    const r = parseInt(full.slice(0, 2), 16);

    const g = parseInt(full.slice(2, 4), 16);

    const b = parseInt(full.slice(4, 6), 16);

    if (![r, g, b].every((v) => Number.isFinite(v))) return null;

    return { r, g, b };

  }



  private relativeLuminance(color: string | null | undefined): number {

    const rgb = this.parseHexColor(color);

    if (!rgb) return 0.5;



    const srgb = [rgb.r, rgb.g, rgb.b].map((v) => v / 255);

    const lin = srgb.map((c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)));

    return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];

  }



  /** Legend badges use the shared category display palette; unknown colours keep the previous rendering. */
  legendBadgeFill(color: string | null | undefined): string { return categoryTone(null, color)?.fill ?? this.toRgba(color, 0.28); }
  legendBadgeText(color: string | null | undefined): string { return categoryTone(null, color)?.text ?? this.badgeTextColor(color); }
  legendBadgeBorder(color: string | null | undefined): string { return categoryTone(null, color)?.edge ?? this.badgeBorderColor(color); }

  badgeTextColor(color: string | null | undefined): string {

    const lum = this.relativeLuminance(color);

    if (lum >= 0.72) return '#374151';

    const c = typeof color === 'string' && color.trim() ? color.trim() : '#374151';

    return c;

  }



  badgeBorderColor(color: string | null | undefined): string {

    const lum = this.relativeLuminance(color);

    if (lum >= 0.72) return 'rgba(55, 65, 81, 0.35)';

    const c = typeof color === 'string' && color.trim() ? color.trim() : '#374151';

    return c;

  }



  private isAcademicLegend(legend: any): boolean {

    const groups = legend && Array.isArray(legend.groups) ? legend.groups : [];

    if (!groups.length) return false;

    const keys = new Set(

      groups

        .map((g: any) => this.normalizeLegendKey(g?.key))

        .filter((k: string) => k.length)

    );

    return (

      keys.has('CONTENT') ||

      keys.has('ORGANIZATION') ||

      keys.has('GRAMMAR') ||

      keys.has('VOCABULARY') ||

      keys.has('MECHANICS')

    );

  }



  private getAcademicLegendForColors(): CorrectionLegend {

    return this.isAcademicLegend(this.writingCorrectionsLegend)

      ? (this.writingCorrectionsLegend as CorrectionLegend)

      : DEFAULT_CORRECTION_LEGEND;

  }



  get correctionLegendItems(): Array<{ symbol: string; label: string; color: string }> {



    // The backend /writing-corrections/legend currently returns a LanguageTool legend (SP/GR/ST/TY/CK).

    // For the submission "Correction Legend" section, we always want the academic legend (REL/DEV/...).

    const legend: any = this.isAcademicLegend(this.writingCorrectionsLegend)

      ? this.writingCorrectionsLegend

      : DEFAULT_CORRECTION_LEGEND;

    const groups = legend && Array.isArray(legend.groups) ? legend.groups : [];



    const items: Array<{ symbol: string; label: string; color: string }> = [];

    const seen = new Set<string>();



    for (const g of groups) {

      if (!g) continue;

      const color = typeof g.color === 'string' && g.color.trim() ? g.color.trim() : '#FFC107';

      const symbols = Array.isArray(g.symbols) ? g.symbols : [];

      for (const s of symbols) {

        const sym = this.normalizeLegendKey(s && (s as any).symbol);

        if (!sym || seen.has(sym)) continue;

        items.push({

          symbol: sym,

          label: String((s as any)?.label || sym),

          color

        });

        seen.add(sym);

      }

    }



    for (const issue of Array.isArray(this.writingCorrectionsIssues) ? this.writingCorrectionsIssues : []) {

      const sym = this.normalizeLegendKey((issue as any)?.symbol);

      if (!sym || seen.has(sym)) continue;

      const color = typeof (issue as any)?.color === 'string' && String((issue as any).color).trim() ? String((issue as any).color).trim() : '#FFC107';

      const label = String((issue as any)?.symbolLabel || sym);

      items.push({ symbol: sym, label, color });

      seen.add(sym);

    }



    for (const ann of Array.isArray(this.annotations) ? this.annotations : []) {

      const sym = this.normalizeLegendKey((ann as any)?.symbol);

      if (!sym || seen.has(sym)) continue;

      const color = typeof (ann as any)?.color === 'string' && String((ann as any).color).trim() ? String((ann as any).color).trim() : '#FFC107';

      items.push({ symbol: sym, label: sym, color });

      seen.add(sym);

    }



    return items;

  }







  private hydrateRubricDesignerFromFeedback() {



    const d = this.currentFeedback?.rubricDesigner;



    if (!d) {



      this.resetRubricDesigner();



      return;



    }







    const levelsRaw = Array.isArray(d.levels) ? d.levels : [];



    const criteriaRaw = Array.isArray(d.criteria) ? d.criteria : [];



    const hasAnyLevelTitle = levelsRaw.some((l: any) => String(l?.title || '').trim().length);



    const hasAnyCriteriaTitle = criteriaRaw.some((c: any) => String(c?.title || '').trim().length);



    const hasAnyCellText = criteriaRaw.some((c: any) => Array.isArray(c?.cells) && c.cells.some((x: any) => String(x || '').trim().length));



    const isLegacyAutoSeededTemplate = (() => {



      const levels = levelsRaw;



      const criteria = criteriaRaw;



      const levelSig = (Array.isArray(levels) ? levels : []).map((l: any) => ({



        t: String(l?.title || '').trim(),



        p: Number(l?.maxPoints)



      }));



      const expectedLevels = [



        { t: 'Excellent', p: 10 },



        { t: 'Good', p: 8 },



        { t: 'Fair', p: 6 },



        { t: 'Needs Improvement', p: 4 }



      ];



      const sameLevels = levelSig.length === expectedLevels.length && levelSig.every((x: any, i: number) => x.t === expectedLevels[i].t && x.p === expectedLevels[i].p);



      if (!sameLevels) return false;



      const normalize = (s: any) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');



      const critTitles = (Array.isArray(criteria) ? criteria : []).map((c: any) => normalize(c?.title));



      const expectedCrit = new Set([



        'grammar & mechanics',



        'structure & organization',



        'content relevance',



        'overall rubric score'



      ]);



      const hasExpectedCrit = critTitles.length && critTitles.every((t: string) => expectedCrit.has(t));



      return hasExpectedCrit;



    })();







    // If rubricDesigner exists but is effectively empty (common case), seed it from



    // the fixed AI rubric content so the modal inputs match the AI Feedback cards.



    if (!hasAnyLevelTitle && !hasAnyCriteriaTitle && !hasAnyCellText) {



      this.resetRubricDesigner();



      return;



    }



    if (isLegacyAutoSeededTemplate) {



      this.resetRubricDesigner();



      return;



    }







    this.rubricDesignerTitle = typeof d.title === 'string' ? d.title : `Rubric: ${this.submissionTitle}`;
    this.rubricTotalPoints = d.totalPoints;







    const d2 = (this.currentFeedback as any)?.rubricDesigner || d;



    const levels = Array.isArray(d2.levels) ? d2.levels : [];



    const criteria = Array.isArray(d2.criteria) ? d2.criteria : [];







    this.rubricLevels = levels.length



      ? levels.map((l: any) => {



        const title = String((l as any)?.title || '');



        const rawPoints = this.coercePointsInput((l as any)?.maxPoints);



        const maxPoints = !title.trim().length && rawPoints === 0 ? null : (rawPoints ?? null);



        return { title, maxPoints };



      })



      : Array.from({ length: 4 }).map(() => ({ title: '', maxPoints: null }));







    this.rubricCriteriaRows = criteria.length



      ? criteria.map((c: any) => ({



        title: String(c?.title || ''),
        weight: c.weight,
        cells: this.rubricLevels.map((_, i) => String(Array.isArray(c?.cells) ? (c.cells[i] || '') : ''))



      }))



      : [{ title: '', cells: this.rubricLevels.map(() => '') }];

    this.rubricDesignerForModal = this.rubricDesignerFromState;



  }



  async saveRubricAndRegenerate() {
    await this.onRubricDesignerSave(this.rubricDesignerFromState);
  }







  private buildDefaultRubricDesignerFromFeedback(fb: SubmissionFeedback): RubricDesigner {



    const title = `Rubric: ${this.submissionTitle}`;



    const levels = Array.from({ length: 4 }).map(() => ({ title: '', maxPoints: null as any }));







    const criteriaSeed = [



      { category: '' },



      { category: '' },



      { category: '' },



      { category: '' }



    ];







    const criteria = criteriaSeed.map((x: any) => {



      const cat = typeof x?.category === 'string' ? x.category : 'Criteria';



      return {



        title: cat,



        cells: levels.map(() => '')



      };



    });







    return { title, levels, criteria };



  }







  private syncRubricDesignerStateFromRubricScores(): void {



    const fb: any = this.currentFeedback;



    if (!fb) return;







    this.ensureFixedRubricScoresAndComments();



    return;



    const rs: any = fb.rubricScores || {};







    const desired: Array<{ title: string; key: 'GRAMMAR' | 'ORGANIZATION' | 'CONTENT' | 'MECHANICS' }> = [



      { title: 'Grammar & Mechanics', key: 'GRAMMAR' },



      { title: 'Structure & Organization', key: 'ORGANIZATION' },



      { title: 'Content Relevance', key: 'CONTENT' },



      { title: 'Overall Rubric Score', key: 'MECHANICS' }



    ];







    const normalize = (s: any) => String(s || '').trim().toUpperCase().replace(/\s+/g, '_');



    const byTitle: Record<string, number> = {};



    for (let i = 0; i < (Array.isArray(this.rubricCriteriaRows) ? this.rubricCriteriaRows : []).length; i++) {



      const t = normalize((this.rubricCriteriaRows[i] as any)?.title);



      if (!t) continue;



      byTitle[t] = i;



    }







    const ensureCellCount = (row: { title: string; cells: string[] }) => {



      const want = (Array.isArray(this.rubricLevels) ? this.rubricLevels : []).length;



      const have = Array.isArray(row.cells) ? row.cells.length : 0;



      if (have === want) return row;



      const next = Array.isArray(row.cells) ? [...row.cells] : [];



      while (next.length < want) next.push('');



      if (next.length > want) next.length = want;



      return { ...row, cells: next };



    };







    const rows = Array.isArray(this.rubricCriteriaRows) ? [...this.rubricCriteriaRows] : [];







    for (const d of desired) {



      const idx = byTitle[normalize(d.title)];



      const msg = typeof rs?.[d.key]?.comment === 'string' ? String(rs[d.key].comment || '') : '';







      if (Number.isFinite(idx)) {



        const existing = ensureCellCount(rows[idx]);



        const cells = [...existing.cells];



        cells[0] = msg;



        rows[idx] = { ...existing, title: d.title, cells };



      } else {



        const row = ensureCellCount({ title: d.title, cells: [] });



        const cells = [...row.cells];



        cells[0] = msg;



        rows.unshift({ ...row, cells });



      }



    }







    this.rubricCriteriaRows = rows;



  }







  assignmentId: string | null = null;



  submissionId: string | null = null;



  studentId: string | null = null;



  classId: string | null = null;







  classTitle: string = '';



  classGradingScale: GradingScale = 'score_0_100';



  private hasLoadedClassSettings = false;







  selectedAssignmentId: string | null = null;







  isLoading = false;

  submissionState: SectionLoadState = 'idle';
  transcriptState: SectionLoadState = 'idle';
  correctionsState: SectionLoadState = 'idle';
  statisticsState: SectionLoadState = 'idle';
  feedbackState: SectionLoadState = 'idle';
  aiFeedbackState: SectionLoadState = 'idle';
  teacherCommentState: SectionLoadState = 'idle';
  scoreState: SectionLoadState = 'idle';

  readonly skeletonRows = [0, 1, 2, 3, 4];
  readonly feedbackSkeletonRows = [0, 1];

  get scoreDependenciesLoading(): boolean {
    return this.scoreState === 'loading';
  }

  private resetSectionLoadStates(hasSubmission: boolean): void {
    const next: SectionLoadState = hasSubmission ? 'loading' : 'idle';
    this.submissionState = hasSubmission ? 'loaded' : 'idle';
    this.transcriptState = next;
    this.correctionsState = next;
    this.statisticsState = next;
    this.feedbackState = next;
    this.aiFeedbackState = next;
    this.teacherCommentState = next;
    this.scoreState = next;
  }







  isPdfDownloading = false;



  isRubricSaving = false;







  submissions: BackendSubmission[] = [];



  currentSubmission: BackendSubmission | null = null;



  currentFeedback: SubmissionFeedback | null = null;







  private autoAiGeneratedFor = new Set<string>();



  private autoRubricGeneratedFor = new Set<string>();



  isRubricContextGenerating = false;







  get submissionTitle(): string {



    const a: any = this.currentSubmission && (this.currentSubmission as any).assignment;



    const title = a && typeof a === 'object' ? (a.title || a.name) : '';



    return typeof title === 'string' && title.trim().length ? title : 'Submission';



  }







  get submissionAuthor(): string {



    const a: any = this.currentSubmission && (this.currentSubmission as any).assignment;



    const teacher: any = a && typeof a === 'object' ? (a.teacher || a.createdBy) : null;



    const teacherEmail = teacher && typeof teacher === 'object' ? (teacher.email || teacher.userEmail) : '';



    if (typeof teacherEmail === 'string' && teacherEmail.trim().length) return teacherEmail.trim();







    const s: any = this.currentSubmission && (this.currentSubmission as any).student;



    if (!s) return this.currentSubmission?.guest?.displayName ? `${this.currentSubmission.guest.displayName} (Guest)` : '';



    if (typeof s === 'string') return '';



    return s.displayName || s.email || '';



  }







  get submissionDateText(): string {



    const a: any = this.currentSubmission && (this.currentSubmission as any).assignment;



    const assignmentDateRaw: any = a && typeof a === 'object' ? (a.publishedAt || a.createdAt) : null;







    // Task 22: the date of THIS draft (its own submission time); the assignment's date only when the draft has none.
    const draft = this.currentSubmission as { submittedAt?: string; createdAt?: string } | null;
    const raw: any = draft?.submittedAt || draft?.createdAt || assignmentDateRaw;



    const d = raw ? new Date(raw) : null;



    if (!d || Number.isNaN(d.getTime())) return '';



    return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });



  }







  rubricFeedbackItems: RubricFeedbackItem[] = [];

  get isCanonicalEvaluationPending(): boolean {
    return ['pending', 'processing'].includes(this.canonicalResultState?.evaluationStatus || '');
  }

  get isCustomRubricResult(): boolean {
    return this.hasAssignmentRubric
      && this.currentFeedback?.scoringAudit?.overallMethod === 'custom_rubric_weighted_total'
      && this.customRubricFeedbackItems.length > 0;
  }

  /** The criteria are shown on the teacher's own scale: the built-in category scores are not shown next to them. */
  get showsRubricScale(): boolean {
    return this.isCustomRubricResult && hasRubricPoints(this.currentFeedback?.customRubricScores);
  }

  get customRubricFeedbackItems(): CustomRubricFeedbackItem[] {
    return customRubricScoresToFeedbackItems(this.currentFeedback?.customRubricScores);
  }

  get canGenerateAiFeedback(): boolean {
    return !this.evaluationEditor?.open() && !this.isLoading && !this.isRetryingAnalysis && !this.isCanonicalEvaluationPending
      && !Boolean(this.currentFeedback?.overriddenByTeacher || this.canonicalResultState?.teacherOverride);
  }

  /** Use the saved editor response immediately while the existing page refresh completes. */
  get displayedRubricFeedbackItems(): RubricFeedbackItem[] {
    const snapshot = this.evaluationEditor?.snapshot();
    if (!snapshot || this.isCustomRubricResult) return this.rubricFeedbackItems;
    const items = rubricScoresToFeedbackItems(Object.fromEntries(snapshot.criteria.map(c => [c.key,
      { score: c.final.score, maxScore: c.maxScore, comment: c.final.comment }])));
    return items.length ? items : this.rubricFeedbackItems;
  }

  get evaluationStatusPresentation() {
    return buildEvaluationStatusPresentation({
      canonical: this.canonicalResultState,
      previousEvaluation: this.currentFeedback?.previousEvaluation,
      teacher: true
    });
  }

  get previousEvaluationScoreText(): string {
    const score = Number(this.currentFeedback?.previousEvaluation?.overallScore);
    return Number.isFinite(score) ? formatGradingDisplay(score, this.classGradingScale).displayText : '';
  }







  writingCorrectionsLegend: CorrectionLegend | null = DEFAULT_CORRECTION_LEGEND;



  writingCorrectionsIssues: WritingCorrectionIssue[] = [];
  private canonicalWritingCorrections: any[] = [];



  writingCorrectionsHtml: string | null = null;



  writingCorrectionsError: string | null = null;



  isWritingCorrectionsLoading = false;



  private lastWritingCorrectionsText: string | null = null;







  private legendAligned: LegendAlignedFeedback | null = null;







  ocrWords: OcrWord[] = [];



  annotations: FeedbackAnnotation[] = [];
  transcriptPageViews: TranscriptPageView[] = [];
  get pdfReviewPages(): TranscriptPageView[] { return this.transcriptPageViews.filter(page => Boolean(page.imageUrl)); }



  correctionsError: string | null = null;



  isCorrectionsLoading = false;

  private loadOcrCorrectionsSeq = 0;
  private loadTranscriptPagesSeq = 0;
  private transcriptPagesSignature: string | null = null;
  private ocrCorrectionsPayloadCache = new Map<string, any>();
  private ocrCorrectionsPayloadInFlight = new Map<string, Promise<any>>();







  private defaultRubricItem(maxScore: number = 5): RubricItem {



    return { score: 0, maxScore, comment: '' };



  }







  private buildEmptyFeedback(submissionId: string): SubmissionFeedback {

    // Category defaults for weighted writing assessment
    const categoryDefaults: Record<string, number> = {
      GRAMMAR: 25,
      VOCABULARY: 20,
      ORGANIZATION: 20,
      CONTENT: 20,
      MECHANICS: 10,
      PRESENTATION: 5
    };

    return {



      submissionId,



      assessmentVersion: 'writing-rubric-100-v1',
      maxOverallScore: 100,



      rubricScores: {



        CONTENT: this.defaultRubricItem(categoryDefaults['CONTENT']),



        ORGANIZATION: this.defaultRubricItem(categoryDefaults['ORGANIZATION']),



        GRAMMAR: this.defaultRubricItem(categoryDefaults['GRAMMAR']),



        VOCABULARY: this.defaultRubricItem(categoryDefaults['VOCABULARY']),



        MECHANICS: this.defaultRubricItem(categoryDefaults['MECHANICS']),

        PRESENTATION: this.defaultRubricItem(categoryDefaults['PRESENTATION'])



      },



      overallScore: 0,



      grade: 'F',



      correctionStats: {



        content: 0,



        grammar: 0,



        organization: 0,



        vocabulary: 0,



        mechanics: 0



      },



      detailedFeedback: {



        strengths: [],



        areasForImprovement: [],



        actionSteps: []



      },



      aiFeedback: {



        perCategory: [],



        overallComments: ''



      },



      overriddenByTeacher: false



    };



  }







  private toRubricItemVm(category: string, item: RubricItem): RubricFeedbackItem {



    const labelMap: Record<string, string> = ASSESSMENT_CATEGORY_LABELS;







    return {



      category: labelMap[category] || category,



      score: Number.isFinite(Number(item?.score)) ? Number(item.score) : 0,



      maxScore: Number.isFinite(Number(item?.maxScore)) ? Number(item.maxScore) : 5,



      description: typeof item?.comment === 'string' ? item.comment : ''



    };



  }







  private get effectiveOverallScore100(): number | null {
    return this.canonicalResultState?.score ?? null;



  }







  get overallScoreText(): string {



    const score = this.effectiveOverallScore100;
    if (score === null) return this.canonicalResultState?.scoreMessage || 'Score pending';
    return formatGradingDisplay(score, this.classGradingScale).displayText;



  }







  get gradeLabel(): string {



    const score = this.effectiveOverallScore100;
    if (score === null) return '—';
    return formatGradingDisplay(score, this.classGradingScale).badgeText;



  }







  get issueStats() {



    return { spelling: 0, grammar: 0, typography: 0, style: 0, other: 0, total: 0 };



  }







  get contentIssuesCount(): number {



    const n = Number(this.currentFeedback?.correctionStatistics?.content ?? this.currentFeedback?.correctionStats?.content ?? this.currentSubmission?.correctionStatistics?.content);



    return Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0;



  }
  get scoreSummaryText(): string { return this.canonicalResultState?.score === null || this.canonicalResultState?.score === undefined
    ? (this.canonicalResultState?.scoreMessage || 'Score pending') : 'Strong effort with some areas for refinement'; }
  get evaluationFeedbackHeading(): string { return evaluationHeading(this.canonicalResultState); }

  get contentIssuesDisplay() { return categoryDisplay(this.canonicalResultState, 'content'); }
  get grammarIssuesDisplay() { return categoryDisplay(this.canonicalResultState, 'grammar'); }
  get organizationIssuesDisplay() { return categoryDisplay(this.canonicalResultState, 'organization'); }
  get vocabularyIssuesDisplay() { return categoryDisplay(this.canonicalResultState, 'vocabulary'); }
  get mechanicsIssuesDisplay() { return categoryDisplay(this.canonicalResultState, 'mechanics'); }
  get partialStatisticsMessage(): string | null {
    // Task 22: a failed correction stage is explained once, by the corrections notice (correctionRetryNotice), not here as well.
    if (this.correctionRetryNotice) return null;
    if (this.canonicalResultState?.semanticStatus === 'partial') {
      return 'Your score is ready, but correction analysis was only partially completed. Some correction statistics are unavailable.';
    }
    if (this.canonicalResultState?.statisticsCompleteness !== 'language_only') return null;
    // Task 22: no "grammar and mechanics are still available" claim here: when the stage failed there are no results at all.
    return this.canonicalResultState.correctionStatus === 'partial' ? null
      : this.canonicalResultState.semanticProgressMessage
        || 'Grammar and mechanics are available. Content, organization, and vocabulary are still being analyzed.';
  }







  get grammarIssuesCount(): number {



    const n = Number(this.currentFeedback?.correctionStatistics?.grammar ?? this.currentFeedback?.correctionStats?.grammar ?? this.currentSubmission?.correctionStatistics?.grammar);



    return Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0;



  }







  get organizationIssuesCount(): number {



    const n = Number(this.currentFeedback?.correctionStatistics?.organization ?? this.currentFeedback?.correctionStats?.organization ?? this.currentSubmission?.correctionStatistics?.organization);



    return Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0;



  }







  get vocabularyIssuesCount(): number {



    const n = Number(this.currentFeedback?.correctionStatistics?.vocabulary ?? this.currentFeedback?.correctionStats?.vocabulary ?? this.currentSubmission?.correctionStatistics?.vocabulary);



    return Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0;



  }







  get mechanicsIssuesCount(): number {



    const n = Number(this.currentFeedback?.correctionStatistics?.mechanics ?? this.currentFeedback?.correctionStats?.mechanics ?? this.currentSubmission?.correctionStatistics?.mechanics);



    return Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0;



  }







  get correctionStatsTotalForBars(): number {



    const total =



      this.contentIssuesCount +



      this.grammarIssuesCount +



      this.organizationIssuesCount +



      this.vocabularyIssuesCount +



      this.mechanicsIssuesCount;



    return total > 0 ? total : 1;



  }







  private barPct(count: number): number {



    return Math.max(0, Math.min(100, Math.round((count / this.correctionStatsTotalForBars) * 100)));



  }







  get contentIssuesBarWidth(): string {



    return `${this.barPct(this.contentIssuesCount)}%`;



  }







  get grammarIssuesBarWidth(): string {



    return `${this.barPct(this.grammarIssuesCount)}%`;



  }







  get organizationIssuesBarWidth(): string {



    return `${this.barPct(this.organizationIssuesCount)}%`;



  }







  get vocabularyIssuesBarWidth(): string {



    return `${this.barPct(this.vocabularyIssuesCount)}%`;



  }







  get mechanicsIssuesBarWidth(): string {



    return `${this.barPct(this.mechanicsIssuesCount)}%`;



  }







  get overallScorePct(): number {



    const score100 = this.effectiveOverallScore100;



    if (score100 === null || !Number.isFinite(score100)) return 0;



    return Math.max(0, Math.min(100, score100));



  }







  get progressRingCircumference(): number {



    return 326.56;



  }







  get progressRingOffset(): number {



    return this.progressRingCircumference - (this.overallScorePct / 100) * this.progressRingCircumference;



  }







  get actionSteps(): string[] {



    const computed = Array.isArray(this.legendAligned?.actionSteps) ? this.legendAligned!.actionSteps : [];



    if (computed.length) return computed.slice(0, 5);



    const arr = Array.isArray(this.currentFeedback?.detailedFeedback?.actionSteps)



      ? this.currentFeedback?.detailedFeedback?.actionSteps



      : [];



    return arr.length ? arr.slice(0, 5) : [''];



  }







  get areasForImprovement(): Array<{ title: string; description: string; borderClass: string }> {



    const computed = Array.isArray(this.legendAligned?.areasForImprovement) ? this.legendAligned!.areasForImprovement : [];



    const arr = computed.length



      ? computed



      : (Array.isArray(this.currentFeedback?.detailedFeedback?.areasForImprovement)



        ? this.currentFeedback?.detailedFeedback?.areasForImprovement



        : []);



    const top = arr.slice(0, 3);



    return top.map((t) => ({ title: t, description: '', borderClass: 'border-blue-400' }));



  }







  get strengths(): Array<{ title: string; description: string }> {



    const computed = Array.isArray(this.legendAligned?.strengths) ? this.legendAligned!.strengths : [];



    const arr = computed.length



      ? computed



      : (Array.isArray(this.currentFeedback?.detailedFeedback?.strengths)



        ? this.currentFeedback?.detailedFeedback?.strengths



        : []);



    const top = arr.slice(0, 3);



    return top.map((t) => ({ title: t, description: '' }));



  }







  essayImageUrl: string | null = null;
  pdfMediaState: MediaLoadState = 'idle';
  imageMediaState: MediaLoadState = 'idle';

  uploadData: any = null;

  submissionFileUrls: string[] = [];
  submissionPreviewUrls: string[] = [];

  submissionFileIds: string[] = [];

  activeFileIndex = 0;

  private applyCurrentSubmissionSeq = 0;
  private imageLoadSeq = 0;
  private activeAnnotationsSource: FeedbackAnnotation[] | null = null;
  private activeAnnotationsFileIds: string[] | null = null;
  private activeAnnotationsFileId: string | null = null;
  private activeAnnotationsCache: FeedbackAnnotation[] = [];

  get hasMultipleImages(): boolean {
    const urls = Array.isArray(this.submissionFileUrls) ? this.submissionFileUrls : [];
    return urls.filter((u: string) => typeof u === 'string' && u.trim().length).length > 1;
  }

  get activeFileId(): string | null {
    const ids = Array.isArray(this.submissionFileIds) ? this.submissionFileIds : [];
    const id = ids[this.activeFileIndex];
    return typeof id === 'string' && id.trim().length ? id.trim() : null;
  }

  get activeAnnotations(): FeedbackAnnotation[] {
    const fileId = this.activeFileId;
    if (this.activeAnnotationsSource === this.annotations
      && this.activeAnnotationsFileIds === this.submissionFileIds
      && this.activeAnnotationsFileId === fileId) {
      return this.activeAnnotationsCache;
    }
    this.activeAnnotationsSource = this.annotations;
    this.activeAnnotationsFileIds = this.submissionFileIds;
    this.activeAnnotationsFileId = fileId;
    this.activeAnnotationsCache = fileId ? annotationsForFileId(this.annotations, fileId, this.submissionFileIds) : [];
    return this.activeAnnotationsCache;
  }

  get activeOcrWords(): OcrWord[] {
    return this.transcriptPageViews.find((view) => view.fileId === this.activeFileId && view.pageNumber === 1)?.words || [];
  }

  get activeSourceGeometry() {
    return this.transcriptPageViews.find(view => view.fileId === this.activeFileId && view.pageNumber === 1)?.sourceGeometry || null;
  }

  get activeFileUrlRaw(): string | null {
    const urls = Array.isArray(this.submissionFileUrls) ? this.submissionFileUrls : [];
    const url = urls[this.activeFileIndex];
    return typeof url === 'string' && url.trim().length ? url.trim() : null;
  }

  get activeOcrPages(): Array<{ fileId?: string; pageNumber?: number; text?: string; words?: any }> {
    const pages = Array.isArray(this.currentSubmission?.ocrPages) ? this.currentSubmission!.ocrPages : [];
    if (!pages.length) return [];

    const activeId = this.activeFileId;
    if (!activeId) return pages;

    const filtered = pages.filter((p: any) => {
      const fid = p && p.fileId ? String(p.fileId) : '';
      return fid && fid === activeId;
    });

    return filtered.length ? filtered : pages;
  }

  /** The review workspace moved to another uploaded file: the page loads it, once, and both views use it. */
  onWorkspaceFileRequested(fileId: string): void {
    const index = this.submissionFileIds.indexOf(fileId);
    if (index >= 0) this.onSelectSubmissionImage(index);
  }

  onSelectSubmissionImage(index: number) {
    const i = Number(index);
    if (!Number.isFinite(i)) return;
    const urls = Array.isArray(this.submissionFileUrls) ? this.submissionFileUrls : [];
    if (i < 0 || i >= urls.length) return;
    if (this.activeFileIndex === i) return;

    this.activeFileIndex = i;

    void this.applySelectedSubmissionImage();
  }

  /**
   * Changes only the active file/viewer resources. Selecting another page must
   * not re-apply the submission because that resets persisted feedback state
   * and repeats submission-level requests (including the review marker).
   */
  private async applySelectedSubmissionImage(): Promise<void> {
    const submission = this.currentSubmission;
    const submissionId = submission?._id;
    const rawUrl = this.activeFileUrlRaw || submission?.fileUrl || null;
    if (!submissionId || !rawUrl) return;

    this.revokeObjectUrls();
    this.essayImageUrl = null;
    this.pdfMediaState = 'idle';
    this.imageMediaState = 'idle';

    if (this.isProbablyPdfUrl(rawUrl)) {
      await this.retryUploadedPdf();
    } else if (this.isProbablyImageUrl(rawUrl)) {
      await this.loadUploadedImage(rawUrl);
    }

    // Corrections, feedback, score, and adaptive state remain the cached
    // submission-level state. Page selection changes presentation only.
  }



  private objectUrls: string[] = [];
  private previewObjectUrls: string[] = [];
  private previewSourceSignature = '';

  private async refreshSubmissionPreviewUrls(urls: string[]): Promise<void> {
    const signature = JSON.stringify(urls);
    if (signature === this.previewSourceSignature) return;
    this.previewSourceSignature = signature;
    for (const url of this.previewObjectUrls) URL.revokeObjectURL(url);
    this.previewObjectUrls = [];
    this.submissionPreviewUrls = urls.map(() => '');
    const previews = await Promise.all(urls.map(async (url) => {
      try {
        const blob = await firstValueFrom(this.http.get(normalizeToHttps(url), { responseType: 'blob' }));
        return URL.createObjectURL(blob);
      } catch {
        return '';
      }
    }));
    if (signature !== this.previewSourceSignature) {
      for (const url of previews) if (url) URL.revokeObjectURL(url);
      return;
    }
    this.previewObjectUrls = previews.filter(Boolean);
    this.submissionPreviewUrls = previews;
  }







  private async loadOcrCorrections(submissionId: string): Promise<boolean> {



    const seq = ++this.loadOcrCorrectionsSeq;

    this.isCorrectionsLoading = true;



    this.correctionsError = null;




    try {
      await this.ensureWritingCorrectionsLegendLoaded();
    } catch (legendError) {
      console.error('[loadWritingCorrectionsLegend]', legendError);
    }

    try {

      const resp = await this.getOcrCorrectionsPayload(submissionId);







      const success = Boolean(resp && (resp as any).success);



      const data = resp && typeof resp === 'object' ? (resp as any).data : null;

      if (seq !== this.loadOcrCorrectionsSeq) return false;
      if (data?.sourceFidelity && this.currentSubmission?._id === submissionId) this.currentSubmission.sourceFidelity = data.sourceFidelity;

      if (data?.processing === true) {
        this.correctionsError = null;
        this.correctionsState = 'processing';
        this.statisticsState = 'processing';
        return true;
      }



      if (!success || !data) {



        return false;



      }







      this.canonicalResultState = normalizeCanonicalResult(data, this.canonicalResultState);
      this.correctionsError = data?.ocrError || null;
      const corrections: any[] = Array.isArray((data as any).corrections) ? (data as any).corrections : [];
      this.canonicalWritingCorrections = corrections;
      const statistics = (data as any).statistics;
      if (statistics && ['content','grammar','organization','vocabulary','mechanics','total'].every((key) => Number.isFinite(Number(statistics[key])))) {
        if (this.currentSubmission) (this.currentSubmission as any).correctionStatistics = { ...statistics };
        this.statisticsState = (data as any).correctionStatus === 'partial' || (data as any).correctionStatus === 'processing' ? 'partial' : 'loaded';
      } else this.statisticsState = corrections.length ? 'partial' : 'empty';
      this.correctionsState = (data as any).correctionStatus === 'partial' || (data as any).correctionStatus === 'processing' ? 'partial' : 'loaded';



      const ocrPages: any[] = Array.isArray((data as any).ocr) ? (data as any).ocr : [];







      const words: OcrWord[] = [];



      for (const p of ocrPages) {



        const pageWords = p && Array.isArray(p.words) ? p.words : [];



        for (const w of pageWords) {



          const id = typeof w?.id === 'string' ? w.id : '';



          const text = typeof w?.text === 'string' ? w.text : '';
          const separatorBefore: OcrWord['separatorBefore'] = w?.separatorBefore === '\n\n' ? '\n\n' : w?.separatorBefore === '\n' ? '\n' : w?.separatorBefore === ' ' ? ' ' : '';



          const bbox = w?.bbox && typeof w.bbox === 'object'



            ? { x: Number(w.bbox.x), y: Number(w.bbox.y), w: Number(w.bbox.w), h: Number(w.bbox.h) }



            : null;



          if (!id || !text) continue;



          if (bbox && ![bbox.x, bbox.y, bbox.w, bbox.h].every((v) => Number.isFinite(v))) {



            words.push({ id, text, bbox: null, separatorBefore });



          } else {



            words.push({ id, text, bbox, separatorBefore });



          }



        }



      }







      this.ocrWords = words;



      this.annotations = corrections.map((c: any) => ({



        _id: c && c.id ? String(c.id) : '',



        submissionId,



        page: typeof c?.page === 'number' && Number.isFinite(c.page) ? c.page : 1,



        wordIds: Array.isArray(c?.wordIds) ? c.wordIds : [],
        ...correctionGeometryTargets(c),
        ocrConfidence: c?.ocrConfidence,
        ocrSuspect: c?.ocrSuspect,



        fileId: typeof c?.fileId === 'string' && c.fileId.trim() ? c.fileId.trim() : undefined,
        bboxList: normalizeCorrectionBboxList(c?.bboxList),



        group: typeof c?.category === 'string' ? c.category : (typeof c?.group === 'string' ? c.group : ''),



        symbol: typeof c?.symbol === 'string' ? c.symbol : '',



        color: typeof c?.color === 'string' ? c.color : '#FF0000',



        message: typeof c?.message === 'string' ? c.message : '',



        suggestedText: typeof c?.suggestedText === 'string' ? c.suggestedText : '',



        startChar: typeof c?.startChar === 'number' ? c.startChar : undefined,



        endChar: typeof c?.endChar === 'number' ? c.endChar : undefined,



        source: c?.source === 'LANGUAGETOOL' ? 'LANGUAGETOOL' as const : 'AI' as const,



        editable: Boolean(c?.editable)



      }));



      this.annotations = applyLegendToAnnotations(this.annotations, this.getAcademicLegendForColors());







      this.recomputeLegendAligned();







      return true;



    } catch (err: any) {



      if (seq !== this.loadOcrCorrectionsSeq) return false;
      console.error('[loadOcrCorrections]', { status: err?.status, code: err?.error?.code });
      this.correctionsError = err?.error?.data?.ocrError || err?.error?.message || err?.message || 'Failed to load AI corrections';
      const status = Number(err?.status);
      if ([202, 409].includes(status)) { this.correctionsState = 'processing'; this.statisticsState = 'processing'; return true; }
      if (!(this.currentSubmission as any)?.correctionStatistics) this.statisticsState = 'error';



      return false;



    } finally {

      if (seq === this.loadOcrCorrectionsSeq) {
        this.isCorrectionsLoading = false;
      }



    }



  }







  private getOcrCorrectionsPayload(submissionId: string): Promise<any> {
    const sourceHash = String(this.currentSubmission?.correctionSourceHash || 'unversioned');
    const key = `${submissionId}:${sourceHash}`;
    if (this.ocrCorrectionsPayloadCache.has(key)) {
      return Promise.resolve(this.ocrCorrectionsPayloadCache.get(key));
    }
    const existing = this.ocrCorrectionsPayloadInFlight.get(key);
    if (existing) return existing;
    const request = firstValueFrom(this.http.get<any>(
      `${environment.apiUrl}/submissions/${encodeURIComponent(submissionId)}/ocr-corrections`, { observe: 'response' }
    )).then((response) => {
      const data = response.body?.data;
      const currentHash = String(this.currentSubmission?.correctionSourceHash || 'unversioned');
      const terminal = ['completed', 'failed'].includes(data?.ocrStatus)
        && !data?.processing && !data?.processingActive
        && !['pending', 'processing', 'partial'].includes(data?.correctionStatus);
      if (response.status !== 202 && terminal && currentHash === sourceHash
        && this.ocrCorrectionsPayloadInFlight.get(key) === request) {
        this.ocrCorrectionsPayloadCache.set(key, response.body);
      }
      return response.body;
    }).finally(() => {
      if (this.ocrCorrectionsPayloadInFlight.get(key) === request) this.ocrCorrectionsPayloadInFlight.delete(key);
    });
    this.ocrCorrectionsPayloadInFlight.set(key, request);
    return request;
  }

  /** The name and email lines between Previous and Next (the same rule as the speaking page); null while no submission is open. */
  get identity(): StudentIdentity | null {
    const submission = this.currentSubmission;
    if (!submission) return null;
    const guest = submission.submissionMode === 'guest';
    const student = submission.student && typeof submission.student === 'object' ? submission.student : null;
    return studentIdentity({ guest, serverName: submission.teacherStudentName, storedName: guest ? submission.guest?.displayName : student?.displayName,
      email: guest ? submission.guest?.normalizedEmail : student?.email });
  }







  async reEvaluateCurrentSubmission(): Promise<void> {



    const submission = this.currentSubmission;



    if (!submission) {



      this.alert.showWarning('No submission', 'Please select a submission first.');
      return;
    }







    // Task 20: only the correction stage failed. Retry it alone: no credit, the score and feedback (even a teacher override) stay as they are.
    if (this.canonicalResultState?.correctionRetryAllowed) {
      if (!this.isLoading && !this.isRetryingAnalysis) await this.retryCorrectionStageOnly(submission._id);
      return;
    }
    if (!this.canGenerateAiFeedback) return;







    this.isRetryingAnalysis = true;
    this.resultCoordinator.stop();
    this.ocrCorrectionsPayloadCache.clear();
    this.ocrCorrectionsPayloadInFlight.clear();
    ++this.loadOcrCorrectionsSeq;
    ++this.loadTranscriptPagesSeq;
    try {
      const previousScore = Number(this.currentFeedback?.overallScore);
      if (!this.currentFeedback?.previousEvaluation && Number.isFinite(previousScore)) {
        this.currentFeedback = {
          ...this.currentFeedback,
          previousEvaluation: {
            overallScore: previousScore,
            grade: this.currentFeedback?.grade || null,
            rubricScores: this.currentFeedback?.rubricScores || null,
            customRubricScores: this.currentFeedback?.customRubricScores || null,
            sourceRubric: this.currentFeedback?.sourceRubric || null,
            scoringAudit: this.currentFeedback?.scoringAudit || null,
            detailedFeedback: this.currentFeedback?.detailedFeedback || null
          }
        } as SubmissionFeedback;
      }
      const evaluationOnly = this.canonicalResultState?.correctionStatus === 'completed'
        && this.canonicalResultState?.semanticStatus === 'completed';
      // Re-score the existing corrections. When the AI grading settings, title or instructions changed since they were made, the server
      // asks for a full re-analysis instead (1 credit, error marks may change): only after the teacher confirms it.
      let scoreOnly = evaluationOnly;
      if (evaluationOnly) {
        try {
          await this.submissionApi.retryCanonicalEvaluation(submission._id);
        } catch (err: unknown) {
          const refusal = (err as { error?: { code?: string; message?: string } } | null)?.error;
          if (refusal?.code !== 'FULL_REANALYSIS_REQUIRED') throw err;
          const confirmed = await this.alert.showConfirm('Full re-analysis needed',
            refusal.message || 'This essay must be analysed again. A full re-analysis uses 1 Assessment Credit, and its error marks may change.',
            'Start full re-analysis', 'Cancel');
          if (!confirmed || this.currentSubmission?._id !== submission._id) return;
          scoreOnly = false;
        }
      }
      if (!scoreOnly) await this.submissionApi.regenerateCanonicalCorrections(submission._id);
      if (this.currentSubmission?._id !== submission._id) return;
      this.canonicalResultState = normalizeCanonicalResult(scoreOnly ? {
        correctionStatus: 'completed', correctionStage: 'complete', semanticStatus: 'completed',
        processingActive: true, automaticPollingAllowed: true, manualRetryAllowed: false, terminal: false,
        evaluationStatus: 'processing', detailedFeedbackStatus: 'processing'
      } : {
        correctionStatus: 'processing', correctionStage: 'semantic', semanticStatus: 'pending',
        processingActive: true, automaticPollingAllowed: true, manualRetryAllowed: false, terminal: false,
        statisticsStatus: 'partial', statisticsCompleteness: 'language_only',
        evaluationStatus: 'pending', detailedFeedbackStatus: 'pending'
      }, this.canonicalResultState);
      this.scoreState = 'processing';
      this.aiFeedbackState = 'processing';
      this.feedbackState = 'processing';
      this.recomputeRubricFeedbackItems();
      this.resultCoordinator.start(submission._id, (id, sequence) => this.refreshRetriedAnalysis(id, sequence));







      this.alert.showToast(scoreOnly ? 'Re-scoring started. Error marks stay the same.' : 'Full re-analysis started. Error marks may change.', 'success');
      ++this.olderSettingsSeq;
      this.olderSettingsNote = null;
    } catch (err: any) {
      const noCredits = err?.error?.code === 'INSUFFICIENT_ASSESSMENT_CREDITS';
      this.alert.showError(noCredits ? 'Assessment Credits used' : 'Re-evaluation failed',
        err?.error?.message || err?.message || 'Please try again');
    } finally {
      this.isRetryingAnalysis = false;
    }
  }

  get studentDisplayId(): string {



    const s: any = this.currentSubmission && (this.currentSubmission as any).student;



    const id = typeof s === 'string' ? s : s && (s._id || s.id);



    return id ? String(id) : '';



  }







  get extractedText(): string | null {



    const s = this.currentSubmission;



    if (!s) return null;



    const allPages = Array.isArray((s as any).ocrPages) ? (s as any).ocrPages : [];
    const pageText = allPages
      .map((p: any) => (typeof p?.text === 'string' ? p.text : ''))
      .map((t: string) => t.trim())
      .filter((t: string) => t.length)
      .join('\n\n');

    if (pageText) return pageText;

    const fromTranscript = (s as any).transcriptText && String((s as any).transcriptText).trim()
      ? String((s as any).transcriptText)
      : '';
    if (fromTranscript && this.submissionFileIds.length <= 1) return fromTranscript;



    const fromOcr = (s as any).ocrText && String((s as any).ocrText).trim()



      ? String((s as any).ocrText)



      : '';



    return fromOcr || null;



  }







  private safeWordCount(text: string | null): number {



    const t = typeof text === 'string' ? text.trim() : '';



    if (!t) return 0;



    return t.split(/\s+/).filter(Boolean).length;



  }







  private correctionStatsToCounts(): Record<string, number> {



    const cs: any = this.currentFeedback && (this.currentFeedback as any).correctionStats;



    return {



      CONTENT: Number(cs?.content) || 0,



      ORGANIZATION: Number(cs?.organization) || 0,



      GRAMMAR: Number(cs?.grammar) || 0,



      VOCABULARY: Number(cs?.vocabulary) || 0,



      MECHANICS: Number(cs?.mechanics) || 0



    };



  }







  get ocrSummaryText(): string {



    const wordCount = this.safeWordCount(this.extractedText);



    const counts = this.correctionStatsToCounts();



    const issuesDetected = Object.values(counts).reduce((a, b) => a + (Number(b) || 0), 0);



    const focusAreas = Object.entries(counts)



      .filter(([, v]) => (Number(v) || 0) > 0)



      .sort((a, b) => (Number(b[1]) || 0) - (Number(a[1]) || 0))



      .slice(0, 3)



      .map(([k]) => k);







    const focus = focusAreas.length ? focusAreas.join(', ') : 'N/A';



    return `wordCount: ${wordCount} • issuesDetected: ${issuesDetected} • focusAreas: ${focus}`;



  }







  private async ensureWritingCorrectionsLegendLoaded() {
    try { this.writingCorrectionsLegend = await this.writingCorrectionsApi.getLegend(); }
    catch { this.writingCorrectionsLegend = DEFAULT_CORRECTION_LEGEND; }



  }







  private async refreshWritingCorrections() {



    const text = this.extractedText || '';

    if (text === this.lastWritingCorrectionsText || this.isWritingCorrectionsLoading) return;



    if (!text.trim()) {



      this.writingCorrectionsIssues = [];



      this.writingCorrectionsHtml = null;



      this.writingCorrectionsError = null;



      this.lastWritingCorrectionsText = null;



      this.recomputeRubricFeedbackItems();



      return;



    }







    this.isWritingCorrectionsLoading = true;



    this.writingCorrectionsError = null;







    try {



      await this.ensureWritingCorrectionsLegendLoaded();



      const rawIssues = buildCanonicalWritingIssues(text, this.canonicalWritingCorrections);



      const academicLegend = this.getAcademicLegendForColors();

      this.writingCorrectionsIssues = applyLegendToIssues(rawIssues, academicLegend);



      this.recomputeLegendAligned();



      const html = buildWritingCorrectionsHtml(text, this.writingCorrectionsIssues);



      // Keep this as an ordinary string so Angular sanitizes the [innerHTML] binding.
      this.writingCorrectionsHtml = html;



      this.lastWritingCorrectionsText = text;



      this.recomputeRubricFeedbackItems();



    } catch (err: any) {



      this.writingCorrectionsError = err?.error?.message || err?.message || 'Failed to display persisted writing corrections';



      this.lastWritingCorrectionsText = null;



      this.recomputeRubricFeedbackItems();



    } finally {



      this.isWritingCorrectionsLoading = false;



    }



  }







  private recomputeLegendAligned(): void {



    this.legendAligned = buildLegendAlignedFeedback({



      legend: this.getAcademicLegendForColors(),



      writingIssues: this.writingCorrectionsIssues,



      annotations: this.annotations



    });



  }







  feedbackForm: FormGroup;
  isTeacherCommentSaving = false;
  isTeacherCommentGenerating = false;
  /** The open submission's comment as last received from the server: the box differing from it is unsaved text. */
  private savedTeacherComment = '';
  /** Goes up for each save and each opened submission: an older save's answer belongs to a student who was left. */
  private teacherCommentSave = 0;

  private get teacherCommentDirty(): boolean {
    return !sameComment(this.feedbackForm.controls['message'].value, this.savedTeacherComment);
  }
  /** Unsaved text blocks an automatic reload, and Previous, Next, View All and leaving the page ask first. */
  private syncTeacherCommentUnsaved(): void {
    if (this.teacherCommentDirty && !this.teacherCommentDraftDestroyed) {
      this.unsavedWork.register(TEACHER_COMMENT_KEY, 'Your comment has changes that were not submitted. Leave and discard them?');
    } else {
      this.unsavedWork.clear(TEACHER_COMMENT_KEY);
      this.teacherCommentBase = this.teacherCommentStatus?.revision ?? 0;
    }
  }
  /** What the server says the student has (null: not loaded, or the server does not send it). Nothing can be submitted without it. */
  teacherCommentStatus: TeacherCommentStatus | null = null;
  /** The version the text in the box is based on. One that arrives while there is unsaved text does not change it: submitting then conflicts. */
  private teacherCommentBase = 0;
  /** The last save without a certain answer. Trying the same one again uses its request id, so it is saved only once. */
  private teacherCommentRequest: CommentSave | null = null;
  /** A lost answer, and the server could not be checked either. */
  private teacherCommentUnconfirmed = false;
  /** The version "Remove Comment from Student" asks about; null: not asking. */
  removeCommentRevision: number | null = null;

  private get teacherCommentStatusInput() {
    return { status: this.teacherCommentStatus, loading: ['idle', 'loading'].includes(this.teacherCommentState), unconfirmed: this.teacherCommentUnconfirmed };
  }
  get teacherCommentLine(): SubmitStatusLine { return commentStatusLine(this.teacherCommentStatusInput); }
  /** Why Submit cannot be used; '' when it can. */
  get teacherCommentBlocked(): string {
    return commentSubmitBlocked({ ...this.teacherCommentStatusInput, text: this.feedbackForm.controls['message'].value });
  }
  get teacherCommentPendingText(): string {
    if (!this.teacherCommentStatus) return '';
    return this.teacherCommentUnconfirmed ? 'We couldn\'t confirm your last change. Try again.' : this.teacherCommentDirty ? 'Changes not submitted yet' : '';
  }
  /** Another submission is opened (or none): an empty box, and nothing of the student who was left. */
  private resetTeacherComment(): void {
    this.teacherCommentSave++;
    this.isTeacherCommentSaving = false;
    this.teacherCommentStatus = null;
    this.teacherCommentRequest = null;
    this.teacherCommentUnconfirmed = false;
    this.removeCommentRevision = null;
    this.savedTeacherComment = '';
    this.feedbackForm.patchValue({ message: '' });
  }
  /** The comment and its status as just read from the server. An answer from before the latest save is ignored. */
  private showTeacherComment(feedback: Pick<SubmissionFeedback, 'teacherComments' | 'teacherCommentStatus'> | null): void {
    const known = this.teacherCommentStatus, status = feedback?.teacherCommentStatus ?? null;
    if (known && status && status.revision < known.revision) return;
    if (known && status && status.revision > known.revision) this.teacherCommentUnconfirmed = false;
    this.teacherCommentStatus = status;
    this.showSavedTeacherComment(status ? status.text : feedback?.teacherComments);
  }
  /** The comment saved on the server: shown in the box unless it holds unsaved text, which is never replaced. */
  private showSavedTeacherComment(text: string | null | undefined): void {
    const unsaved = this.teacherCommentDirty;
    this.savedTeacherComment = text ?? '';
    if (!unsaved) this.feedbackForm.patchValue({ message: this.savedTeacherComment });
    this.syncTeacherCommentUnsaved();
  }
  private teacherCommentDraftDestroyed = false;

  async generateTeacherCommentDraft(): Promise<void> {
    const submission = this.currentSubmission;
    if (!submission?._id || this.isTeacherCommentGenerating || this.isTeacherCommentSaving || this.feedbackForm.disabled || this.teacherCommentState === 'loading') return;
    this.isTeacherCommentGenerating = true;
    const initialText = String(this.feedbackForm.controls['message'].value || '');
    const active = () => !this.teacherCommentDraftDestroyed && this.currentSubmission === submission;
    try {
      const draft = await this.feedbackApi.generateTeacherCommentDraft(submission._id);
      if (!active()) return;
      if (typeof draft?.comment !== 'string' || !draft.comment.trim() || draft.comment.length > 1000) throw new Error('Invalid draft');
      const current = String(this.feedbackForm.controls['message'].value || '');
      if (current.trim() || current !== initialText) {
        const replace = await this.alert.showConfirm('Replace your comment?',
          'Replace your current comment with the AI-generated draft?', 'Replace', 'Keep my comment');
        if (!replace || !active()) return;
        // Confirmation covers the text displayed when the dialog opened only.
        if (String(this.feedbackForm.controls['message'].value || '') !== current) return;
      }
      if (this.isTeacherCommentSaving || this.feedbackForm.disabled) return;
      this.feedbackForm.controls['message'].setValue(draft.comment.trim());
      this.feedbackForm.controls['message'].markAsDirty();
    } catch (error: unknown) {
      if (active()) {
        const status = (error as { status?: number })?.status;
        // Only the code is read from the backend body; the text shown is always fixed here (never provider or model details).
        const code = (error as { error?: { code?: unknown } })?.error?.code;
        this.alert.showError('Unable to generate comment', status === 404 || status === 409
          ? 'AI feedback is not available for this submission yet.'
          : status === 503 && code === 'TEACHER_COMMENT_DRAFT_NOT_POSSIBLE'
            ? 'A comment could not be drafted for this submission. Please write the comment yourself.'
            : 'Unable to generate a comment right now. Please try again.');
      }
    } finally {
      this.isTeacherCommentGenerating = false;
    }
  }



  rubricEditForm: FormGroup;







  rubricDesignerTitle = '';
  rubricTotalPoints: number | undefined;



  rubricLevels: Array<{ title: string; maxPoints: number | null }> = [];



  rubricCriteriaRows: Array<{ id?: string; title: string; weight?: number; cells: string[] }> = [];



  private rubricAttachInput: HTMLInputElement | null = null;

  rubricPromptText = '';



  isRubricUploading = false;







  private get rubricDesignerFromState(): RubricDesigner {



    const normalizeCriteriaTitle = (t: any): string => {



      const raw = String(t || '').trim();



      if (!raw) return '';



      const key = raw.toUpperCase().replace(/\s+/g, '_');



      const labelMap: Record<string, string> = {



        CONTENT: 'Content Relevance',



        ORGANIZATION: 'Structure & Organization',



        GRAMMAR: 'Grammar & Mechanics',



        VOCABULARY: 'Vocabulary',



        MECHANICS: 'Overall Rubric Score'



      };



      return labelMap[key] || raw;



    };







    return {



      title: this.rubricDesignerTitle,
      totalPoints: this.rubricTotalPoints,



      levels: this.rubricLevels.map((l) => ({



        title: String(l.title || ''),



        maxPoints: Number(l.maxPoints) || 0



      })),



      criteria: this.rubricCriteriaRows.map((r) => ({



        ...(r.id ? { id: r.id } : {}),
        title: normalizeCriteriaTitle(r.title),
        weight: r.weight,



        cells: Array.isArray(r.cells) ? r.cells.map((x) => String(x || '')) : []



      }))



    };



  }







  private recomputeRubricFeedbackItems() {



    const fb = this.currentFeedback;



    if (!fb || this.isCanonicalEvaluationPending) {



      this.rubricFeedbackItems = [];



      return;



    }







    if (this.isCustomRubricResult) {
      this.rubricFeedbackItems = this.customRubricFeedbackItems;
      return;
    }

    this.rubricFeedbackItems = rubricScoresToFeedbackItems((fb as any).rubricScores);



  }







  private round1(n: number): number {



    return Math.round(n * 10) / 10;



  }







  private clamp(n: number, min: number, max: number): number {



    return Math.max(min, Math.min(max, n));



  }







  private ensureFixedRubricScoresAndComments(): void {



    const fb: any = this.currentFeedback;



    if (!fb) return;







    const la = this.legendAligned;

    const rs = fb.rubricScores || {};



    // Category defaults for weighted writing assessment
    const categoryDefaults: Record<string, number> = {
      GRAMMAR: 25,
      VOCABULARY: 20,
      ORGANIZATION: 20,
      CONTENT: 20,
      MECHANICS: 10,
      PRESENTATION: 5
    };



    const scoreOf = (key: 'CONTENT' | 'ORGANIZATION' | 'GRAMMAR' | 'VOCABULARY' | 'MECHANICS' | 'PRESENTATION'): number => {



      const fromFb = Number(rs?.[key]?.score);



      // Single source of truth: prefer the persisted backend rubric score, even if it is 0.

      if (Number.isFinite(fromFb)) return fromFb;



      // Backward-compat only: if older feedback is missing a score field entirely,

      // fall back to the precomputed legend-aligned score (do not overwrite valid persisted scores).

      const fromLa = key === 'PRESENTATION' ? NaN : Number((la?.perCategoryScores5 as Record<string, any>)?.[key]);



      if (Number.isFinite(fromLa)) return fromLa;



      return 0;



    };







    const grammarScore = this.round1(scoreOf('GRAMMAR'));



    const structureScore = this.round1(scoreOf('ORGANIZATION'));



    const contentScore = this.round1(scoreOf('CONTENT'));



    const vocabularyScore = this.round1(scoreOf('VOCABULARY'));

    const mechanicsScore = this.round1(scoreOf('MECHANICS'));

    const presentationScore = this.round1(scoreOf('PRESENTATION'));







    const ensureItem = (k: string, score: number, comment: string) => {



      const existing = rs?.[k] || { score: 0, maxScore: categoryDefaults[k] || 5, comment: '' };



      const existingScore = Number((existing as any).score);



      const existingComment = typeof (existing as any).comment === 'string' ? (existing as any).comment : '';

      const maxScore = Number((existing as any).maxScore) || categoryDefaults[k] || 5;



      rs[k] = {



        ...existing,



        // Never override a persisted score; only backfill if it is missing/invalid.

        score: Number.isFinite(existingScore) ? this.clamp(existingScore, 0, maxScore) : score,



        maxScore,



        // Only backfill comment if it is empty.

        comment: existingComment.trim().length ? existingComment : comment



      };



    };







    const gmMsg = '';



    const soMsg = '';



    const crMsg = '';



    const vocMsg = '';

    const mechMsg = '';

    const presMsg = '';







    ensureItem('GRAMMAR', grammarScore, gmMsg);



    ensureItem('ORGANIZATION', structureScore, soMsg);



    ensureItem('CONTENT', contentScore, crMsg);

    ensureItem('VOCABULARY', vocabularyScore, vocMsg);

    ensureItem('MECHANICS', mechanicsScore, mechMsg);

    ensureItem('PRESENTATION', presentationScore, presMsg);










    fb.rubricScores = rs;



  }

  private validateAndNormalizeFeedback(fb: SubmissionFeedback): SubmissionFeedback {
    const normalized: any = { ...fb };

    // Ensure maxOverallScore is valid
    const maxOverallScore = Number(normalized.maxOverallScore);
    normalized.maxOverallScore = Number.isFinite(maxOverallScore) && maxOverallScore > 0 ? maxOverallScore : 100;

    // Ensure assessmentVersion exists
    if (!normalized.assessmentVersion || typeof normalized.assessmentVersion !== 'string') {
      normalized.assessmentVersion = '1.0';
    }

    return normalized as SubmissionFeedback;
  }







  private isRubricDesignerStateEmpty(): boolean {



    const anyLevelTitle = (Array.isArray(this.rubricLevels) ? this.rubricLevels : []).some((l) => String(l?.title || '').trim().length);



    const anyCriteriaTitle = (Array.isArray(this.rubricCriteriaRows) ? this.rubricCriteriaRows : []).some((r) => String(r?.title || '').trim().length);



    const anyCell = (Array.isArray(this.rubricCriteriaRows) ? this.rubricCriteriaRows : []).some((r) => (Array.isArray(r?.cells) ? r.cells : []).some((c) => String(c || '').trim().length));



    return !anyLevelTitle && !anyCriteriaTitle && !anyCell;



  }







  constructor(private router: Router, fb: FormBuilder) {



    this.feedbackForm = fb.group({



      message: ['', Validators.maxLength(5000)]



    });
    this.feedbackForm.valueChanges.subscribe(() => this.syncTeacherCommentUnsaved());







    // Teachers can optionally override rubric scores and add an override reason.



    // These are persisted on the Feedback document and used by the backend evaluation engine.



    this.rubricEditForm = fb.group({



      grammarScore: [null],



      structureScore: [null],



      contentScore: [null],



      vocabularyScore: [null],



      taskAchievementScore: [null],



      overallScore: [null],



      overrideReason: [''],



      teacherComments: ['']



    });







    this.resetRubricDesigner();



  }







  private resetRubricDesigner() {



    this.rubricDesignerTitle = `Rubric: ${this.submissionTitle}`;







    this.rubricLevels = Array.from({ length: 4 }).map(() => ({



      title: '',



      maxPoints: null



    }));







    this.rubricCriteriaRows = [



      {



        title: '',



        cells: this.rubricLevels.map(() => '')



      }



    ];

    this.rubricDesignerForModal = null;



  }







  addRubricLevelColumn() {



    if (this.rubricLevels.length >= 5) return;



    this.rubricLevels = [...this.rubricLevels, { title: '', maxPoints: null }];



    this.rubricCriteriaRows = this.rubricCriteriaRows.map((r) => ({ ...r, cells: [...r.cells, ''] }));



  }







  async removeRubricLevelColumn(index: number) {



    if (!Number.isFinite(index)) return;



    if (this.rubricLevels.length <= 1) return;



    if (index < 0 || index >= this.rubricLevels.length) return;







    const ok = await this.alert.showConfirm(



      'Delete column',



      'This will remove the rubric column and all cells in that column. This cannot be undone.',



      'Delete',



      'Cancel'



    );



    if (!ok) return;







    this.rubricLevels = this.rubricLevels.filter((_, i) => i !== index);



    this.rubricCriteriaRows = this.rubricCriteriaRows.map((r) => ({



      ...r,



      cells: (Array.isArray(r.cells) ? r.cells : []).filter((_, i) => i !== index)



    }));



  }







  addRubricCriteriaRow() {



    this.rubricCriteriaRows = [



      ...this.rubricCriteriaRows,



      {



        title: '',



        cells: this.rubricLevels.map(() => '')



      }



    ];



  }







  removeRubricCriteriaRow(index: number) {



    if (this.rubricCriteriaRows.length <= 1) return;



    this.rubricCriteriaRows = this.rubricCriteriaRows.filter((_, i) => i !== index);



  }







  get rubricCriteriaPreview(): Array<{ title: string; maxPoints: number }> {



    const d = this.currentFeedback?.rubricDesigner;



    const levels = d?.levels && Array.isArray(d.levels) && d.levels.length ? d.levels : null;



    const perRowMax = levels



      ? levels.reduce((acc, x: any) => acc + (Number(x?.maxPoints) || 0), 0)



      : this.rubricLevels.reduce((acc, x) => acc + (Number(x.maxPoints) || 0), 0);







    return this.rubricCriteriaRows



      .map((r) => ({ title: String(r.title || '').trim(), maxPoints: perRowMax }))



      .filter((r) => r.title.length > 0);



  }







  onRubricAttachRequested(inputEl: HTMLInputElement) {



    this.rubricAttachInput = inputEl;



    inputEl.click();



  }







  onRubricFileSelected(ev: Event) {



    const el = ev.target as HTMLInputElement | null;



    if (!el?.files?.length) return;



    const file = el.files[0];



    const ext = String(file?.name || '').toLowerCase();

    const looksJson = file?.type === 'application/json' || ext.endsWith('.json');



    if (!looksJson) {

      void this.uploadRubricFileToBackend(file, el);

      return;

    }



    const reader = new FileReader();

    reader.onload = () => {

      try {

        const raw = typeof reader.result === 'string' ? reader.result : '';

        const parsed = JSON.parse(raw);

        const d = this.normalizeRubricDesignerFromAny(parsed);

        if (!d) {

          this.alert.showError('Invalid rubric file', 'Please upload a JSON rubric with title, levels, and criteria.');

          return;

        }



        this.rubricDesignerTitle = d.title;

        this.rubricLevels = d.levels.map((l) => ({ title: l.title, maxPoints: l.maxPoints }));

        this.rubricTotalPoints = d.totalPoints;
        this.rubricCriteriaRows = d.criteria.map((c) => ({ title: c.title, weight: c.weight, cells: [...c.cells] }));

        this.alert.showToast('Rubric loaded', 'success');

      } catch (err: any) {

        this.alert.showError('Invalid rubric file', err?.message || 'Please upload a valid JSON rubric.');

      }

    };

    reader.onerror = () => {

      this.alert.showError('Failed to read rubric file', 'Please try again.');

    };

    reader.readAsText(file);



    el.value = '';



  }



  private async uploadRubricFileToBackend(file: File, el: HTMLInputElement) {

    const submissionId = this.currentSubmission?._id;

    if (!submissionId) return;

    if (this.isRubricUploading) return;



    this.isRubricUploading = true;

    try {

      const updated = await this.feedbackApi.uploadRubricFile(submissionId, file);

      this.currentFeedback = updated;

      this.hydrateRubricDesignerFromFeedback();

      this.recomputeRubricFeedbackItems();

      this.alert.showToast('Rubric attached', 'success');

    } catch (err: any) {

      this.alert.showError('Attach rubric failed', err?.error?.message || err?.message || 'Please try again');

    } finally {

      this.isRubricUploading = false;

      el.value = '';

    }

  }



  private normalizeRubricDesignerFromAny(value: any): RubricDesigner | null {

    const obj = value && typeof value === 'object' ? value : null;

    if (!obj) return null;



    const title = typeof obj.title === 'string' && obj.title.trim().length ? obj.title.trim() : `Rubric: ${this.submissionTitle}`;

    const levelsRaw = Array.isArray(obj.levels) ? obj.levels : null;

    const criteriaRaw = Array.isArray(obj.criteria) ? obj.criteria : null;

    if (!levelsRaw || !criteriaRaw) return null;



    const levels = levelsRaw

      .map((l: any) => {

        const maxPoints = Number(l?.maxPoints);

        return {

          title: String(l?.title || '').trim(),

          maxPoints: Number.isFinite(maxPoints) ? Math.max(0, Math.floor(maxPoints)) : 0

        };

      })

      .filter((l: any) => String(l.title || '').trim().length)

      .slice(0, 6);

    if (!levels.length) return null;



    const levelCount = levels.length;

    const criteria = criteriaRaw

      .map((c: any) => {

        const cellsRaw = Array.isArray(c?.cells) ? c.cells : [];

        const cells = Array.from({ length: levelCount }).map((_, i) => String(cellsRaw[i] || ''));

        return {

          title: String(c?.title || '').trim(),

          weight: Number(c?.weight) || 0,

          cells

        };

      })

      .filter((c: any) => String(c.title || '').trim().length)

      .slice(0, 50);



    if (!criteria.length) return null;



    return { title, totalPoints: Number(obj.totalPoints) || 100, levels, criteria };

  }







  coercePointsInput(value: any): number | null {



    if (value === '' || value == null) return null;



    const n = Number(value);



    if (!Number.isFinite(n)) return null;



    return Math.max(0, Math.floor(n));



  }







  async generateRubricUsingAi() {



    const submission = this.currentSubmission;



    if (!submission) {



      this.alert.showWarning('No submission', 'Please select a submission first.');



      return;



    }



    if (this.isLoading) return;



    if (!this.rubricPromptText.trim()) {

      this.alert.showWarning('Prompt required', 'Please enter a prompt to generate a rubric.');

      return;

    }



    this.isLoading = true;



    try {

      const updated = await this.feedbackApi.generateRubricDesignerFromPrompt(submission._id, this.rubricPromptText.trim());

      this.currentFeedback = updated;

      this.hydrateRubricDesignerFromFeedback();

      this.feedbackForm.patchValue({ message: updated?.aiFeedback?.overallComments || '' });

      this.hydrateRubricEditFormFromFeedback();

      this.recomputeRubricFeedbackItems();

      this.alert.showToast('Rubric generated', 'success');

    } catch (err: any) {

      this.alert.showError('Generate Rubric failed', err?.error?.message || err?.message || 'Please try again');

    } finally {

      this.isLoading = false;

    }



  }







  async attachRubricDesigner() {



    const submissionId = this.currentSubmission?._id;



    if (!submissionId) return;



    if (this.isRubricSaving) return;







    this.isRubricSaving = true;



    try {



      const base = this.currentFeedback || this.buildEmptyFeedback(submissionId);







      if (this.isRubricDesignerStateEmpty()) {



        this.ensureFixedRubricScoresAndComments();



        const seeded = this.buildDefaultRubricDesignerFromFeedback(base);



        this.rubricDesignerTitle = seeded.title;



        this.rubricLevels = seeded.levels.map((l) => ({ title: l.title, maxPoints: l.maxPoints }));



        this.rubricTotalPoints = seeded.totalPoints;
        this.rubricCriteriaRows = seeded.criteria.map((c) => ({ title: c.title, weight: c.weight, cells: [...c.cells] }));



      }





      const payload: SubmissionFeedback = {



        ...(this.currentFeedback as any),



        submissionId,



        rubricDesigner: this.rubricDesignerFromState,



        overriddenByTeacher: true



      };



      const updated = await this.feedbackApi.upsertSubmissionFeedback(submissionId, payload);



      this.currentFeedback = updated;



      this.hydrateRubricDesignerFromFeedback();



      this.recomputeRubricFeedbackItems();



      this.alert.showToast('Rubric attached', 'success');



      this.showDialog = false;



    } catch (err: any) {



      this.alert.showError('Failed to attach rubric', err?.error?.message || err?.message || 'Please try again');



    } finally {



      this.isRubricSaving = false;



    }



  }







  private hydrateRubricEditFormFromFeedback() {



    const fb = this.currentFeedback;



    if (!fb) return;







    this.rubricEditForm.patchValue({



      grammarScore: fb?.rubricScores?.GRAMMAR?.score ?? 0,



      structureScore: fb?.rubricScores?.ORGANIZATION?.score ?? 0,



      contentScore: fb?.rubricScores?.CONTENT?.score ?? 0,



      vocabularyScore: fb?.rubricScores?.VOCABULARY?.score ?? 0,



      taskAchievementScore: fb?.rubricScores?.MECHANICS?.score ?? 0,



      overallScore: fb?.overallScore ?? 0,



      overrideReason: '',



      teacherComments: typeof fb?.teacherComments === 'string' ? fb.teacherComments : ''



    });







    if (!fb?.teacherComments) {






    }



  }







  private buildSubmissionFeedbackPayload(submissionId: string): SubmissionFeedback {



    const v: any = this.rubricEditForm.value || {};







    const base = this.currentFeedback || this.buildEmptyFeedback(submissionId);







    const teacherCommentsRaw = (this.rubricEditForm.value as any)?.teacherComments;



    const teacherComments = typeof teacherCommentsRaw === 'string' ? teacherCommentsRaw : (teacherCommentsRaw == null ? '' : String(teacherCommentsRaw));







    const overallCommentsRaw = (this.rubricEditForm.value as any)?.overrideReason;



    const overallComments = typeof overallCommentsRaw === 'string' ? overallCommentsRaw : (overallCommentsRaw == null ? '' : String(overallCommentsRaw));

    const safeScore = (value: unknown, fallback = 0): number => {
      const n = Number(value);
      return Number.isFinite(n) ? n : fallback;
    };

    const safeMaxScore = (value: unknown, fallback: number): number => {
      const n = Number(value);
      return Number.isFinite(n) && n > 0 ? n : fallback;
    };

    const coerceScore = (x: any) => {



      const n = Number(x);



      if (!Number.isFinite(n)) return 0;



      return Math.max(0, Math.min(5, n));



    };







    const coerceScore100 = (x: any) => {



      const n = Number(x);



      if (!Number.isFinite(n)) return 0;



      return Math.max(0, Math.min(100, n));



    };







    return {



      ...base,



      submissionId,



      rubricScores: {
        CONTENT: {
          score: safeScore(base.rubricScores?.CONTENT?.score),
          maxScore: safeMaxScore(base.rubricScores?.CONTENT?.maxScore, 20),
          comment: base.rubricScores?.CONTENT?.comment || ''
        },
        ORGANIZATION: {
          score: safeScore(base.rubricScores?.ORGANIZATION?.score),
          maxScore: safeMaxScore(base.rubricScores?.ORGANIZATION?.maxScore, 20),
          comment: base.rubricScores?.ORGANIZATION?.comment || ''
        },
        GRAMMAR: {
          score: safeScore(base.rubricScores?.GRAMMAR?.score),
          maxScore: safeMaxScore(base.rubricScores?.GRAMMAR?.maxScore, 25),
          comment: base.rubricScores?.GRAMMAR?.comment || ''
        },
        VOCABULARY: {
          score: safeScore(base.rubricScores?.VOCABULARY?.score),
          maxScore: safeMaxScore(base.rubricScores?.VOCABULARY?.maxScore, 20),
          comment: base.rubricScores?.VOCABULARY?.comment || ''
        },
        MECHANICS: {
          score: safeScore(base.rubricScores?.MECHANICS?.score),
          maxScore: safeMaxScore(base.rubricScores?.MECHANICS?.maxScore, 10),
          comment: base.rubricScores?.MECHANICS?.comment || ''
        },
        PRESENTATION: {
          score: safeScore(base.rubricScores?.PRESENTATION?.score),
          maxScore: safeMaxScore(base.rubricScores?.PRESENTATION?.maxScore, 5),
          comment: base.rubricScores?.PRESENTATION?.comment || ''
        }
      },



      overallScore: coerceScore100(v.overallScore),



      detailedFeedback: {



        strengths: Array.isArray(base?.detailedFeedback?.strengths) ? base.detailedFeedback.strengths : [],



        areasForImprovement: Array.isArray(base?.detailedFeedback?.areasForImprovement)



          ? base.detailedFeedback.areasForImprovement



          : [],



        actionSteps: Array.isArray(base?.detailedFeedback?.actionSteps) ? base.detailedFeedback.actionSteps : []



      },



      aiFeedback: {



        perCategory: Array.isArray(base?.aiFeedback?.perCategory) ? base.aiFeedback.perCategory : [],



        overallComments: typeof base?.aiFeedback?.overallComments === 'string' ? base.aiFeedback.overallComments : ''



      },



      overriddenByTeacher: true



    };



  }







  async saveRubricOverrides() {



    const submissionId = this.currentSubmission?._id;



    if (!submissionId) return;







    if (this.isRubricSaving) return;



    this.isRubricSaving = true;



    try {



      const payload = this.buildSubmissionFeedbackPayload(submissionId);



      const updated = await this.feedbackApi.upsertSubmissionFeedback(submissionId, payload);



      this.currentFeedback = updated;



      // This answer has no comment status: the comment shown stays the one its status is about.
      if (!this.teacherCommentStatus && updated?.teacherComments !== undefined) this.showSavedTeacherComment(updated.teacherComments);



      this.hydrateRubricEditFormFromFeedback();



      this.recomputeRubricFeedbackItems();



      this.alert.showToast('Rubric updated', 'success');



      this.showDialog = false;



    } catch (err: any) {



      this.alert.showError('Failed to update rubric', err?.error?.message || err?.message || 'Please try again');



    } finally {



      this.isRubricSaving = false;



    }



  }







  async ngOnInit() {



    this.studentId = this.route.snapshot.paramMap.get('studentId');



    this.assignmentId = this.route.snapshot.queryParamMap.get('assignmentId');



    this.submissionId = this.route.snapshot.queryParamMap.get('submissionId');



    this.selectedAssignmentId = this.assignmentId;







    await this.loadClassTitle();







    await this.loadSubmissions();



    this.recomputeRubricFeedbackItems();



  }

  private async loadCompleteTranscript(submissionId: string): Promise<void> {
    const storedPages = Array.isArray(this.currentSubmission?.ocrPages) ? this.currentSubmission.ocrPages : [];
    const signature = JSON.stringify({ submissionId, ocrStatus: this.currentSubmission?.ocrStatus,
      correctionSourceHash: (this.currentSubmission as any)?.correctionSourceHash || null,
      pages: storedPages.map((page: any) => [String(page?.fileId || ''), Number(page?.pageNumber || 1),
        String(page?.status || page?.ocrStatus || ''), Array.isArray(page?.words) ? page.words.length : 0]) });
    if (signature === this.transcriptPagesSignature && this.transcriptPageViews.length) return;
    const seq = ++this.loadTranscriptPagesSeq;
    try {
      const resp = await this.getOcrCorrectionsPayload(submissionId);
      if (seq !== this.loadTranscriptPagesSeq || this.currentSubmission?._id !== submissionId) return;
      const data = resp?.data && typeof resp.data === 'object' ? resp.data : {};
      const pages = Array.isArray(data.ocr) && data.ocr.length ? data.ocr
        : (Array.isArray(this.currentSubmission?.ocrPages) ? this.currentSubmission.ocrPages : []);
      const corrections = Array.isArray(data.corrections) ? data.corrections : [];
      const legend = this.getAcademicLegendForColors();
      this.transcriptPageViews = buildTranscriptPageViews({ submissionId, fileIds: [...this.submissionFileIds], ocrPages: pages,
        corrections, overallOcrStatus: this.currentSubmission?.ocrStatus }).map((page) => ({ ...page,
        annotations: applyLegendToAnnotations(page.annotations, legend) }));
      this.transcriptPagesSignature = signature;
    } catch {
      if (seq !== this.loadTranscriptPagesSeq || this.currentSubmission?._id !== submissionId) return;
      this.transcriptPageViews = buildTranscriptPageViews({ submissionId, fileIds: [...this.submissionFileIds],
        ocrPages: Array.isArray(this.currentSubmission?.ocrPages) ? this.currentSubmission.ocrPages : [], corrections: [],
        overallOcrStatus: this.currentSubmission?.ocrStatus });
    }
  }

  /** Task 20: the one message about a failed or retrying correction stage, or null. */
  get correctionRetryNotice(): string | null {
    const state = this.canonicalResultState;
    if (!state) return null;
    if (state.correctionRetryActive) return 'The corrections are being prepared again. They will appear here automatically; the score does not change.';
    if (state.semanticStatus !== 'failed' || state.correctionStatus !== 'partial') return null;
    return state.correctionRetryAllowed
      ? 'The corrections could not be prepared for this draft. Retrying uses no Assessment Credit and does not change the score.'
      : 'The corrections could not be prepared for this draft.';
  }

  /** Task 20: the submission whose correction-only retry this page is waiting for. */
  private correctionRetryWatchId: string | null = null;

  private async retryCorrectionStageOnly(submissionId: string): Promise<void> {
    this.isRetryingAnalysis = true;
    try {
      try { await this.submissionApi.retryCorrectionStage(submissionId); }
      catch (err: unknown) { if ((err as { error?: { code?: string } })?.error?.code !== 'CORRECTION_RETRY_IN_PROGRESS') throw err; }
      if (this.currentSubmission?._id !== submissionId || !this.canonicalResultState) return;
      this.canonicalResultState = { ...this.canonicalResultState, correctionRetryActive: true, correctionRetryAllowed: false,
        manualRetryAllowed: false, processingActive: true, automaticPollingAllowed: true, terminal: false };
      this.resultCoordinator.start(submissionId, (id, sequence) => this.refreshRetriedAnalysis(id, sequence));
      this.alert.showToast('Retrying corrections', 'success');
    } catch (err: unknown) {
      const failure = err as { error?: { message?: string }; message?: string };
      this.alert.showError('Retry failed', failure?.error?.message || failure?.message || 'Please try again');
    } finally {
      this.isRetryingAnalysis = false;
    }
  }

  private async refreshRetriedAnalysis(submissionId: string, sequence?: number): Promise<ResultRefreshSnapshot> {
    if (this.currentSubmission?._id !== submissionId) throw { status: 409 };
    const feedback = await this.measureSubmissionRequest('evaluation polling', submissionId,
      () => this.feedbackApi.getSubmissionFeedback(submissionId));
    if (sequence !== undefined && !this.resultCoordinator.isCurrentRequest(submissionId, sequence)) throw { status: 409 };
    if (this.currentSubmission?._id !== submissionId) throw { status: 409 };
    this.canonicalResultState = normalizeCanonicalResult(feedback, this.canonicalResultState);
    const state = this.canonicalResultState;
    if (this.currentSubmission) {
      this.currentSubmission.evaluationStatus = state.evaluationStatus as BackendSubmission['evaluationStatus'];
      this.currentSubmission.evaluationSourceHash = state.evaluationSourceHash || undefined;
      this.currentSubmission.assessmentCompletedAt = (feedback as any)?.assessmentCompletedAt || this.currentSubmission.assessmentCompletedAt;
      if (state.ocrStatus) this.currentSubmission.ocrStatus = state.ocrStatus;
      else if (state.correctionStatus === 'completed') this.currentSubmission.ocrStatus = 'completed';
    }
    // Task 20: while only the corrections are being retried, the score and the feedback form are left alone (an unsent comment is never
    // overwritten). When the retry ends, the corrections, counts and highlights reload once, as after a saved correction change.
    if (state.correctionRetryActive) {
      this.correctionRetryWatchId = submissionId;
      return { submissionId, ocrStatus: this.currentSubmission?.ocrStatus as ResultRefreshSnapshot['ocrStatus'], canonical: state };
    }
    if (this.correctionRetryWatchId === submissionId) {
      this.correctionRetryWatchId = null;
      await this.refreshAssessmentResult(submissionId, sequence);
      return { submissionId, ocrStatus: this.currentSubmission?.ocrStatus as ResultRefreshSnapshot['ocrStatus'], canonical: state };
    }
    this.scoreState = state.evaluationStatus === 'completed' ? 'loaded'
      : ['failed', 'blocked'].includes(state.evaluationStatus) && !this.currentFeedback?.previousEvaluation ? 'error' : 'processing';
    this.aiFeedbackState = state.evaluationStatus === 'completed' ? 'loaded'
      : ['failed', 'blocked'].includes(state.evaluationStatus) ? 'error' : 'processing';
    this.feedbackState = state.detailedFeedbackStatus === 'completed' ? 'loaded'
      : ['failed', 'blocked'].includes(state.detailedFeedbackStatus) ? 'error' : 'processing';
    this.showTeacherComment(feedback);
    if (state.evaluationStatus === 'completed') {
      this.currentFeedback = this.validateAndNormalizeFeedback(feedback);
      this.hydrateRubricEditFormFromFeedback();
      this.hydrateRubricDesignerFromFeedback();
      this.recomputeRubricFeedbackItems();
      await this.refreshAssessmentResult(submissionId, sequence);
      if (sequence !== undefined && !this.resultCoordinator.isCurrentRequest(submissionId, sequence)) throw { status: 409 };
      this.refreshCompletedEvaluationState(submissionId);
    } else if (state.terminal === true) {
      await this.refreshAssessmentResult(submissionId, sequence);
    }
    return { submissionId, ocrStatus: this.currentSubmission?.ocrStatus as any, canonical: state };
  }

  /**
   * A teacher correction changed: refresh the counts, highlights and detailed feedback shown on this page. Unlike the analysis refresh,
   * this leaves the feedback form alone, so an unsent teacher comment is not overwritten. Scores do not change.
   */
  get previewSubmission(): Record<string, unknown> { return this.currentSubmission as unknown as Record<string, unknown>; }
  /** Goes up after each saved correction change, so an open student preview reloads. */
  annotationSaves = 0;
  /** Goes up when a guest's address changed, so Send recovery link checks again. */
  guestEmailChanges = 0;
  /** The address of that guest submission is now this one, wherever this page holds it. */
  onGuestEmailChanged({ submissionId, email }: { submissionId: string; email: string }): void {
    for (const item of new Set([this.currentSubmission, ...this.submissions])) {
      if (item?._id === submissionId && item.guest) item.guest = { ...item.guest, normalizedEmail: email };
    }
    if (this.currentSubmission?._id === submissionId) this.guestEmailChanges++;
  }

  async onAnnotationsSaved(submissionId: string): Promise<void> {
    if (this.currentSubmission?._id !== submissionId) return;
    this.annotationSaves++;
    await this.refreshAssessmentResult(submissionId).catch(() => undefined);
    const feedback = await this.feedbackApi.getSubmissionFeedback(submissionId).catch(() => null);
    if (!feedback || this.currentSubmission?._id !== submissionId) return;
    this.canonicalResultState = normalizeCanonicalResult(feedback, this.canonicalResultState);
    if (this.canonicalResultState.evaluationStatus === 'completed') this.currentFeedback = this.validateAndNormalizeFeedback(feedback);
  }

  private refreshCompletedEvaluationState(submissionId: string): void {
    const assignmentId = this.assignmentId;
    if (!assignmentId || this.currentSubmission?._id !== submissionId) return;
    if (this.currentSubmission?._id === submissionId && this.assignmentId === assignmentId) {
      this.teacherDashboardState.invalidateEvaluationFreshness(assignmentId);
    }
  }

  /** Reconciles every result artifact from persisted state after assessment completion. */
  private async refreshAssessmentResult(submissionId: string, sequence?: number): Promise<void> {
    if (!this.assignmentId || this.currentSubmission?._id !== submissionId) return;
    const list = await this.submissionApi.getSubmissionsByAssignment(this.assignmentId, Date.now());
    if (sequence !== undefined && !this.resultCoordinator.isCurrentRequest(submissionId, sequence)) throw { status: 409 };
    if (this.currentSubmission?._id !== submissionId) return;
    const fresh = (list || []).find((item) => item._id === submissionId);
    if (!fresh) throw { status: 404 };
    this.submissions = (list || []).map((item) => item._id === submissionId ? fresh : item);
    this.currentSubmission = { ...this.currentSubmission, ...fresh };
    for (const key of [...this.ocrCorrectionsPayloadCache.keys()]) {
      if (key.startsWith(`${submissionId}:`)) this.ocrCorrectionsPayloadCache.delete(key);
    }
    this.transcriptPagesSignature = null;
    const results = await Promise.allSettled([
      this.loadOcrCorrections(submissionId),
      this.loadCompleteTranscript(submissionId),
      this.refreshWritingCorrections()
    ]);
    if (sequence !== undefined && !this.resultCoordinator.isCurrentRequest(submissionId, sequence)) throw { status: 409 };
    if (this.currentSubmission?._id !== submissionId) return;
    const annotationFailure = results.some((result) => result.status === 'rejected');
    this.transcriptState = annotationFailure && !this.transcriptPageViews.length ? 'error' : 'loaded';
    if (annotationFailure) {
      this.correctionsState = 'error';
      this.correctionsError = 'Some annotation details could not be loaded. Retry.';
    }
    this.signalDraftComparisonCompletion(fresh);
  }

  private signalDraftComparisonCompletion(submission: BackendSubmission): void {
    const assessmentFinalized = ['complete', 'completed'].includes(String(submission.assessmentStatus || ''))
      || Boolean(submission.assessmentCompletedAt);
    if (submission.evaluationStatus !== 'completed' || !assessmentFinalized) return;
    const identity = `${submission._id}:${submission.assessmentCompletedAt || submission.evaluationSourceHash || 'assessment-complete'}`;
    if (identity === this.draftComparisonCompletionIdentity) return;
    this.draftComparisonCompletionIdentity = identity;
    this.draftComparisonRefreshKey += 1;
  }







  private async loadClassTitle() {



    const classId = this.route.snapshot.queryParamMap.get('classId');

    this.classId = classId;



    if (!classId) {



      this.classTitle = '';



      this.hasLoadedClassSettings = false;



      return;



    }







    try {



      const summary = await this.classApi.getClassSummary(classId);



      this.classTitle = summary?.name || '';



      const rawScale = typeof summary?.gradingScale === 'string' ? summary.gradingScale : undefined;

      this.classGradingScale = (rawScale === 'score_0_100' || rawScale === 'grade_a_f' || rawScale === 'pass_fail')

        ? rawScale

        : 'score_0_100';



      this.hasLoadedClassSettings = true;



    } catch {



      this.classTitle = '';



      this.classGradingScale = 'score_0_100';



      this.hasLoadedClassSettings = false;



    }



  }







  private resolveClassIdFromSubmission(s: BackendSubmission | null): string | null {



    const fromQuery = this.classId;

    if (typeof fromQuery === 'string' && fromQuery.trim().length) return fromQuery.trim();



    const raw: any = s && (s as any).class;

    if (!raw) return null;



    if (typeof raw === 'string') return raw;



    const id = raw && typeof raw === 'object' ? (raw._id || raw.id) : null;

    return typeof id === 'string' && id.trim().length ? id.trim() : null;



  }







  private async ensureClassSettingsLoadedFromSubmission(s: BackendSubmission | null): Promise<void> {



    if (this.hasLoadedClassSettings) return;



    const classId = this.resolveClassIdFromSubmission(s);

    if (!classId) return;



    this.classId = classId;



    try {

      const summary = await this.classApi.getClassSummary(classId);

      const rawScale = typeof summary?.gradingScale === 'string' ? summary.gradingScale : undefined;

      this.classGradingScale = (rawScale === 'score_0_100' || rawScale === 'grade_a_f' || rawScale === 'pass_fail')

        ? rawScale

        : 'score_0_100';

      this.classTitle = this.classTitle || (summary?.name || '');

      this.hasLoadedClassSettings = true;

    } catch {

      this.classGradingScale = 'score_0_100';

      this.hasLoadedClassSettings = false;

    }



  }







  private isProbablyImageUrl(url: string | null | undefined): boolean {



    if (!url) return false;



    const lowered = url.toLowerCase();



    return lowered.endsWith('.png') || lowered.endsWith('.jpg') || lowered.endsWith('.jpeg');



  }

  isProbablyPdfUrl(url: string | null | undefined): boolean {
    if (!url) return false;
    const lowered = String(url).toLowerCase().split('?')[0];
    return lowered.endsWith('.pdf');
  }







  private revokeObjectUrls() {



    for (const url of this.objectUrls) {



      try {



        URL.revokeObjectURL(url);



      } catch {



        // ignore



      }



    }



    this.objectUrls = [];



  }







  ngOnDestroy() {
    this.pageImages.destroy();
    this.teacherCommentDraftDestroyed = true;
    this.teacherCommentSave++;
    this.unsavedWork.clear(TEACHER_COMMENT_KEY);



    ++this.imageLoadSeq;
    this.revokeObjectUrls();
    this.previewSourceSignature = 'destroyed';
    for (const url of this.previewObjectUrls) URL.revokeObjectURL(url);
    this.previewObjectUrls = [];
    this.resultCoordinator.stop();
    this.ocrCorrectionsPayloadCache.clear();
    this.ocrCorrectionsPayloadInFlight.clear();



  }







  private async fetchAsObjectUrl(url: string): Promise<string> {
    const normalizedUrl = normalizeToHttps(url);
    if (!environment.production) {
      console.debug('[TEACHER FILE URL]', normalizedUrl);
    }

    try {
      const blob = await firstValueFrom(this.http.get(normalizedUrl, { responseType: 'blob' }));
      const objectUrl = URL.createObjectURL(blob);
      this.objectUrls.push(objectUrl);
      return objectUrl;
    } catch (err: any) {
      console.error('[TEACHER FILE LOAD ERROR]', { status: err?.status });
      // Re-throw to allow caller to handle file-specific errors
      throw new Error('Failed to load file');
    }
  }







  private async fetchAsEphemeralObjectUrl(url: string): Promise<string> {
    const normalizedUrl = normalizeToHttps(url);

    const blob = await firstValueFrom(this.http.get(normalizedUrl, { responseType: 'blob' }));

    const objectUrl = URL.createObjectURL(blob);



    // Give new tab some time to load the PDF before revoking.



    setTimeout(() => {



      try {



        URL.revokeObjectURL(objectUrl);



      } catch {



        // ignore



      }



    }, 60000);



    return objectUrl;



  }







  private buildSubmissionPreviewUrl(submissionId: string): string {



    return `${environment.apiUrl}/pdf/download/${encodeURIComponent(submissionId)}`;



  }

  async retryUploadedPdf(): Promise<void> {
    const submissionId = this.currentSubmission?._id;
    if (!submissionId) return;
    const seq = this.applyCurrentSubmissionSeq;
    this.pdfMediaState = 'fetching';
    try {
      const objectUrl = await this.fetchAsObjectUrl(this.buildSubmissionPreviewUrl(submissionId));
      if (seq !== this.applyCurrentSubmissionSeq || submissionId !== this.currentSubmission?._id) {
        this.tryRevokeObjectUrl(objectUrl);
        return;
      }
      this.essayImageUrl = objectUrl;
      this.pdfMediaState = 'loaded';
    } catch {
      if (seq !== this.applyCurrentSubmissionSeq || submissionId !== this.currentSubmission?._id) return;
      this.essayImageUrl = null;
      this.pdfMediaState = 'error';
    }
  }

  private async loadUploadedImage(rawUrl: string, submissionSeq?: number): Promise<void> {
    const imageSeq = ++this.imageLoadSeq;
    const submissionId = this.currentSubmission?._id || null;
    this.essayImageUrl = null;
    this.imageMediaState = 'fetching';
    try {
      const objectUrl = await this.fetchAsObjectUrl(rawUrl);
      const stale = imageSeq !== this.imageLoadSeq
        || (submissionSeq !== undefined && submissionSeq !== this.applyCurrentSubmissionSeq)
        || submissionId !== (this.currentSubmission?._id || null)
        || rawUrl !== (this.activeFileUrlRaw || this.currentSubmission?.fileUrl || null);
      if (stale) {
        this.tryRevokeObjectUrl(objectUrl);
        return;
      }
      this.essayImageUrl = objectUrl;
      this.imageMediaState = 'idle';
    } catch {
      if (imageSeq !== this.imageLoadSeq
        || (submissionSeq !== undefined && submissionSeq !== this.applyCurrentSubmissionSeq)
        || submissionId !== (this.currentSubmission?._id || null)
        || rawUrl !== (this.activeFileUrlRaw || this.currentSubmission?.fileUrl || null)) return;
      this.essayImageUrl = null;
      this.imageMediaState = 'error';
    }
  }

  retryUploadedImage(): void {
    const rawUrl = this.activeFileUrlRaw || this.currentSubmission?.fileUrl || null;
    if (!rawUrl || !this.isProbablyImageUrl(rawUrl)) return;
    void this.loadUploadedImage(rawUrl);
  }



  async downloadPdfForCurrentSubmission(): Promise<void> {
    const submissionId = this.currentSubmission?._id;
    if (!submissionId) {
      this.alert.showWarning('No submission', 'Please select a submission first.');
      return;
    }
    if (this.isPdfDownloading) return;
    this.isPdfDownloading = true;
    try {
      const blob = await this.pdfApi.downloadSubmissionPdf(submissionId);
      const studentName = this.currentSubmission && (this.currentSubmission as any).student
        ? String((this.currentSubmission as any).student.displayName || (this.currentSubmission as any).student.email || '').trim()
        : '';
      const filename = studentName
        ? `submission-${studentName.replace(/\s+/g, '-').toLowerCase()}.pdf`
        : 'submission-feedback.pdf';
      triggerBlobDownload(blob, { filename, mimeType: 'application/pdf' });
    } catch (err: any) {
      this.alert.showError('Failed to generate PDF', await submissionPdfErrorMessage(err));
    } finally {
      this.isPdfDownloading = false;
    }
  }





  private async loadSubmissions() {



    const assignmentId = this.assignmentId;



    if (!assignmentId) return;



    if (this.isLoading) return;



    this.isLoading = true;
    this.resetSectionLoadStates(true);
    this.submissionState = 'loading';







    try {



      const list = await this.submissionApi.getSubmissionsByAssignment(assignmentId);



      this.submissions = list || [];
      this.submissionState = 'loaded';







      const submissionId = this.submissionId;







      const target = submissionId



        ? this.submissions.find((s) => s._id === submissionId) || null



        : this.submissions[0] || null;







      await this.applyCurrentSubmission(target, false);



    } catch (err: any) {

      this.submissionState = 'error';
      this.transcriptState = 'error';
      this.correctionsState = 'error';
      this.feedbackState = 'error';
      this.aiFeedbackState = 'error';
      this.teacherCommentState = 'error';
      this.scoreState = 'error';



      this.alert.showError('Failed to load submissions', err?.error?.message || err?.message || 'Please try again');



    } finally {



      this.isLoading = false;



    }



  }







  private get currentSubmissionIndex(): number {



    const id = this.currentSubmission?._id;



    if (!id) return -1;



    return this.submissions.findIndex((s) => s._id === id);



  }







  get canGoPrev(): boolean {



    return this.currentSubmissionIndex > 0;



  }







  get canGoNext(): boolean {



    const idx = this.currentSubmissionIndex;



    return idx >= 0 && idx < this.submissions.length - 1;



  }







  private async applyCurrentSubmission(submission: BackendSubmission | null, updateUrl: boolean) {



    if (this.currentSubmission?._id && this.currentSubmission._id !== submission?._id) {
      this.resultCoordinator.stop();
      this.canonicalWritingCorrections = [];
      this.ocrCorrectionsPayloadCache.clear();
      this.ocrCorrectionsPayloadInFlight.clear();
    }
    const seq = ++this.applyCurrentSubmissionSeq;
    ++this.imageLoadSeq;

    ++this.loadOcrCorrectionsSeq;
    ++this.loadTranscriptPagesSeq;

    this.resetSectionLoadStates(Boolean(submission));



    this.currentSubmission = submission;
    this.submissionId = submission?._id || null;
    void this.loadSimilarity(this.submissionId);
    void this.loadOlderSettings(submission);
    this.currentFeedback = null;
    this.canonicalResultState = null;
    this.resetTeacherComment();
    this.feedbackForm.disable({ emitEvent: false });
    this.recomputeRubricFeedbackItems();
    // Start the authoritative persisted result before unrelated page resources.
    const feedbackPromise = submission?._id ? this.loadFeedback(seq) : Promise.resolve(false);
    void feedbackPromise.then((loaded) => {
      if (loaded && submission?._id && seq === this.applyCurrentSubmissionSeq
        && this.currentSubmission?._id === submission._id) {
        this.applyFeedbackSectionStates(true);
        void this.markCurrentSubmissionReviewed(submission._id, seq);
      }
    });
    await this.loadAssignmentRubricPresence(submission);
    if (seq !== this.applyCurrentSubmissionSeq || this.currentSubmission?._id !== submission?._id) return;



    await this.ensureClassSettingsLoadedFromSubmission(submission);
    if (seq !== this.applyCurrentSubmissionSeq || this.currentSubmission?._id !== submission?._id) return;





    try {



      void submission;



    } catch {



      // ignore



    }







    this.submissionFileUrls = normalizeAssetUrls(Array.isArray((submission as any)?.fileUrls)
      ? (submission as any).fileUrls
      : (submission?.fileUrl ? [submission.fileUrl] : []));
    void this.refreshSubmissionPreviewUrls(this.submissionFileUrls);

    const rawFiles: any[] = Array.isArray((submission as any)?.files) ? (submission as any).files : [];
    const idsFromFiles = rawFiles
      .map((f: any) => (typeof f === 'string' ? f : (f && typeof f === 'object' ? (f._id || f.id) : null)))
      .map((id: any) => (typeof id === 'string' ? id.trim() : ''));

    // Try to keep fileIds aligned with fileUrls by index (required for per-image OCR corrections)
    // If lengths don't match, fall back to the old behavior (filtered list).
    const urlsCount = Array.isArray(this.submissionFileUrls) ? this.submissionFileUrls.length : 0;
    const idsCount = Array.isArray(idsFromFiles) ? idsFromFiles.length : 0;
    if (urlsCount > 0 && urlsCount === idsCount) {
      this.submissionFileIds = idsFromFiles.map((id) => (typeof id === 'string' ? id : ''));
    } else {
      this.submissionFileIds = idsFromFiles.filter((id: any) => typeof id === 'string' && id.trim().length);
    }

    if (!this.submissionFileIds.length && (submission as any)?.file) {
      const fid = typeof (submission as any).file === 'string' ? (submission as any).file : ((submission as any).file?._id || (submission as any).file?.id);
      if (typeof fid === 'string' && fid.trim()) {
        this.submissionFileIds = [fid.trim()];
      }
    }

    if (!Array.isArray(this.submissionFileUrls) || !this.submissionFileUrls.length) {
      this.submissionFileUrls = normalizeAssetUrls(submission?.fileUrl ? [submission.fileUrl] : []);
      void this.refreshSubmissionPreviewUrls(this.submissionFileUrls);
    }

    if (this.activeFileIndex < 0 || this.activeFileIndex >= this.submissionFileUrls.length) {
      this.activeFileIndex = 0;
    }

    const url = this.activeFileUrlRaw || this.currentSubmission?.fileUrl || null;



    this.revokeObjectUrls();



    this.essayImageUrl = null;
    this.pdfMediaState = 'idle';
    this.imageMediaState = 'idle';





    this.ocrWords = [];
    this.transcriptPageViews = [];
    this.transcriptPagesSignature = null;



    this.annotations = [];



    this.correctionsError = null;





    if (this.currentSubmission?._id && this.isProbablyPdfUrl(url)) {
      const previewUrl = this.buildSubmissionPreviewUrl(this.currentSubmission._id);
      this.pdfMediaState = 'fetching';
      try {
        const objectUrl = await this.measureSubmissionRequest('media preview', this.currentSubmission._id,
          () => this.fetchAsObjectUrl(previewUrl));
        if (seq !== this.applyCurrentSubmissionSeq) {
          this.tryRevokeObjectUrl(objectUrl);
          return;
        }
        this.essayImageUrl = objectUrl;
        this.pdfMediaState = 'loaded';
      } catch (fileErr) {
        console.error('[TEACHER PDF FILE LOAD ERROR]', fileErr);
        // Don't block submission loading for file errors
        this.essayImageUrl = null;
        this.pdfMediaState = 'error';
      }
    } else if (this.isProbablyImageUrl(url) && url) {
      await this.measureSubmissionRequest('media preview', this.currentSubmission?._id || 'unknown',
        () => this.loadUploadedImage(url, seq));
      if (seq !== this.applyCurrentSubmissionSeq) return;
    }







    if (this.currentSubmission?._id) {

      await this.measureSubmissionRequest('OCR corrections', this.currentSubmission._id,
        () => this.loadOcrCorrections(this.currentSubmission!._id));
      if (seq !== this.applyCurrentSubmissionSeq) return;
      await this.measureSubmissionRequest('transcript', this.currentSubmission._id,
        () => this.loadCompleteTranscript(this.currentSubmission!._id));
      if (seq !== this.applyCurrentSubmissionSeq) return;
      await this.measureSubmissionRequest('writing corrections', this.currentSubmission._id,
        () => this.refreshWritingCorrections());
      if (seq !== this.applyCurrentSubmissionSeq) return;

      const selected: any = this.currentSubmission;
      const hasStoredTranscript = Boolean(
        String(selected?.transcriptText || '').trim()
        || String(selected?.ocrText || '').trim()
        || (Array.isArray(selected?.ocrPages) && selected.ocrPages.length)
      );
      this.transcriptState = this.correctionsError && !hasStoredTranscript ? 'error' : 'loaded';
      if (this.correctionsError && !['processing', 'partial'].includes(this.correctionsState)) this.correctionsState = 'error';
      else if (!['processing', 'partial', 'loaded'].includes(this.correctionsState)) this.correctionsState = 'loaded';

    }







    const feedbackLoaded = await feedbackPromise;
    if (seq !== this.applyCurrentSubmissionSeq) return;
    const canonical = this.canonicalResultState as CanonicalResultViewState | null;

    this.feedbackState = !feedbackLoaded ? 'error'
      : canonical?.detailedFeedbackStatus === 'completed' ? 'loaded'
        : ['failed', 'blocked'].includes(canonical?.detailedFeedbackStatus || '') ? 'error' : 'processing';
    this.teacherCommentState = feedbackLoaded ? 'loaded' : 'error';
    this.feedbackForm.enable({ emitEvent: false });

    this.recomputeRubricFeedbackItems();







    this.aiFeedbackState = !feedbackLoaded ? 'error'
      : canonical?.evaluationStatus === 'completed' ? 'loaded'
        : ['failed', 'blocked'].includes(canonical?.evaluationStatus || '') ? 'error' : 'processing';
    this.scoreState = !feedbackLoaded
      || (['failed', 'blocked'].includes(canonical?.evaluationStatus || '')
        && !(this.currentFeedback as SubmissionFeedback | null)?.previousEvaluation) ? 'error'
        : canonical?.evaluationStatus === 'completed' ? 'loaded' : 'processing';

    if (updateUrl && this.studentId) {



      const classId = this.route.snapshot.queryParamMap.get('classId');



      this.router.navigate(['/teacher/my-classes/detail/student-submissions', this.studentId], {



        queryParams: {



          classId: classId || undefined,



          assignmentId: this.assignmentId || undefined,



          submissionId: this.submissionId || undefined



        },



        replaceUrl: true



      });



    }



  }

  private async measureSubmissionRequest<T>(label: string, submissionId: string,
    operation: () => Promise<T>): Promise<T> {
    if (environment.production) return operation();
    const startedAt = performance.now();
    try {
      return await operation();
    } finally {
      console.debug('[STUDENT SUBMISSION TIMING]', {
        request: label,
        submissionId,
        durationMs: Math.round((performance.now() - startedAt) * 10) / 10
      });
    }
  }

  private async markCurrentSubmissionReviewed(submissionId: string, expectedSeq: number): Promise<void> {
    try {
      const review = await this.measureSubmissionRequest('review marker', submissionId,
        () => this.feedbackApi.markSubmissionReviewed(submissionId));
      if (expectedSeq !== this.applyCurrentSubmissionSeq || submissionId !== this.currentSubmission?._id) return;
      if (review?.teacherReviewedAt) {
        if (this.currentFeedback) {
          this.currentFeedback = {
            ...this.currentFeedback,
            teacherReviewedAt: review.teacherReviewedAt,
            teacherReviewedBy: review.teacherReviewedBy
          };
        }
        this.teacherDashboardState.markReviewed(submissionId);
        this.teacherActivityState.markReviewed(submissionId);
      }
    } catch (error) {
      // The status only: an HTTP error message repeats the submission's address.
      console.error('[SUBMISSION REVIEW STATE ERROR]', { status: (error as { status?: number } | null)?.status ?? null });
    }
  }







  async onPrevSubmission() {



    if (this.isLoading) return;



    if (!this.canGoPrev) return;
    if (!this.unsavedWork.confirmLeave()) return;



    this.isLoading = true;



    try {



      const idx = this.currentSubmissionIndex;



      await this.applyCurrentSubmission(this.submissions[idx - 1] || null, true);



    } finally {



      this.isLoading = false;



    }



  }







  async onNextSubmission() {



    if (this.isLoading) return;



    if (!this.canGoNext) return;
    if (!this.unsavedWork.confirmLeave()) return;



    this.isLoading = true;



    try {



      const idx = this.currentSubmissionIndex;



      await this.applyCurrentSubmission(this.submissions[idx + 1] || null, true);



    } finally {



      this.isLoading = false;



    }



  }







  async onSubmissionSelected(submissionId: string) {
    if (!this.unsavedWork.confirmLeave()) return;



    const target = this.submissions.find((s) => s._id === submissionId) || null;



    if (!target) {



      this.alert.showWarning('Not found', 'Submission not found.');



      return;



    }







    if (this.isLoading) return;



    this.isLoading = true;



    try {



      await this.applyCurrentSubmission(target, true);



      this.openSheetSubmission = false;



    } finally {



      this.isLoading = false;



    }



  }







  private async loadFeedback(expectedSeq = this.applyCurrentSubmissionSeq): Promise<boolean> {



    const submissionId = this.currentSubmission && this.currentSubmission._id;



    if (!submissionId) return false;







    try {



      const fb = await this.measureSubmissionRequest('initial feedback', submissionId,
        () => this.feedbackApi.getSubmissionFeedback(submissionId));

      if (expectedSeq !== this.applyCurrentSubmissionSeq || submissionId !== this.currentSubmission?._id) return false;



      this.canonicalResultState = normalizeCanonicalResult(fb, null);
      this.showTeacherComment(fb);
      const evaluationActive = shouldPollCanonicalResult(this.canonicalResultState);
      if (this.canonicalResultState.evaluationStatus !== 'completed') {
        this.currentFeedback = fb as SubmissionFeedback;
        this.applyFeedbackSectionStates(true);
        if (evaluationActive) {
          this.resultCoordinator.start(submissionId, (id, sequence) => this.refreshRetriedAnalysis(id, sequence));
        }
        return true;
      }
      this.currentFeedback = this.validateAndNormalizeFeedback(fb);









      this.hydrateRubricEditFormFromFeedback();







      // Persisted canonical rows are displayed as returned. Missing categories
      // remain unavailable rather than being synthesized as zero scores.







      if (!(this.currentFeedback as any)?.rubricDesigner) {



        const d = this.buildDefaultRubricDesignerFromFeedback(this.currentFeedback as SubmissionFeedback);



        this.currentFeedback = { ...(this.currentFeedback as any), rubricDesigner: d } as SubmissionFeedback;







      }







      this.hydrateRubricDesignerFromFeedback();



      this.recomputeRubricFeedbackItems();
      this.applyFeedbackSectionStates(true);
      // Task 20: a correction-only retry is running (e.g. the automatic one): wait for its corrections without a reload.
      if (this.canonicalResultState.correctionRetryActive) {
        this.resultCoordinator.start(submissionId, (id, sequence) => this.refreshRetriedAnalysis(id, sequence));
      }

      return true;



    } catch (err: any) {

      if (expectedSeq !== this.applyCurrentSubmissionSeq || submissionId !== this.currentSubmission?._id) return false;



      const empty = this.buildEmptyFeedback(submissionId);



      this.currentFeedback = empty;






      this.showTeacherComment(null);






      this.hydrateRubricEditFormFromFeedback();



      this.hydrateRubricDesignerFromFeedback();



      this.recomputeRubricFeedbackItems();

      return Number(err?.status) === 404;



    }



  }

  private applyFeedbackSectionStates(feedbackLoaded: boolean): void {
    const canonical = this.canonicalResultState;
    this.feedbackState = !feedbackLoaded ? 'error'
      : canonical?.detailedFeedbackStatus === 'completed' ? 'loaded'
        : ['failed', 'blocked'].includes(canonical?.detailedFeedbackStatus || '') ? 'error' : 'processing';
    this.teacherCommentState = feedbackLoaded ? 'loaded' : 'error';
    this.aiFeedbackState = !feedbackLoaded ? 'error'
      : canonical?.evaluationStatus === 'completed' ? 'loaded'
        : ['failed', 'blocked'].includes(canonical?.evaluationStatus || '') ? 'error' : 'processing';
    this.scoreState = !feedbackLoaded
      || (['failed', 'blocked'].includes(canonical?.evaluationStatus || '')
        && !(this.currentFeedback as SubmissionFeedback | null)?.previousEvaluation) ? 'error'
        : canonical?.evaluationStatus === 'completed' ? 'loaded' : 'processing';
    if (feedbackLoaded) this.feedbackForm.enable({ emitEvent: false });
  }







  private hasAiRubricContent(fb: SubmissionFeedback | null): boolean {



    const rs: any = fb && (fb as any).rubricScores;



    if (!rs) return false;







    const keys: Array<'GRAMMAR' | 'ORGANIZATION' | 'CONTENT' | 'MECHANICS'> = ['GRAMMAR', 'ORGANIZATION', 'CONTENT', 'MECHANICS'];



    return keys.some((k) => {



      const s = Number(rs?.[k]?.score);



      const c = typeof rs?.[k]?.comment === 'string' ? rs[k].comment.trim() : '';



      return (Number.isFinite(s) && s > 0) || c.length > 0;



    });



  }







  private async ensureAiFeedbackGeneratedOnce(): Promise<void> {



    const submissionId = this.currentSubmission?._id;



    if (!submissionId) return;



    if (this.autoAiGeneratedFor.has(submissionId)) return;







    // Only auto-generate when we have text (OCR/transcript) to drive scoring.



    if (!this.extractedText || !String(this.extractedText).trim().length) return;







    // If feedback already contains rubric content, do nothing.



    if (this.hasAiRubricContent(this.currentFeedback)) {



      this.autoAiGeneratedFor.add(submissionId);



      return;



    }







    this.autoAiGeneratedFor.add(submissionId);



    try {



      await this.reEvaluateCurrentSubmission();



    } catch {



      // ignore; user can still click Generate manually



    }



  }







  async submitFeedback() {
    const submission = this.currentSubmission;
    if (!submission) {
      this.alert.showWarning('No submission', 'Please select a submission first.');
      return;
    }
    const text = String(this.feedbackForm.value.message ?? '');
    if (text.length > 5000) {
      this.alert.showError('Failed to save feedback', 'Teacher comments must be at most 5000 characters.');
      return;
    }
    if (this.isTeacherCommentSaving || this.teacherCommentBlocked) return;
    await this.saveTeacherComment(submission._id, text, this.teacherCommentBase);
  }
  askRemoveComment(): void {
    if (!this.isTeacherCommentSaving && this.teacherCommentStatus?.text) this.removeCommentRevision = this.teacherCommentStatus.revision;
  }
  /** Saves an empty comment, only over the version that was asked about. */
  async removeComment(): Promise<void> {
    const revision = this.removeCommentRevision, id = this.currentSubmission?._id;
    this.removeCommentRevision = null;
    if (revision !== null && id && !this.isTeacherCommentSaving) await this.saveTeacherComment(id, '', revision);
  }

  private async saveTeacherComment(id: string, text: string, revision: number): Promise<void> {
    const last = this.teacherCommentRequest;
    const request = last && last.text === text && last.revision === revision ? last : { text, revision, requestId: newRequestId() };
    this.teacherCommentRequest = request;
    this.isTeacherCommentSaving = true;
    const save = ++this.teacherCommentSave;
    const left = () => save !== this.teacherCommentSave;   // the teacher has moved on: nothing of this student's goes onto another one
    try {
      const updated = await this.feedbackApi.updateTeacherComments(id, text, { revision, requestId: request.requestId });
      if (!left()) this.finishCommentSave(id, request, updated.teacherCommentStatus ?? null, updated);
    } catch (error: unknown) {
      const failure = error as { status?: number; message?: string; error?: { code?: string; message?: string; data?: { teacherCommentStatus?: TeacherCommentStatus } } };
      const status = Number(failure?.status) || 0;
      const conflict = status === 409 && COMMENT_CONFLICTS.has(failure.error?.code ?? '');
      const refused = !conflict && status >= 400 && status < 500 && status !== 408;
      const latest = refused || left() ? null : failure.error?.data?.teacherCommentStatus ?? await this.readCommentStatus(id);
      if (this.teacherCommentDraftDestroyed) return;
      if (left()) {
        this.alert.showError('Comment not confirmed', 'We could not confirm the comment for the student you were on before. Go back to that student to check it.');
      } else if (refused) {
        this.alert.showError('Failed to save feedback', failure.error?.message || failure.message || 'Please try again');
      } else if (conflict || (latest && latest.revision !== revision)) {
        this.finishCommentSave(id, request, latest);
      } else {
        // Not saved as far as the server knows, or it could not be checked: the request is kept, so trying again cannot save it twice.
        this.teacherCommentUnconfirmed = !latest;
        if (latest) this.showTeacherComment({ teacherCommentStatus: latest });
        this.alert.showError('We couldn\'t confirm this', latest
          ? 'The connection was interrupted, and the server does not have your change. Anything you typed is kept. Try again.'
          : 'The connection was interrupted, and we could not check the server. Anything you typed is kept. Try again: it is saved only once.');
      }
    } finally {
      if (!left()) this.isTeacherCommentSaving = false;
    }
  }
  private async readCommentStatus(id: string): Promise<TeacherCommentStatus | null> {
    try { return (await this.feedbackApi.getSubmissionFeedback(id)).teacherCommentStatus ?? null; } catch { return null; }
  }
  /** What the server has after a save (status null: unknown). It is this save's only when the text is; otherwise a newer one is there. */
  private finishCommentSave(id: string, request: CommentSave, status: TeacherCommentStatus | null, updated?: TeacherCommentResponse): void {
    const stored = status ? Boolean(status.at) && sameComment(status.text, request.text) : Boolean(updated);
    this.teacherCommentRequest = null;
    this.teacherCommentUnconfirmed = false;
    this.teacherCommentStatus = status;
    const text = status ? status.text : updated?.teacherComments ?? this.savedTeacherComment;
    // What was submitted is saved now; anything typed since then stays, unsaved. A standalone comment never marks the evaluation overridden.
    if (stored && sameComment(this.feedbackForm.controls['message'].value, request.text)) this.savedTeacherComment = request.text;
    this.showSavedTeacherComment(text);
    this.teacherCommentBase = status?.revision ?? 0;
    this.currentFeedback = {
      ...(this.currentFeedback || this.buildEmptyFeedback(id)),
      teacherComments: text,
      teacherCommentsUpdatedAt: status ? status.at ?? undefined : updated?.teacherCommentsUpdatedAt,
      ...(updated ? { teacherCommentsUpdatedBy: updated.teacherCommentsUpdatedBy } : {})
    };
    this.hydrateRubricEditFormFromFeedback();
    this.recomputeRubricFeedbackItems();
    if (!stored) {
      this.alert.showError('The comment has changed', 'It was changed after this page loaded it, for example in another tab, and your change is not the one this student has. '
        + 'The latest status is shown, and anything you typed is kept. Check it, then try again.');
      return;
    }
    this.alert.showToast(request.text ? 'Teacher comment saved' : 'Comment removed from student', 'success');
    // The Remove button is gone now: the focus goes to the box.
    if (!request.text) afterNextRender(() => {
      if (document.activeElement === document.body) (this.pageHost.nativeElement as HTMLElement).querySelector<HTMLElement>('.teacher-comments-editor textarea')?.focus();
    }, { injector: this.injector });
  }







  toBack() {



    const classId = this.route.snapshot.queryParamMap.get('classId');



    if (!this.studentId || this.studentId === 'guest') {



      if (classId) {



        this.router.navigate(['/teacher/my-classes/detail', classId]);



        return;



      }



      this.router.navigate(['/teacher/my-classes']);



      return;



    }







    this.router.navigate(['/teacher/my-classes/detail/student-profile', this.studentId], {



      queryParams: {



        classId: classId || undefined



      }



    });



  }







  async onEditRubric() {



    if (this.rubricCheckFailed) {
      const submission = this.currentSubmission;
      await this.loadAssignmentRubricPresence(submission);
      if (this.currentSubmission !== submission) return;
      if (this.rubricCheckFailed) {
        this.alert.showError('Failed to load assignment rubric', "We couldn't check this assignment's rubric. Please try again.");
        return;
      }
    }

    this.showDialog = true;

    if (!this.hasAssignmentRubric) {
      this.resetRubricDesigner();
      return;
    }



    this.ensureFixedRubricScoresAndComments();



    try {
      await this.hydrateRubricDesignerFromAssignmentThenFeedback();
    } catch (err: any) {
      // Closed: an empty or older rubric here could be saved over the real one.
      this.closeRubricDesignerDialog();
      this.alert.showError('Failed to load assignment rubric', err?.error?.message || err?.message || 'Please try again');
      return;
    }



    this.syncRubricDesignerStateFromRubricScores();



    this.hydrateRubricEditFormFromFeedback();



    // Do not auto-generate rubric on open; assignment.rubrics is the single source of truth.



  }



  private async ensureRubricGeneratedFromContextOnce(): Promise<void> {

    const submissionId = this.currentSubmission?._id;

    if (!submissionId) return;



    if (this.autoRubricGeneratedFor.has(submissionId)) return;

    this.autoRubricGeneratedFor.add(submissionId);



    if (!this.extractedText || !String(this.extractedText).trim().length) return;



    if (!this.isRubricDesignerStateEmpty()) return;



    try {

      await this.generateRubricFromContext();

    } catch {

      return;

    }

  }



  async generateRubricFromContext(forceRegenerate = false) {

    const submission = this.currentSubmission;

    if (!submission) {

      this.alert.showWarning('No submission', 'Please select a submission first.');

      return;

    }



    if (this.isRubricContextGenerating) return;



    if (forceRegenerate) {

      const ok = await this.alert.showConfirm(

        'Regenerate rubric',

        'This will replace the current rubric grid. Your manual edits in the grid will be lost. Continue?',

        'Regenerate',

        'Cancel'

      );

      if (!ok) return;

    }



    this.isRubricContextGenerating = true;

    this.isLoading = true;

    try {

      const updated = await this.feedbackApi.generateRubricDesignerFromContext(submission._id, {

        forceRegenerate

      });

      this.currentFeedback = updated;

      this.hydrateRubricDesignerFromFeedback();

      this.recomputeRubricFeedbackItems();

      this.alert.showToast('Rubric generated', 'success');

    } catch (err: any) {

      this.alert.showError('Generate Rubric failed', err?.error?.message || err?.message || 'Please try again');

    } finally {

      this.isLoading = false;

      this.isRubricContextGenerating = false;

    }

  }







  closeDialog() {



    this.showDialog = false;



  }







  onCloseSubmission() {



    this.openSheetSubmission = false;



  }



}



