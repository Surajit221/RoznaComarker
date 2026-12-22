import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { environment } from '../../../environments/environment';
import { removeStorage } from '../../auth/safe-browser-storage';
import { FreeTrialApi, TRIAL_TOKEN_KEY, TRIAL_VISITOR_KEY } from './free-trial-api';

describe('FreeTrialApi: the photo', () => {
  let api: FreeTrialApi, http: HttpTestingController;
  beforeEach(() => {
    localStorage.setItem(TRIAL_VISITOR_KEY, 'v'.repeat(32)); localStorage.setItem(TRIAL_TOKEN_KEY, 't'.repeat(43));
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    api = TestBed.inject(FreeTrialApi); http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => { http.verify(); removeStorage(TRIAL_TOKEN_KEY); removeStorage(TRIAL_VISITOR_KEY); });

  it('asks for one page with this browser\'s key, and gives the picture', async () => {
    const answer = api.photo(2);
    const request = http.expectOne(`${environment.apiUrl}/trial/photo/2`);
    expect(request.request.method).toBe('GET');
    expect(request.request.responseType).toBe('blob');
    expect([request.request.headers.get('X-Trial-Visitor'), request.request.headers.get('X-Trial-Token')]).toEqual(['v'.repeat(32), 't'.repeat(43)]);
    const picture = new Blob(['jpeg'], { type: 'image/jpeg' });
    request.flush(picture);
    expect(await answer).toBe(picture);
  });

  for (const type of ['image/svg+xml', 'text/html', 'application/pdf', '']) {
    it(`refuses an answer of type "${type}": only a JPEG, PNG or WEBP picture is shown`, async () => {
      const answer = api.photo(1);
      http.expectOne(`${environment.apiUrl}/trial/photo/1`).flush(new Blob(['<svg onload="x()"/>'], { type }));
      await expectAsync(answer).toBeRejected();
    });
  }
});
