import { ChangeDetectionStrategy, Component, ElementRef, OnDestroy, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';
import { CorrectionOverlay, type MediaLoadState } from '../../../components/correction-overlay/correction-overlay';
import { WritingCorrectionsLegendComponent } from '../../../components/writing-corrections-legend/writing-corrections-legend';
import { DEFAULT_CORRECTION_LEGEND } from '../../../constants/correction-legend.default';
import { FreeTrialApi, type TrialResult } from '../free-trial-api';
import { rememberKeepIntent } from '../keep-intent';
import { KEPT_LOCK_REASON, LOCK_REASON, TRIAL_VIEW_MODE } from '../trial-view-mode';
import { TRIAL_FILE_ID, trialPhotoPages } from './trial-photo';

/**
 * "Student's Uploaded File" of the real result page, for a free try: the visitor's own photo (a PDF: one page at a time, with Previous and
 * Next page), with marks on the checked words (the real CorrectionOverlay), the correction legend under it, and the part that was not
 * checked blurred with a lock. The photo comes only with this browser's try key (FreeTrialApi.photo), or for a kept try from the account
 * (TRIAL_VIEW_MODE), as a picture in memory that is let go
 * when the page changes or the view closes. When the words could not be placed: the photo without marks, nothing blurred, and a note.
 */
/**
 * The blur starts 1 px under the lowest checked word. The checked words' underlines, brackets and badges are drawn above the blur
 * (trial-uploaded-view.css), so they need no room under the word: on a phone the gap between two lines is only a few pixels.
 */
const ROOM_PX = 1;
/** The shortest fade (px), when the lines have no white gap between them. */
const MIN_FADE_PX = 4;
/** The height (px) the lock's chip, sentence and button need on the fully blurred part, also when they wrap on a phone. */
const MIN_LOCK_TEXT_PX = 168;

@Component({
  selector: 'app-trial-uploaded-view',
  imports: [CorrectionOverlay, NgTemplateOutlet, WritingCorrectionsLegendComponent, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './trial-uploaded-view.html',
  styleUrls: ['../locked-block/locked-block.css', './trial-uploaded-view.css'],
})
export class TrialUploadedView implements OnDestroy {
  readonly result = input.required<TrialResult>();
  private readonly api = inject(FreeTrialApi);
  private readonly mode = inject(TRIAL_VIEW_MODE);

  readonly legend = DEFAULT_CORRECTION_LEGEND;
  readonly reason = this.mode.kept ? KEPT_LOCK_REASON : LOCK_REASON;
  /** A kept try offers no account (it is in one already). */
  readonly offer = !this.mode.kept;
  /** As in LockedBlock: the sign-in that follows keeps this result. */
  keepIntent(): void { rememberKeepIntent(); }
  readonly fileId = TRIAL_FILE_ID;
  readonly pages = computed(() => trialPhotoPages(this.result()));
  readonly index = signal(0);
  readonly current = computed(() => this.pages()[this.index()]);
  readonly placed = computed(() => this.result().photo?.status === 'ready');
  /** What the lock says: the words that were not checked ("+49 more words not marked in the free try"), or for a whole page "Page 2". */
  readonly lockLabel = computed(() => this.current()?.lock?.whole ? `Page ${this.current()!.page}` : this.result().words.label ?? '');
  /**
   * The blur: where it starts (CSS top, under the lowest checked word) and where its fade ends, for its mask (in the blur's own height):
   * at the top of the next line, so the fade stays in the gap between the lines.
   */
  readonly blur = computed(() => {
    const lock = this.current()?.lock;
    if (!lock) return null;
    if (lock.whole) return { top: '0px', fadeEnd: '0px' };
    return { top: `calc(${lock.top}% + ${ROOM_PX}px)`, fadeEnd: `max(${MIN_FADE_PX}px, calc(${(lock.fade / (100 - lock.top)) * 100}% - ${ROOM_PX}px))` };
  });
  /** The picture's height on screen (px), measured; null before it is measured. */
  readonly frameHeight = signal<number | null>(null);
  /**
   * Where the lock's text sits on the picture (CSS top), on the fully blurred part under the fade; null when that part is too short for
   * it (in pixels, as shown at this width): then under the photo; undefined until the picture is measured (shown nowhere, so it never jumps).
   */
  readonly lockTextTop = computed((): string | null | undefined => {
    const lock = this.current()?.lock;
    if (!lock) return null;
    if (lock.whole) return '0px';
    const height = this.frameHeight();
    if (height === null) return undefined;
    const start = lock.top + lock.fade, room = ROOM_PX + MIN_FADE_PX;
    return height * (100 - start) / 100 - room >= MIN_LOCK_TEXT_PX ? `calc(${start}% + ${room}px)` : null;
  });
  private readonly frame = viewChild<ElementRef<HTMLElement>>('frame');

  readonly imageUrl = signal<string | null>(null);
  readonly loading = signal(false);
  readonly failed = signal(false);
  readonly media = signal<MediaLoadState>('idle');
  /** The picture's shape, so the blurred areas sit on the picture itself (the overlay's frame can be taller than a short picture). */
  readonly ratio = signal<string | null>(null);
  private request = 0;

  constructor() {
    effect(() => { const page = this.current()?.page; if (page) untracked(() => void this.load(page)); });
    // The picture's height follows the window (resize, zoom, turning a tablet), so the lock's text moves under the photo when it no longer fits.
    effect(onCleanup => {
      const element = this.frame()?.nativeElement;
      if (!element) { this.frameHeight.set(null); return; }
      // Without ResizeObserver (very old browsers): the lock's text under the photo.
      if (typeof ResizeObserver === 'undefined') { this.frameHeight.set(0); return; }
      const observer = new ResizeObserver(entries => this.frameHeight.set(entries[0]?.contentRect.height ?? 0));
      observer.observe(element);
      onCleanup(() => observer.disconnect());
    });
  }

  select(index: number): void {
    if (index >= 0 && index < this.pages().length && index !== this.index()) this.index.set(index);
  }

  retry(): void { const page = this.current()?.page; if (page) void this.load(page); }

  private async load(page: number): Promise<void> {
    const request = ++this.request;
    this.release();
    this.loading.set(true); this.failed.set(false); this.ratio.set(null);
    try {
      const picture = await (this.mode.photo ? this.mode.photo(page) : this.api.photo(page));
      if (request !== this.request) return;
      const url = URL.createObjectURL(picture);
      const size = await naturalSize(url);
      if (request !== this.request) { URL.revokeObjectURL(url); return; }
      this.ratio.set(size ? `${size.width} / ${size.height}` : null);
      this.imageUrl.set(url);
    } catch {
      if (request === this.request) this.failed.set(true);
    } finally {
      if (request === this.request) this.loading.set(false);
    }
  }

  private release(): void {
    const url = this.imageUrl();
    if (url) URL.revokeObjectURL(url);
    this.imageUrl.set(null);
  }

  ngOnDestroy(): void { this.request++; this.release(); }
}

/** The size the browser shows the picture at (turned as its camera data says), or null when it cannot be read. */
function naturalSize(url: string): Promise<{ width: number; height: number } | null> {
  const image = new Image();
  image.src = url;
  return image.decode().then(() => (image.naturalWidth && image.naturalHeight ? { width: image.naturalWidth, height: image.naturalHeight } : null), () => null);
}
