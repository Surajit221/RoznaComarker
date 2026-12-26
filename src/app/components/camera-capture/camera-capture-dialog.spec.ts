import { ComponentFixture, TestBed } from '@angular/core/testing';
import { CameraCaptureDialog } from './camera-capture-dialog';
import { CAMERA_SUPPORT, CameraSupport, cameraErrorMessage } from './camera-support';

/** A real camera-like stream: a canvas with something drawn on it (works in headless Chrome, no device needed). */
function fakeStream(): MediaStream {
  const canvas = document.createElement('canvas'); canvas.width = 320; canvas.height = 240;
  const context = canvas.getContext('2d')!; context.fillStyle = '#336699'; context.fillRect(0, 0, 320, 240);
  return canvas.captureStream(10);
}
const named = (name: string) => Object.assign(new Error(name), { name });

describe('CameraCaptureDialog (webcam on a computer)', () => {
  let fixture: ComponentFixture<CameraCaptureDialog>;
  let component: CameraCaptureDialog;
  let camera: jasmine.SpyObj<CameraSupport>;
  let stream: MediaStream;
  const root = () => fixture.nativeElement as HTMLElement;
  const find = <T extends HTMLElement>(selector: string) => root().querySelector<T>(selector);
  const dialog = () => find<HTMLDialogElement>('dialog')!;
  const settle = async () => { await fixture.whenStable(); fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges(); };
  const live = () => stream.getTracks().filter(track => track.readyState === 'live').length;

  async function create(open: () => Promise<MediaStream>): Promise<void> {
    camera = jasmine.createSpyObj<CameraSupport>('camera', ['nativeCapture', 'hasWebcam', 'open']);
    camera.open.and.callFake(open);
    TestBed.configureTestingModule({ imports: [CameraCaptureDialog], providers: [{ provide: CAMERA_SUPPORT, useValue: camera }] });
    fixture = TestBed.createComponent(CameraCaptureDialog);
    document.body.appendChild(fixture.nativeElement);
    component = fixture.componentInstance;
    fixture.detectChanges();
    await settle();
  }
  beforeEach(() => { stream = fakeStream(); });
  afterEach(() => { fixture?.destroy(); stream.getTracks().forEach(track => track.stop()); });

  it('opens as a modal dialog, starts the camera and offers Take photo', async () => {
    await create(async () => stream);
    expect(dialog().open).toBeTrue();
    expect(dialog().getAttribute('aria-labelledby')).toBe('camera-dialog-title');
    expect(find('#camera-dialog-title')!.textContent!.trim()).toBe('Take a photo of the page');
    expect(component.state()).toBe('live');
    expect(find<HTMLVideoElement>('video')!.srcObject).toBe(stream);
    expect(find('[data-camera-capture]')!.textContent!.trim()).toBe('Take photo');
    expect(find('[data-camera-status]')!.getAttribute('aria-live')).toBe('polite');
    expect(find('[data-camera-status]')!.textContent).toContain('The camera is on');
  });

  it('takes a real picture from the camera, then Use photo sends one JPEG file and switches the camera off', async () => {
    await create(async () => stream);
    const video = find<HTMLVideoElement>('video')!;
    for (let wait = 0; wait < 50 && !video.videoWidth; wait++) await new Promise(resolve => setTimeout(resolve, 20));
    expect(video.videoWidth).toBe(320);
    await component.capture(); await settle();
    expect(component.state()).toBe('review');
    expect(find<HTMLImageElement>('[data-camera-photo]')!.src).toMatch(/^blob:/);
    let sent: File | null = null;
    component.captured.subscribe(file => { sent = file; });
    find<HTMLButtonElement>('[data-camera-use]')!.click(); await settle();
    expect(sent).not.toBeNull();
    expect(sent!.type).toBe('image/jpeg');
    expect(sent!.name).toMatch(/^camera-photo-\d+\.jpg$/);
    expect(sent!.size).toBeGreaterThan(0);
    expect(live()).toBe(0);
    expect(dialog().open).toBeFalse();
  });

  it('Retake drops the photo and goes back to the live camera', async () => {
    await create(async () => stream);
    spyOn(component, 'snapshot').and.resolveTo(new Blob(['jpeg'], { type: 'image/jpeg' }));
    await component.capture(); await settle();
    const url = find<HTMLImageElement>('[data-camera-photo]')!.src;
    const revoke = spyOn(URL, 'revokeObjectURL').and.callThrough();
    find<HTMLButtonElement>('[data-camera-retake]')!.click(); await settle();
    expect(revoke).toHaveBeenCalledWith(url);
    expect(component.state()).toBe('live');
    expect(find('[data-camera-photo]')).toBeNull();
    expect(live()).toBe(1);
  });

  it('a picture that is not there yet is not sent: it says so and stays on the camera', async () => {
    await create(async () => stream);
    spyOn(component, 'snapshot').and.resolveTo(null);
    await component.capture(); await settle();
    expect(component.state()).toBe('live');
    expect(find('[data-camera-status]')!.textContent).toContain('could not be taken');
  });

  it('Cancel and Escape switch the camera off and close without a photo', async () => {
    await create(async () => stream);
    let closed = 0, sent = 0;
    component.closed.subscribe(() => closed++); component.captured.subscribe(() => sent++);
    dialog().dispatchEvent(new Event('cancel', { cancelable: true })); await settle();
    expect([closed, sent, live()]).toEqual([1, 0, 0]);
    expect(dialog().open).toBeFalse();
  });

  it('access blocked: the reason, Try again and Choose a file instead (which closes in the same press)', async () => {
    await create(() => Promise.reject(named('NotAllowedError')));
    expect(component.state()).toBe('error');
    expect(find('[data-camera-error]')!.getAttribute('role')).toBe('alert');
    expect(find('[data-camera-error]')!.textContent).toContain('Camera access is blocked. Allow the camera in your browser settings');
    expect(find('[data-camera-retry]')).not.toBeNull();
    let instead = 0;
    component.fileInstead.subscribe(() => instead++);
    find<HTMLButtonElement>('[data-camera-file]')!.click();
    expect(instead).toBe(1);
    expect(dialog().open).toBeFalse();
  });

  it('Try again asks for the camera again and works once it is allowed', async () => {
    let calls = 0;
    await create(() => (++calls === 1 ? Promise.reject(named('NotAllowedError')) : Promise.resolve(stream)));
    find<HTMLButtonElement>('[data-camera-retry]')!.click(); await settle();
    expect(calls).toBe(2);
    expect(component.state()).toBe('live');
  });

  it('no camera: says so, with no Try again', async () => {
    await create(() => Promise.reject(named('NotFoundError')));
    expect(find('[data-camera-error]')!.textContent).toContain('No camera was found.');
    expect(find('[data-camera-retry]')).toBeNull();
    expect(find('[data-camera-file]')).not.toBeNull();
  });

  it('a camera closed while it was starting is switched off when it arrives', async () => {
    let arrive!: (value: MediaStream) => void;
    await create(() => new Promise(resolve => { arrive = resolve; }));
    expect(component.state()).toBe('starting');
    component.cancel();
    arrive(stream); await settle();
    expect(live()).toBe(0);
  });

  it('destroying the dialog always switches the camera off', async () => {
    await create(async () => stream);
    fixture.destroy();
    expect(live()).toBe(0);
  });

  it('gives a plain sentence for each kind of camera error', () => {
    expect(cameraErrorMessage(named('SecurityError')).message).toContain('Camera access is blocked');
    expect(cameraErrorMessage(named('OverconstrainedError'))).toEqual({ message: 'No camera was found. Choose a file instead.', retry: false });
    expect(cameraErrorMessage(named('NotReadableError')).message).toContain('being used by another app');
    expect(cameraErrorMessage(new Error('x')).message).toBe('The camera could not be started. Try again, or choose a file instead.');
    expect(cameraErrorMessage(undefined).retry).toBeTrue();
  });
});
