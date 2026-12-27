import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed, discardPeriodicTasks, fakeAsync, flush, flushMicrotasks, tick } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { ImageCrop } from '../../components/image-crop/image-crop';
import { environment } from '../../../environments/environment';
import { routes } from '../../app.routes';
import { removeStorage } from '../../auth/safe-browser-storage';
import { UnsavedWorkRegistry, unsavedWorkGuard } from '../../core/app-update/unsaved-work';
import { FreeTrialPage, POLL_MS } from './free-trial';
import { TRIAL_TOKEN_KEY, TRIAL_VISITOR_KEY } from './free-trial-api';
import { FREE_TRIAL_CONSENT } from './free-trial-consent';
import { CAMERA_SUPPORT, CameraSupport } from '../../components/camera-capture/camera-support';

const TOKEN = 't'.repeat(43);
const VISITOR = 'v'.repeat(32);
const result = {
  text: 'She go home.', corrections: [{ symbol: 'VT', category: 'GRAMMAR', quotedText: 'go', suggestedText: 'goes', message: 'Agreement', startChar: 4, endChar: 6 }],
  correctionsAvailable: true, words: { total: 67, shown: 3, locked: 64, label: '+64 more words not marked in the free try' }, locked: { score: true, feedback: true, words: true },
};

