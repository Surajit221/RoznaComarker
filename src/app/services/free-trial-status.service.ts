import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom, timeout } from 'rxjs';
import { environment } from '../../environments/environment';

export interface FreeTrialStatus { enabled: boolean; available: boolean; }

/** Whether the free try can be offered. Kept apart from the rest of the trial because the landing page (first load) needs only this. */
@Injectable({ providedIn: 'root' })
export class FreeTrialStatusService {
  private readonly http = inject(HttpClient);

  /** Rejects when the server gives no answer. Only an explicit `true` counts. */
  async read(): Promise<FreeTrialStatus> {
    const answer = await firstValueFrom(this.http.get<{ data?: Partial<FreeTrialStatus> }>(`${environment.apiUrl}/trial/status`).pipe(timeout(8000)));
    return { enabled: answer?.data?.enabled === true, available: answer?.data?.available === true };
  }
}
