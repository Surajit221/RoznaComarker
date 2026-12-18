import { By } from '@angular/platform-browser';
import { UploadEssayForm } from '../my-class-student-pages/detail-my-class-student-pages/upload-essay-form/upload-essay-form';
import { ImageCrop } from '../../../components/image-crop/image-crop';
import { CROP_SOURCE } from '../../../../testing/fixtures/crop-source';
import { MySubmissionPage } from '../my-class-student-pages/detail-my-class-student-pages/my-submission-page/my-submission-page';
import { GuestStudentAccess } from '../../../services/guest-student-access.service';
import { GuestSubmissionFeature } from '../../../services/guest-submission-feature.service';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HTTP_INTERCEPTORS, provideHttpClient, withInterceptorsFromDi } from '@angular/common/http';
import { JwtInterceptor } from '../../../auth/jwt.interceptor';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, convertToParamMap, DefaultUrlSerializer, provideRouter, Router } from '@angular/router';
import { GuestSubmissionPage } from './guest-submission';
import { AuthService } from '../../../auth/auth.service';
import { environment } from '../../../../environments/environment';
import { EXPECTED_HOME_LOGO_LINK, homeLogoLink, logoLinks } from '../../../../testing/home-logo-link';

describe('guest assignment entry', () => {
  let page: GuestSubmissionPage;
  let http: HttpTestingController;
  let auth: { ensureQrBackendSession: jasmine.Spy };
  let router: { navigate: jasmine.Spy };
  beforeEach(() => {
    auth = { ensureQrBackendSession: jasmine.createSpy().and.resolveTo({ state: 'anonymous' }) };
    router = { navigate: jasmine.createSpy().and.resolveTo(true) };
    TestBed.configureTestingModule({ providers: [GuestStudentAccess, { provide: GuestSubmissionFeature, useValue: { enabled: () => true, load: () => Promise.resolve(true) } }, provideHttpClient(), provideHttpClientTesting(),
      { provide: AuthService, useValue: auth }, { provide: Router, useValue: router },
      { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ qrToken: 'share-code' }), fragment: null } } }
    ] });
    http = TestBed.inject(HttpTestingController);
    page = TestBed.runInInjectionContext(() => new GuestSubmissionPage());
  });
  afterEach(() => http.verify());
  it('waits for Firebase restoration and preserves the registered student flow', async () => {
    auth.ensureQrBackendSession.and.resolveTo({ state: 'ready', role: 'student' });
    await page.ngOnInit(); expect(page.registered).toBeTrue();
    http.expectNone(`${environment.apiUrl}/guest/assignments/share-code`);
  });
  it('blocks anonymous entry when global availability is false without requesting assignment data', async () => {
    spyOn(TestBed.inject(GuestSubmissionFeature), 'load').and.resolveTo(false);
    await page.ngOnInit(); expect(page.guestUnavailable).toBeTrue(); expect(page.loading).toBeFalse();
    http.expectNone(request => request.url.includes('/guest/assignments/'));
    expect(router.navigate).not.toHaveBeenCalled();
  });
  it('preserves registered QR access without checking the disabled guest feature', async () => {
    const availability = spyOn(TestBed.inject(GuestSubmissionFeature), 'load').and.resolveTo(false);
    auth.ensureQrBackendSession.and.resolveTo({ state: 'ready', role: 'student' });
    await page.ngOnInit(); expect(page.registered).toBeTrue(); expect(availability).not.toHaveBeenCalled();
    http.expectNone(request => request.url.includes('/guest/'));
  });
  it('blocks saved return links before result/token access when globally disabled', async () => {
    spyOn(TestBed.inject(GuestSubmissionFeature), 'load').and.resolveTo(false);
    Object.assign(TestBed.inject(ActivatedRoute).snapshot, { paramMap: convertToParamMap({ submissionId: 'saved' }), fragment: 'saved-token' });
    const scrub = spyOn(history, 'replaceState'); await page.ngOnInit();
    expect(scrub).toHaveBeenCalled(); expect(page.guestUnavailable).toBeTrue();
    http.expectNone(request => request.url.includes('/guest/submissions/')); expect(router.navigate).not.toHaveBeenCalled();
  });

  it('rechecks auth after delayed guest availability and never renders disabled UI for a restored student', async () => {
    auth.ensureQrBackendSession.and.returnValues(Promise.resolve({state:'anonymous'}),Promise.resolve({state:'ready',role:'student'}));
    spyOn(TestBed.inject(GuestSubmissionFeature),'load').and.resolveTo(false);
    await page.ngOnInit();expect(page.registered).toBeTrue();expect(page.guestUnavailable).toBeFalse();
    http.expectNone(request=>request.url.includes('/guest/assignments/'));
  });
  it('session recovery failure never becomes anonymous guest-disabled', async () => {
    auth.ensureQrBackendSession.and.rejectWith(new Error('offline'));
    await page.ngOnInit();expect(page.guestUnavailable).toBeFalse();expect(page.error).toBeTruthy();
    http.expectNone(request=>request.url.includes('/guest/'));
  });
  it('mobile resume rechecks an unavailable guest page after sign-in in another tab', async () => {
    page.guestUnavailable=true;page.loading=false;
    auth.ensureQrBackendSession.and.resolveTo({state:'ready',role:'student'});
    spyOn(TestBed.inject(GuestSubmissionFeature),'load').and.resolveTo(false);
    await page.recheckEntrySession();expect(page.registered).toBeTrue();expect(page.guestUnavailable).toBeFalse();
  });
  it('loads only public assignment metadata for an anonymous visitor', async () => {
    const pending = page.ngOnInit(); await new Promise<void>(resolve => setTimeout(resolve, 0)); await Promise.resolve();
    http.expectOne(`${environment.apiUrl}/guest/assignments/share-code`).flush({ data: { title: 'Essay', allowGuestSubmission: true } });
    await pending; expect(page.assignment!.title).toBe('Essay'); expect(page.loading).toBeFalse();
  });
  it('preserves login return behavior when guest submissions are disabled', async () => {
    const pending = page.ngOnInit(); await new Promise<void>(resolve => setTimeout(resolve, 0)); await Promise.resolve();
    http.expectOne(`${environment.apiUrl}/guest/assignments/share-code`).flush({}, { status: 404, statusText: 'Unavailable' });
    await pending; expect(router.navigate).toHaveBeenCalledWith(['/login'], { queryParams: { returnUrl: '/student/assignments/qr/share-code' } });
  });
  it('a link that does not exist (wrong or deleted): a clear message on the page, not the sign-in page', async () => {
    const pending = page.ngOnInit(); await new Promise<void>(resolve => setTimeout(resolve, 0)); await Promise.resolve();
    http.expectOne(`${environment.apiUrl}/guest/assignments/share-code`).flush({ success: false, code: 'GUEST_LINK_INVALID', message: 'RAW' }, { status: 404, statusText: 'Not Found' });
    await pending; expect(router.navigate).not.toHaveBeenCalled(); expect(page.linkInvalid).toBeTrue();
    expect(page.loading).toBeFalse();
  });
  it('keeps one idempotency reference through an ambiguous network failure and retry', async () => {
    page.qrToken = 'share-code'; page.name = 'Student'; page.email = 'student@example.com';
    page.files = [new File(['writing'], 'page.png', { type: 'image/png' })];
    const first = page.submit();
    const one = http.expectOne(`${environment.apiUrl}/guest/assignments/share-code/submit`);
    const key = one.request.headers.get('Idempotency-Key');
    expect(key).toBeTruthy(); one.error(new ProgressEvent('network error')); await first;
    const second = page.submit(); const two = http.expectOne(`${environment.apiUrl}/guest/assignments/share-code/submit`);
    expect(two.request.headers.get('Idempotency-Key')).toBe(key);
    two.flush({ data: { received: true, duplicate: true } }); await second;
    expect(page.confirmation!.received).toBeTrue();
  });
  it('shows recoverable email-delivery state without losing submission success', async () => {
    page.qrToken = 'share-code'; page.name = 'Student'; page.email = 'student@example.com';
    page.files = [new File(['writing'], 'page.png')];
    const pending = page.submit();
    http.expectOne(`${environment.apiUrl}/guest/assignments/share-code/submit`).flush({ data: { received: true, emailSent: false, returnUrl: 'https://school.example/guest/results/id#token' } });
    await pending; expect(page.confirmation!.received).toBeTrue(); expect(page.confirmation!.returnUrl).toContain('#');
    expect(page.recoveryEmail).toBe('student@example.com');
    expect(router.navigate).not.toHaveBeenCalled();
  });
  it('rejects missing identity before uploading', async () => {
    page.qrToken = 'share-code'; page.files = [new File(['writing'], 'page.png')];
    await page.submit(); expect(page.error).toContain('valid email'); expect(page.busy).toBeFalse();
    http.expectNone(`${environment.apiUrl}/guest/assignments/share-code/submit`);
  });
  it('blocks a double click while an upload is processing', async () => {
    page.qrToken = 'share-code'; page.name = 'Student'; page.email = 'student@example.com';
    page.files = [new File(['writing'], 'page.png')];
    const pending = page.submit(); await page.submit();
    const requests = http.match(`${environment.apiUrl}/guest/assignments/share-code/submit`);
    expect(requests.length).toBe(1); expect(page.busy).toBeTrue();
    requests[0].flush({ data: { received: true } }); await pending;
    expect(page.busy).toBeFalse();
  });
  it('submits a returning guest draft with the existing capability and no second identity screen', async () => {
    page.revising = true;
    page.access.submissionId = 'submission-a'; page.access.token = 'scoped-token';
    page.files = [new File(['revision'], 'revision.png')];
    const pending = page.submit();
    const req = http.expectOne(`${environment.apiUrl}/guest/submissions/submission-a/revise`);
    expect(req.request.headers.get('X-Guest-Token')).toBe('scoped-token');
    expect(req.request.headers.get('Idempotency-Key')).toBeTruthy();
    req.flush({ data: { received: true } }); await pending;
    expect(page.confirmation?.received).toBeTrue();
  });
  it('removes a return token from browser history and uses only its scoped header', async () => {
    Object.assign(TestBed.inject(ActivatedRoute).snapshot, { paramMap: convertToParamMap({ submissionId: 'submission-a' }), fragment: 'private-token' });
    const replace = spyOn(history, 'replaceState');
    const pending = page.ngOnInit(); await new Promise<void>(resolve => setTimeout(resolve, 0));
    const req = http.expectOne(`${environment.apiUrl}/guest/submissions/submission-a/presentation`);
    expect(req.request.headers.get('X-Guest-Token')).toBe('private-token');
    expect(req.request.url).not.toContain('private-token'); expect(replace).toHaveBeenCalled();
    req.flush({ data: { assignment: { title: 'Essay' }, submission: {} } });
    await pending; expect(page.result!.title).toBe('Essay');
  });
  it('shows the expired return-link state without navigating into account flows', async () => {
    Object.assign(TestBed.inject(ActivatedRoute).snapshot, { paramMap: convertToParamMap({ submissionId: 'submission-a' }), fragment: 'expired-token' });
    spyOn(history, 'replaceState');
    const pending = page.ngOnInit(); await new Promise<void>(resolve => setTimeout(resolve, 0));
    http.expectOne(`${environment.apiUrl}/guest/submissions/submission-a/presentation`).flush({ message: 'This link has expired. Request a new link.' }, { status: 410, statusText: 'Expired' });
    await pending; expect(page.linkProblem).toBe('expired'); expect(page.linkHeading).toContain('expired');
    expect(page.linkText).toBe('Enter the email address your teacher used or you used when submitting. We will send you a new link.');
    expect(page.linkHeading).not.toContain('unavailable'); expect(router.navigate).not.toHaveBeenCalled();
  });
  it('parses the server URL fragment and retains the token for subsequent requests after scrubbing history', async () => {
    // Same 32-byte base64url alphabet/length as issueToken(), including both URL-safe punctuation characters.
    const token = 'A_b-C'.repeat(8) + 'xyz';
    const link = new URL(`https://school.example/guest/results/507f1f77bcf86cd799439011#${token}`);
    const parsed = new DefaultUrlSerializer().parse(link.pathname + link.hash);
    Object.assign(TestBed.inject(ActivatedRoute).snapshot, {
      paramMap: convertToParamMap({ submissionId: link.pathname.split('/').pop()! }), fragment: parsed.fragment
    });
    const replace = spyOn(history, 'replaceState');
    const storage = spyOn(Storage.prototype, 'setItem');
    const pending = page.ngOnInit(); await new Promise<void>(resolve => setTimeout(resolve, 0));
    const req = http.expectOne(`${environment.apiUrl}/guest/submissions/507f1f77bcf86cd799439011/presentation`);
    expect(req.request.headers.get('X-Guest-Token')).toBe(token);
    expect(replace.calls.mostRecent().args[2]?.toString()).not.toContain(token);
    req.flush({ data: { assignment: { title: 'Essay' }, submission: {} } }); await pending;
    const refresh = page.loadResults();
    const next = http.expectOne(req.request.url);
    expect(next.request.headers.get('X-Guest-Token')).toBe(token);
    next.flush({ data: { assignment: { title: 'Essay' }, submission: {} } }); await refresh;
    expect(page.result!.title).toBe('Essay'); expect(storage).toHaveBeenCalledTimes(1);
    expect(auth.ensureQrBackendSession).not.toHaveBeenCalled();
    expect(router.navigate).not.toHaveBeenCalled();
  });
  it('clears displayed feedback and practice when a refreshed link is rejected', async () => {
    page.result = { feedback: { overallScore: 80 } };
    (page as unknown as { token: string }).token = 'refreshed-token';
    const pending = page.loadResults();
    http.expectOne(`${environment.apiUrl}/guest/submissions//presentation`).flush({ message: 'This link has expired.' }, { status: 410, statusText: 'Expired' });
    await pending;
    expect(page.result).toBeNull(); expect(page.linkProblem).toBe('expired');
  });

  // Task 4: the screen the client reported ("This feedback link is unavailable") for a page opened without its token.
  it('without a token or portal session: no request, no error flash, the recovery form open with a clear explanation', async () => {
    sessionStorage.removeItem('comarker:recovery-session');
    Object.assign(TestBed.inject(ActivatedRoute).snapshot, { paramMap: convertToParamMap({ submissionId: 'submission-a' }), fragment: null });
    spyOn(history, 'replaceState');
    await page.ngOnInit(); await new Promise<void>(resolve => setTimeout(resolve, 0));
    http.expectNone(`${environment.apiUrl}/guest/submissions/submission-a/presentation`);
    expect(page.linkProblem).toBe('missing'); expect(page.error).toBe('');
    expect(page.linkHeading).toBe('Open the private link from your email');
    expect(page.linkText).not.toContain('from your assignment page');
  });
  it('a closed assignment or class (404) says so and hides the recovery form, which could not help', async () => {
    Object.assign(TestBed.inject(ActivatedRoute).snapshot, { paramMap: convertToParamMap({ submissionId: 'submission-a' }), fragment: 'a-valid-token' });
    spyOn(history, 'replaceState');
    const pending = page.ngOnInit(); await new Promise<void>(resolve => setTimeout(resolve, 0));
    http.expectOne(`${environment.apiUrl}/guest/submissions/submission-a/presentation`).flush({ message: 'Results unavailable.' }, { status: 404, statusText: 'Not Found' });
    await pending;
    expect(page.linkProblem).toBe('closed');
    expect(page.linkHeading).toBe('This assignment is no longer available');
  });
  it('the tab keeps its link for 24 hours (a reopened tab still works), and a new emailed link always wins over a stored one', () => {
    const access = TestBed.inject(GuestStudentAccess);
    const now = Date.now();
    expect(access.restoreReturnToken('sub-x', 'T'.repeat(43))).toBe('T'.repeat(43));
    const saved = JSON.parse(sessionStorage.getItem('comarker:guest-return:sub-x')!);
    expect(saved.until - now).toBeGreaterThan(23.9 * 3600000);
    expect(saved.until - now).toBeLessThanOrEqual(24 * 3600000 + 1000);
    expect(access.restoreReturnToken('sub-x', null)).toBe('T'.repeat(43));
    expect(access.restoreReturnToken('sub-x', 'N'.repeat(43))).toBe('N'.repeat(43));
    expect(access.restoreReturnToken('sub-x', null)).toBe('N'.repeat(43));
    sessionStorage.removeItem('comarker:guest-return:sub-x');
  });
});

