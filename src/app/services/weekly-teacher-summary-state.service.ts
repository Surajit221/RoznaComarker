import { Injectable, inject } from '@angular/core';
import { BehaviorSubject, shareReplay } from 'rxjs';
import { TeacherActivityApiService, type WeeklyTeacherSummary } from '../api/teacher-activity-api.service';
import { NotificationRealtimeService } from './notification-realtime.service';
import { backendAccountId } from '../auth/backend-token.util';
import { AccountScope } from '../core/account-scope/account-scope';

export type WeeklySummaryState = { data: WeeklyTeacherSummary | null; loading: boolean; error: boolean };

@Injectable({ providedIn: 'root' })
export class WeeklyTeacherSummaryStateService {
  private readonly subject = new BehaviorSubject<WeeklySummaryState>({ data: null, loading: false, error: false });
  private inFlight: Promise<void> | null = null;
  private refreshTimer: ReturnType<typeof setTimeout> | null = null;
  readonly state$ = this.subject.asObservable().pipe(shareReplay(1));

  constructor(private api: TeacherActivityApiService, realtime: NotificationRealtimeService) {
    inject(AccountScope).onReset(() => this.reset());
    realtime.notifications$.subscribe((notification) => {
      if (!['assignment_submitted', 'adaptive_completed'].includes(notification?.type || '')) return;
      this.scheduleRefresh();
    });
    realtime.events$.subscribe((event) => {
      if (event?.type === 'teacher_activity_invalidated') this.scheduleRefresh();
    });
  }

  /** Another account signed in (or none): no summary of the previous one; a running load is dropped. */
  reset(): void {
    this.inFlight = null;
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this.refreshTimer = null;
    this.subject.next({ data: null, loading: false, error: false });
  }

  refresh(): Promise<void> {
    if (this.inFlight) return this.inFlight;
    this.subject.next({ ...this.subject.value, loading: true, error: false });
    const account = backendAccountId(); // an answer that arrives after the account changed is dropped
    const request: Promise<void> = this.api.getWeeklySummary()
      .then((data) => { if (backendAccountId() === account) this.subject.next({ data, loading: false, error: false }); })
      .catch(() => { if (backendAccountId() === account) this.subject.next({ ...this.subject.value, loading: false, error: true }); })
      .finally(() => { if (this.inFlight === request) this.inFlight = null; });
    this.inFlight = request;
    return request;
  }

  private scheduleRefresh(): void {
    if (!this.subject.value.data || this.refreshTimer) return;
    this.refreshTimer = setTimeout(() => { this.refreshTimer = null; void this.refresh(); }, 750);
  }
}
