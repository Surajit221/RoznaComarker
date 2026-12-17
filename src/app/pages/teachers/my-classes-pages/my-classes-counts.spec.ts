import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';
import { ClassApiService, type BackendClass, type BackendClassSummary } from '../../../api/class-api.service';
import { AlertService } from '../../../services/alert.service';
import { DeviceService } from '../../../services/device.service';
import { routedHttpTestProviders } from '../../../testing/routed-http-test.providers';
import { referenceFilesOffProviders } from '../../../../testing/standalone-test-providers';
import { MyClassesPages } from './my-classes-pages';

// My Classes shows its cards as soon as the class list is there; each class's numbers follow on their own. A number that is not known
// yet (or could not be read) is shown as a dash, never as 0. Made-up classes only.
interface Pending { id: string; resolve(students: number): void; reject(): void }

describe('MyClassesPages: cards first, numbers after', () => {
  let fixture: ComponentFixture<MyClassesPages>;
  let api: jasmine.SpyObj<ClassApiService>;
  let alert: jasmine.SpyObj<AlertService>;
  let pending: Pending[];
  let desktop: boolean;

  const klass = (id: string, status: 'active' | 'archived' = 'active'): BackendClass => ({ _id: id, name: `Class ${id}`, description: '',
    teacher: 'teacher-1', joinCode: id, isActive: true, status, archivedAt: null, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' });
  const settle = async () => { await new Promise((done) => setTimeout(done)); fixture.detectChanges(); };
  const cards = () => [...(fixture.nativeElement as HTMLElement).querySelectorAll('app-my-classes-card')].map((card) => card.textContent!.replace(/\s+/g, ' ').trim());
  const card = (id: string) => cards().find((text) => text.includes(`Class ${id}`)) ?? '';
  const answer = (id: string, students: number) => { pending.filter((item) => item.id === id).at(-1)!.resolve(students); };

  beforeEach(async () => {
    pending = []; desktop = true;
    api = jasmine.createSpyObj<ClassApiService>('ClassApiService', ['getMyTeacherClasses', 'getClassSummary', 'invalidateTeacherClassesList', 'invalidateAllClassSummaries'],
      { classUpdated$: new Subject<BackendClass>().asObservable(), classDeleted$: new Subject<string>().asObservable() });
    api.getMyTeacherClasses.and.callFake(async (status = 'active') => (status === 'active' ? [klass('a'), klass('b'), klass('c')] : [klass('old', 'archived')]));
    api.getClassSummary.and.callFake((id: string) => new Promise<BackendClassSummary>((resolve, reject) => pending.push({ id,
      resolve: (students) => resolve({ id, name: '', description: '', joinCode: '', teacher: { id: '', name: '', email: '' }, studentsCount: students,
        assignmentsCount: students + 1, submissionsCount: students + 2, lastEdited: '' }),
      reject: () => reject(new Error('offline')) })));
    alert = jasmine.createSpyObj<AlertService>('AlertService', ['showError', 'showSuccess']);
    await TestBed.configureTestingModule({ imports: [MyClassesPages], providers: [...routedHttpTestProviders(), ...referenceFilesOffProviders,
      { provide: ClassApiService, useValue: api }, { provide: AlertService, useValue: alert },
      { provide: DeviceService, useValue: { isDesktop: () => desktop, isTablet: () => false, isMobile: () => !desktop } }] }).compileComponents();
    fixture = TestBed.createComponent(MyClassesPages);
    fixture.detectChanges();
    await settle();
  });

  it('shows every class before any number is known, in the list\'s order, with a dash and not 0', () => {
    expect(cards().length).toBe(3);
    expect(cards().map((text) => /Class (\w)/.exec(text)?.[1])).toEqual(['a', 'b', 'c']);
    for (const id of ['a', 'b', 'c']) {
      expect(card(id)).withContext(id).toContain('– Students');
      expect(card(id)).withContext(id).toContain('– Submissions');
    }
    expect(fixture.nativeElement.textContent).not.toContain('Loading your classes');
  });

  it('one slow class does not hold back the numbers of the others', async () => {
    answer('a', 4); answer('c', 6);
    await settle();
    expect(card('a')).toContain('4 Students');
    expect(card('a')).toContain('6 Submissions');
    expect(card('c')).toContain('6 Students');
    expect(card('b')).toContain('– Students');
    answer('b', 0);
    await settle();
    expect(card('b')).toContain('0 Students');   // a real 0 is shown as 0
  });

  it('one class whose numbers fail keeps its card and its dash; the others are complete and no error pops up', async () => {
    pending.find((item) => item.id === 'b')!.reject();
    answer('a', 4); answer('c', 6);
    await settle();
    expect(cards().length).toBe(3);
    expect(card('b')).toContain('– Students');
    expect(card('a')).toContain('4 Students');
    expect(card('c')).toContain('6 Students');
    expect(alert.showError).not.toHaveBeenCalled();
  });

  it('the phone list shows the same', async () => {
    desktop = false;
    fixture.detectChanges();
    expect(card('a')).toContain('– Students');
    expect(card('a')).toContain('– Assignments');
    answer('a', 4);
    await settle();
    expect(card('a')).toContain('5 Assignments');
  });

  it('Refresh keeps the known numbers until the new ones arrive, and an answer of the earlier load never overwrites them', async () => {
    answer('a', 4); answer('b', 5);
    await settle();
    const slow = pending.find((item) => item.id === 'c')!;
    void fixture.componentInstance.onRefresh();
    await settle();
    expect(card('a')).toContain('4 Students');
    answer('c', 9);
    await settle();
    slow.resolve(1);
    await settle();
    expect(card('c')).toContain('9 Students');
  });

  it('switching to Archived while numbers are still loading shows the archived classes only, and late numbers add nothing', async () => {
    void fixture.componentInstance.selectStatus('archived');
    await settle();
    expect(cards().length).toBe(1);
    expect(cards()[0]).toContain('Class old');
    answer('a', 4);
    await settle();
    expect(cards().length).toBe(1);
  });
});
