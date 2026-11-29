import { ComponentFixture, TestBed, fakeAsync, flushMicrotasks, tick } from '@angular/core/testing';
import { Subject, of } from 'rxjs';
import { UploadEssayForm } from './upload-essay-form';
import { ImagePreflightResult, ImagePreflightService } from '../../../../../services/image-preflight.service';
import { SimilarityNoticeService } from '../../../../../services/similarity-notice.service';
import { UnsavedWorkRegistry } from '../../../../../core/app-update/unsaved-work';

// After the crop step (Crop & Continue, Use full image, or a re-crop) the page is frozen with a modal progress dialog until the upload and
// the image check finish: real steps (Uploading, Checking your page), announced, focus inside, Escape and the rest of the page blocked, no
// double submit, a clear error with Retry, and never frozen for more than 90 seconds. Shared by the student, guest and teacher upload flows.
describe('Upload freeze after the crop step', () => {
  let fixture: ComponentFixture<UploadEssayForm>, form: UploadEssayForm, check: jasmine.Spy, streams: Subject<ImagePreflightResult>[];
  const CHECKING: ImagePreflightResult = { ready: false, checks: [], basicChecksPassed: true, sourceReadRequired: true, sourceReadStatus: 'CHECKING' };
  const PASSED: ImagePreflightResult = { ready: true, checks: [], sourceReadRequired: true, sourceReadStatus: 'PASSED', canSubmit: true };
  const SERVICE_DOWN: ImagePreflightResult = { ready: false, checks: [], basicChecksPassed: true, sourceReadRequired: true, sourceReadStatus: 'FAILED_SERVICE',
    canSubmit: false, message: 'Handwriting verification is temporarily unavailable. Please retry the image check.' };
  const rect = { x: .1, y: .1, width: .8, height: .8 };
  const file = (name: string) => new File([name], name + '.png', { type: 'image/png' });
  const host = () => fixture.nativeElement as HTMLElement;
  const dialog = () => host().querySelector<HTMLDialogElement>('dialog.upload-blocker')!;
  const steps = () => Array.from(dialog().querySelectorAll('li')).map(li => `${li.textContent!.replace(/\s+/g, ' ').trim()}${li.getAttribute('aria-current') === 'step' ? ' [current]' : ''}`);
  const button = (label: string) => Array.from(dialog().querySelectorAll('button')).find(b => b.textContent!.trim() === label) as HTMLButtonElement | undefined;
  function select(...files: File[]) {
    const transfer = new DataTransfer(); files.forEach(f => transfer.items.add(f));
    form.onFilesSelected({ target: { files: transfer.files, value: '' } } as unknown as Event);
    fixture.detectChanges();
  }
  const crop = () => { form.applyCrop(form.editingEntry!, { file: file('cropped'), rect }); fixture.detectChanges(); };

  beforeEach(async () => {
    streams = [];
    check = jasmine.createSpy('check').and.callFake(() => { const s = new Subject<ImagePreflightResult>(); streams.push(s); return s; });
    await TestBed.configureTestingModule({ imports: [UploadEssayForm], providers: [{ provide: ImagePreflightService, useValue: { check } },
      { provide: SimilarityNoticeService, useValue: { load: async () => null, markShown: () => undefined, appendTo: () => undefined, shownVersion: null } }] }).compileComponents();
    fixture = TestBed.createComponent(UploadEssayForm); form = fixture.componentInstance; fixture.detectChanges();
  });
  afterEach(() => fixture.destroy());

  it('after Crop & Continue: a modal dialog (the rest of the page is inert) with the real steps, announced, focus inside', fakeAsync(() => {
    select(file('a'));
    expect(dialog().open).toBeFalse();
    crop();
    flushMicrotasks();
    expect(dialog().open).toBeTrue();
    expect(dialog().matches(':modal')).toBeTrue();
    expect(dialog().getAttribute('aria-labelledby')).toBe('upload-blocker-title');
    expect(dialog().querySelector('#upload-blocker-title')!.textContent!.trim()).toBe('Uploading your page');
    expect(steps()).toEqual(['Uploading [current]', 'Checking your page']);
    expect(dialog().querySelector('[role="progressbar"]')).not.toBeNull();
    expect(dialog().querySelector('[role="status"]')!.textContent!.trim()).toBe('Uploading your page. Please wait.');
    expect(dialog().contains(document.activeElement)).toBeTrue();
    expect(check).toHaveBeenCalledTimes(1);
  }));

  it('the handwriting check is the second step; when the check finishes the dialog closes and focus returns to the page', fakeAsync(() => {
    select(file('a'));
    crop();
    streams[0].next(CHECKING); fixture.detectChanges();
    expect(steps()).toEqual(['✓ Uploading, done', 'Checking your page [current]']);
    expect(dialog().querySelector('#upload-blocker-title')!.textContent!.trim()).toBe('Checking your page');
    streams[0].next(PASSED); streams[0].complete(); fixture.detectChanges(); flushMicrotasks();
    expect(dialog().open).toBeFalse();
    expect(form.ready).toBeTrue();
    expect(dialog().contains(document.activeElement)).toBeFalse();
    expect(host().contains(document.activeElement)).toBeTrue();
  }));

  it('several images: the next crop editor waits behind the dialog and gets the focus when it closes', fakeAsync(() => {
    select(file('a'), file('b'));
    crop();
    expect(dialog().open).toBeTrue();
    streams[0].next(PASSED); streams[0].complete(); fixture.detectChanges(); flushMicrotasks();
    expect(dialog().open).toBeFalse();
    expect(document.activeElement).toBe(host().querySelector('app-image-crop h3'));
  }));

  it('"Use full image" freezes the same way', fakeAsync(() => {
    select(file('a'));
    form.useFullImage(form.editingEntry!); fixture.detectChanges(); flushMicrotasks();
    expect(dialog().open).toBeTrue();
    expect(check).toHaveBeenCalledTimes(1);
  }));

  it('Escape does not close it; if the browser closes it anyway it opens again while the upload runs', fakeAsync(() => {
    select(file('a'));
    crop();
    const cancel = new Event('cancel', { cancelable: true });
    dialog().dispatchEvent(cancel);
    expect(cancel.defaultPrevented).toBeTrue();
    dialog().close(); dialog().dispatchEvent(new Event('close')); fixture.detectChanges(); flushMicrotasks();
    expect(dialog().open).toBeTrue();
  }));

  it('keys pressed in the dialog never reach the page behind it (a host that closes on Escape or traps Tab would close the form)', fakeAsync(() => {
    const seen: string[] = [];
    const listener = (event: KeyboardEvent) => seen.push(event.key);
    document.addEventListener('keydown', listener);
    try {
      select(file('a'));
      crop();
      const target = document.activeElement as HTMLElement;
      expect(dialog().contains(target)).toBeTrue();
      const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
      target.dispatchEvent(escape);
      target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
      expect(seen).toEqual([]);
      expect(escape.defaultPrevented).toBeTrue();
      expect(dialog().open).toBeTrue();
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'x', bubbles: true }));
      expect(seen).toEqual(['x']);   // the page's own keys still work when the dialog is not involved
    } finally { document.removeEventListener('keydown', listener); }
  }));

  it('no double submit: applying the crop again does nothing and nothing else on the page can be used', fakeAsync(() => {
    select(file('a'));
    const entry = form.editingEntry!;
    crop();
    form.applyCrop(entry, { file: file('again'), rect }); fixture.detectChanges();
    expect(check).toHaveBeenCalledTimes(1);
    expect(form.ready).toBeFalse();
    const outside = host().querySelector<HTMLElement>('.essay-dropzone')!;
    expect(outside.matches(':modal') || dialog().contains(outside)).toBeFalse();
  }));

  it('leaving is guarded while it runs (UnsavedWork: no update reload, a confirm before leaving), and released afterwards', fakeAsync(() => {
    const unsaved = TestBed.inject(UnsavedWorkRegistry);
    select(file('a'));
    expect(unsaved.hasWork()).toBeFalse();
    crop();
    expect(unsaved.hasWork()).toBeTrue();
    streams[0].next(PASSED); streams[0].complete(); fixture.detectChanges(); flushMicrotasks();
    expect(unsaved.hasWork()).toBeFalse();
  }));

  it('a failed upload: a clear error (alert) with Retry (focused) and Close; Retry starts the steps again', fakeAsync(() => {
    select(file('a'));
    crop();
    streams[0].error(new Error('offline')); fixture.detectChanges(); flushMicrotasks();
    expect(dialog().open).toBeTrue();
    expect(dialog().querySelector('#upload-blocker-title')!.textContent!.trim()).toBe('We could not finish checking your page');
    expect(dialog().querySelector('[role="alert"]')!.textContent!.trim()).toBe('Your page could not be uploaded or checked. Check your connection and try again.');
    expect(document.activeElement).toBe(button('Retry')!);
    button('Retry')!.click(); fixture.detectChanges(); flushMicrotasks();
    expect(check).toHaveBeenCalledTimes(2);
    expect(steps()).toEqual(['Uploading [current]', 'Checking your page']);
    streams[1].next(PASSED); streams[1].complete(); fixture.detectChanges(); flushMicrotasks();
    expect(dialog().open).toBeFalse();
    expect(form.ready).toBeTrue();
  }));

  it('the handwriting service unavailable is an error with Retry too; Close unfreezes and leaves the page Retry in the list', fakeAsync(() => {
    const unsaved = TestBed.inject(UnsavedWorkRegistry);
    select(file('a'));
    crop();
    streams[0].next(SERVICE_DOWN); streams[0].complete(); fixture.detectChanges(); flushMicrotasks();
    expect(dialog().querySelector('[role="alert"]')!.textContent!.trim()).toBe('The handwriting check is not available right now. Please try again in a moment.');
    button('Close')!.click(); fixture.detectChanges(); flushMicrotasks();
    expect(dialog().open).toBeFalse();
    expect(unsaved.hasWork()).toBeFalse();
    expect(Array.from(host().querySelectorAll('button')).some(b => b.textContent!.trim() === 'Retry image check')).toBeTrue();
  }));

  it('a poor image (the check finished: not a service failure) closes the dialog; the list says what to fix', fakeAsync(() => {
    select(file('a'));
    crop();
    streams[0].next({ ready: false, checks: [{ id: 'clarity', label: 'Clarity', required: true, status: 'fail', message: 'Too blurry.' }], sourceReadStatus: 'FAILED_IMAGE' });
    streams[0].complete(); fixture.detectChanges(); flushMicrotasks();
    expect(dialog().open).toBeFalse();
  }));

  it('never frozen for more than 90 seconds: then "Try again" or "Keep waiting" (the check goes on, unfrozen)', fakeAsync(() => {
    const unsaved = TestBed.inject(UnsavedWorkRegistry);
    select(file('a'));
    crop();
    streams[0].next(CHECKING); fixture.detectChanges();
    tick(89_999); fixture.detectChanges();
    expect(button('Keep waiting')).toBeUndefined();
    tick(1); fixture.detectChanges(); flushMicrotasks();
    expect(dialog().open).toBeTrue();
    expect(dialog().querySelector('#upload-blocker-title')!.textContent!.trim()).toBe('This is taking longer than usual');
    expect(document.activeElement).toBe(button('Try again')!);
    button('Keep waiting')!.click(); fixture.detectChanges(); flushMicrotasks();
    expect(dialog().open).toBeFalse();
    expect(unsaved.hasWork()).toBeFalse();
    expect(streams[0].observed).toBeTrue();                     // the check was not cancelled
    streams[0].next(PASSED); streams[0].complete(); fixture.detectChanges();
    expect(form.ready).toBeTrue();
  }));

  it('after 90 seconds "Try again" cancels the slow check and starts a new one, frozen again', fakeAsync(() => {
    select(file('a'));
    crop();
    tick(90_000); fixture.detectChanges(); flushMicrotasks();
    button('Try again')!.click(); fixture.detectChanges(); flushMicrotasks();
    expect(streams[0].observed).toBeFalse();
    expect(check).toHaveBeenCalledTimes(2);
    expect(dialog().open).toBeTrue();
    expect(steps()).toEqual(['Uploading [current]', 'Checking your page']);
    streams[1].next(PASSED); streams[1].complete(); fixture.detectChanges(); flushMicrotasks();
    expect(dialog().open).toBeFalse();
  }));

  it('a PDF (no crop step) does not freeze the page; a synchronous check closes at once', fakeAsync(() => {
    check.and.returnValue(of(PASSED));
    const transfer = new DataTransfer(); transfer.items.add(new File(['%PDF'], 'a.pdf', { type: 'application/pdf' }));
    form.onFilesSelected({ target: { files: transfer.files, value: '' } } as unknown as Event); fixture.detectChanges(); flushMicrotasks();
    expect(dialog().open).toBeFalse();
    select(file('b'));
    crop(); flushMicrotasks();
    expect(dialog().open).toBeFalse();
    expect(form.ready).toBeTrue();
  }));

  it('destroyed while frozen: the timer and the leave guard are released', fakeAsync(() => {
    const unsaved = TestBed.inject(UnsavedWorkRegistry);
    select(file('a'));
    crop();
    fixture.destroy();
    expect(unsaved.hasWork()).toBeFalse();
    tick(90_000);
  }));
});
