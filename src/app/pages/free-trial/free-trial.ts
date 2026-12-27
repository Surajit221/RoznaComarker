import { Component, ElementRef, OnDestroy, OnInit, afterNextRender, inject, Injector, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ImageCrop } from '../../components/image-crop/image-crop';
import { CameraCaptureDialog } from '../../components/camera-capture/camera-capture-dialog';
import { CAMERA_SUPPORT } from '../../components/camera-capture/camera-support';
import { compressOversizedOriginal, type AppliedCrop, type CropRect } from '../../components/image-crop/image-crop.util';
import { UnsavedWorkRegistry } from '../../core/app-update/unsaved-work';
import { backendAccountRole } from '../../auth/backend-token.util';
import { FreeTrialStatusService } from '../../services/free-trial-status.service';
import { PublicBrand } from '../../shared/public-brand/public-brand';
import { FreeTrialApi, TRIAL_FILE_TYPES, TRIAL_MAX_MB, TRIAL_MAX_PAGES, TrialProgress, TrialResult, TrialState, trialErrorCode } from './free-trial-api';
import { FREE_TRIAL_CONSENT } from './free-trial-consent';
import { FreeTrialResult } from './free-trial-result';

/** The file check and the sending, in the real upload's panel. The marking itself is waited for on the result page, as for a real submission. */
type Step = 'check' | 'send';
interface Message { title: string; text: string; retry?: boolean; link?: { url: string; label: string }; }

export const POLL_MS = 5000;
/** The photo types that get the crop step (a PDF does not), and the largest photo that is made smaller instead of refused: as in the ordinary upload. */
const PHOTO_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_PHOTO_MB = 50;
const SENDING = 'free-trial';
const ACCOUNT = 'Create a free account to continue.';
/** The try cannot go on: a page of its own. */
const ENDINGS: Readonly<Record<string, Message>> = {
  TRIAL_UNAVAILABLE: { title: 'The free try is not available right now', text: 'Please come back later, or create a free account.' },
  TRIAL_FULL: { title: 'No free tries left today', text: "Today's free tries are used up. Try again tomorrow or create a free account." },
  TRIAL_ADDRESS_LIMIT: { title: 'No free tries left for your network today', text: 'Too many free tries came from your network today. Try again tomorrow or create a free account.' },
  TRIAL_ALREADY_USED: { title: 'You have already used your free try', text: ACCOUNT },
  TRIAL_CHECKS_USED: { title: 'Your free try has ended', text: `Both file checks of your free try are used. ${ACCOUNT}` },
  FAILED: { title: 'We could not mark your text', text: `Something went wrong while your text was being marked, and the free try cannot be repeated. We are sorry. ${ACCOUNT}` },
  UNREACHABLE: { title: 'We could not reach Rubrilo', text: 'Check your internet connection and try again.', retry: true },
};
/** The visitor can go on: shown above the form, with the chosen file kept. */
const NOTICES: Readonly<Record<string, string>> = {
  TRIAL_TEXT_TOO_LONG: 'This text is too long for a free try, please upload a shorter one.',
  TRIAL_BUSY: 'Other free tries are being marked right now. Your file is checked. Please press the button again in a few minutes.',
  TRIAL_STARTING: 'Your free try is already starting. Please try again in a minute.',
  TRIAL_SESSION_INVALID: 'Your session has ended. Please press the button to start again.',
  TRIAL_CHECK_FAILED: 'We could not confirm that you are a person. Please try again.',
  TRIAL_CONSENT_NEEDED: 'Please tick the box to agree, then press the button again.',
  TRIAL_FILE_TOO_LARGE: `The file is too large. The limit is ${TRIAL_MAX_MB} MB.`,
  TRIAL_ONE_FILE: 'Choose one file.',
  TRIAL_FILE_INVALID: 'We could not open this file. Choose a PDF, JPG, PNG or WEBP file.',
  TRIAL_TOO_MANY_PAGES: `A free try covers up to ${TRIAL_MAX_PAGES} pages. Choose a shorter file.`,
  RATE_LIMIT: 'Too many requests. Please wait a few minutes and try again.',
  NETWORK: 'We could not reach Rubrilo. Check your internet connection and try again.',
  OTHER: 'Something went wrong. Please try again in a few minutes.',
};

