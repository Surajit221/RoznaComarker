import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { Observable, firstValueFrom, map, timeout } from 'rxjs';
import { environment } from '../../../environments/environment';
import { readStorage, removeStorage, writeStorage } from '../../auth/safe-browser-storage';
import { forgetKeepIntent } from './keep-intent';

/** localStorage. A random number for this browser, so that it gets one free try. Not linked to a person or an account. */
export const TRIAL_VISITOR_KEY = 'comarker:free-trial-visitor';
/** localStorage. The key to this browser's own free try, so that its result can be opened again later. */
export const TRIAL_TOKEN_KEY = 'comarker:free-trial-token';

/** The file types the server accepts, with the extension each one is sent with. */
export const TRIAL_FILE_TYPES: ReadonlyMap<string, string> = new Map([['application/pdf', 'pdf'], ['image/jpeg', 'jpg'], ['image/png', 'png'], ['image/webp', 'webp']]);
export const TRIAL_MAX_MB = 10;
export const TRIAL_MAX_PAGES = 2;

export interface TrialCorrection {
  symbol?: string; symbolLabel?: string; category?: string; quotedText?: string; suggestedText?: string; message?: string;
  startChar: number; endChar: number;
  /** The shown words it covers, by their names in `photo.words`. */
  wordIds?: string[];
}
/** A shown word on the photo: its position in percent of the picture, or null when it could not be placed. */
export interface TrialPhotoWord { id: string; page: number; text: string; bbox: { x: number; y: number; w: number; h: number } | null; separatorBefore: string; }
/** A page of the uploaded file. A page after the checked part is only listed, as locked, without its size. */
export interface TrialPhotoPage { page: number; width?: number | null; height?: number | null; locked: boolean; }
/** The visitor's own photo with the shown words; "unavailable" when no word could be placed (then there are no marks on it). */
export interface TrialPhoto { status: 'ready' | 'unavailable'; pages: TrialPhotoPage[]; words: TrialPhotoWord[]; }
/** The one part of the AI-assisted Evaluation a guest sees: this try's Grammar row, as stored, and how many shown words it is based on. */
export interface TrialEvaluation { grammar: { score: number; maxScore: number; comment: string }; words: number; }
export interface TrialResult {
  text: string;
  corrections: TrialCorrection[];
  correctionsAvailable: boolean;
  words: { total: number; shown: number; locked: number; label: string | null };
  /** Null (evaluation not finished, grammar scoring off) or not sent by an older server: every row stays locked. */
  evaluation?: TrialEvaluation | null;
  /** Not sent by an older server: then the result opens on the transcribed text only. */
  photo?: TrialPhoto;
}
/** While it is marked: the stage the real result page shows for the same submission (its sentence and percent of completed stages). */
export interface TrialProgress { stage: string; percent: number; message: string; }
export interface TrialState { status: 'reserved' | 'processing' | 'ready' | 'failed'; progress?: TrialProgress; result?: TrialResult; }
export interface TrialCheck { status: 'ready' | 'needs_attention' | 'try_again'; checksLeft: number; message: string; }
/** A free try kept in the signed-in account: its id and when it was sent. */
export interface KeptTrial { id: string; submittedAt: string | null; }
export interface KeptTrialResult extends KeptTrial { result: TrialResult; }
/**
 * The full check of a kept try. none: not started (`automatic`: agreed to when it was kept, so it starts by itself). used: the account's one
 * full check went to another try. `available`: the server can start one now. `canRetry`: a failed one may be started again.
 */
export interface FullCheck { state: 'none' | 'checking' | 'ready' | 'failed' | 'used'; automatic: boolean; available: boolean; canRetry: boolean; progress?: TrialProgress; }

/** Whether this browser holds a free try's key (its result can be opened, or kept in an account, from here). No call. */
export function hasTrialInBrowser(): boolean { return Boolean(readStorage(TRIAL_TOKEN_KEY) && readStorage(TRIAL_VISITOR_KEY)); }

/** The server's TRIAL_ code of a refused call; 'NETWORK' when no answer came (offline, timeout), 'RATE_LIMIT', or 'OTHER'. Never shown. */
export function trialErrorCode(error: unknown): string {
  if (!(error instanceof HttpErrorResponse) || error.status === 0) return 'NETWORK';
  const code: unknown = error.error?.code;
  if (typeof code === 'string' && code.startsWith('TRIAL_')) return code;
  return error.status === 429 ? 'RATE_LIMIT' : 'OTHER';
}

