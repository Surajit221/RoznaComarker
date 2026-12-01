import { Injectable } from '@angular/core';
import type { SourceFidelity } from '../components/source-fidelity/source-fidelity';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';

import { environment } from '../../environments/environment';

type BackendResponse<T> = {
  success: boolean;
  data: T;
  message?: string;
};

export type BackendUserLite = {
  _id: string;
  email: string;
  displayName?: string;
  photoURL?: string;
  role: string;
};

export type BackendFile = {
  _id: string;
  originalName: string;
  filename: string;
  path: string;
  url: string;
  uploadedBy: string;
  role: 'teacher' | 'student';
  type: 'assignments' | 'submissions' | 'feedback';
  createdAt: string;
};

export type BackendSubmission = {
  sourceFidelity?: SourceFidelity;
  /** 'audio' for a speaking recording (stage 5); absent or 'essay' otherwise. */
  sourceKind?: string;
  submissionMode?: 'registered' | 'guest';
  guest?: { displayName: string; normalizedEmail?: string };
  /** The owning teacher's list only: the student's name, null when none is stored (undefined: an older server). */
  teacherStudentName?: string | null;
  _id: string;
  student: BackendUserLite | string;
  assignment: any;
  class: any;
  file: BackendFile | string;
  fileUrl: string;
  files?: Array<BackendFile | string>;
  fileUrls?: string[];
  ocrJobId?: string;
  ocrPages?: Array<{
    fileId?: string;
    pageNumber?: number;
    text?: string;
    words?: any;
  }>;
  status: 'submitted' | 'late' | 'missing';
  submittedAt: string;
  isLate: boolean;
  qrToken?: string;
  transcriptText?: string;
  correctionStatistics?: {
    content: number;
    grammar: number;
    organization: number;
    vocabulary: number;
    mechanics: number;
    total: number;
  };
  correctionStatus?: 'pending' | 'processing' | 'completed' | 'partial' | 'failed' | 'stale';
  correctionCurrent?: boolean;
  correctionSourceHash?: string;
  transcriptLayoutVersion?: string;
  evaluationStatus?: 'pending' | 'processing' | 'completed' | 'partial' | 'failed' | 'stale';
  evaluationSourceHash?: string;
  assessmentStatus?: 'pending' | 'processing' | 'complete' | 'completed' | 'failed';
  assessmentCompletedAt?: string;
  processingActive?: boolean;
  automaticPollingAllowed?: boolean;
  manualRetryAllowed?: boolean;
  terminal?: boolean;
  semanticStatus?: 'pending' | 'processing' | 'retry_wait' | 'completed' | 'partial' | 'failed';
  ocrStatus?: 'pending' | 'processing' | 'completed' | 'failed';
  ocrText?: string;
  combinedOcrText?: string;
  ocrError?: string;
  ocrUpdatedAt?: string;
  feedback?: string;
  createdAt: string;
  updatedAt: string;
  draftNumber?: number;
};

export type DraftComparisonCategory = {
  categoryId?: string | null;
  name: string;
  previousScore: number | null;
  currentScore: number | null;
  delta: number | null;
  maxScore: number | null;
  available: boolean;
  reason?: string;
};

/** v2 per-error item: text only (no ids, offsets or hashes). */
export interface DraftIssueItem {
  status: 'fixed' | 'remaining' | 'new' | 'unclear'; category: string; symbol: string; originalText: string;
  previousSuggestion: string | null; revisedText: string | null; suggestion?: string | null; explanation: string;
}
export interface DraftIssueList { items: DraftIssueItem[]; total: number; omitted: number }
export interface DraftChoice { draftNumber: number; submittedAt: string | null; score: number | null }

export type DraftComparison = {
  available: boolean;
  /** 2 when the backend runs draft comparison v2; absent otherwise (the v1 payload, unchanged). */
  comparisonVersion?: number;
  issueDetails?: { fixed: DraftIssueList; remaining: DraftIssueList; new: DraftIssueList; unclear: DraftIssueList };
  /** v2: the chain's earlier drafts (newest first) for the "Compare with" selector. */
  earlierDrafts?: DraftChoice[];
  code?: 'FIRST_DRAFT' | 'CURRENT_UNASSESSED' | 'PREVIOUS_UNASSESSED' | 'MARKS_HIDDEN' | string;
  message?: string;
  previousDraftNumber?: number;
  currentDraftNumber?: number;
  // v2 (DRAFT_COMPARISON_V2_ENABLED): when the rubric changed, delta is null and status is RUBRIC_CHANGED (no improved/declined claim).
  overall?: { previousScore: number; currentScore: number; delta: number | null; status: 'IMPROVED' | 'DECLINED' | 'UNCHANGED' | 'RUBRIC_CHANGED' | 'TEXTS_UNRELATED' };
  /** v2: the two drafts look like different texts (local word similarity); nothing is claimed. */
  textsUnrelated?: boolean;
  rubricCategories?: DraftComparisonCategory[];
  rubricChanged?: boolean;
  rubricMessage?: string | null;
  issuesAvailable?: boolean;
  issuesMessage?: string | null;
  issues?: { previousCount: number; currentCount: number; correctedCount: number; remainingCount: number; newIssueCount: number; unclearCount?: number } | null;
  summary?: { improved: boolean; unchanged: boolean; declined: boolean; limited?: boolean };
  previousText?: string;
  currentText?: string;
  identicalContent?: boolean;
};

