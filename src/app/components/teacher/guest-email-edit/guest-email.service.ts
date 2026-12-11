import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom, map } from 'rxjs';
import { environment } from '../../../../environments/environment';

export interface GuestEmailStatus { editable: boolean; reason: 'registered' | 'revoked' | null; email: string | null; emailMasked: string | null; revision: number; }
export interface GuestEmailChange { email: string; revision: number; requestId: string; sendLink: boolean; }
export interface GuestEmailResult {
  changed: boolean;
  email: string;
  emailMasked: string | null;
  revision: number;
  newLink?: 'sent' | 'skipped' | 'throttled' | 'refused' | 'failed';
  /** Why the new link was not sent, when known (e.g. EMAIL_SERVICE_UNAVAILABLE: the server cannot send email right now). */
  newLinkCode?: string;
  /** A guest in another assignment of this class has the same address (a note, not a problem). */
  usedElsewhereInClass?: boolean;
}

/** The owning teacher corrects a guest submission's email address (essay or speaking). Never a registered student's account email. */
@Injectable({ providedIn: 'root' })
export class GuestEmailService {
  private readonly http = inject(HttpClient);
  private url(submissionId: string): string {
    return `${environment.apiUrl}/submissions/${encodeURIComponent(submissionId)}/guest-email`;
  }
  status(submissionId: string): Promise<GuestEmailStatus> {
    return firstValueFrom(this.http.get<{ data: GuestEmailStatus }>(this.url(submissionId)).pipe(map(r => r.data)));
  }
  /** The same requestId again is the same change: never a second email. */
  change(submissionId: string, change: GuestEmailChange): Promise<GuestEmailResult> {
    return firstValueFrom(this.http.patch<{ data: GuestEmailResult }>(this.url(submissionId), change).pipe(map(r => r.data)));
  }
}