/** The free try's calls. Nothing is kept in the browser before start(), which runs only after the visitor agreed. */
@Injectable({ providedIn: 'root' })
export class FreeTrialApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/trial`;

  get hasTry(): boolean { return hasTrialInBrowser(); }
  /** The visitor number stays: the server allows one free try for it. */
  forgetTry(): void { removeStorage(TRIAL_TOKEN_KEY); forgetKeepIntent(); }

  /** The server starts no try without `consentAccepted: true`, and records it with the time and the version of the text. */
  async start(consentAccepted: boolean): Promise<void> {
    let visitorId = readStorage(TRIAL_VISITOR_KEY);
    // Saved before the call: when its answer is lost, asking again with the same number takes no second slot.
    if (!visitorId) { visitorId = randomId(); writeStorage(TRIAL_VISITOR_KEY, visitorId); }
    const { token } = await this.send(this.http.post<{ data: { token: string } }>(`${this.base}/start`, { visitorId, consentAccepted }), 30_000);
    writeStorage(TRIAL_TOKEN_KEY, token);
  }

  /** Reading a photo or a PDF can take minutes. */
  check(file: File): Promise<TrialCheck> { return this.upload<TrialCheck>('image-check', file, 240_000); }
  submit(file: File): Promise<TrialState> { return this.upload<TrialState>('submit', file, 120_000); }
  result(): Promise<TrialState> {
    return this.send(this.http.get<{ data: TrialState }>(`${this.base}/result`, { headers: this.headers() }), 30_000);
  }
  /** The visitor's own photo (for a PDF: the picture of one page), with this browser's key only. Anything but a picture is refused. */
  async photo(page: number): Promise<Blob> {
    const picture = await firstValueFrom(this.http.get(`${this.base}/photo/${page}`, { headers: this.headers(), responseType: 'blob' }).pipe(timeout(60_000)));
    if (!/^image\/(jpeg|png|webp)$/u.test(picture.type)) throw new Error('Not a picture');
    return picture;
  }

  /**
   * Keeps this browser's finished try in the signed-in account (teacher or student), with the browser's try key: the server refuses an id
   * alone or another browser's key. Once kept, this browser's key is let go: the try now opens from the account. `keepConsent` is the
   * press on "Keep in my account" (banner_full) or on "Create a free account to see your full result" (account_button_full, FREE_TRIAL_KEEP); the
   * server records which one, with the version of the text, and then starts the full check.
   */
  /** `fullUsed`: the account used its one full check on another try, so this one stays a preview. */
  async keep(method: 'account_button_full' | 'banner_full' | 'banner_preview'): Promise<{ id: string; fullUsed?: boolean }> {
    const kept = await this.send(this.http.post<{ data: { id: string; fullUsed?: boolean } }>(`${this.base}/keep`, { keepConsent: true, method }, { headers: this.headers() }), 30_000);
    this.forgetTry();
    return kept;
  }
  kept(): Promise<KeptTrial[]> {
    return this.send(this.http.get<{ data: { kept: KeptTrial[] } }>(`${this.base}/kept`), 30_000).then(data => data.kept);
  }
  /** Whether the account used its one full check already: a try kept from now on stays a preview. */
  accountFullUsed(): Promise<boolean> {
    return this.send(this.http.get<{ data: { fullUsed?: boolean } }>(`${this.base}/kept`), 30_000).then(data => data.fullUsed === true);
  }
  keptResult(id: string): Promise<KeptTrialResult> {
    return this.send(this.http.get<{ data: KeptTrialResult }>(`${this.base}/kept/${encodeURIComponent(id)}`), 30_000);
  }
  /** A kept try's photo, for its owner only. Anything but a picture is refused. */
  async keptPhoto(id: string, page: number): Promise<Blob> {
    const picture = await firstValueFrom(this.http.get(`${this.base}/kept/${encodeURIComponent(id)}/photo/${page}`, { responseType: 'blob' }).pipe(timeout(60_000)));
    if (!/^image\/(jpeg|png|webp)$/u.test(picture.type)) throw new Error('Not a picture');
    return picture;
  }
  fullCheck(id: string): Promise<FullCheck> {
    return this.send(this.http.get<{ data: FullCheck }>(`${this.base}/kept/${encodeURIComponent(id)}/full`), 30_000);
  }
  /** Starts the one full check of a kept try, or answers how it stands. `agree`: the button was pressed (not needed for an automatic one). */
  startFullCheck(id: string, agree: boolean): Promise<FullCheck> {
    return this.send(this.http.post<{ data: FullCheck }>(`${this.base}/kept/${encodeURIComponent(id)}/full`, agree ? { agree: true } : {}), 60_000);
  }
  deleteKept(id: string): Promise<{ deleted: boolean }> {
    return this.send(this.http.delete<{ data: { deleted: boolean } }>(`${this.base}/kept/${encodeURIComponent(id)}`), 30_000);
  }

  private upload<T>(path: string, file: File, wait: number): Promise<T> {
    const body = new FormData();
    body.append('file', file, `essay.${TRIAL_FILE_TYPES.get(file.type)}`); // not the real file name: it often holds a person's name
    return this.send(this.http.post<{ data: T }>(`${this.base}/${path}`, body, { headers: this.headers() }), wait);
  }
  private headers(): HttpHeaders {
    return new HttpHeaders({ 'X-Trial-Visitor': readStorage(TRIAL_VISITOR_KEY) ?? '', 'X-Trial-Token': readStorage(TRIAL_TOKEN_KEY) ?? '' });
  }
  private send<T>(call: Observable<{ data: T }>, wait: number): Promise<T> {
    return firstValueFrom(call.pipe(timeout(wait), map(answer => answer.data)));
  }
}

/** 32 hex characters. Not crypto.randomUUID: older Safari versions do not have it. */
function randomId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
}
