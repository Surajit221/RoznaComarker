import { InjectionToken } from '@angular/core';

/**
 * The browser's camera, behind a token so tests (and browsers without one) can supply their own.
 *   nativeCapture: a phone or tablet whose file input opens the camera app (`capture`). Desktop browsers ignore `capture`, and some report
 *     the property anyway, so a touch-first screen is required as well.
 *   hasWebcam: a camera the page can open itself (getUserMedia), for computers. Without permission the browser still says whether a camera
 *     exists (no names), so the "Take photo" button can be hidden where there is none.
 *   open: the camera stream, the rear camera where there is one.
 */
export interface CameraSupport {
  nativeCapture(): boolean;
  hasWebcam(): Promise<boolean>;
  open(): Promise<MediaStream>;
}

const browserCamera: CameraSupport = {
  nativeCapture: () => typeof document !== 'undefined' && 'capture' in document.createElement('input')
    && typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches,
  hasWebcam: async () => {
    const devices = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
    if (typeof devices?.getUserMedia !== 'function' || typeof devices.enumerateDevices !== 'function') return false;
    try { return (await devices.enumerateDevices()).some(device => device.kind === 'videoinput'); } catch { return false; }
  },
  open: () => navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false
  })
};

export const CAMERA_SUPPORT = new InjectionToken<CameraSupport>('CAMERA_SUPPORT', { providedIn: 'root', factory: () => browserCamera });

/** The sentence for a camera that could not be started, by the browser's error name. Fixed text only. */
export function cameraErrorMessage(error: unknown): { message: string; retry: boolean } {
  const name = String((error as { name?: unknown })?.name || '');
  if (['NotAllowedError', 'SecurityError', 'PermissionDeniedError'].includes(name)) {
    return { message: 'Camera access is blocked. Allow the camera in your browser settings, or choose a file instead.', retry: true };
  }
  if (['NotFoundError', 'DevicesNotFoundError', 'OverconstrainedError'].includes(name)) {
    return { message: 'No camera was found. Choose a file instead.', retry: false };
  }
  if (['NotReadableError', 'TrackStartError', 'AbortError'].includes(name)) {
    return { message: 'The camera is being used by another app. Close that app and try again, or choose a file instead.', retry: true };
  }
  return { message: 'The camera could not be started. Try again, or choose a file instead.', retry: true };
}
