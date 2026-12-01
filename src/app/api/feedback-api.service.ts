import { Injectable } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { catchError, firstValueFrom, map, type Observable, throwError } from 'rxjs';

import { environment } from '../../environments/environment';
import type { FeedbackAnnotation } from '../models/feedback-annotation.model';
import type { SubmissionFeedback, TeacherCommentStatus } from '../models/submission-feedback.model';

export type AiRubricField = {
  score: number;
  text: string;
};

export type AiRubricStructuredResponse = {
  grammar: AiRubricField;
  structure: AiRubricField;
  content: AiRubricField;
  overall: AiRubricField;
};

type BackendResponse<T> = {
  success: boolean;
  data: T;
  message?: string;
};

export interface TeacherCommentResponse {
  submissionId: string;
  teacherComments: string;
  teacherCommentsUpdatedAt: string;
  teacherCommentsUpdatedBy: string;
  teacherCommentStatus?: TeacherCommentStatus;
}

export type BackendFeedback = {
  _id: string;
  teacher: any;
  student: any;
  class: any;
  assignment: any;
  submission: any;
  textFeedback?: string;
  teacherComments?: string;
  overriddenScores?: {
    grammarScore?: number;
    structureScore?: number;
    contentScore?: number;
    vocabularyScore?: number;
    taskAchievementScore?: number;
    overallScore?: number | null;
  };
  overrideReason?: string;
  overriddenBy?: any;
  overriddenAt?: string;
  score?: number;
  maxScore?: number;
  annotations?: Array<{ page: number; comment: string; x: number; y: number }>;
  ocrText?: string;
  aiFeedback?: any;
  evaluation?: any;
  visualAnnotations?: Array<{
    id: string;
    category: string;
    symbol: string;
    page: number;
    color: string;
    bbox: { x0: number; y0: number; x1: number; y1: number };
    targetText?: string;
    suggestion?: string;
    explanation?: string;
  }>;
  aiGeneratedAt?: string;
  file?: any;
  fileUrl?: string;
  createdAt: string;
  updatedAt: string;
};

@Injectable({ providedIn: 'root' })
export class FeedbackApiService {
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

  async getSubmissionFeedback(submissionId: string): Promise<SubmissionFeedback> {
    const apiBaseUrl = this.getApiBaseUrl();
    const resp = await firstValueFrom(
      this.http.get<BackendResponse<SubmissionFeedback>>(
        `${apiBaseUrl}/feedback/${encodeURIComponent(submissionId)}`
      )
    );
    return resp.data;
  }

  async markSubmissionReviewed(submissionId: string): Promise<{ teacherReviewedAt: string; teacherReviewedBy: string }> {
    const apiBaseUrl = this.getApiBaseUrl();
    const resp = await firstValueFrom(
      this.http.patch<BackendResponse<{ teacherReviewedAt: string; teacherReviewedBy: string }>>(
        `${apiBaseUrl}/feedback/${encodeURIComponent(submissionId)}/reviewed`,
        {}
      )
    );
    return resp.data;
  }

  async upsertSubmissionFeedback(submissionId: string, payload: SubmissionFeedback): Promise<SubmissionFeedback> {
    const apiBaseUrl = this.getApiBaseUrl();
    const resp = await firstValueFrom(
      this.http.put<BackendResponse<SubmissionFeedback>>(
        `${apiBaseUrl}/feedback/${encodeURIComponent(submissionId)}`,
        payload
      )
    );
    return resp.data;
  }

  /** revision: what the text is based on (409 when the server has a newer one); the same requestId again is the same save. */
  async updateTeacherComments(submissionId: string, teacherComments: string,
    version: { revision: number; requestId: string }): Promise<TeacherCommentResponse> {
    const apiBaseUrl = this.getApiBaseUrl();
    const resp = await firstValueFrom(
      this.http.patch<BackendResponse<TeacherCommentResponse>>(
        `${apiBaseUrl}/feedback/${encodeURIComponent(submissionId)}/teacher-comments`,
        { teacherComments, ...version }
      )
    );
    return resp.data;
  }

