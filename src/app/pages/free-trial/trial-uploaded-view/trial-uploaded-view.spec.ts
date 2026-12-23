import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { environment } from '../../../../environments/environment';
import { removeStorage } from '../../../auth/safe-browser-storage';
import { TRIAL_TOKEN_KEY, TRIAL_VISITOR_KEY, type TrialPhotoWord, type TrialResult } from '../free-trial-api';
import { TrialUploadedView } from './trial-uploaded-view';

// Invented words, not a student's: one line of three words near the top of a 400 x 500 picture.
const word = (index: number, text: string, y = 10, placed = true): TrialPhotoWord =>
  ({ id: `w${index}`, page: 1, text, bbox: placed ? { x: 10 + (index - 1) * 25, y, w: 20, h: 5 } : null, separatorBefore: index === 1 ? '' : ' ' });
const result = (over: Partial<TrialResult> = {}): TrialResult => ({
  text: 'She go home.', correctionsAvailable: true,
  corrections: [{ symbol: 'T', category: 'GRAMMAR', quotedText: 'go', suggestedText: 'goes', message: 'Use the third person.', startChar: 4, endChar: 6, wordIds: ['w2'] }],
  words: { total: 40, shown: 3, locked: 37, label: '+37 more words locked' },
  photo: { status: 'ready', pages: [{ page: 1, width: 400, height: 500, locked: false }], words: [word(1, 'She'), word(2, 'go'), word(3, 'home.')] },
  ...over,
});
/** A real picture, so that the overlay loads it as on the page. */
function picture(width = 400, height = 500): Promise<Blob> {
  const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
  const context = canvas.getContext('2d')!; context.fillStyle = '#fdfcf7'; context.fillRect(0, 0, width, height);
  // toDataURL, not toBlob: toBlob does not call back in the headless test browser.
  const bytes = atob(canvas.toDataURL('image/png').split(',')[1]);
  return Promise.resolve(new Blob([Uint8Array.from(bytes, char => char.charCodeAt(0))], { type: 'image/png' }));
}

