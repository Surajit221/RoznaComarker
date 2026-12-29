import { HttpErrorResponse } from '@angular/common/http';

/** Shared by every "Import file" of the rubric editor. A PDF is read by the AI on the server, so it takes longer than a Word or Excel file. */
export const PDF_IMPORT_TIMEOUT_MS = 150_000;
export const UNSUPPORTED_RUBRIC_FILE = 'Please choose a PDF, DOCX or XLSX rubric file.';
export const isPdfFile = (file: File): boolean => /\.pdf$/i.test(file.name);
export const isRubricImportFile = (file: File): boolean => /\.(pdf|docx|xlsx)$/i.test(file.name);

/** The server's own reason, or a clear one when the answer has none (a time-out, or a proxy's error page). */
export function pdfImportError(error: unknown): HttpErrorResponse {
  const status = error instanceof HttpErrorResponse ? error.status : 504;
  const given: unknown = error instanceof HttpErrorResponse ? error.error?.message : null;
  const message = typeof given === 'string' && given.trim() ? given
    : status === 413 ? 'Each file must be 10 MB or smaller.'
      : 'Rubric import is unavailable right now. Please try again in a few minutes.';
  return new HttpErrorResponse({ status, error: { message } });
}

export function pdfImportedMessage(weights: unknown[]): string {
  const numbers = weights.map(Number);
  const equal = numbers.length > 1 && Math.max(...numbers) - Math.min(...numbers) <= 1;
  return `Rubric imported, not saved yet. ${equal ? 'All criteria have equal weights. ' : ''}Review it before you save it.`;
}
