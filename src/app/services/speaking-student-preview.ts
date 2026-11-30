import { InjectionToken } from '@angular/core';

/**
 * Present (true) only when the student speaking page is rendered as a teacher's preview (app-speaking-student-preview). The page then leaves
 * out everything that would act as the student: upload, replace, retry, Back, and the Speaking Coach's actions (it is shown read only).
 */
export const SPEAKING_STUDENT_PREVIEW = new InjectionToken<true>('SPEAKING_STUDENT_PREVIEW');