  async generateTeacherCommentDraft(submissionId: string): Promise<{ comment: string }> {
    const resp = await firstValueFrom(this.http.post<BackendResponse<{ comment: string }>>(
      `${this.getApiBaseUrl()}/feedback/${encodeURIComponent(submissionId)}/teacher-comments/ai-draft`, {}
    ));
    return resp.data;
  }

  async generateAiSubmissionFeedback(submissionId: string): Promise<SubmissionFeedback> {
    const apiBaseUrl = this.getApiBaseUrl();
    const resp = await firstValueFrom(
      this.http.post<BackendResponse<SubmissionFeedback>>(
        `${apiBaseUrl}/feedback/${encodeURIComponent(submissionId)}/generate-ai`,
        {}
      )
    );
    return resp.data;
  }

  async generateRubricDesigner(submissionId: string): Promise<SubmissionFeedback> {
    const apiBaseUrl = this.getApiBaseUrl();
    const resp = await firstValueFrom(
      this.http.post<BackendResponse<SubmissionFeedback>>(
        `${apiBaseUrl}/feedback/${encodeURIComponent(submissionId)}/generate-rubric`,
        {}
      )
    );
    return resp.data;
  }

  async generateRubricDesignerAi(submissionId: string): Promise<SubmissionFeedback> {
    const apiBaseUrl = this.getApiBaseUrl();
    const resp = await firstValueFrom(
      this.http.post<BackendResponse<SubmissionFeedback>>(
        `${apiBaseUrl}/feedback/${encodeURIComponent(submissionId)}/generate-rubric-ai`,
        {}
      )
    );
    return resp.data;
  }

  async generateRubricDesignerFromPrompt(submissionId: string, prompt: string): Promise<SubmissionFeedback> {
    const apiBaseUrl = this.getApiBaseUrl();
    const resp = await firstValueFrom(
      this.http.post<BackendResponse<SubmissionFeedback>>(
        `${apiBaseUrl}/feedback/${encodeURIComponent(submissionId)}/generate-rubric-prompt`,
        { prompt }
      )
    );
    return resp.data;
  }

  async generateRubricDesignerFromContext(
    submissionId: string,
    payload?: {
      prompt?: string;
      forceRegenerate?: boolean;
    }
  ): Promise<SubmissionFeedback> {
    const apiBaseUrl = this.getApiBaseUrl();
    const body = payload && typeof payload === 'object' ? payload : {};
    const resp = await firstValueFrom(
      this.http.post<BackendResponse<SubmissionFeedback>>(
        `${apiBaseUrl}/feedback/${encodeURIComponent(submissionId)}/generate-rubric-context`,
        body
      )
    );
    return resp.data;
  }

  async uploadRubricFile(submissionId: string, file: File): Promise<SubmissionFeedback> {
    const apiBaseUrl = this.getApiBaseUrl();
    const fd = new FormData();
    fd.append('file', file);
    const resp = await firstValueFrom(
      this.http.post<BackendResponse<SubmissionFeedback>>(
        `${apiBaseUrl}/feedback/${encodeURIComponent(submissionId)}/rubric-file`,
        fd
      )
    );
    return resp.data;
  }

  async getFeedbackBySubmissionForStudent(submissionId: string): Promise<BackendFeedback> {
    const apiBaseUrl = this.getApiBaseUrl();
    const resp = await firstValueFrom(
      this.http.get<BackendResponse<BackendFeedback>>(
        `${apiBaseUrl}/feedback/submission/${encodeURIComponent(submissionId)}`
      )
    );
    return resp.data;
  }

  async getFeedbackBySubmissionForTeacher(submissionId: string): Promise<BackendFeedback> {
    const apiBaseUrl = this.getApiBaseUrl();
    const resp = await firstValueFrom(
      this.http.get<BackendResponse<BackendFeedback>>(
        `${apiBaseUrl}/feedback/submission/teacher/${encodeURIComponent(submissionId)}`
      )
    );
    return resp.data;
  }

