import { ChangeDetectionStrategy, Component, EventEmitter, Input, OnChanges, Output } from '@angular/core';
import type { SimilarityHighlight, SimilaritySource } from '../../../api/similarity-api.service';
import { colorFor, flowText } from '../../../utils/similarity-display';

/**
 * One piece of the essay. A highlight has its source, its match index (0, 1, ... in essay order: what Previous / Next step through) and
 * the server's offsets (start, end on the stored text, page breaks included) so a source's passages can be found among the matches.
 */
export interface Segment { text: string; sourceId: string | null; number: number | null; label: string; match: number | null; start: number; end: number; }

/** The essay cut into plain text and highlights (only of sources with a number), in essay order. Page breaks are dropped from the text. */
export function buildSegments(raw: string, highlights: readonly SimilarityHighlight[], sources: readonly SimilaritySource[]): Segment[] {
  // flowText keeps the length, so the highlight offsets (and the page-break offset below) are unchanged
  const source = String(raw || '');
  const text = flowText(source).replace(/\f/g, '');
  const offset = (i: number) => i - (source.slice(0, i).match(/\f/g)?.length || 0);
  const bySource = new Map(sources.filter(s => s.number).map(s => [s.sourceId, s]));
  const out: Segment[] = [];
  let at = 0;
  let match = 0;
  const plain = (from: number, to: number) => out.push({ text: text.slice(from, to), sourceId: null, number: null, label: '', match: null, start: -1, end: -1 });
  for (const h of [...highlights].sort((a, b) => a.start - b.start)) {
    const s = bySource.get(h.sourceId);
    const start = offset(h.start);
    const end = offset(h.end);
    if (!s || start < at || end > text.length || end <= start) continue;
    if (start > at) plain(at, start);
    out.push({ text: text.slice(start, end), sourceId: h.sourceId, number: s.number, match: match++, start: h.start, end: h.end,
      label: `Source ${s.number}, ${s.label}${s.percent !== null ? `, ${s.percent}%` : ''}` });
    at = end;
  }
  if (at < text.length) plain(at, text.length);
  return out;
}

/**
 * The essay with its similarity highlights. Each highlight starts with its source number (colour is never the only signal), can be reached
 * with the keyboard, and selects its source on click, Enter or Space (selectSource, and selectMatch with its match index). The current
 * match (Previous / Next) is outlined; the panel adds similarity-mark--pulse for a moment when it jumps to one. Text by interpolation only.
 */
@Component({
  selector: 'app-similarity-text',
  template: `<div class="similarity-text" [class.similarity-text--plain]="!showHighlights">@for (seg of segments; track $index) {@if (seg.sourceId && showHighlights) {<mark class="similarity-mark" [class.similarity-mark--selected]="seg.sourceId === selectedSourceId"
    [class.similarity-mark--current]="seg.match === currentMatch" [attr.data-match]="seg.match"
    [style.background]="color(seg.number)" tabindex="0" role="button" [attr.aria-label]="seg.label" [attr.aria-pressed]="seg.sourceId === selectedSourceId"
    (click)="pick(seg)" (keydown.enter)="pick(seg)" (keydown.space)="$event.preventDefault(); pick(seg)"><sup class="similarity-mark__number" aria-hidden="true">{{ seg.number }}</sup>{{ seg.text }}</mark>} @else {<span>{{ seg.text }}</span>}}</div>`,
  styles: [`
    :host { display: block; min-width: 0; }
    .similarity-text { white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.8; font-size: 0.95rem; color: var(--color-text, #17233d); }
    .similarity-mark { color: inherit; border-radius: 3px; padding: 0 1px; border-bottom: 2px solid rgba(23, 35, 61, 0.35); cursor: pointer; }
    .similarity-mark:focus-visible { outline: 3px solid #087f83; outline-offset: 1px; }
    .similarity-mark--selected { outline: 2px solid #17233d; outline-offset: 1px; }
    .similarity-mark--current { outline: 3px solid #087f83; outline-offset: 2px; }
    .similarity-mark--pulse { animation: similarity-pulse 0.6s ease-in-out 2; }
    @keyframes similarity-pulse { 50% { box-shadow: 0 0 0 5px rgba(8, 127, 131, 0.45); } }
    @media (prefers-reduced-motion: reduce) { .similarity-mark--pulse { animation: none; } }
    /* the number badge is inline at the start of the passage: it takes its own space and never covers a word */
    .similarity-mark__number { position: static; font-size: 0.65rem; font-weight: 700; margin-right: 2px; }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class SimilarityText implements OnChanges {
  @Input() text = '';
  @Input() highlights: readonly SimilarityHighlight[] = [];
  @Input() sources: readonly SimilaritySource[] = [];
  @Input() selectedSourceId: string | null = null;
  @Input() currentMatch: number | null = null;
  @Input() showHighlights = true;
  @Output() readonly selectSource = new EventEmitter<string>();
  @Output() readonly selectMatch = new EventEmitter<number>();
  segments: Segment[] = [];
  readonly color = colorFor;

  ngOnChanges(): void { this.segments = buildSegments(this.text, this.highlights, this.sources); }

  pick(seg: Segment): void {
    if (!seg.sourceId) return;
    this.selectSource.emit(seg.sourceId);
    if (seg.match !== null) this.selectMatch.emit(seg.match);
  }
}
