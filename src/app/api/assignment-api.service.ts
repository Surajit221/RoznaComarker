import { Injectable } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';

import { environment } from '../../environments/environment';
import type { BackendClass } from './class-api.service';
import type { RubricDesigner } from '../models/submission-feedback.model';
import type { AssignmentAiGrading } from '../utils/ai-grading';

type BackendResponse<T> = {
  success: boolean;
  data: T;
  message?: string;
};

export type BackendAssignment = {
  _id: string;
  title: string;
  writingType?: string;
  instructions?: string;
  rubric?: string;
  rubrics?: any;
  deadline: string;
  class: BackendClass | string;
  teacher: any;
  qrToken: string;
  allowLateResubmission?: boolean;
  allowGuestSubmission?: boolean;
  showMarksToStudent?: boolean;
  /** Students and guests see the marked errors but no suggested corrections (the server withholds them). Absent = off. */
  hideSuggestionsFromStudents?: boolean;
  allowResubmission?: boolean;
  requireAdaptiveBeforeResubmission?: boolean;
  /** Draft limit (backend DRAFT_LIMIT_ENABLED): drafts allowed including the first; absent = no limit. */
  maxDrafts?: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  /** Present when the assignment links to a flashcard set or worksheet (Issue 3); 'speaking' for a speaking assignment (audio + speech-to-text). */
  resourceType?: 'essay' | 'flashcard' | 'worksheet' | 'speaking';
  /** Speaking assignments only: the longest recording accepted (seconds; null = the policy limit) and the saved rubric it is marked with. */
  speaking?: { maxRecordingSeconds: number | null; rubricRef: string | null };
  /** Writing and speaking only, on teacher responses: the AI grading settings this assignment is graded with. */
  aiGrading?: AssignmentAiGrading;
  /** The _id of the linked FlashcardSet or Worksheet document */
  resourceId?: string;
  /** Pre-computed submission count from getClassAssignments — correct for all resource types */
  submitted?: number;
  /** Current active class roster size paired with `submitted`. */
  total?: number;
};

export type BackendFlashcardAssignmentSubmission = {
  _id: string;
  flashcardSetId: string;
  assignmentId?: string;
  userId: {
    _id: string;
    email?: string;
    displayName?: string;
    photoURL?: string;
  } | string;
  score?: number;
  timeTaken?: number;
  results?: Array<{ cardId?: string; status?: string }>;
  submittedAt?: string;
};

export interface StaleEvaluationSummary {
  assignmentId: string;
  eligibleCount: number;
  /** Re-scored with the current rubric on the existing corrections: error marks stay. */
  rescoreCount?: number;
  /** Need a full re-analysis (AI grading settings, title or instructions changed): error marks may change. */
  fullCount?: number;
  fullReasons?: { settings: number; context: number };
  /** 1 Assessment Credit per submission. */
  creditsNeeded?: number;
  skippedOverrideCount: number;
  skippedProcessingCount: number;
  skippedNotReadyCount: number;
}

export interface BulkEvaluationStartResult extends StaleEvaluationSummary {
  /** Everything queued: re-scores plus full re-analyses. */
  startedCount: number;
  rescoreQueuedCount?: number;
  fullQueuedCount?: number;
  /** Full re-analyses not started because the teacher did not confirm them. */
  needsConfirmationCount?: number;
  /** Not started: not enough Assessment Credits. */
  refusedNoCreditsCount?: number;
  submissionIds: string[];
}