describe('guest assignment page presentation', () => {
  let page: GuestSubmissionPage;
  let fixture: ComponentFixture<GuestSubmissionPage>;
  let http: HttpTestingController;
  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [GuestSubmissionPage], providers: [{ provide: GuestSubmissionFeature, useValue: { enabled: () => true, load: () => Promise.resolve(true) } },
      provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
      { provide: AuthService, useValue: { ensureQrBackendSession: jasmine.createSpy().and.resolveTo({ state: 'anonymous' }) } },
      { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ qrToken: 'share-code' }), fragment: null } } }
    ] }).compileComponents();
    fixture = TestBed.createComponent(GuestSubmissionPage); page = fixture.componentInstance;
    page.loading = false; page.qrToken = 'share-code';
    page.currentPath = '/student/assignments/qr/share-code';
    page.assignment = { title: 'A place that matters', instructions: 'Describe a place that is special to you.',
      deadline: '2099-08-11T12:00:00Z', rubric: 'PRIVATE RUBRIC', teacherEmail: 'private@example.com' };
    http = TestBed.inject(HttpTestingController);
    fixture.detectChanges(); await new Promise<void>(resolve => setTimeout(resolve, 0));
    http.expectOne(`${environment.apiUrl}/guest/assignments/share-code`).flush({ data: page.assignment });
    await fixture.whenStable(); fixture.detectChanges();
  });
  // The similarity notice line (off here: 404) asks once per page.
  afterEach(() => { http.match(r => r.url.includes('/api/similarity/')).forEach(r => r.flush({}, { status: 404, statusText: 'Not Found' })); http.verify(); fixture.destroy(); });
  it('after another draft, "Open your results" reopens the results of this submission (the link alone would only add a #fragment to the same page)', async () => {
    // State after a revision on the results page: the address bar is /guest/results/:id (the #token was removed on load).
    const original = location.pathname + location.search + location.hash;
    history.replaceState(history.state, '', '/guest/results/submission-a');
    try {
      // As ngOnInit leaves them on a results link: the submission and its token (kept by the page, the #fragment already removed).
      Object.assign(page as unknown as { submissionId: string; token: string }, { submissionId: 'submission-a', token: 'scoped-token' });
      page.access.submissionId = 'submission-a'; page.access.token = 'scoped-token';
      page.assignment = null; page.result = null; page.revising = true;
      page.confirmation = { received: true, emailSent: true, returnUrl: `${location.origin}/guest/results/submission-a#scoped-token` };
      fixture.detectChanges();
      const link = Array.from(fixture.nativeElement.querySelectorAll('a') as NodeListOf<HTMLAnchorElement>).find(a => a.textContent?.includes('Open your results'))!;
      link.click(); await new Promise<void>(resolve => setTimeout(resolve, 0));
      const req = http.expectOne(`${environment.apiUrl}/guest/submissions/submission-a/presentation`);
      expect(req.request.headers.get('X-Guest-Token')).toBe('scoped-token');
      req.flush({ data: { assignment: { title: 'A place that matters' }, submission: { draftNumber: 2 } } });
      await new Promise<void>(resolve => setTimeout(resolve, 0)); await fixture.whenStable();
      expect(page.confirmation).toBeNull();
      expect(page.revising).toBeFalse();
      expect(page.result as unknown).toEqual({ title: 'A place that matters' });
      expect(location.hash).toBe('');
    } finally { history.replaceState(history.state, '', original); }
  });
  it('after a first submission (QR page), "Open your results" stays a plain link to the results page', () => {
    page.confirmation = { received: true, emailSent: true, returnUrl: `${location.origin}/guest/results/new-id#new-token` };
    fixture.detectChanges();
    const link = Array.from(fixture.nativeElement.querySelectorAll('a') as NodeListOf<HTMLAnchorElement>).find(a => a.textContent?.includes('Open your results'))!;
    expect(link.getAttribute('href')).toBe(`${location.origin}/guest/results/new-id#new-token`);
    // The page must not intercept this click: the browser follows the link to the new submission's results.
    let preventedByPage: boolean | null = null;
    const record = (e: Event) => { preventedByPage = e.defaultPrevented; e.preventDefault(); };   // runs after the page; keeps the test page in place
    window.addEventListener('click', record, { once: true });
    link.click();
    expect(preventedByPage as boolean | null).toBeFalse();
    http.expectNone(`${environment.apiUrl}/guest/submissions/new-id/presentation`);
  });
  it('renders only the temporary-unavailable message without guest forms', () => {
    page.guestUnavailable = true; fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Guest submission is temporarily unavailable');
    expect(fixture.nativeElement.textContent).toContain('Please contact your teacher.');
    expect(fixture.nativeElement.querySelector('input')).toBeNull();
    expect(fixture.nativeElement.querySelector('form')).toBeNull();
  });
  it('the logo links to the home page only on the error states, never on the upload form or the loading state', () => {
    const root = fixture.nativeElement as HTMLElement;
    expect(logoLinks(root)).withContext('upload form').toEqual({ shown: true, linked: 0 });
    page.authResolution = 'RESOLVING'; page.guestUnavailable = false; fixture.detectChanges();
    expect(root.textContent).toContain('Opening your assignment');
    expect(logoLinks(root)).withContext('opening').toEqual({ shown: true, linked: 0 });
    page.authResolution = 'RECOVERY_FAILED'; fixture.detectChanges();
    expect(homeLogoLink(root.querySelector('app-public-brand'))).withContext('session not restored').toEqual(EXPECTED_HOME_LOGO_LINK);
    page.authResolution = 'ANONYMOUS'; page.guestUnavailable = true; fixture.detectChanges();
    expect(root.textContent).toContain('Guest submission is temporarily unavailable');
    expect(homeLogoLink(root.querySelector('app-public-brand'))).withContext('unavailable').toEqual(EXPECTED_HOME_LOGO_LINK);
    page.guestUnavailable = false; page.linkInvalid = true; fixture.detectChanges();
    expect(homeLogoLink(root.querySelector('app-public-brand'))).withContext('link does not work').toEqual(EXPECTED_HOME_LOGO_LINK);
    page.linkInvalid = false; page.membershipRequired = true; fixture.detectChanges();
    expect(homeLogoLink(root.querySelector('app-public-brand'))).withContext('join the class').toEqual(EXPECTED_HOME_LOGO_LINK);
  });

  it('uses the shared crop and sends the identical crop through guest checks and final submission', async () => {
    page.name = 'Student'; page.email = 'student@example.com'; page.continueWithIdentity(); fixture.detectChanges();
    const upload = fixture.debugElement.query(By.directive(UploadEssayForm)).componentInstance as UploadEssayForm;
    const original = new File([Uint8Array.from(atob(CROP_SOURCE.original), c => c.charCodeAt(0))], 'page.png', {type:'image/png'});
    const selection = new DataTransfer();selection.items.add(original);
    upload.onFilesSelected({target:{files:selection.files,value:''}} as unknown as Event);
    http.expectNone(req => req.url.includes('image-preflight')); expect(page.uploadReady).toBeFalse();
    // The editor opens by itself for the picked image; no separate "Crop Image" step.
    fixture.detectChanges(); expect(upload.editingEntry).toBe(upload.files[0]);
    const editor = fixture.debugElement.query(By.directive(ImageCrop)).componentInstance as ImageCrop;
    await editor.photo.nativeElement.decode();editor.onLoad(); editor.rect = {...CROP_SOURCE.rect};
    await editor.apply();fixture.detectChanges();const cropped = upload.files[0].file;
    expect(cropped).not.toBe(original); expect(page.files[0]).toBe(cropped); expect(page.uploadReady).toBeFalse();
    const url = environment.apiUrl+'/guest/assignments/share-code/image-preflight';
    const basic = http.expectOne(url);expect(basic.request.body.get('file')).toBe(cropped);
    basic.flush({success:true,data:{ready:false,checks:[],basicChecksPassed:true,sourceReadRequired:true,sourceReadStatus:'CHECKING',canSubmit:false}});
    expect(page.uploadReady).toBeFalse();
    const source = http.expectOne(url);expect(source.request.body.get('file')).toBe(cropped);
    source.flush({success:true,data:{ready:true,checks:[],sourceReadRequired:true,sourceReadStatus:'PASSED',canSubmit:true}});
    fixture.detectChanges();expect(page.uploadReady).toBeTrue();
    const pending = page.submit();const submit = http.expectOne(environment.apiUrl+'/guest/assignments/share-code/submit');
    expect(submit.request.body.getAll('files')).toEqual([cropped]);submit.flush({data:{received:true}});await pending;
  });
  it('opens the crop editor automatically for a guest, and "Use full image" starts the guest image check with the original', async () => {
    page.name = 'Student'; page.email = 'student@example.com'; page.continueWithIdentity(); fixture.detectChanges();
    const upload = fixture.debugElement.query(By.directive(UploadEssayForm)).componentInstance as UploadEssayForm;
    const original = new File([Uint8Array.from(atob(CROP_SOURCE.original), c => c.charCodeAt(0))], 'page.png', {type:'image/png'});
    const selection = new DataTransfer(); selection.items.add(original);
    upload.onFilesSelected({target:{files:selection.files,value:''}} as unknown as Event); fixture.detectChanges();
    const host: HTMLElement = fixture.nativeElement;
    expect(host.querySelector('app-image-crop')).toBeTruthy();
    expect(host.textContent).toContain('Crop & Continue'); expect(host.textContent).toContain('Use full image');
    expect(host.textContent).not.toContain('Use Image');
    http.expectNone(req => req.url.includes('image-preflight')); expect(page.uploadReady).toBeFalse();
    upload.useFullImage(upload.files[0]);
    const url = environment.apiUrl+'/guest/assignments/share-code/image-preflight';
    const basic = http.expectOne(url); expect(basic.request.body.get('file')).toBe(original);
    basic.flush({success:true,data:{ready:false,checks:[],basicChecksPassed:true,sourceReadRequired:true,sourceReadStatus:'CHECKING',canSubmit:false}});
    expect(page.uploadReady).toBeFalse();
    http.expectOne(url).flush({success:true,data:{ready:true,checks:[],sourceReadRequired:true,sourceReadStatus:'PASSED',canSubmit:true}});
    fixture.detectChanges(); expect(page.uploadReady).toBeTrue(); expect(page.files).toEqual([original]);
  });
  const text = (element: HTMLElement) => element.textContent || '';

  it('shows safe assignment information and the dedicated submission form with linked labels', () => {
    const host: HTMLElement = fixture.nativeElement;
    expect(text(host.querySelector('h1')!)).toBe('A place that matters');
    expect(text(host)).toContain('Guest Submission'); expect(text(host)).toContain(page.assignment!.instructions);
    expect(host.querySelector('time')?.getAttribute('datetime')).toBe(page.assignment!.deadline);
    expect(text(host)).not.toContain('PRIVATE RUBRIC'); expect(text(host)).not.toContain('private@example.com');
    for (const id of ['guest-name', 'guest-email']) {
      expect(host.querySelector(`label[for="${id}"]`)).toBeTruthy(); expect(host.querySelector(`#${id}`)).toBeTruthy();
    }
    expect(text(host)).toContain('Submit your work');
    expect(text(host)).toContain('Your name and email will be shared with your teacher. A private return link will be emailed to you after submission.');
    expect(host.querySelector('app-assignment-qr-redirect')).toBeNull();
    const login = host.querySelector('.account-option a') as HTMLAnchorElement;
    expect(login.textContent).toBe('Sign in'); expect(login.getAttribute('href')).toContain('/login?returnUrl=');
    expect(host.querySelector('.submit-button')?.textContent).toContain('Continue');
    expect((host.querySelector('.submit-button') as HTMLButtonElement).disabled).toBeTrue();
  });

  it('keeps recovery collapsed and keyboard accessible with the same recovery request', async () => {
    const details: HTMLDetailsElement = fixture.nativeElement.querySelector('details.recovery');
    expect(details.open).toBeFalse(); expect(text(details.querySelector('summary')!)).toContain('Lost your feedback link?');
    details.querySelector('summary')!.click(); fixture.detectChanges();
    expect(details.open).toBeTrue();
    expect(text(details)).toContain('Email me a new link');
    page.recoveryEmail = 'student@example.com';
    const pending = page.recover();
    const req = http.expectOne(`${environment.apiUrl}/guest/assignments/share-code/recover`);
    expect(req.request.body).toEqual({ email: 'student@example.com' });
    req.flush({ data: { message: 'If a matching submission exists, a new link will be emailed.' } });
    await pending; fixture.detectChanges(); expect(text(details)).toContain('If a matching submission exists');
  });

  it('renders each link problem with its own heading; the form opens for missing/expired links and is hidden for a closed assignment', () => {
    const shown = (problem: 'missing' | 'expired' | 'closed') => {
      page.linkProblem = problem; page.error = ''; fixture.detectChanges();
      const details: HTMLDetailsElement | null = fixture.nativeElement.querySelector('details.recovery');
      return { heading: text(fixture.nativeElement.querySelector('.notice h2')), open: details ? details.open : null };
    };
    expect(shown('missing')).toEqual({ heading: 'Open the private link from your email', open: true });
    expect(shown('expired')).toEqual({ heading: 'This link has expired or is no longer valid', open: true });
    expect(shown('closed')).toEqual({ heading: 'This assignment is no longer available', open: null });
    expect(fixture.nativeElement.textContent).not.toContain('This feedback link is unavailable');
    page.linkProblem = null; fixture.detectChanges();
  });

  it('after any answer the button shows the same countdown, for known and unknown addresses alike, and blocks repeats', async () => {
    const answer = { message: 'If we found submissions for this email address, we have sent a link. You can ask again in 2 minutes.', retryAfterSeconds: 120 };
    const run = async (email: string) => {
      page.recoveryCooldown.stop(); page.recoveryEmail = email;
      const pending = page.recover();
      http.expectOne(`${environment.apiUrl}/guest/assignments/share-code/recover`).flush({ data: answer });
      await pending; fixture.detectChanges();
      const button: HTMLButtonElement = fixture.nativeElement.querySelector('details.recovery button[type=submit]');
      return { disabled: button.disabled, label: text(button), status: text(fixture.nativeElement.querySelector('details.recovery p[role=status]')) };
    };
    const known = await run('student@example.com'), unknown = await run('nobody@example.com');
    expect(known).toEqual(unknown);
    expect(known.disabled).toBeTrue();
    expect(known.label).toMatch(/You can ask again in [12]:\d\d/);
    expect(known.status).toContain('You can ask again in 2 minutes');
    await page.recover();                                  // inside the countdown: no request at all
    http.expectNone(`${environment.apiUrl}/guest/assignments/share-code/recover`);
    page.recoveryCooldown.stop();
  });

  it('a rate limit says to wait and counts down; a network failure says so honestly and keeps the button usable', async () => {
    page.recoveryEmail = 'student@example.com';
    let pending = page.recover();
    http.expectOne(`${environment.apiUrl}/guest/assignments/share-code/recover`)
      .flush({}, { status: 429, statusText: 'Too Many Requests', headers: { 'Retry-After': '90' } });
    await pending; fixture.detectChanges();
    expect(page.recoveryMessage).toContain('Too many requests');
    expect(page.recoveryCooldown.remaining()).toBeGreaterThan(80);
    page.recoveryCooldown.stop();
    pending = page.recover();
    http.expectOne(`${environment.apiUrl}/guest/assignments/share-code/recover`).error(new ProgressEvent('error'));
    await pending; fixture.detectChanges();
    expect(page.recoveryMessage).toContain('could not send your request');
    expect(page.recoveryMessage).not.toContain('sent a link');
    expect(page.recoveryCooldown.active).toBeFalse();
    expect((fixture.nativeElement.querySelector('details.recovery button[type=submit]') as HTMLButtonElement).disabled).toBeFalse();
  });

  it('requires identity before mounting the normal production uploader', () => {
    expect(fixture.nativeElement.querySelector('app-upload-essay-form')).toBeNull();
    page.name = 'Student'; page.email = 'student@example.com'; page.continueWithIdentity();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('app-upload-essay-form')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('#guest-name')).toBeNull();
    expect(page.access.name).toBe('Student');
    expect(page.access.email).toBe('student@example.com');
    expect(page.uploadReady).toBeFalse();
  });

  it('opens the existing image/PDF picker once from the navy upload button without submitting', async () => {
    page.name = 'Student'; page.email = 'student@example.com'; page.continueWithIdentity(); fixture.detectChanges();
    const upload = fixture.debugElement.query(By.directive(UploadEssayForm)).componentInstance as UploadEssayForm;
    const button: HTMLButtonElement = fixture.nativeElement.querySelector('.guest-upload-button');
    const picker = spyOn(upload.fileInput.nativeElement, 'click');
    const handler = spyOn(upload, 'openFilePicker').and.callThrough();
    const submit = spyOn(page, 'submit');
    expect(button.textContent).toContain('Upload Image');
    expect(button.type).toBe('button');
    expect(button.classList.contains('btn-info-sm')).toBeTrue();
    expect(button.classList.contains('w-full')).toBeTrue();
    expect(button.querySelector('.bx-image-add')).toBeTruthy();
    expect(button.previousElementSibling?.tagName.toLowerCase()).toBe('app-upload-essay-form');
    expect(upload.fileInput.nativeElement.accept).toContain('application/pdf');
    expect(upload.fileInput.nativeElement.multiple).toBeTrue();
    // A native button synthesizes one click after touch; no separate touch handler.
    button.dispatchEvent(new Event('touchend', { bubbles: true })); button.click();
    await fixture.whenStable();
    expect(handler).toHaveBeenCalledTimes(1); expect(picker).toHaveBeenCalledTimes(1);
    expect(submit).not.toHaveBeenCalled();
    expect(fixture.nativeElement.querySelectorAll('input[type=file]').length).toBe(2);
    page.busy = true; fixture.detectChanges(); expect(button.disabled).toBeTrue();
    page.busy = false; upload.files = Array(upload.maxFiles).fill({}); fixture.detectChanges();
    expect(button.disabled).toBeTrue();
    upload.files = [];
  });

  it('shows accessible field validation and request errors without losing the form', async () => {
    const email: HTMLInputElement = fixture.nativeElement.querySelector('#guest-email');
    email.value = 'invalid'; email.dispatchEvent(new Event('input')); email.dispatchEvent(new Event('blur'));
    await fixture.whenStable(); fixture.detectChanges();
    expect(email.getAttribute('aria-invalid')).toBe('true');
    expect(text(fixture.nativeElement.querySelector('#email-error'))).toContain('valid email');
    page.error = 'An image needs attention. Please check its orientation.'; fixture.detectChanges();
    expect(text(fixture.nativeElement.querySelector('[role="alert"]'))).toContain('orientation');
    expect(fixture.nativeElement.querySelector('#guest-email')).toBeTruthy();
  });

  it('renders loading, success and email-warning states with the existing return link', () => {
    page.loading = true; fixture.detectChanges();
    expect(text(fixture.nativeElement)).toContain('Loading assignment');
    expect(fixture.nativeElement.querySelector('#guest-files')).toBeNull();
    page.loading = false;
    page.confirmation = { received: true, emailSent: false, returnUrl: 'https://school.example/guest/results/id#private-token' };
    fixture.detectChanges();
    expect(text(fixture.nativeElement)).toContain('Assignment submitted');
    expect(text(fixture.nativeElement.querySelector('[role="alert"]'))).toContain('email could not be delivered');
    expect((fixture.nativeElement.querySelector('.confirmation a') as HTMLAnchorElement).href).toBe(page.confirmation!.returnUrl!);
    expect(fixture.nativeElement.querySelector('#guest-files')).toBeNull();
  });

  it('a link that does not work: says so plainly, with a way home and to sign in, and no form', () => {
    Object.assign(page, { assignment: null, loading: false, linkInvalid: true }); fixture.detectChanges();
    const card = fixture.nativeElement.querySelector('[data-link-invalid]') as HTMLElement;
    expect(card.getAttribute('role')).toBe('alert');
    expect(text(card)).toContain('This assignment link does not work');
    expect(text(card)).toContain('Ask your teacher for the link again');
    expect(Array.from(card.querySelectorAll('a')).map(link => link.getAttribute('href'))).toEqual(['/', '/login']);
    expect(fixture.nativeElement.querySelector('#guest-files')).toBeNull();
    expect(fixture.nativeElement.querySelector('#guest-name')).toBeNull();
  });
  it('presents unavailable assignment and invalid return-link errors without class access', () => {
    page.assignment = null; page.error = 'Assignment unavailable.'; fixture.detectChanges();
    expect(text(fixture.nativeElement)).toContain('Unable to open this assignment');
    Object.assign(page, { submissionId: 'submission-a', error: 'This link is invalid or has expired.' });
    fixture.detectChanges();
    expect(text(fixture.nativeElement)).toContain('This feedback link is unavailable');
    expect(fixture.nativeElement.querySelector('#guest-files')).toBeNull();
    expect(fixture.nativeElement.querySelector('app-assignment-qr-redirect')).toBeNull();
  });
  it('a result opened from the portal list shows "Back to my submissions" (to /recover once the session has expired); others do not', () => {
    Object.assign(page, { submissionId: 'submission-a', linkProblem: 'missing' }); fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[data-back-to-submissions]')).toBeNull();
    sessionStorage.setItem('comarker:recovery-opened', JSON.stringify(['submission-a']));
    fixture.detectChanges();
    const back = fixture.nativeElement.querySelector('[data-back-to-submissions]') as HTMLAnchorElement;
    expect(back.textContent).toContain('Back to my submissions');
    expect(back.getAttribute('href')).toBe('/recover');
    sessionStorage.setItem('comarker:recovery-session', JSON.stringify({ session: 'S'.repeat(43), until: Date.now() + 600000 }));
    fixture.detectChanges();
    expect(back.getAttribute('href')).toBe('/recover/portal');
    sessionStorage.removeItem('comarker:recovery-opened'); sessionStorage.removeItem('comarker:recovery-session');
  });
  it('mounts the normal result component rather than a second guest renderer', () => {
    spyOn(MySubmissionPage.prototype, 'ngOnInit').and.resolveTo();
    page.result = { title: 'Essay' }; fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('app-my-submission-page')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('#feedback-title')).toBeNull();
  });
});

