import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Auth } from '@angular/fire/auth';
import { AuthService } from '../auth/auth.service';
import { ReferenceFilesApiService } from '../api/reference-files-api.service';
import { DraftLimitFeature } from './draft-limit-feature.service';
import { environment } from '../../environments/environment';

// Forms that are drawn twice (desktop dialog and phone sheet) or opened again ask for their settings once, for a few minutes. What was
// read for one account never reaches the next one, also not when it arrives late. Made-up accounts only.
const API = environment.apiUrl;
const tokenFor = (account: string) =>
  'e30.' + btoa(JSON.stringify({ sub: account, id: account, role: 'teacher', exp: Math.floor(Date.now() / 1000) + 36000 })) + '.sig';
const tick = () => new Promise((done) => setTimeout(done));

const features = [
  { name: 'reference files', url: `${API}/reference-files/config`, ofA: { enabled: true, maxFiles: 5, maxFileBytes: 1000 }, ofB: { enabled: true, maxFiles: 2, maxFileBytes: 1000 },
    off: { enabled: false, maxFiles: 5, maxFileBytes: 10 * 1024 * 1024 }, load: () => TestBed.inject(ReferenceFilesApiService).config() as Promise<object> },
  { name: 'draft limit', url: `${API}/assignments/draft-limit/config`, ofA: { enabled: true, min: 2, max: 10, default: 3 }, ofB: { enabled: true, min: 2, max: 4, default: 2 },
    off: { enabled: false, min: 2, max: 10, default: 3 }, load: () => TestBed.inject(DraftLimitFeature).load() as Promise<object> },
];

for (const feature of features) {
  describe(`Shared settings: ${feature.name}`, () => {
    let http: HttpTestingController;
    let auth: AuthService;

    beforeEach(() => {
      localStorage.removeItem('backend_jwt');
      TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(),
        { provide: Auth, useValue: { signOut: jasmine.createSpy().and.resolveTo(), currentUser: null } }] });
      http = TestBed.inject(HttpTestingController);
      auth = TestBed.inject(AuthService);
    });
    afterEach(() => { http.verify(); localStorage.removeItem('backend_jwt'); });

    async function signIn(account: string) {
      const done = auth.setMyRole('teacher');
      http.expectOne(`${API}/users/me/role`).flush({ success: true, token: tokenFor(account) });
      await done;
    }
    const answer = (data: object) => http.expectOne(feature.url).flush({ success: true, data });

    it('two forms at once and a third later: one request', async () => {
      await signIn('A');
      const both = [feature.load(), feature.load()];
      answer(feature.ofA);
      expect(await Promise.all(both)).toEqual([feature.ofA, feature.ofA]);
      const later = feature.load();
      http.expectNone(feature.url);
      expect(await later).toEqual(feature.ofA);
    });

    it('asks again after five minutes', async () => {
      await signIn('A');
      const first = feature.load(); answer(feature.ofA); await first;
      const now = Date.now();
      spyOn(Date, 'now').and.returnValue(now + 5 * 60 * 1000 + 1);
      const later = feature.load();
      answer(feature.ofB);
      expect(await later).toEqual(feature.ofB);
    });

    it('a failed or malformed answer means off and is not kept', async () => {
      await signIn('A');
      let load = feature.load();
      http.expectOne(feature.url).flush({}, { status: 503, statusText: 'Unavailable' });
      expect(await load).toEqual(feature.off);
      load = feature.load();
      answer({ enabled: 'yes' });
      expect(await load).toEqual(feature.off);
      load = feature.load();
      answer(feature.ofA);
      expect(await load).toEqual(feature.ofA);
    });

    it('the next account asks for its own', async () => {
      await signIn('A');
      const forA = feature.load(); answer(feature.ofA); await forA;
      await auth.logout();
      await signIn('B');
      const forB = feature.load();
      answer(feature.ofB);
      expect(await forB).toEqual(feature.ofB);
    });

    it('signing out forgets everything, also for the same account: nothing kept, no running request joined', async () => {
      await signIn('A');
      const kept = feature.load(); answer(feature.ofB); await kept;
      await auth.logout();
      await signIn('A');
      const running = feature.load();
      const late = http.expectOne(feature.url);
      await auth.logout();
      await signIn('A');
      const fresh = feature.load();
      const own = http.expectOne(feature.url);
      late.flush({ success: true, data: feature.ofB });
      await running; await tick();
      own.flush({ success: true, data: feature.ofA });
      expect(await fresh).toEqual(feature.ofA);
      const again = feature.load();
      http.expectNone(feature.url);
      expect(await again).toEqual(feature.ofA);
    });

    it("another tab's account (no sign-out here) is never served the previous one's", async () => {
      await signIn('A');
      const forA = feature.load(); answer(feature.ofA); await forA;
      localStorage.setItem('backend_jwt', tokenFor('B'));
      const forB = feature.load();
      answer(feature.ofB);
      expect(await forB).toEqual(feature.ofB);
    });

    it("A's answer that arrives after B signed in is not given to B", async () => {
      await signIn('A');
      const forA = feature.load();
      const late = http.expectOne(feature.url);
      await auth.logout();
      await signIn('B');
      const forB = feature.load();
      const own = http.expectOne(feature.url);
      late.flush({ success: true, data: feature.ofA });
      await forA; await tick();
      if (feature.name === 'draft limit') expect(TestBed.inject(DraftLimitFeature).config().enabled).toBeFalse();
      own.flush({ success: true, data: feature.ofB });
      expect(await forB).toEqual(feature.ofB);
      if (feature.name === 'draft limit') expect(TestBed.inject(DraftLimitFeature).config() as object).toEqual(feature.ofB);
      const again = feature.load();
      http.expectNone(feature.url);
      expect(await again).toEqual(feature.ofB);
    });

    if (feature.name === 'draft limit') it('sign-out switches it off until the next account has its own answer', async () => {
      await signIn('A');
      const forA = feature.load(); answer(feature.ofA); await forA;
      expect(TestBed.inject(DraftLimitFeature).config().enabled).toBeTrue();
      await auth.logout();
      expect(TestBed.inject(DraftLimitFeature).config().enabled).toBeFalse();
    });
  });
}