/** GET /assignments/:id/evaluations/settings-summary: results graded with other AI settings than the assignment has now. */
export interface SettingsReevaluationSummary {
  assignmentId: string;
  kind: 'essay' | 'speaking';
  /** The settings this count was made for; sent back when starting (refused if they changed since). */
  settingsVersion: string;
  /** Every result graded with other settings (essays without a recorded setting are not counted). */
  outdatedCount: number;
  /** Re-evaluated by default. */
  eligibleCount: number;
  /** Already reviewed, or with the teacher's own criterion scores: skipped unless included. */
  reviewedCount: number;
  /** A score changed by hand: always skipped. */
  overriddenCount: number;
  notReadyCount: number;
  creditsNeeded: number;
  creditsNeededWithReviewed: number;
  /** null: the balance could not be checked. */
  availableCredits: number | null;
  /** The rows and pages that show "Evaluated with older AI settings". */
  outdatedSubmissionIds: string[];
  /** Marking failed or blocked: open the submission to retry. */
  needsRetrySubmissionIds: string[];
}

export interface SettingsReevaluationStartResult {
  assignmentId: string;
  kind: 'essay' | 'speaking';
  queuedCount: number;
  submissionIds: string[];
  skippedReviewedCount: number;
  skippedOverrideCount: number;
  skippedNotReadyCount: number;
  refusedCount: number;
  replay: boolean;
}

/** GET /assignments/:id/evaluations/failed-summary: essays whose marking failed that one retry can re-score (read only). */
export interface FailedEvaluationSummary {
  assignmentId: string;
  /** Re-scored by "Retry failed marking". */
  eligibleCount: number;
  eligibleSubmissionIds: string[];
  /** The most credits the retry may use: 1 per essay, charged only when its marking completes. */
  creditsNeeded: number;
  /** Failed in another way (corrections, a transcription to review): retried from their own page. */
  openIndividuallyCount: number;
  /** null: the balance could not be checked. */
  availableCredits: number | null;
}

export interface FailedEvaluationRetryResult {
  assignmentId: string;
  queuedCount: number;
  submissionIds: string[];
  refusedNoCreditsCount: number;
  skippedProcessingCount: number;
  openIndividuallyCount: number;
  replay: boolean;
}

@Injectable({ providedIn: 'root' })
export class AssignmentApiService {
  constructor(private http: HttpClient) {}

  private getApiBaseUrl(): string {
    return environment.apiUrl;
  }

  async getClassAssignments(classId: string): Promise<BackendAssignment[]> {
    const apiBaseUrl = this.getApiBaseUrl();
    const resp = await firstValueFrom(
      this.http.get<BackendResponse<BackendAssignment[]>>(
        `${apiBaseUrl}/assignments/class/${encodeURIComponent(classId)}`
      )
    );
    return resp?.data || [];
  }

  async createAssignment(payload: {
    title: string;
    classId: string;
    deadline: string;
    writingType?: string;
    instructions?: string;
    rubric?: any;
    rubrics?: any;
    allowLateResubmission?: boolean;
    allowGuestSubmission?: boolean;
  showMarksToStudent?: boolean;
    hideSuggestionsFromStudents?: boolean;
    allowResubmission?: boolean;
    requireAdaptiveBeforeResubmission?: boolean;
    maxDrafts?: number | null;
    resourceType?: 'essay' | 'flashcard' | 'worksheet';
    resourceId?: string;
    aiGrading?: AssignmentAiGrading;
  }): Promise<BackendAssignment> {
    const apiBaseUrl = this.getApiBaseUrl();
    const resp = await firstValueFrom(
      this.http.post<BackendResponse<BackendAssignment>>(`${apiBaseUrl}/assignments`, payload)
    );
    return resp.data;
  }

  /** Whether this teacher may change AI grading settings (Pro plan). */
  async getAiGradingAccess(): Promise<{ canCustomize: boolean }> {
    const resp = await firstValueFrom(
      this.http.get<BackendResponse<{ canCustomize: boolean }>>(`${this.getApiBaseUrl()}/assignments/ai-grading/access`)
    );
    return { canCustomize: resp?.data?.canCustomize === true };
  }

  async getMyAssignments(): Promise<BackendAssignment[]> {
    const apiBaseUrl = this.getApiBaseUrl();
    const resp = await firstValueFrom(
      this.http.get<BackendResponse<BackendAssignment[]>>(`${apiBaseUrl}/assignments/my`)
    );
    return resp?.data || [];
  }

