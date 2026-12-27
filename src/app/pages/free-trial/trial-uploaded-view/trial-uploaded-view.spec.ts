import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { environment } from '../../../../environments/environment';
import { removeStorage } from '../../../auth/safe-browser-storage';
import { TRIAL_TOKEN_KEY, TRIAL_VISITOR_KEY, type TrialPhotoWord, type TrialResult } from '../free-trial-api';
import { TrialUploadedView } from './trial-uploaded-view';
import { TRIAL_VIEW_MODE } from '../trial-view-mode';

// Invented words, not a student's: one line of three words near the top of a 400 x 500 picture.
const word = (index: number, text: string, y = 10, placed = true): TrialPhotoWord =>
  ({ id: `w${index}`, page: 1, text, bbox: placed ? { x: 10 + (index - 1) * 25, y, w: 20, h: 5 } : null, separatorBefore: index === 1 ? '' : ' ' });
const result = (over: Partial<TrialResult> = {}): TrialResult => ({
  text: 'She go home.', correctionsAvailable: true,
  corrections: [{ symbol: 'T', category: 'GRAMMAR', quotedText: 'go', suggestedText: 'goes', message: 'Use the third person.', startChar: 4, endChar: 6, wordIds: ['w2'] }],
  words: { total: 40, shown: 3, locked: 37, label: '+37 more words not marked in the free try' },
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

  it('blurs the part that was not checked with one full-width blur under every checked word and its marks, with the lock, its reason and a free account', async () => {
    await show(result());
    // Not before the picture is there: a blurred frame without a picture would say nothing.
    expect(root().querySelectorAll('[data-trial-photo-blur], [data-trial-photo-lock], [data-trial-photo-lock-text]').length).toBe(0);
    await served();
    // Until the picture is measured, the lock's words are nowhere (neither under the photo nor on it).
    expect(root().querySelectorAll('[data-trial-photo-lock-text]').length).toBe(fixture.componentInstance.frameHeight() === null ? 0 : 1);
    await until(() => root().querySelectorAll('.correction-overlay__marker').length > 0 && !!find('[data-trial-photo-lock-text]'), 'the mark and the lock are drawn');
    const blurred = [...root().querySelectorAll<HTMLElement>('[data-trial-photo-blur]')];
    expect(blurred.length).toBe(1);
    const [blur] = blurred, style = getComputedStyle(blur);
    expect(blur.getAttribute('aria-hidden')).toBe('true');
    expect(style.backdropFilter || style.getPropertyValue('-webkit-backdrop-filter')).toMatch(/blur/u);
    // It fades in: a mask from transparent to solid. One line of words: no gap to the next line is known, so it fades over 4 px.
    expect(style.maskImage || style.getPropertyValue('-webkit-mask-image')).toMatch(/^linear-gradient\(rgba\(0, 0, 0, 0\), rgb\(0, 0, 0\) .+\)$/u);
    expect(blur.style.getPropertyValue('--trial-fade-end')).toBe('max(4px, calc(0% - 1px))');
    // The lock covers the picture exactly: its frame has the picture's shape.
    const image = find('app-correction-overlay img')!.getBoundingClientRect(), lock = find('[data-trial-photo-lock]')!.getBoundingClientRect();
    expect([Math.round(lock.width), Math.round(lock.height)]).toEqual([Math.round(image.width), Math.round(image.height)]);
    // One straight edge across the whole picture, to its bottom, under the lowest checked word and the room of its underline.
    const area = blur.getBoundingClientRect();
    expect([Math.round(area.left), Math.round(area.right), Math.round(area.bottom)]).toEqual([Math.round(image.left), Math.round(image.right), Math.round(image.bottom)]);
    expect(area.top).toBeCloseTo(image.top + image.height * 0.15 + 1, 0);
    // No badge is under the blur or its fade (badges sit on their word's top edge).
    const badges = [...root().querySelectorAll<HTMLElement>('.correction-overlay__marker')];
    expect(badges.length).toBeGreaterThanOrEqual(1);
    for (const badge of badges) expect(badge.getBoundingClientRect().bottom).toBeLessThanOrEqual(area.top);
    // The underlines may reach into the start of the fade, but are drawn above the blur: the lock is a layer of the picture's height (z 1,
    // later in the page than the picture), the underlines and badges higher, in the same stacking context.
    const underline = find('.correction-overlay__underline')!, lockLayer = find('[data-trial-photo-lock]')!;
    expect(Number(getComputedStyle(lockLayer).zIndex)).toBe(1);
    expect(Number(getComputedStyle(underline).zIndex)).toBeGreaterThan(1);
    expect(Number(getComputedStyle(badges[0]).zIndex)).toBeGreaterThan(1);
    expect(underline.compareDocumentPosition(lockLayer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    let node: HTMLElement | null = underline.parentElement;
    while (node && !node.matches('.trial-photo-stage')) {
      const style = getComputedStyle(node);
      expect([style.zIndex, style.transform, style.isolation, style.filter, style.opacity]).withContext(node.className).toEqual(['auto', 'none', 'auto', 'none', '1']);
      node = node.parentElement;
    }
    const text = find('[data-trial-photo-lock-text]')!;
    expect(text.getAttribute('aria-label')).toBe('+37 more words not marked in the free try: Create a free account to see your full result');
    expect(text.querySelector('[data-locked-label]')!.textContent!.trim()).toBe('+37 more words not marked in the free try');
    expect(text.querySelector('[data-locked-reason]')!.textContent!.trim()).toBe('Create a free account to see your full result');
    expect(text.querySelector('a')!.getAttribute('href')).toBe('/register');
    // On the picture (there is room), on the fully blurred part under the fade; never first under the photo (it would jump).
    expect(find('[data-trial-photo-lock] [data-trial-photo-lock-text]')).toBe(text);
    expect(text.getBoundingClientRect().top).toBeCloseTo(image.top + image.height * 0.15 + 5, 0);
  });

  it('with two lines of words and no mark on the lower one: the blur starts 1 px under it, the fade ends where the next line would start', async () => {
    await show(result({ photo: { status: 'ready', pages: [{ page: 1, width: 400, height: 500, locked: false }], words: [word(1, 'She', 10), word(2, 'go', 10), word(3, 'home.', 20)] } }));
    await served();
    const blur = find('[data-trial-photo-blur]')!;
    const image = find('app-correction-overlay img')!.getBoundingClientRect(), area = blur.getBoundingClientRect();
    expect(area.top).toBeCloseTo(image.top + image.height * 0.25 + 1, 0);
    const fade = /^max\(4px, calc\(([\d.]+)% - 1px\)\)$/u.exec(blur.style.getPropertyValue('--trial-fade-end'));
    // The gap: 20 - 15 = 5 percent; under the blur's top (25 percent of the picture) 75 percent are left.
    expect(Number(fade![1])).toBeCloseTo((5 / 75) * 100, 6);
    // The fade's end, in px of the page: the top of the next line, 30 percent down the picture.
    expect(area.top + Math.max(4, Number(fade![1]) / 100 * area.height - 1)).toBeCloseTo(image.top + image.height * 0.3, 0);
  });

  it('when the last checked line is near the bottom, the lock\'s words go under the photo instead of over the writing', async () => {
    await show(result({ photo: { status: 'ready', pages: [{ page: 1, width: 400, height: 500, locked: false }], words: [word(1, 'She', 86), word(2, 'go', 86), word(3, 'home.', 86)] } }));
    await served();
    await until(() => !!find('[data-trial-photo-lock-text]'), 'the lock is drawn');
    expect(root().querySelectorAll('[data-trial-photo-blur]').length).toBe(1);
    const text = find('[data-trial-photo-lock-text]')!;
    expect(find('[data-trial-photo-lock] [data-trial-photo-lock-text]')).toBeNull();
    expect(text.getBoundingClientRect().top).toBeGreaterThanOrEqual(find('app-correction-overlay img')!.getBoundingClientRect().bottom - 1);
  });

  it('the lock\'s words follow the picture\'s size on screen: on the blur while they fit, under the photo when the window gets narrower', async () => {
    // Under the words: 32.5 percent of the picture. 600 px wide: 244 px, room for the lock; 300 px wide: 122 px, too little.
    await show(result({ photo: { status: 'ready', pages: [{ page: 1, width: 400, height: 500, locked: false }], words: [word(1, 'She', 60), word(2, 'go', 60), word(3, 'home.', 60)] } }));
    await served();
    await until(() => !!find('[data-trial-photo-lock] [data-trial-photo-lock-text]'), 'the lock on the picture');
    (fixture.nativeElement as HTMLElement).style.width = '300px';
    await until(() => !find('[data-trial-photo-lock] [data-trial-photo-lock-text]') && !!find('[data-trial-photo-lock-text]'), 'the lock under the photo');
    expect(root().querySelectorAll('[data-trial-photo-lock-text]').length).toBe(1);
    (fixture.nativeElement as HTMLElement).style.width = '600px';
    await until(() => !!find('[data-trial-photo-lock] [data-trial-photo-lock-text]'), 'the lock back on the picture');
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
    expect(blurred.length).toBe(1);
    const image = find('app-correction-overlay img')!.getBoundingClientRect(), whole = blurred[0].getBoundingClientRect();
    expect([whole.left, whole.top, whole.right, whole.bottom].map(Math.round)).toEqual([image.left, image.top, image.right, image.bottom].map(Math.round));
    expect(blurred[0].style.getPropertyValue('--trial-fade-end')).toBe('0px');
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

describe('TrialUploadedView of a kept try', () => {
  it('loads the photo from the kept try, not with this browser\'s key, and its lock offers no account', async () => {
    const photo = jasmine.createSpy('photo').and.callFake(() => picture());
    TestBed.configureTestingModule({ imports: [TrialUploadedView], providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting(),
      { provide: TRIAL_VIEW_MODE, useValue: { kept: true, photo } }] });
    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(TrialUploadedView);
    document.body.appendChild(fixture.nativeElement);
    (fixture.nativeElement as HTMLElement).style.cssText = 'display: block; width: 600px';
    fixture.componentRef.setInput('result', result());
    const lockText = () => (fixture.nativeElement as HTMLElement).querySelector('[data-trial-photo-lock-text]');
    for (let i = 0; i < 250 && !(fixture.componentInstance.media() === 'loaded' && lockText()); i += 1) { fixture.detectChanges(); await new Promise(resolve => setTimeout(resolve, 20)); }
    fixture.detectChanges();
    expect(photo).toHaveBeenCalledWith(1);
    http.expectNone(() => true);
    const text = (fixture.nativeElement as HTMLElement).querySelector('[data-trial-photo-lock-text]')!;
    expect(text.getAttribute('aria-label')).toBe('+37 more words not marked in the free try: Not part of this preview');
    expect(text.querySelector('a')).toBeNull();
    http.verify();
    fixture.destroy();
  });
});
