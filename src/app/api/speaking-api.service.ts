import { Injectable, inject } from '@angular/core';
import { HttpClient, type HttpEvent } from '@angular/common/http';
import { firstValueFrom, type Observable } from 'rxjs';
import { environment } from '../../environments/environment';
import type { BackendAssignment } from './assignment-api.service';
import type { CoachView } from './speaking-coach-api.service';
import type { AssignmentAiGrading } from '../utils/ai-grading';

/** GET /api/audio/config (teacher). { enabled: false } while the backend feature is off (it answers 404) or the call fails. */
export interface AudioConfig {
  enabled: boolean;
  maxFileBytes?: number;
  maxDurationSeconds?: number;
  minDurationSeconds?: number;
  dailyMinutesPerTeacher?: number;
  monthlyMinutesPerTeacher?: number;
}

export interface SpeakingAssignmentInput {
  classId: string;
  title: string;
  instructions: string;
  deadline: string;
  showMarksToStudent: boolean;
  /** Students and guests see the marked errors but no suggested corrections. Left out: unchanged on edit, off on create. */
  hideSuggestionsFromStudents?: boolean;
  maxRecordingSeconds: number;
  rubricRef: string | null;
  /** Guests through the link and QR code (stage 10b). Left out: unchanged on edit, off on create. */
  allowGuestSubmission?: boolean;
  /** The AI grading settings (left out on edit: unchanged). */
  aiGrading?: AssignmentAiGrading;
}
export type SpeakingAssignmentUpdate = Omit<SpeakingAssignmentInput, 'classId' | 'rubricRef'>;

interface Envelope<T> { success: boolean; data: T }

/** The student's own speaking submission (GET /api/speaking/:assignmentId/my and the upload response). */
export interface StudentSpeakingSubmission {
  id: string;
  assignmentId: string;
  status: string;
  submittedAt: string | null;
  isLate: boolean;
  /** Not marked yet and before the due date: a new recording may replace this one. */
  canReplace: boolean;
  recording: { state: 'processing' | 'ready' | 'failed'; durationSeconds: number | null; contentType: string | null; canRetry: boolean };
}
export interface SpeakingLimits { maxRecordingSeconds: number; minDurationSeconds: number; maxFileBytes: number; }
export interface MySpeakingStatus { submission: StudentSpeakingSubmission | null; limits: SpeakingLimits; }

/** One state for both audiences; a student never gets 'blocked' or 'failed' (both read as 'awaiting_teacher'). */
export type SpeakingResultState = 'transcribing' | 'transcription_failed' | 'assessing' | 'ready' | 'not_enough_speech' | 'not_assessable'
  | 'awaiting_teacher' | 'blocked' | 'failed';
export type SpeakingNotAssessableReason = 'not_english' | 'unintelligible' | 'too_long';
/** A result's reason: why it could not be marked, or (with 'transcription_failed') that speech-to-text is temporarily unavailable (stage 12f). */
export type SpeakingResultReason = SpeakingNotAssessableReason | 'stt_unavailable';
export interface SpeakingCriterionResult { criterionId: string; title: string; level: string; weightPercent: number; points?: number; rubricScore?: number; rubricMaxScore?: number; comment: string; }
export interface SpeakingCategoryResult { key: string; label: string; score?: number; maxScore?: number; comment: string; }
export interface SpeakingResultBlock {
  overallScore?: number; maxScore?: number; grade?: string;
  criteria: SpeakingCriterionResult[]; categories: SpeakingCategoryResult[];
  summary: string; strengths: string[]; improvements: string[]; actionSteps: { priority: number; action: string }[];
  teacherComments: string;
  /** The fixed off-topic note when the score was capped; null otherwise. */
  scoreNote: string | null;
  assessedAt: string | null;
}
export interface SpeakingFluency { wordsPerMinute: number; fillersPer100Words: number; pausesOverOneSecond: number; longestPauseSeconds: number; repetitions: number; }
export interface SpeakingCorrection { id: string; category: string; symbol: string; symbolLabel?: string; quotedText: string; startChar: number; endChar: number;
  message: string; suggestedText?: string; }