@Injectable({ providedIn: 'root' })
export class SubmissionApiService {
  constructor(private http: HttpClient) {}

  private getApiBaseUrl(): string {
    return environment.apiUrl;
  }

  private logHttpError(context: string, err: unknown) {
    if (err instanceof HttpErrorResponse) {
      console.error(`[${context}] HTTP error`, {
        url: err.url,
        status: err.status,
        statusText: err.statusText,
        message: err.message,
        error: err.error
      });
      return;
    }

    console.error(`[${context}] Unknown error`, err);
  }

  async submitToAssignment(assignmentId: string, file: File): Promise<BackendSubmission> {
    const apiBaseUrl = this.getApiBaseUrl();
    const form = new FormData();
    form.append('file', file);

    try {
      const resp = await firstValueFrom(
        this.http.post<BackendResponse<BackendSubmission>>(
          `${apiBaseUrl}/submissions/${encodeURIComponent(assignmentId)}`,
          form
        )
      );

      return resp.data;
    } catch (err: unknown) {
      this.logHttpError('submitToAssignment', err);
      throw err;
    }
  }

  async getMySubmissions(): Promise<BackendSubmission[]> {
    const apiBaseUrl = this.getApiBaseUrl();
    try {
      const resp = await firstValueFrom(
        this.http.get<BackendResponse<BackendSubmission[]>>(`${apiBaseUrl}/submissions/my`)
      );
      return resp?.data || [];
    } catch (err: unknown) {
      this.logHttpError('getMySubmissions', err);
      throw err;
    }
  }

  async getMySubmissionByAssignmentId(assignmentId: string, cacheBustToken?: string | number | null): Promise<BackendSubmission> {
    const apiBaseUrl = this.getApiBaseUrl();
    try {
      const resp = await firstValueFrom(
        this.http.get<BackendResponse<BackendSubmission>>(
          `${apiBaseUrl}/submissions/assignment/${encodeURIComponent(assignmentId)}/my`,
          { params: cacheBustToken == null ? {} : { _refresh: String(cacheBustToken) } }
        )
      );
      return resp.data;
    } catch (err: unknown) {
      if (err instanceof HttpErrorResponse && err.status === 404) {
        return null as any;
      }
      this.logHttpError('getMySubmissionByAssignmentId', err);
      throw err;
    }
  }

  async getSubmissionsByAssignment(assignmentId: string, cacheBustToken?: string | number | null,
    view: boolean | 'cards' = false): Promise<BackendSubmission[]> {
    const apiBaseUrl = this.getApiBaseUrl();
    try {
      const resp = await firstValueFrom(
        this.http.get<BackendResponse<BackendSubmission[]>>(
          `${apiBaseUrl}/submissions/assignment/${encodeURIComponent(assignmentId)}`,
          { params: {
            ...(cacheBustToken == null ? {} : { _refresh: String(cacheBustToken) }),
            ...(view ? { view: view === 'cards' ? 'cards' : 'activity' } : {})
          } }
        )
      );
      return resp?.data || [];
    } catch (err: unknown) {
      if (err instanceof HttpErrorResponse && err.status === 404) {
        return [];
      }
      this.logHttpError('getSubmissionsByAssignment', err);
      throw err;
    }
  }

  async removeSubmission(submissionId: string): Promise<void> {
    const apiBaseUrl = this.getApiBaseUrl();
    await firstValueFrom(this.http.delete(
      `${apiBaseUrl}/submissions/${encodeURIComponent(submissionId)}`
    ));
  }

  async regenerateCanonicalCorrections(submissionId: string): Promise<void> {
    const apiBaseUrl = this.getApiBaseUrl();
    await firstValueFrom(this.http.post(`${apiBaseUrl}/submissions/${encodeURIComponent(submissionId)}/ocr-corrections/regenerate`, {}));
  }

  /** Task 20: retries the failed correction stage only. No credit is used and the score does not change. */
  async retryCorrectionStage(submissionId: string): Promise<void> {
    await firstValueFrom(this.http.post(`${this.getApiBaseUrl()}/submissions/${encodeURIComponent(submissionId)}/corrections/retry`, {}));
  }

  async retryCanonicalEvaluation(submissionId: string): Promise<void> {
    const apiBaseUrl = this.getApiBaseUrl();
    await firstValueFrom(this.http.post(
      `${apiBaseUrl}/submissions/${encodeURIComponent(submissionId)}/evaluation/retry`, {}
    ));
  }

  /** againstDraft (v2 selector): compare the latest draft with this earlier draft of the same chain instead of the previous one. */
  async getDraftComparison(submissionId: string, cacheBustToken?: string | number | null, againstDraft?: number): Promise<DraftComparison> {
    const params: Record<string, string> = cacheBustToken == null ? {} : { _refresh: String(cacheBustToken) };
    if (againstDraft) params['againstDraft'] = String(againstDraft);
    const resp = await firstValueFrom(this.http.get<BackendResponse<DraftComparison>>(
      `${this.getApiBaseUrl()}/submissions/${encodeURIComponent(submissionId)}/draft-comparison`,
      { params }
    ));
    return resp.data;
  }
}
