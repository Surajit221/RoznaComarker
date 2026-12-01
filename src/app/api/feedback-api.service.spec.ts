import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { environment } from '../../environments/environment';
import { FeedbackApiService } from './feedback-api.service';

describe('FeedbackApiService teacher comments', () => {
  let service: FeedbackApiService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(FeedbackApiService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('requests a draft with only the submission identifier and no assessment data', async () => {
    const pending = service.generateTeacherCommentDraft('submission 1');
    const request = http.expectOne(`${environment.apiUrl}/feedback/submission%201/teacher-comments/ai-draft`);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({});
    request.flush({ success: true, data: { comment: 'Editable draft.' } });
    expect(await pending).toEqual({ comment: 'Editable draft.' });
  });

  // Changed on purpose: the revision the text is based on and a request id go with it, so a newer comment is never overwritten.
  it('PATCHes only the comment, its revision and the request id to the environment-based endpoint', async () => {
    const pending = service.updateTeacherComments('submission 1', 'Line one\nLine two', { revision: 3, requestId: 'r-1' });
    const request = http.expectOne(`${environment.apiUrl}/feedback/submission%201/teacher-comments`);
    expect(request.request.method).toBe('PATCH');
    expect(request.request.body).toEqual({ teacherComments: 'Line one\nLine two', revision: 3, requestId: 'r-1' });
    request.flush({ success: true, data: {
      submissionId: 'submission 1', teacherComments: 'Line one\nLine two',
      teacherCommentsUpdatedAt: '2026-07-26T00:00:00.000Z', teacherCommentsUpdatedBy: 'teacher-1'
    } });
    expect((await pending).teacherComments).toBe('Line one\nLine two');
  });

  it('does not introduce a hardcoded localhost endpoint', () => {
    expect(FeedbackApiService.prototype.updateTeacherComments.toString()).not.toContain('localhost');
  });

  it('marks a submission reviewed with an idempotent PATCH endpoint', async () => {
    const pending = service.markSubmissionReviewed('submission 1');
    const request = http.expectOne(`${environment.apiUrl}/feedback/submission%201/reviewed`);
    expect(request.request.method).toBe('PATCH');
    expect(request.request.body).toEqual({});
    request.flush({ success: true, data: {
      teacherReviewedAt: '2026-08-22T00:00:00.000Z', teacherReviewedBy: 'teacher-1'
    } });
    expect((await pending).teacherReviewedBy).toBe('teacher-1');
  });
});
