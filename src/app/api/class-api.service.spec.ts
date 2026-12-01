import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { environment } from '../../environments/environment';
import { CacheService } from '../services/cache.service';
import { ClassApiService, type BackendClass } from './class-api.service';

describe('ClassApiService class-list invalidation', () => {
  let service: ClassApiService;
  let http: HttpTestingController;
  let cache: CacheService;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(ClassApiService);
    http = TestBed.inject(HttpTestingController);
    cache = TestBed.inject(CacheService);
  });

  afterEach(() => http.verify());

  it('reads the submission activity of a whole class in one request, never from a cache', async () => {
    const activity = [{ assignmentId: 'a1', guestSubmissions: 2, students: [{ studentId: 's1', lastActivityAt: null }] }];
    for (const data of [activity, []]) {
      const promise = service.getSubmissionActivity('class/1');
      const request = http.expectOne(`${environment.apiUrl}/classes/class%2F1/submission-activity`);
      expect(request.request.method).toBe('GET');
      request.flush({ success: true, data });
      await expectAsync(promise).toBeResolvedTo(data);
    }
  });

  it('passes on an error of the submission activity, so the page can keep its last numbers', async () => {
    const promise = service.getSubmissionActivity('class-1');
    http.expectOne(`${environment.apiUrl}/classes/class-1/submission-activity`).flush({}, { status: 429, statusText: 'Too Many Requests' });
    await expectAsync(promise).toBeRejectedWith(jasmine.objectContaining({ status: 429 }));
  });

  it('invalidates active and archived status caches after create', async () => {
    cache.set('my-teacher-classes-active', [{ _id: 'old' }]);
    cache.set('my-teacher-classes-archived', [{ _id: 'archived' }]);
    const created = { _id: 'class-2', name: 'Biology', teacher: 'teacher-1', joinCode: 'NEW123',
      isActive: true, status: 'active', createdAt: '2026-09-01', updatedAt: '2026-09-01' } as BackendClass;
    const promise = service.createClass({ name: 'Biology', description: 'Biology class' });
    http.expectOne(`${environment.apiUrl}/classes`).flush({ success: true, data: created });
    await expectAsync(promise).toBeResolvedTo({ ...created, bannerUrl: '' });
    expect(cache.get('my-teacher-classes-active')).toBeNull();
    expect(cache.get('my-teacher-classes-archived')).toBeNull();
  });

  it('invalidates both lists and emits an idempotent class removal after delete', async()=>{
    cache.set('my-teacher-classes-active',[{_id:'class-1'}]);cache.set('my-teacher-classes-archived',[{_id:'class-1'}]);const removed:string[]=[];service.classDeleted$.subscribe(id=>removed.push(id));
    const promise=service.deleteClass('class-1');http.expectOne(`${environment.apiUrl}/classes/class-1`).flush({success:true,data:{_id:'class-1',isActive:false}});await promise;
    expect(removed).toEqual(['class-1']);expect(cache.get('my-teacher-classes-active')).toBeNull();expect(cache.get('my-teacher-classes-archived')).toBeNull();
  });
});