describe('TrialUploadedView', () => {
  let fixture: ComponentFixture<TrialUploadedView>, http: HttpTestingController;
  const root = () => fixture.nativeElement as HTMLElement;
  const find = <T extends HTMLElement>(selector: string) => root().querySelector<T>(selector);
  const photoCall = (page: number) => http.expectOne(`${environment.apiUrl}/trial/photo/${page}`);
  // Not whenStable: it waits for the open photo request, which each test answers itself.
  const turn = () => new Promise(resolve => setTimeout(resolve, 0));
  async function until(check: () => boolean, what: string): Promise<void> {
    for (let i = 0; i < 150; i += 1) { fixture.detectChanges(); await turn(); if (check()) { fixture.detectChanges(); return; } await new Promise(resolve => setTimeout(resolve, 20)); }
    throw new Error(`timed out: ${what}`);
  }
  async function show(value: TrialResult): Promise<void> {
    fixture = TestBed.createComponent(TrialUploadedView);
    document.body.appendChild(fixture.nativeElement);
    (fixture.nativeElement as HTMLElement).style.cssText = 'display: block; width: 600px';
    fixture.componentRef.setInput('result', value);
    fixture.detectChanges();
    await turn();
  }
  async function served(page = 1, blob?: Blob): Promise<void> {
    await turn();
    photoCall(page).flush(blob ?? await picture());
    await until(() => fixture.componentInstance.media() === 'loaded', 'the picture is shown');
  }

  beforeEach(() => {
    localStorage.setItem(TRIAL_VISITOR_KEY, 'v'.repeat(32)); localStorage.setItem(TRIAL_TOKEN_KEY, 't'.repeat(43));
    TestBed.configureTestingModule({ imports: [TrialUploadedView], providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => { http.verify(); fixture?.destroy(); removeStorage(TRIAL_TOKEN_KEY); removeStorage(TRIAL_VISITOR_KEY); });

  it('shows the visitor\'s own photo, asked for with this browser\'s key, with a mark on each checked word and the legend under it', async () => {
    await show(result());
    const call = photoCall(1);
    expect([call.request.headers.get('X-Trial-Visitor'), call.request.headers.get('X-Trial-Token')]).toEqual(['v'.repeat(32), 't'.repeat(43)]);
    call.flush(await picture());
    await until(() => fixture.componentInstance.media() === 'loaded', 'the picture is shown');
    await until(() => root().querySelectorAll('.correction-overlay__marker').length > 0, 'the marks');
    const image = find<HTMLImageElement>('app-correction-overlay img')!;
    expect(image.src).toMatch(/^blob:/u);
    expect(image.alt).toBe('Your uploaded file, page 1');
    expect([...root().querySelectorAll('.correction-overlay__marker')].map(marker => marker.textContent!.trim())).toEqual(['T']);
    expect(find('[data-trial-legend-details] summary')!.textContent!.trim()).toBe('View correction legend');
    expect(find('[data-trial-legend-details] app-writing-corrections-legend')).not.toBeNull();
    expect(find('[data-trial-photo-note]')).toBeNull();
  });

  it('blurs the part that was not checked, on the picture itself, with the lock, its reason and a free account', async () => {
    await show(result());
    // Not before the picture is there: a blurred frame without a picture would say nothing.
    expect(root().querySelectorAll('[data-trial-photo-blur], [data-trial-photo-lock], [data-trial-photo-lock-text]').length).toBe(0);
    await served();
    const blurred = [...root().querySelectorAll<HTMLElement>('[data-trial-photo-blur]')];
    expect(blurred.length).toBe(2);
    expect(blurred.every(element => element.getAttribute('aria-hidden') === 'true' && /blur/u.test(getComputedStyle(element).backdropFilter || getComputedStyle(element).getPropertyValue('-webkit-backdrop-filter')))).toBeTrue();
    // The lock covers the picture exactly: its frame has the picture's shape.
    const image = find('app-correction-overlay img')!.getBoundingClientRect(), lock = find('[data-trial-photo-lock]')!.getBoundingClientRect();
    expect([Math.round(lock.width), Math.round(lock.height)]).toEqual([Math.round(image.width), Math.round(image.height)]);
    // The checked words stay free: the rest of their line starts right of the last one.
    const line = blurred[0].getBoundingClientRect();
    expect(line.left).toBeGreaterThanOrEqual(image.left + image.width * 0.75);
    const text = find('[data-trial-photo-lock-text]')!;
    expect(text.getAttribute('aria-label')).toBe('+37 more words locked: not part of the free try');
    expect(text.querySelector('[data-locked-label]')!.textContent!.trim()).toBe('+37 more words locked');
    expect(text.querySelector('[data-locked-reason]')!.textContent!.trim()).toBe('Not part of the free try');
    expect(text.querySelector('a')!.getAttribute('href')).toBe('/register');
    expect(find('[data-trial-photo-lock] [data-trial-photo-lock-text]')).toBe(text); // on the picture: there is room below the line
  });

  it('when the last checked line is near the bottom, the lock\'s words go under the photo instead of over the writing', async () => {
    await show(result({ photo: { status: 'ready', pages: [{ page: 1, width: 400, height: 500, locked: false }], words: [word(1, 'She', 86), word(2, 'go', 86), word(3, 'home.', 86)] } }));
    await served();
    expect(root().querySelectorAll('[data-trial-photo-blur]').length).toBe(2);
    const text = find('[data-trial-photo-lock-text]')!;
    expect(find('[data-trial-photo-lock] [data-trial-photo-lock-text]')).toBeNull();
    expect(text.getBoundingClientRect().top).toBeGreaterThanOrEqual(find('app-correction-overlay img')!.getBoundingClientRect().bottom - 1);
  });

  it('a PDF of two pages: Previous and Next page, each picture asked for when its page opens, the last one let go; a page after the checked part is blurred whole', async () => {
    const revoke = spyOn(URL, 'revokeObjectURL').and.callThrough();
    await show(result({ photo: { status: 'ready', pages: [{ page: 1, width: 400, height: 500, locked: false }, { page: 2, locked: true }], words: [word(1, 'She'), word(2, 'go'), word(3, 'home.')] } }));
    await served(1);
    const nav = find('[data-trial-pages]')!;
    const [previous, next] = [...nav.querySelectorAll<HTMLButtonElement>('button')];
    expect([previous.textContent!.trim(), previous.disabled, next.textContent!.trim(), next.disabled]).toEqual(['Previous page', true, 'Next page', false]);
    expect(nav.querySelector('[role="status"]')!.textContent!.trim()).toBe('Page 1 of 2');
    const first = find<HTMLImageElement>('app-correction-overlay img')!.src;
    next.click(); fixture.detectChanges();
    await served(2);
    expect(revoke).toHaveBeenCalledWith(first);
    expect(nav.querySelector('[role="status"]')!.textContent!.trim()).toBe('Page 2 of 2');
    const blurred = [...root().querySelectorAll<HTMLElement>('[data-trial-photo-blur]')];
    expect(blurred.map(element => element.style.cssText.replace(/\s+/gu, ''))).toEqual(['left:0%;top:0%;width:100%;height:100%;']);
    expect(find('[data-trial-photo-lock-text] [data-locked-label]')!.textContent!.trim()).toBe('Page 2');
    expect(root().querySelectorAll('.correction-overlay__marker').length).toBe(0);
  });

  it('without word positions: the photo without marks, nothing blurred, and a note that says where the marks are', async () => {
    await show(result({ photo: { status: 'unavailable', pages: [{ page: 1, width: 400, height: 500, locked: false }], words: [word(1, 'She', 10, false), word(2, 'go', 10, false)] } }));
    await served();
    expect(find('[data-trial-photo-note]')!.textContent!.trim()).toBe('The marks could not be placed on your photo. You can see them in the transcribed text.');
    expect(root().querySelectorAll('.correction-overlay__marker, [data-trial-photo-blur], [data-trial-photo-lock-text]').length).toBe(0);
  });

  it('when the photo cannot be loaded, says so, and Retry asks again', async () => {
    await show(result());
    photoCall(1).flush(new Blob(['{"success":false,"code":"TRIAL_NOT_FOUND"}'], { type: 'application/json' }), { status: 404, statusText: 'Not Found' });
    await until(() => !!find('.correction-overlay__media-error'), 'the error');
    expect(find('.correction-overlay__media-error')!.textContent).toContain('Unable to load the submitted image.');
    find<HTMLButtonElement>('.correction-overlay__media-error button')!.click();
    await served();
    expect(find('.correction-overlay__media-error')).toBeNull();
  });

  it('lets the picture go when it closes', async () => {
    const revoke = spyOn(URL, 'revokeObjectURL').and.callThrough();
    await show(result());
    await served();
    const url = find<HTMLImageElement>('app-correction-overlay img')!.src;
    fixture.destroy();
    expect(revoke).toHaveBeenCalledWith(url);
  });
});