describe('registered student opening an assignment QR link', () => {
  const jwtPart = (value: object) => btoa(JSON.stringify(value)).replace(/=+$/, '');
  const jwt = `${jwtPart({ alg: 'HS256' })}.${jwtPart({ id: 'student-1', role: 'student', exp: Math.floor(Date.now() / 1000) + 3600 })}.sig`;
  let previousJwt: string | null;

  beforeEach(async () => {
    previousJwt = localStorage.getItem('backend_jwt');
    localStorage.setItem('backend_jwt', jwt);
    await TestBed.configureTestingModule({ imports: [GuestSubmissionPage], providers: [
      { provide: GuestSubmissionFeature, useValue: { enabled: () => true, load: () => Promise.resolve(true) } },
      provideHttpClient(withInterceptorsFromDi()), provideHttpClientTesting(), provideRouter([]),
      { provide: HTTP_INTERCEPTORS, useClass: JwtInterceptor, multi: true },
      { provide: AuthService, useValue: { ensureQrBackendSession: jasmine.createSpy().and.resolveTo({ state: 'ready', role: 'student' }) } },
      { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ qrToken: 'share-code' }), fragment: null } } },
    ] }).compileComponents();
  });
  afterEach(() => {
    if (previousJwt === null) localStorage.removeItem('backend_jwt'); else localStorage.setItem('backend_jwt', previousJwt);
  });

  it('calls the authenticated QR endpoint with the bearer token instead of the guest stub', async () => {
    const http = TestBed.inject(HttpTestingController);
    const navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    const fixture = TestBed.createComponent(GuestSubmissionPage);
    await fixture.componentInstance.ngOnInit();
    expect(fixture.componentInstance.registered).toBeTrue();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('app-assignment-qr-redirect')).toBeTruthy();
    await new Promise<void>(resolve => setTimeout(resolve, 0));

    const req = http.expectOne(`${environment.apiUrl}/assignments/qr/share-code`);
    expect(req.request.method).toBe('GET');
    expect(req.request.headers.get('Authorization')).toBe(`Bearer ${jwt}`);
    req.flush({ success: true, data: { _id: 'assignment-1', class: { _id: 'class-1' }, resourceType: 'essay' } });
    await new Promise<void>(resolve => setTimeout(resolve, 0));

    expect(navigate).toHaveBeenCalledWith(['/student/my-classes/detail', 'class-1'], { queryParams: { assignmentId: 'assignment-1' } });
    http.verify(); fixture.destroy();
  });

  // Client report: a signed-in student who is not in the class scanned a guest QR code and got
  // "You're not a member of this class". When the assignment accepts guests, the guest form opens instead.
  const settle = () => new Promise<void>(resolve => setTimeout(resolve, 0));
  const notice = "You're signed in, but you're not a member of this class. You can still submit as a guest with your name and email. "
    + 'Your teacher will see it as a guest submission, not linked to your account.';
  async function openAsNonMember(guestEnabled = true) {
    const http = TestBed.inject(HttpTestingController);
    const navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    spyOn(TestBed.inject(GuestSubmissionFeature), 'load').and.resolveTo(guestEnabled);
    const fixture = TestBed.createComponent(GuestSubmissionPage);
    await fixture.componentInstance.ngOnInit(); fixture.detectChanges(); await settle();
    const lookup = http.expectOne(`${environment.apiUrl}/assignments/qr/share-code`);
    expect(lookup.request.headers.get('Authorization')).toBe(`Bearer ${jwt}`);
    lookup.flush({ success: false, message: 'Forbidden' }, { status: 403, statusText: 'Forbidden' });
    await settle();
    return { http, navigate, fixture };
  }
  async function render(fixture: ComponentFixture<GuestSubmissionPage>) {
    await settle(); fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('not a member, assignment accepts guests: the guest form with a signed-in notice, and no bearer token on any guest request', async () => {
    const { http, navigate, fixture } = await openAsNonMember();
    const entry = http.expectOne(`${environment.apiUrl}/guest/assignments/share-code`);
    expect(entry.request.headers.has('Authorization')).toBeFalse();
    entry.flush({ data: { title: 'Guest essay', allowGuestSubmission: true } });
    const el = await render(fixture);
    expect(el.querySelector('app-assignment-qr-redirect')).toBeNull();
    expect(el.textContent).toContain(notice);
    expect(el.textContent).not.toContain('Join with your class code');
    expect(el.querySelector('#assignment-title')?.textContent).toContain('Guest essay');
    expect(el.querySelector('#guest-name')).toBeTruthy();
    expect((el.querySelector('#guest-name') as HTMLInputElement).value).toBe('');
    expect((el.querySelector('#guest-email') as HTMLInputElement).value).toBe('');
    // Already signed in: no "Already have an account? Sign in" prompt.
    expect(el.querySelector('.account-option')).toBeNull();
    expect(navigate).not.toHaveBeenCalled();

    const page = fixture.componentInstance;
    page.name = 'Typed Name'; page.email = 'typed@example.com'; page.files = [new File(['writing'], 'page.png', { type: 'image/png' })];
    const pending = page.submit();
    const upload = http.expectOne(`${environment.apiUrl}/guest/assignments/share-code/submit`);
    expect(upload.request.headers.has('Authorization')).toBeFalse();
    upload.flush({ data: { received: true } }); await pending;
    expect(page.confirmation?.received).toBeTrue();
    http.verify(); fixture.destroy();
  });

  it('not a member, assignment does not accept guests: a join-the-class card with a Join a class link, not the login page', async () => {
    const { http, navigate, fixture } = await openAsNonMember();
    http.expectOne(`${environment.apiUrl}/guest/assignments/share-code`).flush({ success: false }, { status: 404, statusText: 'Not Found' });
    const el = await render(fixture);
    const card = el.querySelector('[role="alert"]');
    expect(card?.querySelector('h1')?.textContent?.trim()).toBe('Join the class to submit this assignment');
    expect(card?.textContent).toContain("You're signed in, but you're not a member of this class, and this assignment doesn't accept guest submissions.");
    const join = card?.querySelector('a') as HTMLAnchorElement | null;
    expect(join?.textContent?.trim()).toBe('Join a class');
    expect(join?.getAttribute('href')).toBe('/student/my-classes?join=1');
    expect(el.querySelector('#guest-name')).toBeNull();
    expect(el.querySelector('app-assignment-qr-redirect')).toBeNull();
    expect(navigate).not.toHaveBeenCalled();
    http.verify(); fixture.destroy();
  });

  it('not a member while guest submission is switched off: the join card, and no guest assignment request', async () => {
    const { http, navigate, fixture } = await openAsNonMember(false);
    const el = await render(fixture);
    http.expectNone(`${environment.apiUrl}/guest/assignments/share-code`);
    expect(el.querySelector('[role="alert"] h1')?.textContent?.trim()).toBe('Join the class to submit this assignment');
    expect(el.textContent).not.toContain('Guest submission is temporarily unavailable');
    expect(el.querySelector('#guest-name')).toBeNull();
    expect(navigate).not.toHaveBeenCalled();
    http.verify(); fixture.destroy();
  });

  it('not a member and the guest assignment cannot be loaded (server error): a retryable error, no form and no join card', async () => {
    const { http, navigate, fixture } = await openAsNonMember();
    http.expectOne(`${environment.apiUrl}/guest/assignments/share-code`).flush({ success: false }, { status: 503, statusText: 'Unavailable' });
    const el = await render(fixture);
    expect(el.textContent).toContain('Unable to open this assignment. Please try again.');
    expect(el.textContent).not.toContain('Join the class to submit this assignment');
    expect(el.querySelector('#guest-name')).toBeNull();
    expect(navigate).not.toHaveBeenCalled();
    http.verify(); fixture.destroy();
  });
});

describe('signed-in student on the guest fallback', () => {
  it('a focus or tab return never flips the page back to the registered flow', async () => {
    const ensure = jasmine.createSpy().and.resolveTo({ state: 'ready', role: 'student' });
    TestBed.configureTestingModule({ providers: [GuestStudentAccess, { provide: GuestSubmissionFeature, useValue: { enabled: () => true, load: () => Promise.resolve(false) } },
      provideHttpClient(), provideHttpClientTesting(), { provide: AuthService, useValue: { ensureQrBackendSession: ensure } },
      { provide: Router, useValue: { navigate: jasmine.createSpy().and.resolveTo(true) } },
      { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ qrToken: 'share-code' }), fragment: null } } }] });
    const page = TestBed.runInInjectionContext(() => new GuestSubmissionPage());
    // State after the fallback, once a guest upload answered "guest submission unavailable".
    Object.assign(page, { signedInNotMember: true, guestUnavailable: true, loading: false, registered: false });
    await page.recheckEntrySession();
    expect(ensure).not.toHaveBeenCalled();
    expect(page.registered).toBeFalse();
  });
});
