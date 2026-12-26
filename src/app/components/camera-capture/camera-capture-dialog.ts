import { AfterViewInit, Component, ElementRef, EventEmitter, Injector, OnDestroy, Output, ViewChild, afterNextRender, inject, signal } from '@angular/core';
import { CAMERA_SUPPORT, cameraErrorMessage } from './camera-support';

type CameraState = 'starting' | 'live' | 'review' | 'error';

/**
 * "Take photo" on a computer: the page opens the webcam itself (phones and tablets use their camera app through the file input instead).
 * One photo at a time: Take photo, then Use photo or Retake. A refused permission, a missing camera or a camera in use by another app get a
 * plain sentence and "Choose a file instead". A modal dialog (Escape cancels); the camera is switched off as soon as it closes. The photo
 * leaves as a JPEG file and goes through the same crop step and page check as a chosen image. Fixed text only.
 */
@Component({
  selector: 'app-camera-capture-dialog',
  templateUrl: './camera-capture-dialog.html',
  styleUrl: './camera-capture-dialog.css',
})
export class CameraCaptureDialog implements AfterViewInit, OnDestroy {
  @Output() captured = new EventEmitter<File>();
  @Output() closed = new EventEmitter<void>();
  @Output() fileInstead = new EventEmitter<void>();
  @ViewChild('dialog') private dialog!: ElementRef<HTMLDialogElement>;
  @ViewChild('video') private video!: ElementRef<HTMLVideoElement>;

  private camera = inject(CAMERA_SUPPORT);
  private host = inject(ElementRef) as ElementRef<HTMLElement>;
  private injector = inject(Injector);
  private stream: MediaStream | null = null;
  private photo: Blob | null = null;
  private done = false;

  readonly state = signal<CameraState>('starting');
  readonly error = signal('');
  readonly canRetry = signal(true);
  readonly photoUrl = signal<string | null>(null);
  readonly status = signal('Starting the camera.');

  ngAfterViewInit(): void {
    const dialog = this.dialog.nativeElement;
    if (typeof dialog.showModal === 'function' && !dialog.open) dialog.showModal();
    void this.start();
  }

  ngOnDestroy(): void { this.done = true; this.stop(); this.dropPhoto(); }

  async start(): Promise<void> {
    this.state.set('starting'); this.error.set(''); this.status.set('Starting the camera.');
    let stream: MediaStream;
    try { stream = await this.camera.open(); }
    catch (error) {
      if (this.done) return;
      const { message, retry } = cameraErrorMessage(error);
      this.error.set(message); this.canRetry.set(retry); this.state.set('error'); this.status.set(message);
      this.focus('[data-camera-file]');
      return;
    }
    if (this.done) { stream.getTracks().forEach(track => track.stop()); return; }
    this.stream = stream;
    const video = this.video.nativeElement;
    video.srcObject = stream;
    // Not awaited: play() may stay pending (a tab in the background, a camera still warming up); autoplay shows the picture when it comes.
    void video.play()?.catch(() => undefined);
    this.state.set('live'); this.status.set('The camera is on. Hold the page flat and press Take photo.');
    this.focus('[data-camera-capture]');
  }

  async capture(): Promise<void> {
    if (this.state() !== 'live') return;
    const blob = await this.snapshot();
    if (this.done) return;
    if (!blob) { this.status.set('The photo could not be taken. Please try again.'); return; }
    this.photo = blob; this.photoUrl.set(URL.createObjectURL(blob));
    this.state.set('review'); this.status.set('Photo taken. Use it, or take it again.');
    this.focus('[data-camera-use]');
  }

  /** The picture the camera shows now, as a JPEG at the camera's full size. Null before the camera has sent a picture. */
  snapshot(): Promise<Blob | null> {
    const video = this.video.nativeElement;
    if (!video.videoWidth || !video.videoHeight) return Promise.resolve(null);
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth; canvas.height = video.videoHeight;
    const context = canvas.getContext('2d');
    if (!context) return Promise.resolve(null);
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    return new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.92));
  }

  retake(): void {
    this.dropPhoto();
    this.state.set('live'); this.status.set('The camera is on. Press Take photo.');
    this.focus('[data-camera-capture]');
  }

  use(): void {
    if (!this.photo) return;
    const file = new File([this.photo], `camera-photo-${Date.now()}.jpg`, { type: 'image/jpeg' });
    this.finish();
    this.captured.emit(file);
  }

  cancel(): void { this.finish(); this.closed.emit(); }

  /** Emitted inside the button press, so the page can open its file picker at once (a picker opened later may be refused). */
  chooseFile(): void { this.finish(); this.fileInstead.emit(); }

  /** Escape: the same as Cancel (the camera is switched off). */
  onCancelEvent(event: Event): void { event.preventDefault(); this.cancel(); }

  private finish(): void {
    if (this.done) return;
    this.done = true;
    this.stop(); this.dropPhoto();
    const dialog = this.dialog?.nativeElement;
    if (dialog?.open) dialog.close();
  }
  private stop(): void {
    this.stream?.getTracks().forEach(track => track.stop());
    this.stream = null;
    const video = this.video?.nativeElement;
    if (video) video.srcObject = null;
  }
  private dropPhoto(): void {
    const url = this.photoUrl();
    if (url) URL.revokeObjectURL(url);
    this.photoUrl.set(null); this.photo = null;
  }
  private focus(selector: string): void {
    afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>(selector)?.focus(), { injector: this.injector });
  }
}