  async getAssignmentById(id: string): Promise<BackendAssignment> {
    const apiBaseUrl = this.getApiBaseUrl();
    const resp = await firstValueFrom(
      this.http.get<BackendResponse<BackendAssignment>>(`${apiBaseUrl}/assignments/${encodeURIComponent(id)}`)
    );
    return resp.data;
  }

  async getAssignmentByIdForTeacher(id: string): Promise<BackendAssignment> {
    const apiBaseUrl = this.getApiBaseUrl();
    const resp = await firstValueFrom(
      this.http.get<BackendResponse<BackendAssignment>>(
        `${apiBaseUrl}/assignments/teacher/${encodeURIComponent(id)}`
      )
    );
    return resp.data;
  }

  async updateAssignment(
    id: string,
    payload: {
      title?: string;
      writingType?: string;
      instructions?: string | null;
      rubric?: any;
      rubrics?: any;
      deadline?: string;
      allowLateResubmission?: boolean;
      allowGuestSubmission?: boolean;
  showMarksToStudent?: boolean;
      hideSuggestionsFromStudents?: boolean;
      allowResubmission?: boolean;
      requireAdaptiveBeforeResubmission?: boolean;
      maxDrafts?: number | null;
      aiGrading?: AssignmentAiGrading;
    }
  ): Promise<BackendAssignment> {
    const apiBaseUrl = this.getApiBaseUrl();
    const resp = await firstValueFrom(
      this.http.patch<BackendResponse<BackendAssignment>>(
        `${apiBaseUrl}/assignments/${encodeURIComponent(id)}`,
        payload
      )
    );
    return resp.data;
  }

  async updateAssignmentRubrics(
    id: string,
    payload: {
      rubrics?: any;
      rubricDesigner?: RubricDesigner | null;
    }
  ): Promise<BackendAssignment> {
    const apiBaseUrl = this.getApiBaseUrl();
    const resp = await firstValueFrom(
      this.http.patch<BackendResponse<BackendAssignment>>(
        `${apiBaseUrl}/assignments/${encodeURIComponent(id)}/rubrics`,
        payload
      )
    );
    return resp.data;
  }

  async deleteAssignment(id: string): Promise<BackendAssignment> {
    const apiBaseUrl = this.getApiBaseUrl();
    const resp = await firstValueFrom(
      this.http.delete<BackendResponse<BackendAssignment>>(
        `${apiBaseUrl}/assignments/${encodeURIComponent(id)}`
      )
    );
    return resp.data;
  }

  async generateRubricDesignerFromPrompt(assignmentId: string, prompt: string): Promise<RubricDesigner> {
    const apiBaseUrl = this.getApiBaseUrl();
    const resp = await firstValueFrom(
      this.http.post<BackendResponse<RubricDesigner>>(
        `${apiBaseUrl}/assignments/${encodeURIComponent(assignmentId)}/generate-rubric-prompt`,
        { prompt }
      )
    );
    return resp.data;
  }

  async uploadRubricFile(assignmentId: string, file: File): Promise<BackendAssignment> {
    const apiBaseUrl = this.getApiBaseUrl();
    const fd = new FormData();
    fd.append('file', file);
    const resp = await firstValueFrom(
      this.http.post<BackendResponse<BackendAssignment>>(
        `${apiBaseUrl}/assignments/${encodeURIComponent(assignmentId)}/rubric-file`,
        fd
      )
    );
    return resp.data;
  }

  async generateDraftRubricDesignerFromPrompt(prompt: string, context: {
    title: string; writingType: string; instructions: string;
  }): Promise<RubricDesigner> {
    const resp = await firstValueFrom(this.http.post<BackendResponse<RubricDesigner>>(
      `${this.getApiBaseUrl()}/assignments/generate-rubric-prompt`, { prompt, ...context }
    ));
    return resp.data;
  }