  async getFeedbackByIdForTeacher(feedbackId: string): Promise<BackendFeedback> {
    const apiBaseUrl = this.getApiBaseUrl();
    const resp = await firstValueFrom(
      this.http.get<BackendResponse<BackendFeedback>>(
        `${apiBaseUrl}/feedback/by-id/${encodeURIComponent(feedbackId)}`
      )
    );
    return resp.data;
  }

  async createFeedback(payload: {
    submissionId: string;
    textFeedback?: string;
    teacherComments?: string;
    overriddenScores?: any;
    overrideReason?: string;
    score?: number;
    maxScore?: number;
    annotations?: any;
    file?: File;
  }): Promise<BackendFeedback> {
    const apiBaseUrl = this.getApiBaseUrl();
    const { submissionId, file, ...rest } = payload;

    const form = new FormData();
    Object.entries(rest).forEach(([k, v]) => {
      if (typeof v === 'undefined' || v === null) return;
      if (k === 'annotations' || k === 'overriddenScores') {
        form.append(k, typeof v === 'string' ? v : JSON.stringify(v));
        return;
      }
      form.append(k, String(v));
    });

    if (file) {
      form.append('file', file);
    }

    const resp = await firstValueFrom(
      this.http.post<BackendResponse<BackendFeedback>>(
        `${apiBaseUrl}/feedback/${encodeURIComponent(submissionId)}`,
        form
      )
    );

    return resp.data;
  }

  async updateFeedback(payload: {
    feedbackId: string;
    textFeedback?: string;
    teacherComments?: string;
    overriddenScores?: any;
    overrideReason?: string;
    score?: number;
    maxScore?: number;
    annotations?: any;
    file?: File;
  }): Promise<BackendFeedback> {
    const apiBaseUrl = this.getApiBaseUrl();
    const { feedbackId, file, ...rest } = payload;

    const form = new FormData();
    Object.entries(rest).forEach(([k, v]) => {
      if (typeof v === 'undefined' || v === null) return;
      if (k === 'annotations' || k === 'overriddenScores') {
        form.append(k, typeof v === 'string' ? v : JSON.stringify(v));
        return;
      }
      form.append(k, String(v));
    });

    if (file) {
      form.append('file', file);
    }

    const resp = await firstValueFrom(
      this.http.put<BackendResponse<BackendFeedback>>(
        `${apiBaseUrl}/feedback/${encodeURIComponent(feedbackId)}`,
        form
      )
    );

    return resp.data;
  }

  async generateAiFeedback(payload: {
    submissionId: string;
    ocrText?: string;
    correctionLegend: any;
    language?: string;
    metadata?: any;
    preDetectedIssues?: any;
    contextualFeedback?: any;
    rubricScores?: any;
    imageAnnotations?: any;
  }): Promise<BackendFeedback> {
    const apiBaseUrl = this.getApiBaseUrl();
    const { submissionId, ...rest } = payload;

    const resp = await firstValueFrom(
      this.http.post<BackendResponse<BackendFeedback>>(
        `${apiBaseUrl}/feedback/ai/${encodeURIComponent(submissionId)}`,
        rest
      )
    );

    return resp.data;
  }

  analyzeSubmission(submissionId: string): Observable<FeedbackAnnotation[]> {
    const apiBaseUrl = this.getApiBaseUrl();

    return this.http
      .post<BackendResponse<FeedbackAnnotation[]>>(
        `${apiBaseUrl}/feedback/ai-analyze/${encodeURIComponent(submissionId)}`,
        null
      )
      .pipe(
        map((resp) => resp?.data || []),
        catchError((error: any) => {
          this.logHttpError('analyzeSubmission', error);
          return throwError(() => error);
        })
      );
  }

  getAnnotations(submissionId: string): Observable<FeedbackAnnotation[]> {
    const apiBaseUrl = this.getApiBaseUrl();

    return this.http
      .get<BackendResponse<FeedbackAnnotation[]>>(
        `${apiBaseUrl}/feedback/annotations/${encodeURIComponent(submissionId)}`
      )
      .pipe(
        map((resp) => resp?.data || []),
        catchError((error: any) => {
          this.logHttpError('getAnnotations', error);
          return throwError(() => error);
        })
      );
  }
}
