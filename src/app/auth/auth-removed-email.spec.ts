import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Auth } from '@angular/fire/auth';
import { AuthService } from './auth.service';
import { environment } from '../../environments/environment';

// Client request: sign-up asks the server whether an email Firebase already has is a removed account. The check never throws:
// any failure answers false, so the page falls back to "An account already exists".
describe('AuthService.isRemovedAccountEmail', () => {
  const URL = `${environment.apiUrl}/auth/signup-email-status`;
  let service: AuthService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), { provide: Auth, useValue: {} }] });
    service = TestBed.inject(AuthService);
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  it('posts the typed email (no session) and returns the answer', async () => {
    const answer = service.isRemovedAccountEmail('Gone.Person@example.test');
    const req = http.expectOne(URL);
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ email: 'Gone.Person@example.test' });
    expect(req.request.headers.has('Authorization')).toBeFalse();
    req.flush({ success: true, data: { removedAccount: true } });
    expect(await answer).toBeTrue();
  });

  it('answers false for false, a malformed answer, a rate limit or a server error', async () => {
    for (const reply of [
      { body: { success: true, data: { removedAccount: false } }, status: 200 },
      { body: { success: true, data: { removedAccount: 'yes' } }, status: 200 },
      { body: { success: false }, status: 429 },
      { body: { success: false }, status: 503 }
    ]) {
      const answer = service.isRemovedAccountEmail('someone@example.test');
      http.expectOne(URL).flush(reply.body, { status: reply.status, statusText: 'x' });
      expect(await answer).toBeFalse();
    }
  });
});
