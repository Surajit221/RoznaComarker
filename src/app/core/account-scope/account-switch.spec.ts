import { TestBed } from '@angular/core/testing';
import { Observable } from 'rxjs';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Auth } from '@angular/fire/auth';
import { AuthService } from '../../auth/auth.service';
import { ClassApiService } from '../../api/class-api.service';
import { MembershipApiService } from '../../api/membership-api.service';
import { CreditsApiService } from '../../api/credits-api.service';
import { SubscriptionApiService } from '../../api/subscription-api.service';
import { InstitutionApiService } from '../../api/institution-api.service';
import { TeacherActivityApiService } from '../../api/teacher-activity-api.service';
import { RubricApiService } from '../../api/rubric-api.service';
import { AccountStateService } from '../../services/account-state.service';
import { TeacherDashboardDataService } from '../../services/teacher-dashboard-data.service';
import { TeacherDashboardStateService } from '../../services/teacher-dashboard-state.service';
import { StudentDashboardDataService } from '../../services/student-dashboard-data.service';
import { StudentDashboardStateService } from '../../services/student-dashboard-state.service';
import { TeacherActivityStateService } from '../../services/teacher-activity-state.service';
import { WeeklyTeacherSummaryStateService } from '../../services/weekly-teacher-summary-state.service';
import { RubricLibraryStateService } from '../../services/rubric-library-state.service';
import { NotificationRealtimeService } from '../../services/notification-realtime.service';
import { environment } from '../../../environments/environment';

// Client report: a new teacher account, signed in in the same tab shortly after another account, saw that account's classes and credits.
// Signing out and in does not reload the app, so nothing the previous account loaded may reach the next one: not from a cache, not from
// a root service, not from a request that answers late, and not when another tab switches the account. Made-up accounts only.
const tokenFor = (account: string, role = 'teacher') =>
  'e30.' + btoa(JSON.stringify({ sub: account, id: account, role, exp: Math.floor(Date.now() / 1000) + 3600 + Math.floor(Math.random() * 600) })) + '.sig';
/** Another tab (or anything outside this tab's AuthService) changed the stored token; no storage event is delivered here. */
const otherTabSignsIn = (account: string, role = 'teacher') => localStorage.setItem('backend_jwt', tokenFor(account, role));
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>((done) => resolve = done); return { promise, resolve }; }
/** The latest value a state stream emitted. */
function watch<T>(source: Observable<T>) { const seen: { value?: T } = {}; source.subscribe((value) => seen.value = value); return seen; }
interface FakeStream { url: string; closed: boolean; close(): void; addEventListener(): void }

const API = environment.apiUrl;
const MINE = `${API}/classes/mine?status=active`;
const A_CLASS = { _id: 'class-of-a', name: 'Class of A' };