/** GET /api/speaking/submissions/:id/result. `message` is the server's text: pages never show it (they map state and reason to fixed text). */
export interface SpeakingResult {
  submissionId: string;
  state: SpeakingResultState;
  reason: SpeakingResultReason | null;
  message?: string | null;
  marksVisible: boolean;
  assessedText: string | null;
  fluency: SpeakingFluency | null;
  fillers: { offset: number; text: string }[];
  result: SpeakingResultBlock | null;
  corrections: SpeakingCorrection[];
  /** True when the teacher hides error suggestions from students: the corrections come without suggestedText. */
  suggestionsHidden?: boolean;
  // The owning teacher only:
  errorCode?: string | null;
  canRetryAssessment?: boolean;
  /** "Re-evaluate" is possible now; and the code of a last one that did not finish (the previous result was put back). */
  canReevaluate?: boolean;
  reevaluationOutcome?: string | null;
  offTopicCap?: { cap: number; uncappedScore: number } | null;
}

/** GET /api/speaking/submissions/:id (the owning teacher): the job state and whose recording it is (display name only). */
export interface TeacherSpeakingSubmission {
  id: string;
  assignmentId: string;
  studentId: string | null;
  studentName: string | null;
  /** The account's display name (null when it has none), the account email or the guest's address, and the kind (owning teacher only). */
  studentDisplayName?: string | null;
  /** The name to show, the same rule as the essay page; null when none is stored (undefined: an older server). */
  teacherStudentName?: string | null;
  studentEmail?: string | null;
  submissionMode?: 'registered' | 'guest';
  status: string;
  submittedAt: string | null;
  isLate: boolean;
  recording: { status: 'uploaded' | 'queued' | 'transcribing' | 'ready' | 'failed' | 'cancelled'; attempts: number; lastErrorCode: string | null;
    durationSeconds: number | null; sizeBytes: number; contentType: string; audioAvailable: boolean } | null;
}

/** GET /api/speaking/submissions/:id/student-preview: the student's (or guest's) own responses, as the server builds them for that audience. */
export interface SpeakingStudentPreviewPayload {
  audience: 'student' | 'guest';
  status: MySpeakingStatus;
  result: SpeakingResult;
  assignment: { id: string; title: string; instructions: string | null; deadline: string | null };
  /** The Speaking Coach view the student would get; null while the coach is off for this submission. */
  coach: CoachView | null;
}

/** A new upload reference (Idempotency-Key): 16 to 80 letters, digits, - or _. One per chosen recording; reused when that upload is retried. */
export function newRecordingRequestId(): string {
  const random = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID().replace(/-/g, '')
    : Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
  return `rec_${random}`;
}

/** Speaking assignments (audio + speech-to-text). Errors are passed on as they come; callers show fixed text (utils/speaking-messages). */
@Injectable({ providedIn: 'root' })
export class SpeakingApiService {
  private readonly http = inject(HttpClient);
  private readonly base = environment.apiUrl;

  async getAudioConfig(): Promise<AudioConfig> {
    try {
      const response = await firstValueFrom(this.http.get<Envelope<AudioConfig>>(`${this.base}/audio/config`));
      return response?.data?.enabled === true ? response.data : { enabled: false };
    } catch {
      return { enabled: false };
    }
  }

  async createSpeakingAssignment(input: SpeakingAssignmentInput): Promise<BackendAssignment> {
    const { maxRecordingSeconds, rubricRef, ...rest } = input;
    const response = await firstValueFrom(this.http.post<Envelope<BackendAssignment>>(`${this.base}/assignments`,
      { ...rest, resourceType: 'speaking', speaking: { maxRecordingSeconds, rubricRef } }));
    return response.data;
  }

  async updateSpeakingAssignment(id: string, input: SpeakingAssignmentUpdate): Promise<BackendAssignment> {
    const { maxRecordingSeconds, ...rest } = input;
    const response = await firstValueFrom(this.http.patch<Envelope<BackendAssignment>>(`${this.base}/assignments/${encodeURIComponent(id)}`,
      { ...rest, speaking: { maxRecordingSeconds } }));
    return response.data;
  }