  async getAssignmentByQrToken(qrToken: string): Promise<BackendAssignment> {
    const apiBaseUrl = this.getApiBaseUrl();
    const resp = await firstValueFrom(
      this.http.get<BackendResponse<BackendAssignment>>(
        `${apiBaseUrl}/assignments/qr/${encodeURIComponent(qrToken)}`
      )
    );
    return resp.data;
  }

  async duplicateAssignment(
    id: string,
    payload: { targetClassId: string; title: string; deadline: string }
  ): Promise<BackendAssignment> {
    const resp = await firstValueFrom(
      this.http.post<BackendResponse<BackendAssignment>>(
        `${this.getApiBaseUrl()}/assignments/${encodeURIComponent(id)}/duplicate`,
        payload
      )
    );
    return resp.data;
  }

  async getStaleEvaluationSummary(assignmentId: string): Promise<StaleEvaluationSummary> {
    const apiBaseUrl = this.getApiBaseUrl();
    const resp = await firstValueFrom(this.http.get<BackendResponse<StaleEvaluationSummary>>(
      `${apiBaseUrl}/assignments/${encodeURIComponent(assignmentId)}/evaluations/stale-summary`
    ));
    return resp.data;
  }

  /** confirmFull: the teacher confirmed the full re-analyses (their error marks may change); without it those are not started. */
  async retryStaleEvaluations(assignmentId: string, options: { confirmFull?: boolean } = {}): Promise<BulkEvaluationStartResult> {
    const apiBaseUrl = this.getApiBaseUrl();
    const resp = await firstValueFrom(this.http.post<BackendResponse<BulkEvaluationStartResult>>(
      `${apiBaseUrl}/assignments/${encodeURIComponent(assignmentId)}/evaluations/retry-stale`,
      options.confirmFull ? { confirmFull: true } : {}
    ));
    return resp.data;
  }

  /** Submissions of a writing or speaking assignment graded with other AI settings (read only: nothing is changed by asking). */
  async getSettingsReevaluationSummary(assignmentId: string): Promise<SettingsReevaluationSummary> {
    const apiBaseUrl = this.getApiBaseUrl();
    const resp = await firstValueFrom(this.http.get<BackendResponse<SettingsReevaluationSummary>>(
      `${apiBaseUrl}/assignments/${encodeURIComponent(assignmentId)}/evaluations/settings-summary`
    ));
    return resp.data;
  }

  /** Re-evaluates them (1 Assessment Credit each). requestId: one per confirm; settingsVersion: from the summary the teacher saw. */
  async startSettingsReevaluation(assignmentId: string, body: { requestId: string; settingsVersion: string; includeReviewed: boolean }):
    Promise<SettingsReevaluationStartResult> {
    const apiBaseUrl = this.getApiBaseUrl();
    const resp = await firstValueFrom(this.http.post<BackendResponse<SettingsReevaluationStartResult>>(
      `${apiBaseUrl}/assignments/${encodeURIComponent(assignmentId)}/evaluations/settings-reevaluate`, body
    ));
    return resp.data;
  }

  /** Essays of an assignment whose marking failed at the scoring step, and the most credits a retry may use (nothing is changed by asking). */
  async getFailedEvaluationSummary(assignmentId: string): Promise<FailedEvaluationSummary> {
    const apiBaseUrl = this.getApiBaseUrl();
    const resp = await firstValueFrom(this.http.get<BackendResponse<FailedEvaluationSummary>>(
      `${apiBaseUrl}/assignments/${encodeURIComponent(assignmentId)}/evaluations/failed-summary`
    ));
    return resp.data;
  }

  /** Retries them. requestId: one per confirm (8 to 32 letters or digits); the same one again starts nothing. */
  async retryFailedEvaluations(assignmentId: string, body: { requestId: string }): Promise<FailedEvaluationRetryResult> {
    const apiBaseUrl = this.getApiBaseUrl();
    const resp = await firstValueFrom(this.http.post<BackendResponse<FailedEvaluationRetryResult>>(
      `${apiBaseUrl}/assignments/${encodeURIComponent(assignmentId)}/evaluations/retry-failed`, body
    ));
    return resp.data;
  }