describe('Account switch: nothing from the previous account reaches the next one', () => {
  let http: HttpTestingController;
  let auth: AuthService;
  let firebase: { signOut: jasmine.Spy; authStateReady: jasmine.Spy; currentUser: { uid: string; emailVerified: boolean; reload: jasmine.Spy; getIdToken: jasmine.Spy } | null };
  let teacherDashboard: jasmine.Spy;
  let studentDashboard: jasmine.Spy;
  let wallet: jasmine.Spy;
  let summary: jasmine.Spy;
  let weekly: jasmine.Spy;
  let rubrics: jasmine.Spy;
  let subscription: jasmine.Spy;
  let institution: jasmine.Spy;

  beforeEach(() => {
    localStorage.removeItem('backend_jwt'); localStorage.removeItem('post_login_redirect');
    firebase = { signOut: jasmine.createSpy('signOut').and.resolveTo(), authStateReady: jasmine.createSpy().and.resolveTo(), currentUser: null };
    teacherDashboard = jasmine.createSpy('teacher fetchDashboardData');
    studentDashboard = jasmine.createSpy('student fetchDashboardData');
    wallet = jasmine.createSpy('getWallet');
    summary = jasmine.createSpy('getSummary');
    weekly = jasmine.createSpy('getWeeklySummary');
    rubrics = jasmine.createSpy('listSavedRubrics');
    subscription = jasmine.createSpy('getMySubscription').and.resolveTo(null);
    institution = jasmine.createSpy('getMine').and.resolveTo(null);
    TestBed.configureTestingModule({ providers: [
      provideHttpClient(), provideHttpClientTesting(),
      { provide: Auth, useValue: firebase },
      { provide: TeacherDashboardDataService, useValue: { fetchDashboardData: teacherDashboard } },
      { provide: StudentDashboardDataService, useValue: { fetchDashboardData: studentDashboard, clearFeedbackCache: () => undefined } },
      { provide: CreditsApiService, useValue: { getWallet: wallet } },
      { provide: SubscriptionApiService, useValue: { getMySubscription: subscription } },
      { provide: InstitutionApiService, useValue: { getMine: institution } },
      { provide: TeacherActivityApiService, useValue: { getSummary: summary, getWeeklySummary: weekly, acknowledge: jasmine.createSpy().and.resolveTo() } },
      { provide: RubricApiService, useValue: { listSavedRubrics: rubrics } },
    ] });
    http = TestBed.inject(HttpTestingController);
    auth = TestBed.inject(AuthService);
  });
  afterEach(() => { http.verify(); localStorage.removeItem('backend_jwt'); localStorage.removeItem('post_login_redirect'); });

  /** Signs in through this tab's AuthService: a new session stored by the role choice (PATCH /users/me/role answers with the token). */
  async function signIn(account: string, role: 'teacher' | 'student' = 'teacher') {
    const done = auth.setMyRole(role);
    http.expectOne(`${API}/users/me/role`).flush({ success: true, token: tokenFor(account, role), user: { id: account, role } });
    await done;
  }
  /** The end of an email sign-up: the address is verified and the backend answers with the new account's token. */
  async function completeSignUpFor(account: string, role = 'teacher') {
    firebase.currentUser = { uid: `fb-${account}`, emailVerified: true, reload: jasmine.createSpy().and.resolveTo(), getIdToken: jasmine.createSpy().and.resolveTo('firebase-id-token') };
    const done = auth.completeEmailVerification();
    await tick(); await tick();
    http.expectOne(`${API}/auth/login`).flush({ success: true, token: tokenFor(account, role), user: { id: account, role } });
    await done;
  }
  async function loadClassesFor(account: string) {
    await signIn(account);
    const classes = TestBed.inject(ClassApiService);
    const list = classes.getMyTeacherClasses();
    http.expectOne(MINE).flush({ success: true, data: [A_CLASS] });
    return list;
  }

  describe('class lists (My Classes and the dashboard read the same cache)', () => {
    it('sign-out empties the cache: even the same account signing in again asks the server', async () => {
      await loadClassesFor('A');
      await auth.logout();
      await signIn('A');
      const again = TestBed.inject(ClassApiService).getMyTeacherClasses();
      http.expectOne(MINE).flush({ success: true, data: [A_CLASS] });
      expect(await again).toEqual([jasmine.objectContaining(A_CLASS)]);
    });

    it("another account's token without a sign-out (another tab): the previous account's list is never served", async () => {
      await loadClassesFor('A');
      otherTabSignsIn('B');
      const forB = TestBed.inject(ClassApiService).getMyTeacherClasses();
      http.expectOne(MINE).flush({ success: true, data: [] });
      expect(await forB).toEqual([]);
    });

    it('without a token no cached user data is served', async () => {
      await loadClassesFor('A');
      localStorage.removeItem('backend_jwt');
      const anonymous = TestBed.inject(ClassApiService).getMyTeacherClasses();
      http.expectOne(MINE).flush({ success: false, data: [] });
      expect(await anonymous).toEqual([]);
    });

    it('without a token nothing is kept: two requests both go to the server', async () => {
      const classes = TestBed.inject(ClassApiService);
      const first = classes.getMyTeacherClasses(); http.expectOne(MINE).flush({ success: true, data: [A_CLASS] }); await first;
      const second = classes.getMyTeacherClasses(); http.expectOne(MINE).flush({ success: true, data: [] });
      expect(await second).toEqual([]);
    });

    it('a list request started by A that answers after B signed in is never served to B', async () => {
      await signIn('A');
      const classes = TestBed.inject(ClassApiService);
      const late = classes.getMyTeacherClasses();
      const pending = http.expectOne(MINE);
      await auth.logout();
      await signIn('B');
      pending.flush({ success: true, data: [A_CLASS] });
      await late;
      const forB = classes.getMyTeacherClasses();
      http.expectOne(MINE).flush({ success: true, data: [] });
      expect(await forB).toEqual([]);
    });

    it('a token refresh for the same account keeps the cache (no extra request)', async () => {
      await loadClassesFor('A');
      await signIn('A');
      const cached = await TestBed.inject(ClassApiService).getMyTeacherClasses();
      http.expectNone(MINE);
      expect(cached).toEqual([jasmine.objectContaining(A_CLASS)]);
    });

    it("class counts and the roster of A's class are asked again for B", async () => {
      await signIn('A');
      const classes = TestBed.inject(ClassApiService);
      const s = classes.getClassSummary('class-of-a'); http.expectOne(`${API}/classes/class-of-a/summary`).flush({ success: true, data: { studentsCount: 36 } }); await s;
      const r = classes.getClassStudents('class-of-a'); http.expectOne(`${API}/classes/class-of-a/students`).flush({ success: true, data: [{ id: 'st1', name: 'Student of A' }] }); await r;
      otherTabSignsIn('B');
      const s2 = classes.getClassSummary('class-of-a'); http.expectOne(`${API}/classes/class-of-a/summary`).flush({ success: false }, { status: 403, statusText: 'Forbidden' });
      await expectAsync(s2).toBeRejected();
      const r2 = classes.getClassStudents('class-of-a'); http.expectOne(`${API}/classes/class-of-a/students`).flush({ success: false }, { status: 404, statusText: 'Not Found' });
      await expectAsync(r2).toBeRejected();
    });

    it("a student's class list is asked again for the next student", async () => {
      await signIn('SA', 'student');
      const memberships = TestBed.inject(MembershipApiService);
      const first = memberships.getMyMemberships(); http.expectOne(`${API}/memberships/mine`).flush({ success: true, data: [{ class: A_CLASS }] }); await first;
      await auth.logout();
      await signIn('SB', 'student');
      const next = memberships.getMyMemberships(); http.expectOne(`${API}/memberships/mine`).flush({ success: true, data: [] });
      expect(await next).toEqual([]);
    });

    it("a student's class list request that answers after the next student signed in is never served to them", async () => {
      await signIn('SA', 'student');
      const memberships = TestBed.inject(MembershipApiService);
      const late = memberships.getMyMemberships();
      const pending = http.expectOne(`${API}/memberships/mine`);
      await auth.logout();
      await signIn('SB', 'student');
      pending.flush({ success: true, data: [{ class: A_CLASS }] });
      await late;
      const forB = memberships.getMyMemberships();
      http.expectOne(`${API}/memberships/mine`).flush({ success: true, data: [] });
      expect(await forB).toEqual([]);
    });
  });

  describe('header: credits, plan and institution', () => {
    it("a new account's session (role choice) drops A's credits and asks again", async () => {
      await signIn('A');
      const state = TestBed.inject(AccountStateService);
      wallet.and.resolveTo({ availableCredits: 87 }); await state.refreshCredits();
      await signIn('B');
      expect(state.wallet()).toBeNull();
      wallet.and.resolveTo({ availableCredits: 100 });
      await state.refreshCreditsIfStale();
      expect(wallet).toHaveBeenCalledTimes(2);
      expect(state.wallet()?.availableCredits).toBe(100);
    });

    it("the end of an email sign-up drops the previous account's header state", async () => {
      await signIn('A');
      const state = TestBed.inject(AccountStateService);
      wallet.and.resolveTo({ availableCredits: 87 }); await state.refreshCredits();
      localStorage.removeItem('backend_jwt'); // A's session expired; the sign-up page is reachable
      await completeSignUpFor('B');
      expect(state.wallet()).toBeNull();
    });

    it("A's wallet answer that arrives after B signed in is dropped", async () => {
      await signIn('A');
      const state = TestBed.inject(AccountStateService);
      const late = deferred<unknown>(); wallet.and.returnValue(late.promise);
      const pending = state.refreshCredits();
      await auth.logout();
      await signIn('B');
      late.resolve({ availableCredits: 87 });
      await pending;
      expect(state.wallet()).toBeNull();
    });

    it("A's plan and institution answers that arrive after B signed in are dropped", async () => {
      await signIn('A');
      const state = TestBed.inject(AccountStateService);
      const latePlan = deferred<unknown>(); subscription.and.returnValue(latePlan.promise);
      const lateInstitution = deferred<unknown>(); institution.and.returnValue(lateInstitution.promise);
      const pending = [state.refreshSubscription(), state.refreshInstitution()];
      await auth.logout();
      await signIn('B');
      latePlan.resolve({ plan: { code: 'plan-of-a' } });
      lateInstitution.resolve({ institution: { name: 'Institution of A' } });
      await Promise.all(pending);
      expect(state.subscription()).toBeNull();
      expect(state.institution()).toBeNull();
    });

    it('a token refresh for the same account keeps the header state', async () => {
      await signIn('A');
      const state = TestBed.inject(AccountStateService);
      wallet.and.resolveTo({ availableCredits: 87 }); await state.refreshCredits();
      await signIn('A');
      expect(state.wallet()?.availableCredits).toBe(87);
    });
  });

  describe('dashboards and other root state', () => {
    it("a teacher dashboard load started by A is dropped, and B's load does not wait for it", async () => {
      await signIn('A');
      const state = TestBed.inject(TeacherDashboardStateService);
      const latest = watch(state.state$);
      const late = deferred<unknown>(); teacherDashboard.and.returnValue(late.promise);
      const forA = state.refresh();
      await auth.logout();
      await signIn('B');
      teacherDashboard.and.resolveTo({ submissions: [], stats: null, classCards: [], needsAttention: [] });
      const forB = state.refresh();
      expect(teacherDashboard).toHaveBeenCalledTimes(2);
      late.resolve({ submissions: [], stats: null, classCards: [{ id: 'class-of-a', title: 'Class of A' }], needsAttention: [] });
      await Promise.all([forA, forB]);
      expect(latest.value?.classCards).toEqual([]);
    });

    it("the student dashboard reloads for the next student and drops A's late 60-second refresh", async () => {
      await signIn('SA', 'student');
      const state = TestBed.inject(StudentDashboardStateService);
      const latest = watch(state.state$);
      const ofA = { me: null, memberships: [{ class: A_CLASS }], assignments: [], submissions: [], feedbackBySubmissionId: {} };
      studentDashboard.and.resolveTo(ofA); await state.ensureLoaded();
      const late = deferred<unknown>(); studentDashboard.and.returnValue(late.promise);
      const polling = state.refresh(); // the 60-second refresh, started while SA is signed in
      await auth.logout();
      await completeSignUpFor('SB', 'student');
      studentDashboard.and.resolveTo({ me: null, memberships: [], assignments: [], submissions: [], feedbackBySubmissionId: {} });
      await state.ensureLoaded();
      late.resolve(ofA); await polling;
      expect(studentDashboard).toHaveBeenCalledTimes(3);
      expect(latest.value?.memberships).toEqual([]);
    });

    it('activity, weekly summary and saved rubrics are emptied on sign-out', async () => {
      await signIn('A');
      const activity = TestBed.inject(TeacherActivityStateService);
      const week = TestBed.inject(WeeklyTeacherSummaryStateService);
      const library = TestBed.inject(RubricLibraryStateService);
      summary.and.resolveTo({ ackToken: 'ack-of-a', sinceLastVisit: { newSubmissions: 4, revisedDrafts: 0, adaptiveCompletions: 0 }, current: { waitingForReview: 4 } });
      weekly.and.resolveTo({ submissions: 43 });
      rubrics.and.resolveTo([{ _id: 'rubric-of-a', name: 'Rubric of A' }]);
      await Promise.all([activity.refresh(), week.refresh(), library.load()]);
      const activityNow = watch(activity.state$);
      const weekNow = watch(week.state$);
      await auth.logout();
      expect(activityNow.value?.data).toBeNull();
      expect(weekNow.value?.data).toBeNull();
      expect(library.rubrics()).toEqual([]);
    });
  });

  describe('late answers of the teacher activity, weekly summary and saved rubrics', () => {
    it("A's answers that arrive after B signed in are dropped", async () => {
      await signIn('A');
      const activity = TestBed.inject(TeacherActivityStateService);
      const week = TestBed.inject(WeeklyTeacherSummaryStateService);
      const library = TestBed.inject(RubricLibraryStateService);
      const lateSummary = deferred<unknown>(); summary.and.returnValue(lateSummary.promise);
      const lateWeek = deferred<unknown>(); weekly.and.returnValue(lateWeek.promise);
      const lateRubrics = deferred<unknown>(); rubrics.and.returnValue(lateRubrics.promise);
      const pending = [activity.refresh(), week.refresh(), library.load()];
      await auth.logout();
      await signIn('B');
      lateSummary.resolve({ ackToken: 'ack-of-a', sinceLastVisit: { newSubmissions: 4, revisedDrafts: 0, adaptiveCompletions: 0 }, current: { waitingForReview: 4 } });
      lateWeek.resolve({ submissions: 43 });
      lateRubrics.resolve([{ _id: 'rubric-of-a', name: 'Rubric of A' }]);
      await Promise.all(pending);
      expect(watch(activity.state$).value?.data).toBeNull();
      expect(watch(week.state$).value?.data).toBeNull();
      expect(library.rubrics()).toEqual([]);
    });
  });

  describe("a student's essay feedback (kept per submission on the student dashboard)", () => {
    const feedbackOfA = { overallScore: 91 };
    function realDataService(feedback: jasmine.Spy) {
      return TestBed.runInInjectionContext(() => new StudentDashboardDataService(
        { getMeProfile: async () => null } as never,
        { getMyMemberships: async () => [] } as never,
        { getMyAssignments: async () => [] } as never,
        { getMySubmissions: async () => [{ _id: 'shared-id', status: 'submitted' }] } as never,
        { getSubmissionFeedback: feedback } as never));
    }

    it('is emptied when the account changes: the next account asks again', async () => {
      const feedback = jasmine.createSpy('getSubmissionFeedback').and.resolveTo(feedbackOfA);
      const data = realDataService(feedback);
      await signIn('SA', 'student');
      await data.fetchDashboardData();
      await auth.logout();
      await signIn('SB', 'student');
      feedback.and.resolveTo(null);
      const forB = await data.fetchDashboardData();
      expect(feedback).toHaveBeenCalledTimes(2);
      expect(forB.feedbackBySubmissionId['shared-id']).toBeNull();
    });

    it("an answer for A that arrives after B signed in is not kept for B", async () => {
      const late = deferred<unknown>();
      const feedback = jasmine.createSpy('getSubmissionFeedback').and.returnValue(late.promise);
      const data = realDataService(feedback);
      await signIn('SA', 'student');
      const forA = data.fetchDashboardData();
      await tick();
      await auth.logout();
      await signIn('SB', 'student');
      late.resolve(feedbackOfA); await forA;
      feedback.and.resolveTo(null);
      const forB = await data.fetchDashboardData();
      expect(feedback).toHaveBeenCalledTimes(2);
      expect(forB.feedbackBySubmissionId['shared-id']).toBeNull();
    });
  });

  describe('live notifications', () => {
    let streams: FakeStream[];
    const host = globalThis as unknown as { EventSource: unknown };
    let original: unknown;
    beforeEach(() => {
      streams = [];
      original = host.EventSource;
      host.EventSource = class implements FakeStream {
        closed = false;
        constructor(readonly url: string) { streams.push(this); }
        addEventListener(): void { /* the service listens; this fake never emits */ }
        close() { this.closed = true; }
      };
    });
    afterEach(() => { TestBed.inject(NotificationRealtimeService).disconnect(); host.EventSource = original; });

    it("sign-out closes the live connection, so B never receives A's notifications", async () => {
      await signIn('A');
      spyOn(globalThis, 'fetch').and.callFake(async () => ({ ok: true, json: async () => ({ sseToken: 'sse-of-a' }) }) as Response);
      const realtime = TestBed.inject(NotificationRealtimeService);
      realtime.connect(); await tick(); await tick();
      expect(streams.length).toBe(1);
      await auth.logout();
      expect(streams[0].closed).toBeTrue();
    });

    it("a stream token A asked for that arrives after B connected is not used; B gets its own", async () => {
      await signIn('A');
      const forA = deferred<Response>(); const forB = deferred<Response>();
      const fetchSpy = spyOn(globalThis, 'fetch').and.returnValues(forA.promise, forB.promise);
      const realtime = TestBed.inject(NotificationRealtimeService);
      realtime.connect();
      await auth.logout();
      await signIn('B');
      realtime.connect();
      forA.resolve({ ok: true, json: async () => ({ sseToken: 'sse-of-a' }) } as Response); // A's token arrives first
      await tick(); await tick(); await tick();
      expect(streams.some((s) => s.url.includes('sse-of-a'))).toBeFalse();
      forB.resolve({ ok: true, json: async () => ({ sseToken: 'sse-of-b' }) } as Response);
      await tick(); await tick(); await tick();
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(streams.some((s) => s.url.includes('sse-of-b'))).toBeTrue();
    });
  });

  describe('another tab', () => {
    it("another tab signing in as B resets this tab's state", async () => {
      await signIn('A');
      const dashboard = TestBed.inject(TeacherDashboardStateService);
      const state = TestBed.inject(AccountStateService);
      const latest = watch(dashboard.state$);
      teacherDashboard.and.resolveTo({ submissions: [], stats: null, classCards: [{ id: 'class-of-a', title: 'Class of A' }], needsAttention: [] });
      wallet.and.resolveTo({ availableCredits: 87 });
      await Promise.all([dashboard.refresh(), state.refreshCredits()]);
      const tokenB = tokenFor('B');
      localStorage.setItem('backend_jwt', tokenB);
      window.dispatchEvent(new StorageEvent('storage', { key: 'backend_jwt', newValue: tokenB }));
      expect(latest.value?.classCards).toEqual([]);
      expect(state.wallet()).toBeNull();
    });
  });

  it("a session that ends without a sign-out (the QR page finds no signed-in person) drops the previous account's state", async () => {
    await signIn('A');
    const state = TestBed.inject(AccountStateService);
    wallet.and.resolveTo({ availableCredits: 87 }); await state.refreshCredits();
    firebase.currentUser = null;
    expect((await auth.ensureQrBackendSession()).state).toBe('anonymous');
    expect(state.wallet()).toBeNull();
  });

  it('sign-out forgets where the previous account was going (post_login_redirect)', async () => {
    await signIn('A');
    localStorage.setItem('post_login_redirect', '/teacher/my-classes/detail/class-of-a');
    await auth.logout();
    expect(localStorage.getItem('post_login_redirect')).toBeNull();
  });
});
