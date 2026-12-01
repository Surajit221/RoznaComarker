import { TestBed, discardPeriodicTasks, fakeAsync, flushMicrotasks, tick } from '@angular/core/testing';
import { HttpTestingController, type TestRequest } from '@angular/common/http/testing';

import { DetailMyClassesPages } from './detail-my-classes-pages';
import { GuestSubmissionFeature } from '../../../../services/guest-submission-feature.service';
import { AlertService } from '../../../../services/alert.service';
import type { BackendAssignment } from '../../../../api/assignment-api.service';
import type { ClassSubmissionActivity } from '../../../../api/class-api.service';
import { authenticatedUserProviders, httpTestingProviders, referenceFilesOffProviders, routedComponentProviders } from '../../../../../testing/standalone-test-providers';

// The class page's numbers (guests, each student's submissions and last activity) come from ONE request for the whole class, and the
// background refresh slows down after a 429. Real HTTP requests (mocked answers), made-up data.
describe('DetailMyClassesPages class activity', () => {
  /** The parts of the page these tests use, including its private ones. */
  interface Page {
    classId: string | null;
    students: { id: string; name: string; image: string; status: string; submitted: number; total: number; lastActivity: string; progress: null }[];
    assignments: { id: string; submitted: number; total: number; guestSubmitted?: number }[];
    errorModal: { open: boolean; title: string };
    loadAssignments(): Promise<void>;
    loadStudents(force?: boolean): Promise<void>;
    startPolling(): void;
    ngOnDestroy(): void;
  }
  type Part = 'summary' | 'students' | 'assignments' | 'activity' | 'other';
  let page: Page;
  let http: HttpTestingController;
  let visible: boolean;
  let showError: jasmine.Spy;

  const part = (url: string): Part => (/\/classes\/class-1\/summary$/.test(url) ? 'summary' : /\/classes\/class-1\/students$/.test(url) ? 'students'
    : /\/assignments\/class\/class-1$/.test(url) ? 'assignments' : /\/classes\/class-1\/submission-activity$/.test(url) ? 'activity' : 'other');
  const assignment = (id: string, resourceType = 'essay') => ({ _id: id, title: id, deadline: '2099-01-01', resourceType, submitted: 1, total: 2 }) as unknown as BackendAssignment;
  const student = (id: string) => ({ id, name: id, image: '', status: 'ACTIVE', submitted: 0, total: 0, lastActivity: 'joined', progress: null });
  const entry = (assignmentId: string, guestSubmissions: number, ...students: [string, string | null][]): ClassSubmissionActivity =>
    ({ assignmentId, guestSubmissions, students: students.map(([studentId, lastActivityAt]) => ({ studentId, lastActivityAt })) });

  /** What the server answers now; status 200 unless one is set. */
  let server: { assignments: BackendAssignment[]; activity: ClassSubmissionActivity[]; status: Partial<Record<Part, number>> };
  let sent: Part[];
  function answer(request: TestRequest): void {
    const kind = part(request.request.url);
    sent.push(kind);
    const status = server.status[kind] ?? 200;
    if (status !== 200) { request.flush({ success: false, message: 'Server message' }, { status, statusText: 'Error' }); return; }
    const data = { summary: { id: 'class-1', name: 'Class' }, assignments: server.assignments, activity: server.activity, other: [],
      students: page.students.map(item => ({ id: item.id, name: item.name, email: '', joinedAt: null })) }[kind];
    request.flush({ success: true, data });
  }
  /** Answers everything the page asks for, including what it asks for next. */
  const settle = () => { for (let round = 0; round < 8; round += 1) { flushMicrotasks(); http.match(() => true).forEach(answer); } flushMicrotasks(); };
  const load = () => { void page.loadAssignments(); settle(); };
  /** Lets minutes pass and returns in which of them the page asked for anything. */
  const minutes = (count: number): number[] => {
    const active: number[] = [];
    for (let minute = 1; minute <= count; minute += 1) { const before = sent.length; tick(60_000); settle(); if (sent.length > before) active.push(minute); }
    return active;
  };
  const stop = () => { page.ngOnDestroy(); discardPeriodicTasks(); };
  const numbers = (id: string) => { const found = page.students.find(item => item.id === id)!; return [found.submitted, found.total, found.lastActivity]; };
  const day = (value: string) => new Date(value).toLocaleDateString();

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [DetailMyClassesPages],
      providers: [{ provide: GuestSubmissionFeature, useValue: { enabled: () => false, state: () => 'disabled', load: () => Promise.resolve(false), settled: () => Promise.resolve('disabled') } },
        ...routedComponentProviders({ slug: 'class-1' }), ...httpTestingProviders, ...referenceFilesOffProviders, ...authenticatedUserProviders('teacher')]
    }).compileComponents();
    page = TestBed.createComponent(DetailMyClassesPages).componentInstance as unknown as Page;
    http = TestBed.inject(HttpTestingController);
    showError = spyOn(TestBed.inject(AlertService), 'showError');
    visible = true;
    spyOnProperty(document, 'visibilityState', 'get').and.callFake(() => (visible ? 'visible' : 'hidden'));
    page.classId = 'class-1';
    page.students = [student('s1'), student('s2')];
    server = { assignments: [], activity: [], status: {} };
    sent = [];
  });

  describe('the numbers', () => {
    it('guests per assignment; each student\'s assignments and latest activity, for listed assignments only', fakeAsync(() => {
      server.assignments = [assignment('essay'), assignment('speaking', 'speaking'), assignment('cards', 'flashcard'), assignment('sheet', 'worksheet')];
      server.activity = [
        entry('essay', 3, ['s1', '2026-01-05T09:00:00.000Z'], ['s2', null], ['removed-student', '2026-03-01T09:00:00.000Z']),
        entry('speaking', 1, ['s1', '2026-01-20T09:00:00.000Z']),
        entry('cards', 0, ['s1', '2026-01-10T09:00:00.000Z']),
        // Not on the page (its flashcard set is gone): neither its count nor its late date may be used.
        entry('not-listed', 9, ['s1', '2026-06-01T09:00:00.000Z'], ['s2', '2026-06-01T09:00:00.000Z'])
      ];
      load();
      expect(page.assignments.map(item => [item.id, item.guestSubmitted])).toEqual([['essay', 3], ['speaking', 1], ['cards', 0], ['sheet', undefined]]);
      expect(numbers('s1')).toEqual([3, 4, day('2026-01-20T09:00:00.000Z')]);
      expect(numbers('s2')).toEqual([1, 4, 'joined']);
      expect(page.students.length).toBe(2);
      expect(page.assignments[0]).toEqual(jasmine.objectContaining({ submitted: 1, total: 2 }));
    }));

    it('a later refresh replaces the numbers: new work appears and removed work goes', fakeAsync(() => {
      server.assignments = [assignment('essay'), assignment('second')];
      server.activity = [entry('essay', 2, ['s1', '2026-01-05T09:00:00.000Z']), entry('second', 0)];
      load();
      server.activity = [entry('essay', 1), entry('second', 4, ['s2', '2026-02-01T09:00:00.000Z'])];
      load();
      expect(page.assignments.map(item => item.guestSubmitted)).toEqual([1, 4]);
      expect([numbers('s1')[0], numbers('s2')[0]]).toEqual([0, 1]);
      expect(numbers('s2')[2]).toBe(day('2026-02-01T09:00:00.000Z'));
    }));

    it('a student who joins after the numbers were read gets them when the student list is loaded', fakeAsync(() => {
      server.assignments = [assignment('essay')];
      server.activity = [entry('essay', 0, ['s3', '2026-01-05T09:00:00.000Z'])];
      load();
      page.students = [...page.students, student('s3')];
      void page.loadStudents(true); settle();
      expect(numbers('s3').slice(0, 2)).toEqual([1, 1]);
    }));

    for (const status of [429, 500, 404]) {
      it(`a ${status} for the activity keeps the last numbers (never 0), shows no error, and the next answer is used`, fakeAsync(() => {
        server.assignments = [assignment('essay')];
        server.activity = [entry('essay', 3, ['s1', '2026-01-05T09:00:00.000Z'])];
        load();
        server.status = { activity: status };
        server.assignments = [assignment('new'), assignment('essay')];
        load();
        expect(page.assignments.map(item => [item.id, item.guestSubmitted])).toEqual([['new', undefined], ['essay', 3]]);
        expect(numbers('s1')).toEqual([1, 2, day('2026-01-05T09:00:00.000Z')]);
        expect([showError.calls.count(), page.errorModal.open]).toEqual([0, false]);
        server.status = {};
        server.activity = [entry('essay', 5), entry('new', 1)];
        load();
        expect(page.assignments.map(item => item.guestSubmitted)).toEqual([1, 5]);
        expect(numbers('s1')[0]).toBe(0);
      }));
    }

    it('the last numbers stay on screen while the new ones are loading', fakeAsync(() => {
      server.assignments = [assignment('essay')];
      server.activity = [entry('essay', 3, ['s1', '2026-01-05T09:00:00.000Z'])];
      load();
      void page.loadAssignments(); flushMicrotasks();
      http.match(request => part(request.url) === 'assignments').forEach(answer); flushMicrotasks();
      expect([page.assignments[0].guestSubmitted, numbers('s1')[0]]).toEqual([3, 1]);
      settle();
    }));

    it('when the first answer fails, the assignments still show, without a guest count', fakeAsync(() => {
      server.assignments = [assignment('essay')];
      server.status = { activity: 500 };
      load();
      expect(page.assignments.map(item => [item.id, item.submitted, item.guestSubmitted])).toEqual([['essay', 1, undefined]]);
      expect(numbers('s1')).toEqual([0, 1, 'joined']);
    }));
  });

  describe('the number of requests', () => {
    for (const count of [0, 38, 100]) {
      it(`${count} assignments: 4 requests a minute, 60 in 15 minutes`, fakeAsync(() => {
        server.assignments = Array.from({ length: count }, (_, i) => assignment(`a${i}`, ['essay', 'speaking', 'flashcard', 'worksheet'][i % 4]));
        page.startPolling();
        expect(minutes(15).length).toBe(15);
        expect(sent.length).toBe(60);
        for (const kind of ['summary', 'students', 'assignments', 'activity']) expect(sent.filter(item => item === kind).length).withContext(kind).toBe(15);
        stop();
      }));
    }

    it('a hidden tab sends nothing, and refreshes again when it is visible', fakeAsync(() => {
      page.startPolling();
      visible = false;
      expect(minutes(5)).toEqual([]);
      visible = true;
      expect(minutes(2)).toEqual([1, 2]);
      stop();
    }));
  });

  describe('after a 429', () => {
    for (const kind of ['summary', 'students', 'assignments', 'activity'] as const) {
      it(`for ${kind}: waits 2, 4, 8, then 15 minutes; one clean refresh brings back every minute`, fakeAsync(() => {
        server.status = { [kind]: 429 };
        page.startPolling();
        // Refreshes at 1, then 2, 4, 8, 15 and 15 minutes later.
        expect(minutes(46)).toEqual([1, 3, 7, 15, 30, 45]);
        server.status = {};
        expect(minutes(14)).toEqual([14]);
        expect(minutes(3)).toEqual([1, 2, 3]);
        server.status = { [kind]: 429 };
        expect(minutes(4)).toEqual([1, 3]);
        stop();
      }));
    }

    it('other errors do not slow the refresh down', fakeAsync(() => {
      server.status = { activity: 500, summary: 503 };
      page.startPolling();
      expect(minutes(5)).toEqual([1, 2, 3, 4, 5]);
      stop();
    }));

    it('the waiting time also passes while the tab is hidden', fakeAsync(() => {
      server.status = { activity: 429 };
      page.startPolling();
      expect(minutes(3)).toEqual([1, 3]);
      server.status = {};
      visible = false;
      expect(minutes(6)).toEqual([]);
      visible = true;
      expect(minutes(1)).toEqual([1]);
      stop();
    }));

    it('a background refresh keeps the page as it is and opens no popup', fakeAsync(() => {
      server.assignments = [assignment('essay')];
      server.activity = [entry('essay', 3, ['s1', '2026-01-05T09:00:00.000Z'])];
      load();
      server.status = { summary: 429, students: 429, assignments: 429 };
      page.startPolling();
      expect(minutes(1)).toEqual([1]);
      expect([showError.calls.count(), page.errorModal.open]).toEqual([0, false]);
      expect([page.assignments[0].guestSubmitted, numbers('s1')[0]]).toEqual([3, 1]);
      stop();
    }));

    it('other errors in a background refresh are still shown', fakeAsync(() => {
      server.status = { students: 500, assignments: 500 };
      page.startPolling();
      minutes(1);
      expect(showError).toHaveBeenCalledWith('Failed to load students', 'Server message');
      expect(page.errorModal.title).toBe('Failed to load assignments');
      stop();
    }));

    it('a 429 for something the teacher did is still shown, and does not slow the refresh', fakeAsync(() => {
      page.startPolling();
      server.status = { students: 429, assignments: 429 };
      void page.loadStudents(true); load();
      expect(showError).toHaveBeenCalledWith('Failed to load students', 'Server message');
      expect(page.errorModal.title).toBe('Failed to load assignments');
      server.status = {};
      expect(minutes(2)).toEqual([1, 2]);
      stop();
    }));
  });
});
