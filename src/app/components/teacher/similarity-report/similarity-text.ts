import { ChangeDetectionStrategy, Component, EventEmitter, Input, OnChanges, Output } from '@angular/core';
import type { SimilarityHighlight, SimilaritySource } from '../../../api/similarity-api.service';
import { colorFor, flowText, passagePieces, underlineFor } from '../../../utils/similarity-display';

/**
 * One piece of the essay. A highlight has its source (the owner: the source with the most matching words), the other numbered sources
 * with the same words (also, by number), its match index (0, 1, ... in essay order: what Previous / Next step through) and the server's
 * offsets (start, end on the stored text, page breaks included) so a source's passages can be found among the matches. A long passage is
 * cut at its sentence and paragraph ends (passagePieces) so each piece starts with its numbers: the pieces share the match index, part 0
 * is the one Previous / Next and the keyboard use.
 */
export interface Segment {
  text: string; sourceId: string | null; number: number | null; also: { sourceId: string; number: number }[]; label: string;
  match: number | null; part: number; start: number; end: number;
}

const listOf = (numbers: number[]) => numbers.length === 1 ? `source ${numbers[0]}` : `sources ${numbers.slice(0, -1).join(', ')} and ${numbers[numbers.length - 1]}`;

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
  const plain = (from: number, to: number) => out.push({ text: text.slice(from, to), sourceId: null, number: null, also: [], label: '', match: null, part: 0, start: -1, end: -1 });
  for (const h of [...highlights].sort((a, b) => a.start - b.start)) {
    const s = bySource.get(h.sourceId);
    const start = offset(h.start);
    const end = offset(h.end);
    if (!s || start < at || end > text.length || end <= start) continue;
    // every other numbered source sharing these words, by number: an overlap never hides a number
    const also = [...new Set(Array.isArray(h.alsoIn) ? h.alsoIn : [])].filter(id => id !== h.sourceId).map(id => bySource.get(id))
      .filter((x): x is SimilaritySource => !!x).map(x => ({ sourceId: x.sourceId, number: x.number as number })).sort((a, b) => a.number - b.number);
    const label = `Source ${s.number}, ${s.label}${s.percent !== null ? `, ${s.percent}%` : ''}`;
    const full = also.length ? `${label}. Also in ${listOf(also.map(a => a.number))}` : label;
    passagePieces(text, start, end).forEach(([a, b], part) => {
      if (a > at) plain(at, a);
      out.push({ text: text.slice(a, b), sourceId: h.sourceId, number: s.number, also, match, part, start: h.start, end: h.end, label: full });
      at = b;
    });
    if (end > at) plain(at, end);
    at = end;
    match++;
  }
  if (at < text.length) plain(at, text.length);
  return out;
}

/**
 * The essay with its similarity highlights. Each highlight starts with its source's number badge, then the badges of the other sources with
 * the same words (colour is never the only signal), can be reached with the keyboard, and selects its source on click, Enter or Space
 * (selectSource, and selectMatch with its match index). Hover or focus reports the passage's sources (hoverSources) so the panel can mark
 * their rows; a row hovered in the panel (hoverSourceId) marks its passages here. The current match (Previous / Next) is outlined; the panel
 * adds similarity-mark--pulse for a moment when it jumps to one. Text by interpolation only.
 */
