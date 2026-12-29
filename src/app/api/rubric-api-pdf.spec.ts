import { HttpErrorResponse } from '@angular/common/http';
import { HttpTestingController } from '@angular/common/http/testing';
import { fakeAsync, TestBed, tick } from '@angular/core/testing';

import { httpTestingProviders } from '../../testing/standalone-test-providers';
import { RubricApiService } from './rubric-api.service';

// The rubric editor's Import file: what a teacher is told when a PDF cannot be imported. Word and Excel errors pass through unchanged.
describe('RubricApiService Import file', () => {
  const UNAVAILABLE = 'Rubric import is unavailable right now. Please try again in a few minutes.';
  let api: RubricApiService, http: HttpTestingController;
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [...httpTestingProviders] });
    api = TestBed.inject(RubricApiService); http = TestBed.inject(HttpTestingController);
    spyOn(console, 'error');
  });
  afterEach(() => http.verify());
  const send = (name: string) => api.parseRubricTemplate(new File(['x'], name)).then(() => null, (error: HttpErrorResponse) => error);
  const request = () => http.expectOne(req => req.url.endsWith('/rubrics/parse-template'));

  for (const [name, status, body, message] of [
    ['the reason from the server', 422, { success: false, message: 'This PDF looks like a scan.' }, 'This PDF looks like a scan.'],
    ['a proxy that refuses a large file', 413, '<html>', 'Each file must be 10 MB or smaller.'],
    ['a proxy time-out', 504, '<html>', UNAVAILABLE], ['no connection', 0, null, UNAVAILABLE]
  ] as const) {
    it(`PDF: ${name}`, async () => {
      const result = send('rubric.pdf'), sent = request();
      if (status) sent.flush(body, { status, statusText: 'Error' }); else sent.error(new ProgressEvent('error'));
      expect((await result)?.error.message).toBe(message);
    });
  }

  it('a PDF is given up after 150 seconds; a Word file is not', fakeAsync(() => {
    let pdf: HttpErrorResponse | null = null, word: unknown = 'waiting';
    void send('rubric.pdf').then(error => { pdf = error; });
    const first = request(); tick(149_000); expect(pdf).toBeNull(); tick(1_001);
    expect(pdf!.error.message).toBe(UNAVAILABLE); expect(first.cancelled).toBeTrue();
    void send('rubric.docx').then(error => { word = error; });
    const second = request(); tick(200_000); expect(word).toBe('waiting');
    second.flush({ success: true, rubric: {} }); tick(); expect(word).toBeNull();
  }));

  it('a Word error is passed on as it is', async () => {
    const result = send('rubric.docx');
    request().flush({ message: 'No points' }, { status: 422, statusText: 'Error' });
    const error = await result;
    expect(error?.error).toEqual({ message: 'No points' }); expect(error?.url).toContain('/rubrics/parse-template');
  });
});