/**
 * /try: one free try without an account. The visitor agrees, chooses a file and presses one button; only then is a try reserved, the file
 * checked and sent. A try that was sent is found again in this browser (see TRIAL_TOKEN_KEY), so the page can be closed while it is marked.
 */
@Component({
  selector: 'app-free-trial',
  imports: [FreeTrialResult, ImageCrop, PublicBrand, RouterLink, CameraCaptureDialog],
  templateUrl: './free-trial.html',
  styleUrls: ['./free-trial.css', '../../components/upload-blocker/upload-blocker.css'],
})
export class FreeTrialPage implements OnInit, OnDestroy {
  private readonly api = inject(FreeTrialApi);
  private readonly status = inject(FreeTrialStatusService);
  private readonly unsaved = inject(UnsavedWorkRegistry);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private timer: ReturnType<typeof setTimeout> | undefined;
  private closed = false;
  /** Passed the check: sending it again after "busy" needs no second check. */
  readonly checkedFile = signal<File | null>(null);
  /** How many file checks were left after that check. */
  readonly checksLeft = signal(0);

  readonly consentText = FREE_TRIAL_CONSENT;
  readonly maxMb = TRIAL_MAX_MB;
  readonly maxPages = TRIAL_MAX_PAGES;
  readonly accept = [...TRIAL_FILE_TYPES.keys()].join(',');
  readonly steps: readonly { id: Step; label: string }[] = [{ id: 'check', label: 'Checking your page' }, { id: 'send', label: 'Sending it for marking' }];

  readonly view = signal<'loading' | 'form' | 'result' | 'message'>('loading');
  /** The file is on its way (checked, then sent): the real upload's panel freezes the page, as in upload-essay-form. */
  readonly sending = signal(false);
  /** While it is marked: the real page's stage from the server, and the file that was sent (shown from this browser's memory). */
  readonly progress = signal<TrialProgress | null>(null);
  readonly preview = signal<File | null>(null);
  private readonly blocker = viewChild<ElementRef<HTMLDialogElement>>('blocker');
  readonly step = signal<Step>('check');
  readonly message = signal<Message>(ENDINGS['TRIAL_UNAVAILABLE']);
  readonly notice = signal('');
  readonly offline = signal(false);
  readonly agreed = signal(false);
  readonly file = signal<File | null>(null);
  readonly result = signal<TrialResult | null>(null);
  /** The crop step of a photo, as in the ordinary upload: the photo as chosen (made smaller when over 10 MB), and the crop that was applied. */
  readonly photo = signal<File | null>(null);
  readonly crop = signal<CropRect | undefined>(undefined);
  /** 'first': right after choosing ("Crop & Continue" or "Use full image"); 'again': the "Crop" button. */
  readonly cropping = signal<'first' | 'again' | null>(null);
  readonly preparing = signal(false);
  /** "Take photo" (one photo: the try is one file). Phones and tablets open their camera app; a computer with a webcam opens it in a dialog. */
  private readonly camera = inject(CAMERA_SUPPORT);
  readonly nativeCamera = this.camera.nativeCapture();
  readonly webcamAvailable = signal(false);
  readonly webcamOpen = signal(false);
  private readonly fileInput = viewChild<ElementRef<HTMLInputElement>>('trialFile');
  private readonly cameraInput = viewChild<ElementRef<HTMLInputElement>>('trialCamera');
  /** Counts the choices, so a photo still being made smaller is dropped when another one was chosen meanwhile. */
  private chosen = 0;

