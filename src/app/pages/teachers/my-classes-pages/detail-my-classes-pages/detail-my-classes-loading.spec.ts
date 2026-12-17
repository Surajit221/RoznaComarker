import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpTestingController, type TestRequest } from '@angular/common/http/testing';
import { Router } from '@angular/router';
import { DetailMyClassesPages } from './detail-my-classes-pages';
import { AuthService } from '../../../../auth/auth.service';
import { AlertService } from '../../../../services/alert.service';
import { NotificationRealtimeService } from '../../../../services/notification-realtime.service';
import { GuestSubmissionFeature } from '../../../../services/guest-submission-feature.service';
import { authenticatedUserProviders, httpTestingProviders, referenceFilesOffProviders, routedComponentProviders } from '../../../../../testing/standalone-test-providers';

// Opening a class: its summary, students and assignments are asked for together, not one after the other, and the profile is not read
// again only to learn the role (TeacherGuard has checked it, and the server refuses a token with an old role). Made-up data only.
describe('DetailMyClassesPages loading', () => {
  let fixture: ComponentFixture<DetailMyClassesPages>;
  let http: HttpTestingController;
  let profile: jasmine.Spy;
  let showError: jasmine.Spy;
  let navigate: jasmine.Spy;
  let connect: jasmine.Spy;

  const settle = async () => { for (let i = 0; i < 4; i += 1) await new Promise((done) => setTimeout(done)); };
  const part = (url: string) => /\/class-1\/summary$/.test(url) ? 'summary' : /\/class-1\/students$/.test(url) ? 'students'
    : /\/assignments\/class\/class-1$/.test(url) ? 'assignments' : /\/class-1\/submission-activity$/.test(url) ? 'activity' : 'other';
  let open: TestRequest[];
  const take = (kind: string): TestRequest | undefined => {
    open = [...open, ...http.match(() => true)];
    const index = open.findIndex((request) => part(request.request.url) === kind);
    return index < 0 ? undefined : open.splice(index, 1)[0];
  };
  const waiting = () => { open = [...open, ...http.match(() => true)]; return open.map((request) => part(request.request.url) as string).filter((kind) => kind !== 'other').sort(); };
  const ok = (kind: string, data: object | null) => take(kind)!.flush({ success: true, data });
  const notFound = (kind: string) => take(kind)!.flush({ success: false, message: 'Class not found' }, { status: 404, statusText: 'Not Found' });
  const STUDENTS = [{ id: 's1', name: 'Student One', email: '', joinedAt: '2026-01-01T00:00:00.000Z' }];
  const ASSIGNMENTS = [{ _id: 'a1', title: 'Essay one', deadline: '2099-01-01', resourceType: 'essay', submitted: 1, total: 1 }];
  const ACTIVITY = [{ assignmentId: 'a1', guestSubmissions: 2, students: [{ studentId: 's1', lastActivityAt: '2026-01-05T09:00:00.000Z' }] }];

  beforeEach(async () => {
    open = [];
    await TestBed.configureTestingModule({ imports: [DetailMyClassesPages], providers: [
      { provide: GuestSubmissionFeature, useValue: { enabled: () => false, state: () => 'disabled', load: () => Promise.resolve(false), settled: () => Promise.resolve('disabled') } },
      ...routedComponentProviders({ slug: 'class-1' }), ...httpTestingProviders, ...referenceFilesOffProviders, ...authenticatedUserProviders('teacher')] }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    profile = spyOn(TestBed.inject(AuthService), 'getMeProfile').and.callThrough();
    showError = spyOn(TestBed.inject(AlertService), 'showError');
    navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    connect = spyOn(TestBed.inject(NotificationRealtimeService), 'connect');
    fixture = TestBed.createComponent(DetailMyClassesPages);
    void fixture.componentInstance.ngOnInit();
    await settle();
  });
  afterEach(() => fixture.componentInstance.ngOnDestroy());

  it('asks for summary, students and assignments together, and not for the profile', () => {
    expect(waiting()).toEqual(['assignments', 'students', 'summary']);
    expect(profile).not.toHaveBeenCalled();
  });

  it('a slow summary holds nothing back', async () => {
    ok('students', STUDENTS); ok('assignments', ASSIGNMENTS);
    await settle();
    ok('activity', ACTIVITY);
    await settle();
    expect(fixture.componentInstance.students.length).toBe(1);
    expect(fixture.componentInstance.assignments.map((item) => [item.title, item.guestSubmitted])).toEqual([['Essay one', 2]]);
    expect(connect).not.toHaveBeenCalled();
    ok('summary', { id: 'class-1', name: 'Class one' });
    await settle();
    expect(fixture.componentInstance.classTitle).toBe('Class one');
    expect(connect).toHaveBeenCalledTimes(1);
  });

  for (const order of [['students', 'assignments'], ['assignments', 'students']]) {
    it(`each student's numbers are right when ${order[0]} answers first`, async () => {
      for (const kind of order) {
        ok(kind, kind === 'students' ? STUDENTS : ASSIGNMENTS);
        await settle();
        const activity = take('activity');
        if (activity) { activity.flush({ success: true, data: ACTIVITY }); await settle(); }
      }
      const student = fixture.componentInstance.students[0];
      expect([student.submitted, student.total, student.lastActivity]).toEqual([1, 1, new Date('2026-01-05T09:00:00.000Z').toLocaleDateString()]);
    });
  }

  it('one failed part leaves the others on the page', async () => {
    take('students')!.flush({ success: false, message: 'Server message' }, { status: 500, statusText: 'Error' });
    ok('summary', { id: 'class-1', name: 'Class one' }); ok('assignments', ASSIGNMENTS);
    await settle();
    expect(fixture.componentInstance.classTitle).toBe('Class one');
    expect(fixture.componentInstance.assignments.length).toBe(1);
    expect(showError.calls.allArgs()).toEqual([['Failed to load students', 'Server message']]);
  });

  it('a class that no longer exists is said once, with one way back to My Classes', async () => {
    for (const kind of ['summary', 'students', 'assignments']) if (waiting().includes(kind)) { notFound(kind); await settle(); }
    for (const kind of ['students', 'assignments']) if (waiting().includes(kind)) { notFound(kind); await settle(); }
    expect(showError.calls.allArgs()).toEqual([['Class not found', 'Your class data was reset. Please navigate to My Classes.']]);
    expect(navigate.calls.allArgs()).toEqual([[['/teacher/my-classes']]]);
  });

  it('a page that was left while loading starts nothing afterwards', async () => {
    fixture.componentInstance.ngOnDestroy();
    ok('summary', { id: 'class-1', name: 'Class one' }); ok('students', STUDENTS); ok('assignments', ASSIGNMENTS);
    await settle();
    take('activity')?.flush({ success: true, data: ACTIVITY });
    await settle();
    expect(connect).not.toHaveBeenCalled();
  });
});