@Component({
  selector: 'app-similarity-text',
  template: `<div class="similarity-text" [class.similarity-text--plain]="!showHighlights">@for (seg of segments; track $index) {@if (seg.sourceId && showHighlights) {<mark class="similarity-mark" [class.similarity-mark--selected]="seg.sourceId === selectedSourceId"
    [class.similarity-mark--related]="seg.sourceId !== selectedSourceId && has(seg, selectedSourceId)"
    [class.similarity-mark--hover]="seg.sourceId === hoverSourceId || has(seg, hoverSourceId)"
    [class.similarity-mark--current]="seg.match === currentMatch" [attr.data-match]="seg.match"
    [style.background]="color(seg.number)" [style.border-bottom-style]="underline(seg.number)" [attr.tabindex]="seg.part === 0 ? 0 : -1" role="button" [attr.aria-label]="seg.label" [attr.aria-pressed]="seg.sourceId === selectedSourceId"
    (click)="pick(seg)" (keydown.enter)="pick(seg)" (keydown.space)="$event.preventDefault(); pick(seg)"
    (mouseenter)="hover(seg)" (mouseleave)="hover(null)" (focus)="hover(seg)" (blur)="hover(null)"><span class="similarity-mark__numbers" [class.similarity-mark__numbers--many]="seg.also.length >= 3" aria-hidden="true"><span class="similarity-badge" [style.background]="color(seg.number)">{{ seg.number }}</span>@for (a of seg.also; track a.sourceId) {<span class="similarity-badge similarity-badge--also" [style.background]="color(a.number)">{{ a.number }}</span>}</span>{{ seg.text }}</mark>} @else {<span>{{ seg.text }}</span>}}</div>`,
  styles: [`
    :host { display: block; min-width: 0; }
    .similarity-text { white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.8; font-size: 0.95rem; color: var(--color-text, #17233d); }
    .similarity-mark { color: inherit; border-radius: 3px; padding: 0 1px; border-bottom: 2px solid rgba(23, 35, 61, 0.45); cursor: pointer; }
    .similarity-mark:focus-visible { outline: 3px solid #087f83; outline-offset: 1px; }
    .similarity-mark--selected { outline: 2px solid #17233d; outline-offset: 1px; }
    .similarity-mark--related { outline: 2px dashed #17233d; outline-offset: 1px; }
    .similarity-mark--hover { box-shadow: 0 0 0 2px rgba(23, 35, 61, 0.55); }
    .similarity-mark--current { outline: 3px solid #087f83; outline-offset: 2px; }
    .similarity-mark--pulse { animation: similarity-pulse 0.6s ease-in-out 2; }
    @keyframes similarity-pulse { 50% { box-shadow: 0 0 0 5px rgba(8, 127, 131, 0.45); } }
    @media (prefers-reduced-motion: reduce) { .similarity-mark--pulse { animation: none; } }
    /* the number badges are inline at the start of the passage: they take their own space and never cover a word. Dark text on every
       colour of the palette (at least 7.9:1); the border sets each badge apart from the passage behind it. Up to 3 badges (at most
       about 60px, narrower than any phone column) the group is never split. From 4 badges (--many) it wraps between its badges (never
       inside one, each is an inline block): it fills the rest of the line and runs into its first word, so every number stays inside the
       text on a phone. A group that (nearly) fills a phone line, such as 10 or more badges, can take that line on its own. */
    .similarity-mark__numbers { position: static; margin-right: 3px; white-space: nowrap; }
    .similarity-mark__numbers--many { white-space: normal; }
    .similarity-badge { display: inline-block; min-width: 1.35em; padding: 0 3px; margin-right: 2px; box-sizing: border-box; text-align: center;
      border: 1px solid #5f6f7a; border-radius: 4px; font-size: 0.68rem; font-weight: 700; line-height: 1.35; vertical-align: 0.1em; color: #17233d; }
    .similarity-badge:last-child { margin-right: 0; }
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
  /** A source row hovered or focused in the panel: its passages are marked. */
  @Input() hoverSourceId: string | null = null;
  @Output() readonly selectSource = new EventEmitter<string>();
  @Output() readonly selectMatch = new EventEmitter<number>();
  /** The sources of the passage under the pointer or focus (owner first), or [] when it leaves. */
  @Output() readonly hoverSources = new EventEmitter<string[]>();
  segments: Segment[] = [];
  readonly color = colorFor;
  readonly underline = underlineFor;

  ngOnChanges(): void { this.segments = buildSegments(this.text, this.highlights, this.sources); }

  /** Whether a passage's words are also in this source (not its owner). */
  has(seg: Segment, sourceId: string | null): boolean { return !!sourceId && seg.also.some(a => a.sourceId === sourceId); }

  hover(seg: Segment | null): void {
    this.hoverSources.emit(seg?.sourceId ? [seg.sourceId, ...seg.also.map(a => a.sourceId)] : []);
  }

  pick(seg: Segment): void {
    if (!seg.sourceId) return;
    this.selectSource.emit(seg.sourceId);
    if (seg.match !== null) this.selectMatch.emit(seg.match);
  }
}