  ngOnInit(): void {
    void this.open();
    if (!this.nativeCamera) void this.camera.hasWebcam().then(found => { if (found && !this.closed) this.webcamAvailable.set(true); });
  }
  ngOnDestroy(): void {
    this.closed = true;
    clearTimeout(this.timer);
    this.unsaved.clear(SENDING);
  }

  stepState(id: Step): 'done' | 'now' | 'next' {
    const order = this.steps.map(step => step.id), distance = order.indexOf(id) - order.indexOf(this.step());
    return distance < 0 ? 'done' : distance === 0 ? 'now' : 'next';
  }

  /** An earlier try of this browser first, then whether a new one is possible. */
  async open(): Promise<void> {
    this.view.set('loading');
    try {
      if (this.api.hasTry) {
        const found = await this.earlierTry();
        if (found) return this.follow(found);
      }
      const role = backendAccountRole();
      if ((role === 'teacher' || role === 'student') && await this.keptInAccount(role)) return;
      const { enabled, available } = await this.status.read();
      if (available) this.show('form');
      // The status does not say whether the day is full or something else is wrong, so neither does the page.
      else this.end(enabled ? { title: 'No free tries available right now', text: 'Please try again tomorrow or create a free account.' } : ENDINGS['TRIAL_UNAVAILABLE']);
    } catch (error) { this.end(this.ending(error) ?? ENDINGS['UNREACHABLE']); }
  }

  /** Signed in with a kept try: this page says where it is, instead of an empty form that looks as if it was deleted. */
  private async keptInAccount(role: 'teacher' | 'student'): Promise<boolean> {
    const kept = await this.api.kept().catch(() => []); // a fault here never blocks the free try
    if (!kept.length) return false;
    this.end({ title: 'Your free try is in your account', text: 'It stays there until you delete it or delete your account.',
      link: { url: `/${role}/free-try`, label: 'Open your free try' } });
    return true;
  }

  /** A photo goes to the crop step first (made smaller first when it is over 10 MB); a PDF is ready to send at once. */
  async choose(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    await this.chooseFile(input.files?.[0] ?? null, () => { input.value = ''; });
  }

  /** The camera, from the button press itself (a picker opened later may be refused on phones). A computer: the webcam dialog. */
  openCamera(): void {
    if (this.cropping() || this.preparing()) return;
    if (this.nativeCamera) {
      const input = this.cameraInput()?.nativeElement;
      if (!input) return;
      input.value = ''; input.click();
    } else if (this.webcamAvailable()) this.webcamOpen.set(true);
  }
  /** A photo from the camera app replaces any chosen file, as choosing another file does. Cancelling changes nothing. */
  async takePhoto(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement, file = input.files?.[0] ?? null;
    input.value = '';
    if (!file) return;
    this.clearFileInput();
    await this.chooseFile(file, () => undefined);
  }
  async webcamPhoto(file: File): Promise<void> {
    this.webcamOpen.set(false);
    this.clearFileInput();
    await this.chooseFile(file, () => undefined);
  }
  webcamClosed(): void { this.webcamOpen.set(false); }
  /** "Choose a file instead" (no camera, or access blocked): the file picker, in the same button press. */
  webcamFileInstead(): void {
    this.webcamOpen.set(false);
    const input = this.fileInput()?.nativeElement;
    if (input) { input.value = ''; input.click(); }
  }
  private clearFileInput(): void { const input = this.fileInput()?.nativeElement; if (input) input.value = ''; }

