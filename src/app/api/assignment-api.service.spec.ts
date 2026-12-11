import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { environment } from '../../environments/environment';
import { AssignmentApiService } from './assignment-api.service';

describe('AssignmentApiService stale evaluation workflow', () => {
  let service: AssignmentApiService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(AssignmentApiService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  for (const status of [401, 403, 429, 500]) {
    it(`propagates flashcard HTTP ${status}`, async () => {
      const result = service.getMyFlashcardSubmission('assignment-1');
      const rejected = expectAsync(result).toBeRejectedWith(jasmine.objectContaining({ status }));
      http.expectOne(`${environment.apiUrl}/assignments/assignment-1/my-submission`)
        .flush({ message: 'Failure' }, { status, statusText: 'Failure' });
      await rejected;
    });
  }

  it('returns null for a successful missing flashcard submission', async () => {
    const result = service.getMyFlashcardSubmission('assignment-1');
    http.expectOne(`${environment.apiUrl}/assignments/assignment-1/my-submission`)
      .flush({ success: true, data: null });
    expect(await result).toBeNull();
  });

  it('requests lightweight flashcard activity metadata when asked', async () => {
    const result = service.getFlashcardAssignmentSubmissions('assignment-1', true);
    const req = http.expectOne((request) =>
      request.url === `${environment.apiUrl}/assignments/assignment-1/submissions`
      && request.params.get('view') === 'activity');
    expect(req.request.method).toBe('GET');
    req.flush({ success: true, data: [{ _id: 'submission-1', userId: 'student-1' }] });
    expect((await result)[0].userId).toBe('student-1');
  });

  it('reads the stale count and starts the teacher bulk endpoint once', async () => {
    const summaryPromise = service.getStaleEvaluationSummary('assignment-1');
    const summaryRequest = http.expectOne(
      `${environment.apiUrl}/assignments/assignment-1/evaluations/stale-summary`
    );
    expect(summaryRequest.request.method).toBe('GET');
    summaryRequest.flush({ success: true, data: {
      assignmentId: 'assignment-1', eligibleCount: 2, skippedOverrideCount: 1,
      skippedProcessingCount: 0, skippedNotReadyCount: 0
    } });
    expect((await summaryPromise).eligibleCount).toBe(2);

    const startPromise = service.retryStaleEvaluations('assignment-1');
    const startRequest = http.expectOne(
      `${environment.apiUrl}/assignments/assignment-1/evaluations/retry-stale`
    );
    expect(startRequest.request.method).toBe('POST');
    expect(startRequest.request.body).toEqual({});
    startRequest.flush({ success: true, data: {
      assignmentId: 'assignment-1', eligibleCount: 2, startedCount: 2,
      skippedOverrideCount: 1, skippedProcessingCount: 0, skippedNotReadyCount: 0,
      submissionIds: ['submission-1', 'submission-2']
    } });
    expect((await startPromise).startedCount).toBe(2);
  });

  it('sends confirmFull only when the teacher confirmed full re-analyses', async () => {
    const promise = service.retryStaleEvaluations('assignment-1', { confirmFull: true });
    const req = http.expectOne(`${environment.apiUrl}/assignments/assignment-1/evaluations/retry-stale`);
    expect(req.request.body).toEqual({ confirmFull: true });
    req.flush({ success: true, data: { assignmentId: 'assignment-1', eligibleCount: 1, startedCount: 1, fullQueuedCount: 1,
      skippedOverrideCount: 0, skippedProcessingCount: 0, skippedNotReadyCount: 0, submissionIds: ['submission-1'] } });
    expect((await promise).fullQueuedCount).toBe(1);
  });

  it('posts only reviewed duplicate overrides once', async () => {
    const payload = { targetClassId: 'class-2', title: 'Essay - Copy', deadline: '2027-01-02T23:59:59.999Z' };
    const promise = service.duplicateAssignment('assignment/one', payload);
    const req = http.expectOne(`${environment.apiUrl}/assignments/assignment%2Fone/duplicate`);
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual(payload);
    req.flush({ success: true, data: { _id: 'duplicate-1', ...payload } });
    expect((await promise)._id).toBe('duplicate-1');
    expect(http.match(`${environment.apiUrl}/assignments/assignment%2Fone/duplicate`).length).toBe(0);
  });
});
