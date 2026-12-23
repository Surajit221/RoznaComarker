import { ChangeDetectionStrategy, Component, OnDestroy, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';
import { CorrectionOverlay, type MediaLoadState } from '../../../components/correction-overlay/correction-overlay';
import { WritingCorrectionsLegendComponent } from '../../../components/writing-corrections-legend/writing-corrections-legend';
import { DEFAULT_CORRECTION_LEGEND } from '../../../constants/correction-legend.default';
import { FreeTrialApi, type TrialResult } from '../free-trial-api';
import { LOCK_REASON } from '../locked-block/locked-block';
import { TRIAL_FILE_ID, trialPhotoPages } from './trial-photo';

/**
 * "Student's Uploaded File" of the real result page, for a free try: the visitor's own photo (a PDF: one page at a time, with Previous and
 * Next page), with marks on the checked words (the real CorrectionOverlay), the correction legend under it, and the part that was not
 * checked blurred with a lock. The photo comes only with this browser's try key (FreeTrialApi.photo), as a picture in memory that is let go
 * when the page changes or the view closes. When the words could not be placed: the photo without marks, nothing blurred, and a note.
 */
/** The height (percent of the picture) the lock's chip, sentence and button need to sit on the blurred part without covering a checked word. */
const MIN_LOCK_TEXT_HEIGHT = 25;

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

  readonly legend = DEFAULT_CORRECTION_LEGEND;
  readonly reason = LOCK_REASON;
  readonly fileId = TRIAL_FILE_ID;
  readonly pages = computed(() => trialPhotoPages(this.result()));
  readonly index = signal(0);
  readonly current = computed(() => this.pages()[this.index()]);
  readonly placed = computed(() => this.result().photo?.status === 'ready');
  /** What the lock says: the words that were not checked ("+49 more words locked"), or for a whole page "Page 2". */
  readonly lockLabel = computed(() => this.current()?.lock?.whole ? `Page ${this.current()!.page}` : this.result().words.label ?? '');
  /** Where the lock's text sits on the picture (percent from the top), or null when the blurred part is too short for it: then under the photo. */
  readonly lockTextTop = computed(() => {
    const lock = this.current()?.lock;
    if (!lock) return null;
    if (lock.whole) return 0;
    const below = lock.areas[lock.areas.length - 1];
    return below.height >= MIN_LOCK_TEXT_HEIGHT ? below.top : null;
  });

  readonly imageUrl = signal<string | null>(null);
  readonly loading = signal(false);
  readonly failed = signal(false);
  readonly media = signal<MediaLoadState>('idle');
  /** The picture's shape, so the blurred areas sit on the picture itself (the overlay's frame can be taller than a short picture). */
  readonly ratio = signal<string | null>(null);
  private request = 0;

  constructor() {
    effect(() => { const page = this.current()?.page; if (page) untracked(() => void this.load(page)); });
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
      const picture = await this.api.photo(page);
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