  private async chooseFile(file: File | null, reset: () => void): Promise<void> {
    const choice = ++this.chosen, isPhoto = PHOTO_TYPES.has(file?.type ?? '');
    const problem = !file ? '' : !TRIAL_FILE_TYPES.has(file.type) || !file.size ? NOTICES['TRIAL_FILE_INVALID']
      : isPhoto && file.size > MAX_PHOTO_MB * 1024 * 1024 ? 'This image is too large to process. Choose a smaller photo.'
      : !isPhoto && file.size > TRIAL_MAX_MB * 1024 * 1024 ? NOTICES['TRIAL_FILE_TOO_LARGE'] : '';
    this.photo.set(null); this.crop.set(undefined); this.cropping.set(null);
    this.notice.set(problem);
    this.file.set(problem || isPhoto ? null : file);
    if (problem) { reset(); return; }
    if (!file || !isPhoto) return;
    let photo = file;
    if (file.size > TRIAL_MAX_MB * 1024 * 1024) {
      this.preparing.set(true);
      try { photo = await this.prepare(file); }
      catch (error) {
        reset();
        this.notice.set(error instanceof Error && error.message ? error.message : 'This image could not be prepared. Choose another photo.');
        return;
      } finally { this.preparing.set(false); }
      if (this.closed || choice !== this.chosen) return; // another file was chosen meanwhile
    }
    this.photo.set(photo);
    this.cropping.set('first');
  }

  /** A photo over the upload limit is made smaller, not refused (the ordinary upload's helper). */
  prepare(file: File): Promise<File> { return compressOversizedOriginal(file); }

