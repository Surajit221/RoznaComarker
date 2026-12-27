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

describe('FreeTrialApi: keeping a try in the account', () => {
  let api: FreeTrialApi, http: HttpTestingController;
  const base = `${environment.apiUrl}/trial`;
  beforeEach(() => {
    localStorage.setItem(TRIAL_VISITOR_KEY, 'v'.repeat(32)); localStorage.setItem(TRIAL_TOKEN_KEY, 't'.repeat(43));
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    api = TestBed.inject(FreeTrialApi); http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => { http.verify(); removeStorage(TRIAL_TOKEN_KEY); removeStorage(TRIAL_VISITOR_KEY); });

  it('keeps with this browser\'s key and the agreement, then lets the key go (the visitor number stays)', async () => {
    const answer = api.keep('banner_full');
    const request = http.expectOne(`${base}/keep`);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ keepConsent: true, method: 'banner_full' });
    expect([request.request.headers.get('X-Trial-Visitor'), request.request.headers.get('X-Trial-Token')]).toEqual(['v'.repeat(32), 't'.repeat(43)]);
    request.flush({ success: true, data: { id: 'a'.repeat(24) } });
    expect(await answer).toEqual({ id: 'a'.repeat(24) });
    expect(localStorage.getItem(TRIAL_TOKEN_KEY)).toBeNull();
    expect(localStorage.getItem(TRIAL_VISITOR_KEY)).toBe('v'.repeat(32));
    expect(api.hasTry).toBeFalse();
  });

  it('keeps the key when keeping is refused, so the try is not lost', async () => {
    const answer = api.keep('account_button_full');
    http.expectOne(`${base}/keep`).flush({ code: 'TRIAL_NOT_READY' }, { status: 409, statusText: 'Conflict' });
    await expectAsync(answer).toBeRejected();
    expect(localStorage.getItem(TRIAL_TOKEN_KEY)).toBe('t'.repeat(43));
  });

  it('asks how the full check stands, and starts it with or without the press', async () => {
    const id = 'b'.repeat(24), url = `${base}/kept/${id}/full`, full = { state: 'none', automatic: false, available: true, canRetry: false };
    const status = api.fullCheck(id);
    http.expectOne({ method: 'GET', url }).flush({ success: true, data: full });
    expect(await status).toEqual(full as never);
    for (const [agree, body] of [[true, { agree: true }], [false, {}]] as const) {
      const started = api.startFullCheck(id, agree), request = http.expectOne({ method: 'POST', url });
      expect(request.request.body).toEqual(body);
      request.flush({ success: true, data: { ...full, state: 'checking' } });
      expect((await started).state).toBe('checking');
    }
  });

  it('lists, opens and deletes kept tries without the browser key; a kept photo must be a picture', async () => {
    for (const [data, used] of [[{ kept: [], fullUsed: true }, true], [{ kept: [] }, false]] as const) {
      const asked = api.accountFullUsed();
      http.expectOne(`${base}/kept`).flush({ success: true, data });
      expect(await asked).toBe(used);
    }
    const list = api.kept();
    const listed = http.expectOne(`${base}/kept`);
    expect(listed.request.headers.has('X-Trial-Token')).toBeFalse();
    listed.flush({ success: true, data: { kept: [{ id: 'b'.repeat(24), submittedAt: null }] } });
    expect(await list).toEqual([{ id: 'b'.repeat(24), submittedAt: null }]);

    const one = api.keptResult('b'.repeat(24));
    http.expectOne(`${base}/kept/${'b'.repeat(24)}`).flush({ success: true, data: { id: 'b'.repeat(24), submittedAt: null, result: { text: 'x' } } });
    expect((await one).id).toBe('b'.repeat(24));

    const photo = api.keptPhoto('b'.repeat(24), 1);
    http.expectOne(`${base}/kept/${'b'.repeat(24)}/photo/1`).flush(new Blob(['<svg/>'], { type: 'image/svg+xml' }));
    await expectAsync(photo).toBeRejected();

    const removed = api.deleteKept('b'.repeat(24));
    const call = http.expectOne(`${base}/kept/${'b'.repeat(24)}`);
    expect(call.request.method).toBe('DELETE');
    call.flush({ success: true, data: { deleted: true } });
    expect(await removed).toEqual({ deleted: true });
  });
});