  /**
   * Student submits flashcard assignment results (GAP 1 / PART 1).
   * Backend records FlashcardSubmission tied to the assignment.
   * @param assignmentId the Assignment._id
   * @param payload { score 0-100, timeTaken seconds, results array }
   * @returns FlashcardSubmission document
   */
  async submitFlashcardAssignment(
    assignmentId: string,
    payload: {
      score: number;
      timeTaken: number;
      template?: string;
      totalCards?: number;
      cardResults?: Array<{ cardId: string; known: boolean; studentAnswer?: string | null; isCorrect?: boolean | null }>;
      results?: Array<{ cardId: string; status: string }>;
    }
  ): Promise<unknown> {
    const apiBaseUrl = this.getApiBaseUrl();
    const resp = await firstValueFrom(
      this.http.post<BackendResponse<unknown>>(
        `${apiBaseUrl}/assignments/${encodeURIComponent(assignmentId)}/submit`,
        payload
      )
    );
    return resp.data;
  }

  /**
   * Student checks if they already have a submission for an assignment (GAP 4).
   * Returns null only when the server reports no submission; request failures propagate.
   * @param assignmentId the Assignment._id
   * @returns FlashcardSubmission or null
   */
  async getMyFlashcardSubmission(assignmentId: string): Promise<{
    score: number;
    timeTaken: number;
    assignmentId: string;
    flashcardSetId?: string;
    template?: string;
    totalCards?: number;
    cardResults?: Array<{ cardId: string; known: boolean; studentAnswer?: string; isCorrect?: boolean }>;
    cards?: Array<{ _id: string; front: string; back: string; template?: string }>;
  } | null> {
    const apiBaseUrl = this.getApiBaseUrl();
    try {
      const resp = await firstValueFrom(
        this.http.get<BackendResponse<any>>(
          `${apiBaseUrl}/assignments/${encodeURIComponent(assignmentId)}/my-submission`
        )
      );
      return resp.data;
    } catch (error) {
      throw error;
    }
  }

  async getFlashcardAssignmentSubmissions(assignmentId: string,
    activityOnly = false): Promise<BackendFlashcardAssignmentSubmission[]> {
    const apiBaseUrl = this.getApiBaseUrl();
    try {
      const resp = await firstValueFrom(
        this.http.get<BackendResponse<BackendFlashcardAssignmentSubmission[]>>(
          `${apiBaseUrl}/assignments/${encodeURIComponent(assignmentId)}/submissions`,
          { params: activityOnly ? { view: 'activity' } : {} }
        )
      );
      return resp?.data || [];
    } catch (err) {
      if (err instanceof HttpErrorResponse && err.status === 404) {
        return [];
      }
      throw err;
    }
  }

  /**
   * Teacher gets detailed progress for all students in a flashcard assignment.
   * Returns not_started, in_progress, completed statuses for real-time tracking.
   * @param assignmentId the Assignment._id
   * @returns Assignment progress with per-student status
   */
  async getAssignmentProgress(assignmentId: string): Promise<{
    assignmentId: string;
    assignmentTitle: string;
    flashcardSetId: string;
    totalStudents: number;
    completedCount: number;
    inProgressCount: number;
    notStartedCount: number;
    students: Array<{
      studentId: string;
      studentName: string;
      studentPhoto: string | null;
      status: 'not_started' | 'in_progress' | 'completed';
      completedCards: number;
      totalCards: number;
      cardsRemaining: number;
      score: number | null;
      timeTaken: number | null;
      lastActivityAt: string | null;
      completedAt: string | null;
      progressPercentage: number;
    }>;
  }> {
    const apiBaseUrl = this.getApiBaseUrl();
    const resp = await firstValueFrom(
      this.http.get<BackendResponse<any>>(
        `${apiBaseUrl}/assignments/${encodeURIComponent(assignmentId)}/progress`
      )
    );
    return resp.data;
  }
}