  /** Points the assignment at a saved rubric (the copy made for it). Only the rubric reference changes. */
  async attachRubric(id: string, rubricRef: string): Promise<BackendAssignment> {
    const response = await firstValueFrom(this.http.patch<Envelope<BackendAssignment>>(`${this.base}/assignments/${encodeURIComponent(id)}`,
      { speaking: { rubricRef } }));
    return response.data;
  }

  // ---- Student ------------------------------------------------------------------------------------------------------------------
  async getMyStatus(assignmentId: string): Promise<MySpeakingStatus> {
    const response = await firstValueFrom(this.http.get<Envelope<MySpeakingStatus>>(`${this.base}/speaking/${encodeURIComponent(assignmentId)}/my`));
    return response.data;
  }

  /** Uploads (or replaces) the student's recording: multipart field "audio", with upload progress events. */
  uploadRecording(assignmentId: string, file: File, requestId: string): Observable<HttpEvent<Envelope<StudentSpeakingSubmission>>> {
    const form = new FormData();
    form.append('audio', file, file.name);
    return this.http.post<Envelope<StudentSpeakingSubmission>>(`${this.base}/speaking/${encodeURIComponent(assignmentId)}`, form,
      { headers: { 'Idempotency-Key': requestId }, reportProgress: true, observe: 'events' });
  }

  async getResult(submissionId: string): Promise<SpeakingResult> {
    const response = await firstValueFrom(this.http.get<Envelope<SpeakingResult>>(`${this.base}/speaking/submissions/${encodeURIComponent(submissionId)}/result`));
    return response.data;
  }

  async retryTranscription(submissionId: string): Promise<void> {
    await firstValueFrom(this.http.post(`${this.base}/speaking/submissions/${encodeURIComponent(submissionId)}/retry-transcription`, {}));
  }

  // ---- Teacher ------------------------------------------------------------------------------------------------------------------
  async getTeacherSubmission(submissionId: string): Promise<TeacherSpeakingSubmission> {
    const response = await firstValueFrom(this.http.get<Envelope<TeacherSpeakingSubmission>>(`${this.base}/speaking/submissions/${encodeURIComponent(submissionId)}`));
    return response.data;
  }

  /** Queues a failed or blocked marking again (the owning teacher); answers with the result as it now stands. */
  async retryAssessment(submissionId: string): Promise<SpeakingResult> {
    const response = await firstValueFrom(this.http.post<Envelope<SpeakingResult>>(
      `${this.base}/speaking/submissions/${encodeURIComponent(submissionId)}/retry-assessment`, {}));
    return response.data;
  }

  /** Marks a marked recording again (the owning teacher, 1 credit). The same key again is the same re-evaluation, never a second one. */
  async reevaluate(submissionId: string, key: string): Promise<SpeakingResult> {
    const response = await firstValueFrom(this.http.post<Envelope<SpeakingResult>>(
      `${this.base}/speaking/submissions/${encodeURIComponent(submissionId)}/reevaluate`, {}, { headers: { 'Idempotency-Key': key } }));
    return response.data;
  }

  /** Student preview (the owning teacher): what the student (or guest) sees on their speaking page, built by the server as for them. Read only. */
  async studentPreview(submissionId: string): Promise<SpeakingStudentPreviewPayload> {
    const response = await firstValueFrom(this.http.get<Envelope<SpeakingStudentPreviewPayload>>(
      `${this.base}/speaking/submissions/${encodeURIComponent(submissionId)}/student-preview`));
    return response.data;
  }

  // ---- Private audio (the owning student or teacher), always through this signed-in client -------------------------------------------
  getRecordingBlob(submissionId: string): Promise<Blob> {
    return firstValueFrom(this.http.get(`${this.base}/audio/submissions/${encodeURIComponent(submissionId)}/media`, { responseType: 'blob' }));
  }

  /** The owning teacher only. */
  downloadRecordingBlob(submissionId: string): Promise<Blob> {
    return firstValueFrom(this.http.get(`${this.base}/audio/submissions/${encodeURIComponent(submissionId)}/download`, { responseType: 'blob' }));
  }
}
