import { Injectable, InjectionToken, NgZone, inject } from '@angular/core';

/** The same file the router loads for /teacher/... (app.routes.ts); once it is here, opening a teacher page downloads no code. */
export const TEACHER_CODE_LOADER = new InjectionToken<() => Promise<unknown>>('TeacherCodeLoader',
  { providedIn: 'root', factory: () => () => import('../pages/teachers/teacher.routes') });

/**
 * A head start for the login page: the teacher pages' code is downloaded while the person types. Nothing waits for it and nothing depends
 * on it. If it fails, the router loads the code as usual after signing in (AppUpdateService recovers from a missing file).
 */
@Injectable({ providedIn: 'root' })
export class TeacherCodePreload {
  private readonly load = inject(TEACHER_CODE_LOADER);
  private readonly zone = inject(NgZone);
  private started = false;

  start(): void {
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    if (this.started || connection?.saveData) return;
    this.started = true;
    const run = () => { this.load().catch(() => undefined); };
    // When the login page itself is done. Safari has no requestIdleCallback.
    this.zone.runOutsideAngular(() => {
      if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(run, { timeout: 3000 });
      else setTimeout(run, 1000);
    });
  }
}
