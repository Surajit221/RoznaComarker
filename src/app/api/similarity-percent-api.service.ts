import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';

/**
 * What a student or guest may know about their essay's similarity check: the overall percentage, only when the teacher shows it. Never a
 * source, a passage or a count. { shown: false } is the same answer whether the teacher hid it or never checked.
 */
export interface SimilarityPercent { shown: boolean; percent?: number; }

/** The student's own submission (guests get the same answer through the guest providers). 404 (feature off, not theirs): null. */
@Injectable({ providedIn: 'root' })
export class SimilarityPercentApiService {
  private readonly http = inject(HttpClient);

  async forSubmission(submissionId: string): Promise<SimilarityPercent | null> {
    try {
      return (await firstValueFrom(this.http.get<{ data: SimilarityPercent }>(
        `${environment.apiUrl}/submissions/${encodeURIComponent(submissionId)}/similarity`))).data;
    } catch (error) {
      if (error instanceof HttpErrorResponse && (error.status === 404 || error.status === 403)) return null;
      throw error;
    }
  }
}
