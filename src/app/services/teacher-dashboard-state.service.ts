import { Injectable, inject } from '@angular/core';
import { BehaviorSubject, Subject, distinctUntilChanged, map, shareReplay, type Observable } from 'rxjs';

import type {
  DashboardSubmission,
  TeacherDashboardClassCard,
  TeacherDashboardNeedsAttentionItem,
  TeacherDashboardStats
} from '../models/dashboard-submission.model';
import { TeacherDashboardDataService } from './teacher-dashboard-data.service';
import { averageDashboardScore } from './teacher-dashboard-score.util';
import { backendAccountId } from '../auth/backend-token.util';
import { AccountScope } from '../core/account-scope/account-scope';

type TeacherDashboardState = {
  submissions: DashboardSubmission[];
  stats: TeacherDashboardStats;
  classCards: TeacherDashboardClassCard[];
  needsAttention: TeacherDashboardNeedsAttentionItem[];
  isLoaded: boolean;
};

const initialState: TeacherDashboardState = {
  submissions: [],
  stats: {
    pendingCount: 0,
    totalStudents: 0,
    avgScore: 0,
    activeClasses: 0
  },
  classCards: [],
  needsAttention: [],
  isLoaded: false
};

@Injectable({ providedIn: 'root' })
export class TeacherDashboardStateService {
  private readonly stateSubject = new BehaviorSubject<TeacherDashboardState>(initialState);
  private readonly evaluationFreshnessInvalidatedSubject = new Subject<string>();
  readonly evaluationFreshnessInvalidated$ = this.evaluationFreshnessInvalidatedSubject.asObservable();

  readonly state$: Observable<TeacherDashboardState> = this.stateSubject.asObservable().pipe(shareReplay(1));

  readonly submissions$: Observable<DashboardSubmission[]> = this.state$.pipe(
    map((s) => s.submissions),
    distinctUntilChanged(),
    shareReplay(1)
  );

  readonly pendingSubmissions$: Observable<DashboardSubmission[]> = this.submissions$.pipe(
    map((items) => (items || []).filter((x) => x.status === 'submitted')),
    shareReplay(1)
  );

  readonly pendingCount$: Observable<number> = this.pendingSubmissions$.pipe(
    map((items) => (items || []).length),
    shareReplay(1)
  );

  readonly pendingTodayCount$: Observable<number> = this.pendingSubmissions$.pipe(
    map((items) => {
      const d = new Date();
      const yyyy = d.getFullYear();
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      const dd = String(d.getDate()).padStart(2, '0');
      const todayKey = `${yyyy}-${mm}-${dd}`;

      return (items || []).filter((x) => {
        const raw = (x as any)?.submittedAt;
        if (!raw) return false;
        const t = new Date(raw);
        if (!Number.isFinite(t.getTime())) return false;
        const key = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
        return key === todayKey;
      }).length;
    }),
    distinctUntilChanged(),
    shareReplay(1)
  );

  readonly dashboardStats$: Observable<TeacherDashboardStats> = this.state$.pipe(
    map((s) => ({
      ...s.stats,
      pendingCount: (s.submissions || []).filter((x) => x.status === 'submitted').length
    })),
    shareReplay(1)
  );

  readonly classCards$: Observable<TeacherDashboardClassCard[]> = this.state$.pipe(
    map((s) => s.classCards || []),
    distinctUntilChanged(),
    shareReplay(1)
  );

  readonly needsAttention$: Observable<TeacherDashboardNeedsAttentionItem[]> = this.state$.pipe(
    map((s) => s.needsAttention || []),
    distinctUntilChanged(),
    shareReplay(1)
  );

  private inFlightRefresh: Promise<void> | null = null;

  constructor(private data: TeacherDashboardDataService) {
    inject(AccountScope).onReset(() => this.reset());
  }

  /** Another account signed in (or none): back to empty, and a load still running for the previous one is no longer reused. */
  reset(): void {
    this.inFlightRefresh = null;
    this.stateSubject.next(initialState);
  }

  ensureLoaded(): Promise<void> {
    const state = this.stateSubject.value;
    if (state.isLoaded) return Promise.resolve();
    return this.refresh();
  }

  refresh(): Promise<void> {
    if (this.inFlightRefresh) return this.inFlightRefresh;

    const account = backendAccountId(); // an answer that arrives after the account changed is dropped
    let run: Promise<void> | null = null;
    run = (async () => {
      try {
        const resp = await this.data.fetchDashboardData();
        if (backendAccountId() !== account) return;
        const next: TeacherDashboardState = {
          submissions: Array.isArray(resp?.submissions) ? [...resp.submissions] : [],
          stats: resp?.stats || initialState.stats,
          classCards: Array.isArray((resp as any)?.classCards) ? [...(resp as any).classCards] : [],
          needsAttention: Array.isArray((resp as any)?.needsAttention) ? [...(resp as any).needsAttention] : [],
          isLoaded: true
        };
        this.stateSubject.next(next);
      } finally {
        if (this.inFlightRefresh === run) this.inFlightRefresh = null;
      }
    })();
    this.inFlightRefresh = run;

    return run;
  }

  invalidateEvaluationFreshness(assignmentId: string): void {
    if (assignmentId) this.evaluationFreshnessInvalidatedSubject.next(assignmentId);
  }

  markReviewed(submissionId: string): void {
    if (!submissionId) return;

    const state = this.stateSubject.value;
    const items = state.submissions || [];
    const idx = items.findIndex((x) => x.id === submissionId);
    if (idx < 0) {
      return;
    }

    const updated: DashboardSubmission = {
      ...items[idx],
      status: 'reviewed'
    };

    const nextSubmissions = [...items.slice(0, idx), updated, ...items.slice(idx + 1)];

    const next: TeacherDashboardState = {
      ...state,
      submissions: nextSubmissions,
      stats: {
        ...state.stats,
        pendingCount: nextSubmissions.filter((x) => x.status === 'submitted').length,
        avgScore: averageDashboardScore(nextSubmissions)
      }
    };

    this.stateSubject.next(next);
  }
}