describe('FreeTrialPage', () => {
  let fixture: ComponentFixture<FreeTrialPage>, http: HttpTestingController;
  // The browser's camera: none by default (a computer without a webcam); tests change it before opening the page.
  let cameraSupport: CameraSupport;
  const root = () => fixture.nativeElement as HTMLElement;
  const find = <T extends HTMLElement>(selector: string) => root().querySelector<T>(selector);
  const text = () => root().textContent!.replace(/\s+/g, ' ').trim();
  const settle = () => { tick(); fixture.detectChanges(); tick(); };
  const call = (path: string) => http.expectOne(`${environment.apiUrl}/trial/${path}`);
  const answer = (request: TestRequest, data: unknown, status = 200) => { request.flush({ success: true, data }, { status, statusText: 'x' }); settle(); };
  const refuse = (request: TestRequest, status: number, code: string, message = 'SERVER TEXT', data?: unknown) => {
    request.flush({ success: false, code, message, ...(data ? { data } : {}) }, { status, statusText: 'x' }); settle();
  };
  const button = () => find<HTMLButtonElement>('.send')!;

  beforeEach(() => {
    removeStorage(TRIAL_TOKEN_KEY); removeStorage(TRIAL_VISITOR_KEY);
    cameraSupport = { nativeCapture: () => false, hasWebcam: async () => false, open: () => new Promise<MediaStream>(() => undefined) };
    TestBed.configureTestingModule({ imports: [FreeTrialPage], providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
      { provide: CAMERA_SUPPORT, useFactory: () => cameraSupport }] });
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => {
    http.verify();
    fixture.destroy();
    removeStorage(TRIAL_TOKEN_KEY); removeStorage(TRIAL_VISITOR_KEY);
  });

  function open(): void { fixture = TestBed.createComponent(FreeTrialPage); document.body.appendChild(fixture.nativeElement); fixture.detectChanges(); }
  function openForm(): void { open(); answer(call('status'), { enabled: true, available: true }); }
  /** Chooses a file. A photo opens the crop step first: unless `crop` is false, "Use full image" is pressed, as most visitors do. */
  function choose(file = new File(['x'], 'Sara Ali essay.jpg', { type: 'image/jpeg' }), crop = true): File {
    const files = new DataTransfer(); files.items.add(file);
    const input = find<HTMLInputElement>('#trial-file')!;
    input.files = files.files; input.dispatchEvent(new Event('change')); settle();
    if (crop) cropButton('Use full image')?.click(); settle();
    return file;
  }
  const cropButton = (label: string) => [...root().querySelectorAll<HTMLButtonElement>('app-image-crop button, [data-trial-crop-actions] button')]
    .find(item => item.textContent!.trim() === label);
  const cropper = () => fixture.debugElement.query(By.directive(ImageCrop))?.componentInstance as ImageCrop | undefined;
  function agree(): void { find<HTMLInputElement>('#trial-consent')!.click(); settle(); }
  /** Opens the form, fills it in and presses the button. */
  function press(): void { openForm(); choose(); agree(); button().click(); settle(); }
  function pressAndStart(): void { press(); answer(call('start'), { token: TOKEN, expiresAt: 'x' }, 201); }
  function pressAndPass(): void { pressAndStart(); answer(call('image-check'), { status: 'ready', checksLeft: 1, message: 'ok' }); }
  function saved(): void { localStorage.setItem(TRIAL_VISITOR_KEY, VISITOR); localStorage.setItem(TRIAL_TOKEN_KEY, TOKEN); }
  const heading = () => find('h1')!.textContent!.trim();
  const notice = () => find('[data-trial-notice]')!.textContent!.trim();

  it('is loaded only when /try is opened, and asks before a file that is being sent is lost', async () => {
    const route = routes.find(item => item.path === 'try')!;
    expect(route.component).toBeUndefined();
    expect(await (route.loadComponent!() as Promise<unknown>)).toBe(FreeTrialPage);
    expect(route.canDeactivate).toEqual([unsavedWorkGuard]);
    fixture = TestBed.createComponent(FreeTrialPage);
  });

  describe('"Take photo" (one photo: the try is one file)', () => {
    const takePhoto = () => find<HTMLButtonElement>('[data-trial-take-photo]');
    const cameraInput = () => find<HTMLInputElement>('input[capture]');
    const shot = (name = 'image.jpg') => new File(['camera bytes'], name, { type: 'image/jpeg' });

    it('is hidden where there is no camera', fakeAsync(() => {
      openForm();
      expect(takePhoto()).toBeNull();
      expect(cameraInput()).toBeNull();
    }));

    it('a phone: opens the camera app for one photo, which goes to the crop step and replaces a chosen file', fakeAsync(() => {
      cameraSupport.nativeCapture = () => true;
      openForm();
      expect(takePhoto()!.textContent!.trim()).toBe('Take photo');
      const input = cameraInput()!;
      expect([input.accept, input.getAttribute('capture'), input.multiple]).toEqual(['image/*', 'environment', false]);
      choose(new File(['%PDF'], 'essay.pdf', { type: 'application/pdf' }), false);
      expect(find('[data-trial-file]')!.textContent).toContain('essay.pdf');
      const open = spyOn(input, 'click');
      takePhoto()!.click();
      expect(open).toHaveBeenCalledTimes(1);
      const files = new DataTransfer(); files.items.add(shot());
      input.files = files.files; input.dispatchEvent(new Event('change')); settle();
      expect(cropButton('Use full image')).toBeDefined();
      expect(takePhoto()!.disabled).toBeTrue();
      cropButton('Use full image')!.click(); settle();
      expect(find('[data-trial-file]')!.textContent).toContain('image.jpg');
      expect(takePhoto()!.disabled).toBeFalse();
    }));

    it('a phone: cancelling the camera changes nothing', fakeAsync(() => {
      cameraSupport.nativeCapture = () => true;
      openForm();
      choose(new File(['%PDF'], 'essay.pdf', { type: 'application/pdf' }), false);
      const input = cameraInput()!;
      input.files = new DataTransfer().files; input.dispatchEvent(new Event('change')); settle();
      expect(find('[data-trial-file]')!.textContent).toContain('essay.pdf');
      expect(cropButton('Use full image')).toBeUndefined();
    }));

    it('a computer with a webcam: opens the webcam dialog; its photo goes to the crop step', fakeAsync(() => {
      cameraSupport.hasWebcam = async () => true;
      openForm(); settle();
      expect(cameraInput()).toBeNull();
      takePhoto()!.click(); settle();
      expect(find('app-camera-capture-dialog')).not.toBeNull();
      void fixture.componentInstance.webcamPhoto(shot('camera-photo-1.jpg')); settle();
      expect(find('app-camera-capture-dialog')).toBeNull();
      cropButton('Use full image')!.click(); settle();
      expect(find('[data-trial-file]')!.textContent).toContain('camera-photo-1.jpg');
    }));

    it('a computer: "Choose a file instead" opens the file picker; closing the dialog changes nothing', fakeAsync(() => {
      cameraSupport.hasWebcam = async () => true;
      openForm(); settle();
      takePhoto()!.click(); settle();
      fixture.componentInstance.webcamClosed(); settle();
      expect(find('app-camera-capture-dialog')).toBeNull();
      expect(find('[data-trial-file]')).toBeNull();
      takePhoto()!.click(); settle();
      const picker = spyOn(find<HTMLInputElement>('#trial-file')!, 'click');
      fixture.componentInstance.webcamFileInstead(); settle();
      expect(picker).toHaveBeenCalledTimes(1);
      expect(find('app-camera-capture-dialog')).toBeNull();
    }));
  });

  describe('signed in, without a try in this browser', () => {
    const signIn = (role: string) => localStorage.setItem('backend_jwt', `x.${btoa(JSON.stringify({ sub: 'me', role, exp: Math.floor(Date.now() / 1000) + 3600 }))}.x`);
    afterEach(() => removeStorage('backend_jwt'));

    it('a kept try: says that it is in the account and links to it, instead of an empty form', fakeAsync(() => {
      signIn('student'); open();
      answer(call('kept'), { kept: [{ id: 'a'.repeat(24), submittedAt: null }] });
      expect(heading()).toBe('Your free try is in your account');
      expect(find('[data-trial-kept-link]')!.getAttribute('href')).toBe('/student/free-try');
      expect(find('a[href="/register"]')).toBeNull();
    }));

    it('no kept try, or a failed call: the form as usual', fakeAsync(() => {
      signIn('teacher'); open();
      answer(call('kept'), { kept: [] });
      answer(call('status'), { enabled: true, available: true });
      expect(find('[data-trial-form]')).not.toBeNull();
      fixture.destroy(); open();
      refuse(call('kept'), 500, 'X');
      answer(call('status'), { enabled: true, available: true });
      expect(find('[data-trial-form]')).not.toBeNull();
    }));
  });

  it('explains the free try, the limits of the file and the consent', fakeAsync(() => {
    openForm();
    expect(text()).toContain('We check the first 100 words');
    expect(text()).toContain('The rest of the text, the score and the detailed feedback stay locked until you create a free account.');
    expect(text()).toContain('One file: PDF, JPG, PNG or WEBP, up to 10 MB and 2 pages.');
    expect(find('[data-trial-consent]')!.textContent!.trim()).toBe(FREE_TRIAL_CONSENT);
    expect(FREE_TRIAL_CONSENT).toBe('I am 18 or older and this is my own writing, or I have permission to use it. I agree that it is sent to the outside AI services listed in the Privacy Policy to create this result, and deleted after 7 days unless it is kept in my Rubrilo account.');
    expect(find('.consent a')!.getAttribute('href')).toBe('/privacy');
    expect(find<HTMLInputElement>('#trial-file')!.multiple).toBeFalse();
  }));

  it('sends nothing and stores nothing until a file is chosen AND the box is ticked', fakeAsync(() => {
    openForm();
    expect(button().disabled).toBeTrue();
    choose();
    expect(button().disabled).toBeTrue();
    void fixture.componentInstance.send(); settle(); // also not from the code
    agree();
    expect(button().disabled).toBeFalse();
    agree(); // unticked again
    expect(button().disabled).toBeTrue();
    void fixture.componentInstance.send(); settle();
    expect(localStorage.getItem(TRIAL_VISITOR_KEY)).toBeNull();
    expect(localStorage.getItem(TRIAL_TOKEN_KEY)).toBeNull();
    http.expectNone(() => true);
  }));

  it('goes through start, check, submit and marking to the result, and keeps only the two keys in the browser', fakeAsync(() => {
    const before = new Set(Object.keys(localStorage));
    press();
    const start = call('start');
    const visitor = localStorage.getItem(TRIAL_VISITOR_KEY)!;
    expect(visitor).toMatch(/^[\w-]{20,64}$/);
    expect(start.request.body).toEqual({ visitorId: visitor, consentAccepted: true });
    answer(start, { token: TOKEN, expiresAt: 'x' }, 201);

    const check = call('image-check');
    expect(check.request.headers.get('X-Trial-Visitor')).toBe(visitor);
    expect(check.request.headers.get('X-Trial-Token')).toBe(TOKEN);
    expect((check.request.body.get('file') as File).name).toBe('essay.jpg'); // not "Sara Ali essay.jpg"
    // The real upload's panel (upload-essay-form): a modal dialog over the form, with its title, steps, status and hint.
    const blocker = find<HTMLDialogElement>('dialog[data-trial-blocker]')!;
    expect(blocker.open).toBeTrue();
    expect(blocker.matches(':modal')).toBeTrue(); // everything behind it is inert
    expect(find('[data-trial-waiting]')).toBeNull();
    expect(blocker.querySelector('h2')!.textContent!.trim()).toBe('Checking your page');
    expect(document.activeElement).toBe(blocker.querySelector('h2'));
    expect(blocker.querySelector('li[aria-current="step"]')!.textContent).toContain('Checking your page');
    expect(blocker.querySelector('[role="progressbar"]')).not.toBeNull();
    expect(blocker.querySelector('[role="status"]')!.textContent!.trim()).toBe('Checking your page. Please wait.');
    expect(blocker.querySelector('.upload-blocker__hint')!.textContent!.trim()).toBe('Keep this page open until it finishes.');
    // Escape does nothing while the file is on its way.
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    blocker.dispatchEvent(escape);
    const cancel = new Event('cancel', { cancelable: true });
    blocker.dispatchEvent(cancel); settle();
    expect([escape.defaultPrevented, cancel.defaultPrevented, blocker.open]).toEqual([true, true, true]);
    // Closed by the browser all the same (as its Escape can): it opens again while the file is on its way.
    blocker.close(); blocker.dispatchEvent(new Event('close')); flushMicrotasks();
    expect([blocker.open, blocker.matches(':modal')]).toEqual([true, true]);
    expect(TestBed.inject(UnsavedWorkRegistry).hasWork()).toBeTrue();
    expect(find('.public-brand a')).toBeNull();
    answer(check, { status: 'ready', checksLeft: 1, message: 'ok' });
    expect(blocker.querySelector('h2')!.textContent!.trim()).toBe('Sending your page');
    expect(blocker.querySelector('li.is-done')!.textContent).toContain('Checking your page');
    expect(blocker.querySelector('li[aria-current="step"]')!.textContent).toContain('Sending it for marking');
    expect(blocker.querySelector('[role="status"]')!.textContent!.trim()).toBe('Sending your page for marking. Please wait.');

    const submit = call('submit');
    expect(submit.request.headers.get('X-Trial-Token')).toBe(TOKEN);
    expect((submit.request.body.get('file') as File).size).toBe(1);
    answer(submit, { status: 'processing', token: TOKEN }, 202);
    // Straight to the result page, as a real submission: the real progress bar at the top while it is marked, and the visitor's own picture.
    expect(blocker.open).toBeFalse();
    expect(heading()).toBe('Your free result');
    expect(document.activeElement).toBe(find('h1'));
    const progress = () => find('app-analysis-progress')!;
    expect(progress().querySelector('.stage')!.textContent!.replace(/\s+/g, ' ').trim()).toBe('Checking your writing');
    expect(progress().querySelector('[role="progressbar"]')!.getAttribute('aria-valuenow')).toBeNull();
    expect(find<HTMLImageElement>('[data-trial-preview]')!.src).toMatch(/^blob:/);
    expect(text()).toContain('You can close this page and open it again later in this browser.');
    expect(TestBed.inject(UnsavedWorkRegistry).hasWork()).toBeFalse();

    // A new stage never takes the focus from where the visitor put it.
    (document.activeElement as HTMLElement).blur();
    tick(POLL_MS); answer(call('result'), { status: 'processing', progress: { stage: 'corrections', percent: 50, message: 'Analyzing writing corrections' } });
    expect(progress().querySelector('.stage')!.textContent!.replace(/\s+/g, ' ').trim()).toBe('Analyzing writing corrections 50%');
    expect(progress().querySelector('[role="progressbar"]')!.getAttribute('aria-valuenow')).toBe('50');
    expect(document.activeElement).not.toBe(find('h1'));
    find<HTMLElement>('h1')!.focus();
    const header = find('[data-trial-section="header"]');
    tick(POLL_MS); answer(call('result'), { status: 'ready', result });
    expect(heading()).toBe('Your free result');
    expect(find('[data-trial-section="header"]')).toBe(header); // the same page fills in: nothing jumps, the focus stays
    expect(document.activeElement).toBe(find('h1'));
    expect(find('app-analysis-progress')).toBeNull();
    expect(find('[data-trial-ready]')!.textContent!.trim()).toBe('Your result is ready.');
    expect(text()).toContain('+64 more words not marked in the free try');
    tick(POLL_MS * 3); // and no more questions

    const added = Object.keys(localStorage).filter(key => !before.has(key)).sort();
    expect(added).toEqual(['comarker:free-trial-token', 'comarker:free-trial-visitor']);
    expect(JSON.stringify(localStorage)).not.toContain('She go home');
  }));

  for (const [state, status, title, retry] of [
    ['the trial is off', { enabled: false, available: false }, 'The free try is not available right now', false],
    ['it is on but nothing is free', { enabled: true, available: false }, 'No free tries available right now', false],
  ] as const) it(`opening the page while ${state}: a plain message and no form`, fakeAsync(() => {
    open(); answer(call('status'), status);
    expect(heading()).toBe(title);
    expect(find('[data-trial-form]')).toBeNull();
    expect(find('.actions a')!.getAttribute('href')).toBe('/register');
    expect(Boolean(find('.actions button'))).toBe(retry);
  }));

  it('no connection on opening: says so and tries again on request', fakeAsync(() => {
    open(); call('status').error(new ProgressEvent('error')); settle();
    expect(heading()).toBe('We could not reach Rubrilo');
    find('.actions button')!.click(); settle();
    answer(call('status'), { enabled: true, available: true });
    expect(find('[data-trial-form]')).not.toBeNull();
  }));

  for (const [status, code, title, words] of [
    [503, 'TRIAL_UNAVAILABLE', 'The free try is not available right now', 'create a free account'],
    [404, 'TRIAL_NOT_FOUND', 'The free try is not available right now', 'create a free account'],
    [429, 'TRIAL_FULL', 'No free tries left today', "Today's free tries are used up. Try again tomorrow or create a free account."],
    [429, 'TRIAL_ADDRESS_LIMIT', 'No free tries left for your network today', 'Try again tomorrow or create a free account.'],
    [409, 'TRIAL_ALREADY_USED', 'You have already used your free try', 'Create a free account to continue.'],
    [409, 'TRIAL_EXPIRED', 'Your free try has ended', 'Sent too late.'],
  ] as const) it(`start refused with ${code}: ends with "${title}" and never shows the code`, fakeAsync(() => {
    press(); refuse(call('start'), status, code, 'Sent too late.');
    expect(heading()).toBe(title);
    expect(find('[data-trial-message]')!.textContent).toContain(words);
    expect(root().outerHTML).not.toMatch(/TRIAL_/);
    expect(document.activeElement).toBe(find('h1'));
    expect(TestBed.inject(UnsavedWorkRegistry).hasWork()).toBeFalse();
  }));

  for (const [status, code, words] of [
    [409, 'TRIAL_STARTING', 'already starting'], [403, 'TRIAL_CHECK_FAILED', 'could not confirm that you are a person'], [400, 'TRIAL_CONSENT_NEEDED', 'tick the box'],
    [429, 'RATE_LIMITED', 'Too many requests'], [500, 'INTERNAL_X', 'Something went wrong'],
  ] as const) it(`start refused with ${code}: back to the form with the file kept`, fakeAsync(() => {
    press(); refuse(call('start'), status, code);
    expect(notice()).toContain(words);
    expect(find('[data-trial-file]')!.textContent).toContain('Sara Ali essay.jpg');
    expect(button().disabled).toBeFalse();
    expect(root().outerHTML).not.toMatch(/TRIAL_|RATE_LIMITED|INTERNAL_X|SERVER TEXT/);
  }));

  for (const [status, code, words] of [
    [422, 'TRIAL_TEXT_TOO_LONG', 'too long for a free try'], [413, 'TRIAL_FILE_TOO_LARGE', 'The limit is 10 MB'],
    [400, 'TRIAL_TOO_MANY_PAGES', 'up to 2 pages'], [400, 'TRIAL_FILE_INVALID', 'could not open this file'], [400, 'TRIAL_ONE_FILE', 'Choose one file'],
  ] as const) it(`file refused with ${code}: says what is wrong, and another file can be sent in the same try`, fakeAsync(() => {
    pressAndStart(); refuse(call('image-check'), status, code, 'SERVER TEXT', { checksLeft: 1 });
    expect(notice()).toContain(words);
    expect(find('[data-trial-notice]')!.getAttribute('role')).toBe('alert');
    button().click(); settle();
    call('image-check').flush({ data: { status: 'ready', checksLeft: 0, message: '' } }); settle(); // no second start
    answer(call('submit'), { status: 'failed' }, 202);
  }));

  it('too long with no check left: the try has ended', fakeAsync(() => {
    pressAndStart(); refuse(call('image-check'), 422, 'TRIAL_TEXT_TOO_LONG', 'x', { checksLeft: 0 });
    expect(heading()).toBe('This text is too long for a free try');
    expect(text()).toContain('Both file checks of your free try are used.');
  }));

  it('a photo that cannot be read: shows the reason; with no check left the try has ended', fakeAsync(() => {
    pressAndStart(); answer(call('image-check'), { status: 'needs_attention', checksLeft: 1, message: 'The photo is too dark.' });
    expect(notice()).toBe('The photo is too dark. You have one more file check.');
    button().click(); settle();
    answer(call('image-check'), { status: 'try_again', checksLeft: 0, message: 'x' });
    expect(heading()).toBe('Your free try has ended');
    http.expectNone(`${environment.apiUrl}/trial/submit`);
  }));

  it('both checks used already: the try has ended', fakeAsync(() => {
    pressAndStart(); refuse(call('image-check'), 429, 'TRIAL_CHECKS_USED');
    expect(heading()).toBe('Your free try has ended');
  }));

  it('busy: the same button sends the checked file again without a second check', fakeAsync(() => {
    pressAndPass(); refuse(call('submit'), 503, 'TRIAL_BUSY');
    expect(notice()).toContain('Other free tries are being marked right now.');
    button().click(); settle();
    answer(call('submit'), { status: 'failed' }, 202);
  }));

  it('busy, then another file: the new file is checked first', fakeAsync(() => {
    pressAndPass(); refuse(call('submit'), 503, 'TRIAL_BUSY');
    choose(new File(['yy'], 'b.png', { type: 'image/png' }));
    button().click(); settle();
    refuse(call('image-check'), 429, 'TRIAL_CHECKS_USED');
  }));

  it('the server wants the file checked again: the next press checks it', fakeAsync(() => {
    pressAndPass(); refuse(call('submit'), 422, 'TRIAL_CHECK_NEEDED');
    expect(notice()).toContain('Please try again');
    button().click(); settle();
    refuse(call('image-check'), 429, 'TRIAL_CHECKS_USED');
  }));

  it('expired session during the check: says so, forgets the old key and starts again on the next press', fakeAsync(() => {
    pressAndStart(); refuse(call('image-check'), 401, 'TRIAL_SESSION_INVALID');
    expect(notice()).toContain('Your session has ended.');
    expect(localStorage.getItem(TRIAL_TOKEN_KEY)).toBeNull();
    expect(localStorage.getItem(TRIAL_VISITOR_KEY)).not.toBeNull();
    button().click(); settle();
    refuse(call('start'), 429, 'TRIAL_FULL');
  }));

  it('no connection during the check: back to the form; no answer within 4 minutes counts the same', fakeAsync(() => {
    pressAndStart(); call('image-check').error(new ProgressEvent('error')); settle();
    expect(notice()).toContain('Check your internet connection');
    button().click(); settle();
    const slow = call('image-check');
    tick(240_000); settle();
    expect(slow.cancelled).toBeTrue();
    expect(notice()).toContain('Check your internet connection');
  }));

  it('connection lost while sending: goes on when the file did arrive, else back to the form', fakeAsync(() => {
    pressAndPass();
    call('submit').error(new ProgressEvent('error')); settle();
    answer(call('result'), { status: 'reserved' });
    expect(notice()).toContain('Check your internet connection');
    button().click(); settle();
    call('submit').error(new ProgressEvent('error')); settle();
    answer(call('result'), { status: 'processing' });
    expect(heading()).toBe('Your free result');
    expect(find('app-analysis-progress .stage')!.textContent!.trim()).toBe('Checking your writing');
    tick(POLL_MS); answer(call('result'), { status: 'ready', result });
    expect(heading()).toBe('Your free result');
  }));

  it('marking failed: says so plainly', fakeAsync(() => {
    pressAndPass(); answer(call('submit'), { status: 'processing' }, 202);
    tick(POLL_MS); answer(call('result'), { status: 'failed' });
    expect(heading()).toBe('We could not mark your text');
    expect(find('.actions a')!.textContent!.trim()).toBe('Create a free account');
  }));

  it('opened again while it is marked: the result page with the progress, without the picture (it is not kept in this browser)', fakeAsync(() => {
    saved(); open(); answer(call('result'), { status: 'processing', progress: { stage: 'source', percent: 20, message: 'Checking the submitted handwriting' } });
    expect(heading()).toBe('Your free result');
    expect(find('app-analysis-progress .stage')!.textContent!.replace(/\s+/g, ' ').trim()).toBe('Checking the submitted handwriting 20%');
    expect(find('[data-trial-preview]')).toBeNull();
    expect(find('[data-trial-preview-none]')!.textContent!.trim()).toBe('Your file appears here with its marks when the result is ready.');
    expect(find<HTMLDialogElement>('dialog[data-trial-blocker]')?.open ?? false).toBeFalse();
    tick(POLL_MS); answer(call('result'), { status: 'ready', result });
    expect(find('app-analysis-progress')).toBeNull();
  }));

  it('a progress the page cannot use is shown without a percent, never as a number of its own', fakeAsync(() => {
    const stage = () => find('app-analysis-progress .stage')!.textContent!.replace(/\s+/g, ' ').trim();
    const now = () => find('app-analysis-progress [role="progressbar"]')!.getAttribute('aria-valuenow');
    saved(); open(); answer(call('result'), { status: 'processing', progress: { stage: 'x', percent: 'lots', message: 'Analyzing writing corrections' } });
    expect([stage(), now()]).toEqual(['Checking your writing', null]);
    tick(POLL_MS); answer(call('result'), { status: 'processing', progress: { stage: 'x', percent: 30, message: 7 } });
    expect([stage(), now()]).toEqual(['Checking your writing', null]);
    tick(POLL_MS); answer(call('result'), { status: 'processing', progress: { stage: 'x', percent: 30, message: '  ' } });
    expect([stage(), now()]).toEqual(['Checking your writing', null]);
    tick(POLL_MS); answer(call('result'), { status: 'processing', progress: { stage: 'x', percent: 250, message: 'Analyzing writing corrections' } });
    expect(find('app-analysis-progress .stage')!.textContent!.replace(/\s+/g, ' ').trim()).toBe('Analyzing writing corrections 100%');
    tick(POLL_MS); answer(call('result'), { status: 'ready', result });
  }));

  it('no connection while waiting: says so and keeps asking until the result is there', fakeAsync(() => {
    saved(); open(); answer(call('result'), { status: 'processing' });
    tick(POLL_MS); call('result').error(new ProgressEvent('error')); settle();
    expect(find('[data-trial-offline]')!.hidden).toBeFalse();
    tick(POLL_MS * 2); refuse(call('result'), 429, 'RATE_LIMITED');
    expect(find('[data-trial-offline]')!.hidden).toBeTrue();
    tick(POLL_MS * 2); call('result').error(new ProgressEvent('error')); settle();
    tick(POLL_MS * 2); answer(call('result'), { status: 'processing' });
    expect(find('[data-trial-offline]')!.hidden).toBeTrue();
    tick(POLL_MS); answer(call('result'), { status: 'ready', result });
    expect(heading()).toBe('Your free result');
  }));

  it('opened again later in this browser: shows the result at once, with the saved keys and without a new try', fakeAsync(() => {
    saved(); open();
    const request = call('result');
    expect(request.request.headers.get('X-Trial-Visitor')).toBe(VISITOR);
    expect(request.request.headers.get('X-Trial-Token')).toBe(TOKEN);
    answer(request, { status: 'ready', result });
    expect(heading()).toBe('Your free result');
  }));

  it('widens the frame for the result only, and the result still fits a phone', fakeAsync(() => {
    openForm();
    expect(getComputedStyle(find('.shell')!).maxWidth).toBe('800px');
    fixture.destroy();
    saved(); open();
    (fixture.nativeElement as HTMLElement).style.cssText = 'display: block; width: 360px';
    answer(call('result'), { status: 'ready', result });
    expect(getComputedStyle(find('.shell')!).maxWidth).toBe('1240px');
    const shell = find('.shell')!.getBoundingClientRect(), page = find('[data-trial-result]')!.getBoundingClientRect();
    expect(shell.width).toBeLessThanOrEqual(360);
    expect(page.right).toBeLessThanOrEqual(shell.right + 0.5);
  }));

  it('opened again before anything was sent: the form, and the held try is used', fakeAsync(() => {
    saved(); open(); answer(call('result'), { status: 'reserved' });
    choose(); agree(); button().click(); settle();
    refuse(call('image-check'), 429, 'TRIAL_CHECKS_USED');
  }));

  it('opened again after the 7 days: says what the server says', fakeAsync(() => {
    saved(); open(); refuse(call('result'), 409, 'TRIAL_EXPIRED', 'Your free result is no longer available.');
    expect(text()).toContain('Your free result is no longer available.');
  }));

  it('opened again with a key the server does not know: forgets it and shows the form', fakeAsync(() => {
    saved(); open(); refuse(call('result'), 401, 'TRIAL_SESSION_INVALID');
    expect(localStorage.getItem(TRIAL_TOKEN_KEY)).toBeNull();
    answer(call('status'), { enabled: true, available: true });
    expect(find('[data-trial-form]')).not.toBeNull();
  }));

  it('refuses a wrong type, an empty file and a file over 10 MB before anything is sent', fakeAsync(() => {
    openForm(); agree();
    const big = new File(['x'], 'a.pdf', { type: 'application/pdf' }); Object.defineProperty(big, 'size', { value: 10 * 1024 * 1024 + 1 });
    for (const [file, words] of [[new File(['x'], 'a.docx', { type: 'application/msword' }), 'could not open this file'],
      [new File([], 'a.jpg', { type: 'image/jpeg' }), 'could not open this file'], [big, 'The limit is 10 MB']] as const) {
      fixture.componentInstance.choose({ target: { files: [file], value: 'x' } } as unknown as Event); settle();
      expect(notice()).toContain(words);
      expect(button().disabled).toBeTrue();
    }
    choose();
    expect(notice()).toBe('');
    expect(button().disabled).toBeFalse();
  }));

  it('leaving the page stops the questions, and nothing is paid for afterwards', fakeAsync(() => {
    pressAndPass(); answer(call('submit'), { status: 'processing' }, 202);
    fixture.destroy(); tick(POLL_MS * 3);
    http.expectNone(`${environment.apiUrl}/trial/result`);
    removeStorage(TRIAL_TOKEN_KEY);
    press(); const start = call('start');
    fixture.destroy(); start.flush({ data: { token: TOKEN } }); tick();
    http.expectNone(`${environment.apiUrl}/trial/image-check`);
    flush(); discardPeriodicTasks();
  }));
  describe('the crop step, as in the ordinary upload', () => {
    const cropped = new File(['cropped'], 'Sara Ali essay-cropped.jpg', { type: 'image/jpeg' });

    it('a photo opens the crop step first; nothing can be sent and nothing is asked until it is cropped or kept whole', fakeAsync(() => {
      openForm(); agree();
      const photo = choose(undefined, false);
      expect(cropper()?.original).toBe(photo);
      expect(find('app-image-crop h3')!.textContent!.trim()).toBe('Crop your image');
      expect(cropButton('Crop & Continue')).toBeDefined();
      expect(cropButton('Cancel')).toBeUndefined();
      expect(button().disabled).toBeTrue();
      cropButton('Use full image')!.click(); settle();
      expect(cropper()).toBeUndefined();
      expect(cropButton('Crop')).toBeDefined();
      expect(cropButton('Reset to Original')).toBeUndefined();
      expect(button().disabled).toBeFalse();
    }));

    it('"Crop & Continue" sends the cropped picture; "Crop" opens it again where it was; "Reset to Original" sends the whole photo', fakeAsync(() => {
      openForm(); agree();
      const photo = choose(undefined, false);
      cropper()!.applied.emit({ file: cropped, rect: { x: 0.1, y: 0.2, width: 0.5, height: 0.6 } }); settle();
      expect(cropper()).toBeUndefined();
      expect(find('[data-trial-file]')!.textContent).toContain('Sara Ali essay-cropped.jpg');
      cropButton('Crop')!.click(); settle();
      expect(cropper()!.original).toBe(photo);
      expect(cropper()!.initial).toEqual({ x: 0.1, y: 0.2, width: 0.5, height: 0.6 });
      expect(find('app-image-crop h3')!.textContent!.trim()).toBe('Crop Image');
      // A file is chosen, but while the crop is open again nothing is sent: not by the button, not from the code.
      expect(button().disabled).toBeTrue();
      void fixture.componentInstance.send(); settle();
      http.expectNone(() => true);
      cropButton('Cancel')!.click(); settle();
      expect(find('[data-trial-file]')!.textContent).toContain('Sara Ali essay-cropped.jpg');
      button().click(); settle();
      answer(call('start'), { token: TOKEN, expiresAt: 'x' }, 201);
      const check = call('image-check');
      expect((check.request.body.get('file') as File).size).toBe(cropped.size);
      refuse(check, 400, 'TRIAL_FILE_INVALID', 'x', { checksLeft: 1 });
      cropButton('Reset to Original')!.click(); settle();
      expect(cropButton('Reset to Original')).toBeUndefined();
      button().click(); settle();
      const again = call('image-check');
      expect((again.request.body.get('file') as File).size).toBe(photo.size);
      refuse(again, 429, 'TRIAL_CHECKS_USED');
    }));

    it('a PDF has no crop step', fakeAsync(() => {
      openForm(); agree();
      choose(new File(['%PDF-1.7'], 'essay.pdf', { type: 'application/pdf' }), false);
      expect(cropper()).toBeUndefined();
      expect(cropButton('Crop')).toBeUndefined();
      expect(button().disabled).toBeFalse();
    }));

    it('a photo over 10 MB is made smaller first, as in the ordinary upload; over 50 MB, or when it cannot be opened, it is refused', fakeAsync(() => {
      openForm(); agree();
      const page = fixture.componentInstance, smaller = new File(['small'], 'big-compressed.jpg', { type: 'image/jpeg' });
      const big = (megabytes: number, name: string) => { const file = new File(['x'], name, { type: 'image/jpeg' }); Object.defineProperty(file, 'size', { value: megabytes * 1024 * 1024 }); return file; };
      const prepare = spyOn(page as unknown as { prepare(file: File): Promise<File> }, 'prepare').and.resolveTo(smaller);
      const photo = big(12, 'big.jpg');
      choose(photo, false);
      expect(prepare).toHaveBeenCalledOnceWith(photo);
      expect(cropper()!.original).toBe(smaller);
      cropButton('Use full image')!.click(); settle();
      expect(find('[data-trial-file]')!.textContent).toContain('big-compressed.jpg');
      prepare.calls.reset();
      choose(big(51, 'huge.jpg'), false);
      expect(prepare).not.toHaveBeenCalled();
      expect(notice()).toBe('This image is too large to process. Choose a smaller photo.');
      expect([cropper(), button().disabled]).toEqual([undefined, true]);
      prepare.and.rejectWith(new Error('Unable to open this image. Choose another JPG or PNG.'));
      choose(big(12, 'broken.jpg'), false);
      expect(notice()).toBe('Unable to open this image. Choose another JPG or PNG.');
      expect([cropper(), button().disabled]).toEqual([undefined, true]);
    }));

    it('changing a picture that was already checked says that it will be checked again', fakeAsync(() => {
      openForm(); agree();
      choose(undefined, false);
      expect(find('[data-trial-recheck]')).toBeNull(); // nothing is checked yet
      cropButton('Use full image')!.click(); settle();
      button().click(); settle();
      answer(call('start'), { token: TOKEN, expiresAt: 'x' }, 201);
      answer(call('image-check'), { status: 'ready', checksLeft: 1, message: 'ok' });
      refuse(call('submit'), 503, 'TRIAL_BUSY');
      cropButton('Crop')!.click(); settle();
      expect(find('[data-trial-recheck]')!.textContent).toContain('it is checked again');
      cropButton('Cancel')!.click(); settle();
      button().click(); settle(); // the same file: sent without a second check
      answer(call('submit'), { status: 'failed' }, 202);
    }));

    it('with no file check left, it says that a changed picture cannot be checked again', fakeAsync(() => {
      openForm(); agree(); choose(); button().click(); settle();
      answer(call('start'), { token: TOKEN, expiresAt: 'x' }, 201);
      answer(call('image-check'), { status: 'ready', checksLeft: 0, message: 'ok' });
      refuse(call('submit'), 503, 'TRIAL_BUSY');
      cropButton('Crop')!.click(); settle();
      expect(find('[data-trial-recheck]')!.textContent).toContain('a changed picture cannot be checked again');
      cropButton('Cancel')!.click(); settle();
    }));
  });
});