  applyCrop(applied: AppliedCrop): void {
    this.file.set(applied.file); this.crop.set(applied.rect);
    this.endCrop();
  }
  /** "Use full image" (the first crop step) and "Reset to Original": the photo as chosen. */
  useFullImage(): void {
    this.file.set(this.photo()); this.crop.set(undefined);
    this.endCrop();
  }
  /** The "Crop" button: the editor again, where the last crop was. */
  openCrop(): void { if (this.photo() && !this.cropping()) this.cropping.set('again'); }
  /** "Cancel" (only after the first step): the file stays as it was. */
  cancelCrop(): void { this.endCrop(); }
  private endCrop(): void {
    this.cropping.set(null);
    afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>('[data-trial-crop-actions] button')?.focus(), { injector: this.injector });
  }

  async send(): Promise<void> {
    const file = this.file();
    if (!this.agreed() || !file || this.cropping() || this.preparing() || this.view() !== 'form') return;
    this.notice.set('');
    this.step.set('check');
    this.openBlocker();
    this.unsaved.register(SENDING, 'Your file is still being sent. Leave this page?');
    try {
      if (!this.api.hasTry) await this.api.start(this.agreed());
      if (this.closed) return; // nothing is paid for after the visitor has left
      if (this.checkedFile() !== file && !(await this.passes(file))) return;
      if (this.closed) return;
      this.step.set('send');
      const state = await this.sent(file);
      this.preview.set(file);
      this.closeBlocker();
      this.follow(state);
    } catch (error) { this.closeBlocker(); this.refused(error); }
    finally { this.unsaved.clear(SENDING); this.closeBlocker(); }
  }

  /** Keys in the panel never reach the page behind it, and Escape does nothing there (as in upload-essay-form). */
  blockerKeydown(event: KeyboardEvent): void {
    event.stopPropagation();
    if (event.key === 'Escape') event.preventDefault();
  }
  /** The browser closed the panel by itself: open it again while the file is still on its way. */
  blockerClosed(): void { if (this.sending() && !this.closed) queueMicrotask(() => { if (this.sending() && !this.closed) this.openBlocker(); }); }

  private openBlocker(): void {
    this.sending.set(true);
    const dialog = this.blocker()?.nativeElement;
    if (!dialog) return;
    if (!dialog.open) { if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', ''); }
    dialog.querySelector<HTMLElement>('h2')?.focus();
  }
  private closeBlocker(): void {
    if (!this.sending()) return;
    this.sending.set(false);
    const dialog = this.blocker()?.nativeElement;
    if (dialog?.open) dialog.close();
  }

  /** The paid check of the file. When it did not pass, the page already says why. */
  private async passes(file: File): Promise<boolean> {
    const check = await this.api.check(file);
    if (check.status === 'ready') { this.checkedFile.set(file); this.checksLeft.set(check.checksLeft); return true; }
    if (check.checksLeft > 0) this.back(`${check.message} You have one more file check.`);
    else this.end(ENDINGS['TRIAL_CHECKS_USED']);
    return false;
  }

  /** When the answer is lost, the file may still have arrived: then the try goes on instead of asking for it again. */
  private async sent(file: File): Promise<TrialState> {
    try { return await this.api.submit(file); }
    catch (error) {
      if (trialErrorCode(error) !== 'NETWORK') throw error;
      const state = await this.api.result().catch(() => null);
      if (!state || state.status === 'reserved') throw error;
      return state;
    }
  }

  private async earlierTry(): Promise<TrialState | null> {
    try { return await this.api.result(); }
    catch (error) {
      if (trialErrorCode(error) !== 'TRIAL_SESSION_INVALID') throw error;
      this.api.forgetTry();
      return null;
    }
  }

  private follow(state: TrialState): void {
    if (this.closed) return;
    this.offline.set(false);
    if (state.status === 'reserved') return this.show('form');
    if (state.status === 'failed') return this.end(ENDINGS['FAILED']);
    // The result page from the start, as a real submission: the progress until the result is there, then the same page fills in.
    if (state.status === 'ready' && state.result) { this.progress.set(null); this.result.set(state.result); }
    else this.progress.set(state.progress ?? null);
    if (this.view() !== 'result') this.show('result');
    if (state.status !== 'ready' || !state.result) this.timer = setTimeout(() => void this.poll(), POLL_MS);
  }

  private async poll(): Promise<void> {
    try { this.follow(await this.api.result()); }
    catch (error) {
      if (this.closed) return;
      const ending = this.ending(error);
      if (ending) return this.end(ending);
      if (trialErrorCode(error) === 'TRIAL_SESSION_INVALID') return this.refused(error);
      // The marking goes on without this page: keep asking.
      this.offline.set(trialErrorCode(error) === 'NETWORK');
      this.timer = setTimeout(() => void this.poll(), POLL_MS * 2);
    }
  }

  private refused(error: unknown): void {
    if (this.closed) return;
    const ending = this.ending(error), code = trialErrorCode(error);
    if (ending) return this.end(ending);
    if (code === 'TRIAL_SESSION_INVALID') this.api.forgetTry();
    if (code === 'TRIAL_CHECK_NEEDED') this.checkedFile.set(null);
    const checksLeft: unknown = (error as { error?: { data?: { checksLeft?: unknown } } })?.error?.data?.checksLeft;
    if (code === 'TRIAL_TEXT_TOO_LONG' && checksLeft === 0) {
      return this.end({ title: 'This text is too long for a free try', text: `Both file checks of your free try are used. ${ACCOUNT}` });
    }
    this.back(NOTICES[code] ?? NOTICES['OTHER']);
  }

  private ending(error: unknown): Message | null {
    const code = trialErrorCode(error);
    // While the trial is switched off the server does not know its addresses.
    if (code === 'TRIAL_NOT_FOUND') return ENDINGS['TRIAL_UNAVAILABLE'];
    if (code === 'TRIAL_EXPIRED') {
      // Two cases with one code; the server's sentence says which one (nothing sent in time, or the result was deleted).
      const text: unknown = (error as { error?: { message?: unknown } }).error?.message;
      return { title: 'Your free try has ended', text: typeof text === 'string' && text ? text : ACCOUNT };
    }
    return code.startsWith('TRIAL_') ? ENDINGS[code] ?? null : null;
  }

  private back(notice: string): void { if (this.closed) return; this.notice.set(notice); this.show('form'); }
  private end(message: Message): void { if (this.closed) return; this.message.set(message); this.show('message'); }
  /** The new heading gets the focus, so that a keyboard or screen-reader user is told what changed. Not on the first view of the page. */
  private show(view: 'form' | 'result' | 'message'): void {
    const first = this.view() === 'loading';
    this.view.set(view);
    if (!first) afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>('h1')?.focus(), { injector: this.injector });
  }
}
