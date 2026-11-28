import { ChangeDetectionStrategy, ChangeDetectorRef, Component, ElementRef, EventEmitter, Input, OnDestroy, Output, ViewChild, inject } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { Router } from '@angular/router';
import { SimilarityApiService, isReport, newSimilarityRequestId, similarityErrorOf, type SimilarityReport as Report, type SimilaritySource,
  type SimilarityView } from '../../../api/similarity-api.service';
import { ERROR_TEXT, NOT_ELIGIBLE_TEXT, colorFor, externalNote, flowText, originText, overallText, percentText, scrollWithin } from '../../../utils/similarity-display';
import { SimilarityText, buildSegments, type Segment } from './similarity-text';

const ACTIVE = ['queued', 'running', 'submitted'];
const POLL_MS = 4000;
const PULSE_MS = 1300;
/** The longest "shortest match counted" the server accepts (backend views.js MAX_VIEW_MIN_MATCH_WORDS). */
const MAX_MIN_MATCH_WORDS = 50;

/**
 * The teacher's similarity "Match Overview" for one essay: the overall percentage (computed by the server: words counted once), numbered
 * sources with their percentages, highlights in the essay, a source's matched passages, and exclude / restore (one, selected, or all) with
 * the percentages updated at once and announced. Hidden entirely while the feature is off or for anyone but the owning teacher (404).
 * Exclusions are saved immediately (no unsaved form state). Text by interpolation only.
 */
@Component({
  selector: 'app-similarity-report',
  imports: [SimilarityText, NgTemplateOutlet],
  templateUrl: './similarity-report.html',
  styleUrl: './similarity-report.css',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class SimilarityReportPanel implements OnDestroy {
  private readonly api = inject(SimilarityApiService);
  private readonly router = inject(Router);
  private readonly cdr = inject(ChangeDetectorRef);
  private id = '';
  private version = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;

  @Input({ required: true }) set submissionId(value: string | null | undefined) {
    const next = typeof value === 'string' ? value.trim() : '';
    if (next === this.id) return;
    this.id = next;
    this.reset();
    if (next) void this.load();
  }
  get submissionId(): string { return this.id; }

  loading = false;
  hidden = true;
  busy = false;
  error = '';
  announcement = '';
  view: SimilarityView | null = null;
  tab: 'overview' | 'all' = 'overview';
  selectedSourceId: string | null = null;
  checked = new Set<string>();
  /** The overview lists the top sources (by own percentage); "Show all" lists every counted source. */
  readonly topCount = 5;
  showAllSources = false;
  showHighlights = true;
  /** The teacher ticked the permission confirmation (only offered when the server says it is needed); cleared after each check. */
  permissionConfirmed = false;

  readonly color = colorFor;
  readonly percentText = percentText;
  readonly typeText = originText;
  /** The source list order: by own percentage (the numbers, default) or by where each source first matches the essay. */
  sortBy: 'percent' | 'essay' = 'percent';
  /** The highlight Previous / Next (or a click) last went to: its match index, or null. */
  currentMatch: number | null = null;
  /** The essay's highlights in essay order (the matches Previous / Next step through), rebuilt with each report. */
  private matchList: Segment[] = [];
  private pulseTimer: ReturnType<typeof setTimeout> | null = null;
  /** The settings panel (quotes, shortest match counted) is open. */
  settingsOpen = false;
  /** A shortest-match choice made while another change was being saved: saved next (only the latest). */
  private pendingMin: number | null = null;
  @ViewChild('settingsButton') private settingsButton?: ElementRef<HTMLButtonElement>;
  @ViewChild('textScroller') private textScroller?: ElementRef<HTMLElement>;
  @ViewChild('listScroller') private listScroller?: ElementRef<HTMLElement>;

  get report(): Report | null { return isReport(this.view) ? this.view : null; }
  /** A report to show: completed, expired, or submitted (the Rubrilo comparison is done; the internet check still runs). */
  get hasResult(): boolean { return Boolean(this.report && ['completed', 'expired', 'submitted'].includes(this.report.state)); }
  get active(): boolean { return Boolean(this.view && ACTIVE.includes(this.view.state)); }
  get counted(): SimilaritySource[] { return this.sorted(this.report?.sources.filter(s => s.number) ?? []); }
  /** The All sources rows (not excluded), in the chosen order. */
  get listed(): SimilaritySource[] { return this.sorted(this.report?.sources.filter(s => !s.excluded) ?? []); }
  private sorted(list: SimilaritySource[]): SimilaritySource[] {
    if (this.sortBy === 'percent') return list;
    return [...list].sort((a, b) => this.essayPosition(a) - this.essayPosition(b) || (a.number ?? Infinity) - (b.number ?? Infinity));
  }
  /** Where a source first matches the essay (its first highlight, else its first passage); sources with neither go last. */
  private essayPosition(source: SimilaritySource): number {
    const first = this.firstMatchOf(source);
    if (first !== null) return this.matchList[first].start;
    const spans = source.spans ?? [];
    return spans.length ? Math.min(...spans.map(sp => sp.start)) : Infinity;
  }
  /** The first highlight of a source: its own, else (no word of its own: "same text as") the first highlight holding its words. */
  private firstMatchOf(source: SimilaritySource): number | null {
    const own = this.matchList.find(m => m.sourceId === source.sourceId);
    if (own) return own.match;
    const spans = source.spans ?? [];
    const shared = this.matchList.find(m => spans.some(sp => sp.start < m.end && sp.end > m.start));
    return shared ? shared.match : null;
  }
  get matchCount(): number { return this.matchList.length; }
  /** The check's own minimum (shorter matches were never stored), and the shortest match counted now. */
  get minWordsFloor(): number { return this.report?.settings.minMatchWords ?? 8; }
  get minWordsInUse(): number { const s = this.report?.settings; return s ? Math.max(s.minMatchWords, s.viewMinMatchWords ?? s.minMatchWords) : 8; }
  get minWordOptions(): number[] {
    const from = this.minWordsFloor;
    return Array.from({ length: Math.max(0, MAX_MIN_MATCH_WORDS - from + 1) }, (_, i) => from + i);
  }
  get matchCounter(): string {
    const n = this.matchList.length;
    return this.currentMatch === null ? `${n} ${n === 1 ? 'match' : 'matches'}` : `${this.currentMatch + 1} of ${n}`;
  }
  get canPrevious(): boolean { return this.showHighlights && this.currentMatch !== null && this.currentMatch > 0; }
  get canNext(): boolean { return this.showHighlights && this.matchList.length > 0 && (this.currentMatch === null || this.currentMatch < this.matchList.length - 1); }
  get collapseLabel(): string { return `Show ${this.sortBy === 'percent' ? 'top' : 'first'} ${this.topCount}`; }
  get visibleCounted(): SimilaritySource[] { return this.showAllSources ? this.counted : this.counted.slice(0, this.topCount); }
  /** "Also in source 2" / "Also in sources 2, 3, 5": the other sources sharing this source's words. */
  alsoInText(source: SimilaritySource): string {
    const list = source.alsoIn ?? [];
    return list.length ? `Also in ${list.length === 1 ? 'source' : 'sources'} ${list.join(', ')}` : '';
  }
  toggleShowAll(): void {
    this.showAllSources = !this.showAllSources;
    const total = this.counted.length;
    this.announce(this.showAllSources ? `Showing all ${total} sources.` : `Showing the ${this.sortBy === 'percent' ? 'top' : 'first'} ${this.topCount} of ${total} sources.`);
  }
  get uncounted(): SimilaritySource[] { return this.report?.sources.filter(s => !s.number && !s.excluded && s.compared) ?? []; }
  get notCompared(): SimilaritySource[] { return this.report?.sources.filter(s => !s.excluded && !s.compared) ?? []; }
  get excluded(): SimilaritySource[] { return this.report?.sources.filter(s => s.excluded) ?? []; }
  get selected(): SimilaritySource | null { return this.report?.sources.find(s => s.sourceId === this.selectedSourceId) ?? null; }
  /** The selected source has a row on screen (its details open under that row); otherwise they are shown below the list. */
  get selectedInList(): boolean {
    const id = this.selectedSourceId;
    if (!id) return false;
    return this.tab === 'all' ? Boolean(this.report?.sources.some(s => s.sourceId === id)) : this.visibleCounted.some(s => s.sourceId === id);
  }
  /** Keyboard focus moved inside a panel scroller: keep the focused item visible in that scroller (the page never moves). */
  keepVisible(event: FocusEvent, scroller: HTMLElement): void {
    const target = event.target as HTMLElement | null;
    if (target && target !== scroller) scrollWithin(scroller, target);
  }
  get overall(): string { return this.report ? overallText(this.report.overallPercent, this.report.matchedWords) : ''; }
  get notEligibleText(): string { return this.view?.reason ? NOT_ELIGIBLE_TEXT[this.view.reason] || 'This essay cannot be checked yet.' : ''; }
  get externalText(): string { return this.report ? externalNote(this.report.external.state, this.report.external.reason) : ''; }
  get canCheck(): boolean {
    const v = this.view;
    return Boolean(v && v.eligible && !this.active && v.checksLeftForSubmission > 0 && v.checksLeftToday > 0);
  }
  get canRetry(): boolean {
    const r = this.report;
    return Boolean(r && !this.active && (r.state === 'failed' || r.state === 'expired' || ['failed', 'expired'].includes(r.external.state)));
  }
  /** The matched passages of a source, cut from the essay text (at most five). */
  passages(source: SimilaritySource): string[] {
    const text = this.report?.text ?? '';
    return (source.spans ?? []).slice(0, 5).map(s => flowText(text.slice(s.start, s.end)).replace(/\f/g, ' ').trim()).filter(Boolean);
  }

  /** Every loaded or changed view (the page shows the finished report's percentage on its button). */
  @Output() readonly viewChange = new EventEmitter<SimilarityView | null>();
  private readonly host = inject(ElementRef);

  ngOnDestroy(): void { this.version++; this.stopPolling(); if (this.pulseTimer) clearTimeout(this.pulseTimer); }

  private reset(): void {
    this.version++;
    this.stopPolling();
    this.view = null; this.hidden = true; this.error = ''; this.announcement = ''; this.selectedSourceId = null; this.checked = new Set(); this.tab = 'overview'; this.showAllSources = false;
    this.matchList = []; this.currentMatch = null; this.settingsOpen = false; this.pendingMin = null;
  }

  /** Moves focus to the panel heading (the page calls it when the view opens). */
  focusHeading(): void { (this.host.nativeElement as HTMLElement).querySelector<HTMLElement>('#similarity-title')?.focus(); }

  private apply(view: SimilarityView | null): void {
    this.view = view;
    this.viewChange.emit(view);
    this.hidden = view === null;
    if (this.selectedSourceId && !this.report?.sources.some(s => s.sourceId === this.selectedSourceId)) this.selectedSourceId = null;
    this.checked = new Set([...this.checked].filter(id => this.report?.sources.some(s => s.sourceId === id && !s.excluded)));
    const r = this.report;
    this.matchList = r ? buildSegments(r.text, r.highlights, r.sources).filter(m => m.match !== null) : [];
    if (this.currentMatch !== null && (this.currentMatch >= this.matchList.length || this.matchList[this.currentMatch].sourceId !== this.selectedSourceId)) this.currentMatch = null;
    this.stopPolling();
    if (this.active) this.timer = setTimeout(() => void this.load(true), POLL_MS);
    this.cdr.markForCheck();
  }

  private stopPolling(): void { if (this.timer) { clearTimeout(this.timer); this.timer = null; } }

  async load(quiet = false): Promise<void> {
    const version = this.version;
    if (!quiet) { this.loading = true; this.cdr.markForCheck(); }
    try {
      const view = await this.api.get(this.id);
      if (version !== this.version) return;
      const wasActive = this.active;
      this.apply(view);
      if (wasActive && !this.active && this.report) this.announce(`Similarity check finished: ${this.overall} of the essay matches other text.`);
    } catch {
      if (version !== this.version) return;
      this.error = 'The similarity report could not be loaded.';
      if (this.active) this.timer = setTimeout(() => void this.load(true), POLL_MS * 2);
    } finally {
      if (version === this.version) { this.loading = false; this.cdr.markForCheck(); }
    }
  }

  private announce(text: string): void { this.announcement = text; this.cdr.markForCheck(); }

  private failWith(error: unknown): void {
    const e = similarityErrorOf(error);
    if (e.report) this.apply(e.report);
    this.error = (e.code && ERROR_TEXT[e.code]) || 'Something went wrong. Please try again.';
    if (e.code === 'SIMILARITY_REVISION_CONFLICT') { this.announce(this.error); this.error = ''; }
    this.cdr.markForCheck();
  }

  private async run(action: () => Promise<SimilarityView>, done?: (view: SimilarityView) => string): Promise<void> {
    if (this.busy) return;
    const version = this.version;
    this.busy = true; this.error = ''; this.cdr.markForCheck();
    try {
      const view = await action();
      if (version !== this.version) return;
      this.apply(view);
      if (done) this.announce(done(view));
    } catch (error) {
      if (version === this.version) this.failWith(error);
    } finally {
      if (version === this.version) { this.busy = false; this.cdr.markForCheck(); this.flushMinWords(); }
    }
  }

  startCheck(): Promise<void> {
    if (!this.canCheck) return Promise.resolve();
    const requestId = newSimilarityRequestId();
    const confirm = this.view?.confirmationNeeded && this.permissionConfirmed ? true : undefined;
    this.permissionConfirmed = false;
    return this.run(() => this.api.startCheck(this.id, requestId, confirm), () => 'Similarity check started.');
  }

  retry(): Promise<void> {
    if (!this.canRetry) return Promise.resolve();
    const requestId = newSimilarityRequestId();
    return this.run(() => this.api.retry(this.id, requestId), () => 'Trying the internet check again.');
  }

  setExcluded(source: SimilaritySource, excluded: boolean): Promise<void> {
    const report = this.report;
    if (!report) return Promise.resolve();
    const requestId = newSimilarityRequestId();
    return this.run(() => this.api.setExcluded(this.id, source.sourceId, excluded, report.revision, requestId),
      view => `${excluded ? 'Source excluded' : 'Source restored'}. Similarity is now ${isReport(view) ? overallText(view.overallPercent, view.matchedWords) : ''}.`);
  }

  toggleChecked(sourceId: string, on: boolean): void {
    const next = new Set(this.checked);
    if (on) next.add(sourceId); else next.delete(sourceId);
    this.checked = next;
    this.cdr.markForCheck();
  }

  /** Excludes the ticked sources one after another (each with the revision the previous one returned). */
  async excludeChecked(): Promise<void> {
    const ids = [...this.checked];
    if (!ids.length || !this.report || this.busy) return;
    const version = this.version;
    this.busy = true; this.error = ''; this.cdr.markForCheck();
    try {
      let view: Report = this.report;
      for (const id of ids) {
        const requestId = newSimilarityRequestId();
        view = await this.api.setExcluded(this.id, id, true, view.revision, requestId);
        if (version !== this.version) return;
      }
      this.checked = new Set();
      this.apply(view);
      this.announce(`${ids.length} ${ids.length === 1 ? 'source' : 'sources'} excluded. Similarity is now ${overallText(view.overallPercent, view.matchedWords)}.`);
    } catch (error) {
      if (version === this.version) this.failWith(error);
    } finally {
      if (version === this.version) { this.busy = false; this.cdr.markForCheck(); this.flushMinWords(); }
    }
  }

  restoreAll(): Promise<void> {
    const report = this.report;
    if (!report || !this.excluded.length) return Promise.resolve();
    const requestId = newSimilarityRequestId();
    return this.run(() => this.api.restoreAll(this.id, report.revision, requestId),
      view => `All sources restored. Similarity is now ${isReport(view) ? overallText(view.overallPercent, view.matchedWords) : ''}.`);
  }

  /** A source row: opens (or closes) its details; opening also scrolls the essay to its first highlight and pulses it. */
  select(sourceId: string | null): void {
    this.selectedSourceId = this.selectedSourceId === sourceId ? null : sourceId;
    const source = this.selected;
    const first = source ? this.firstMatchOf(source) : null;
    if (first !== null) this.currentMatch = first;
    this.cdr.detectChanges();
    if (first !== null) this.showMatch(first);
  }

  /** A highlight was clicked (or Enter / Space): select its source, show it in the list (past the top 5 too) and scroll the list to it. */
  fromText(match: number): void {
    const m = this.matchList[match];
    const source = m && this.report?.sources.find(s => s.sourceId === m.sourceId);
    if (!source) return;
    this.focusMatch(match);
    this.announce(`Source ${source.number} selected: ${source.label}${percentText(source) ? `, ${percentText(source)}` : ''}.`);
  }

  /** Previous (-1) / Next (+1) through the highlights in essay order; nothing past either end or while the highlights are hidden. */
  step(delta: 1 | -1): void {
    if (delta > 0 ? !this.canNext : !this.canPrevious) return;
    const next = this.currentMatch === null ? 0 : this.currentMatch + delta;
    this.focusMatch(next);
    this.showMatch(next);
    const source = this.report?.sources.find(s => s.sourceId === this.matchList[next].sourceId);
    this.announce(`Match ${next + 1} of ${this.matchList.length}: source ${source?.number}, ${source?.label}.`);
  }

  toggleSettings(): void { this.settingsOpen = !this.settingsOpen; this.cdr.markForCheck(); }
  /** Escape in the settings panel: close it and put focus back on its button. */
  closeSettings(): void {
    this.settingsOpen = false;
    this.cdr.detectChanges();
    this.settingsButton?.nativeElement.focus();
  }

  /**
   * "Exclude matches shorter than N words": saved at once (like the exclusions, so there is never unsaved input). A choice made while
   * another change is being saved waits and the latest one is saved next, with the revision that change returned.
   */
  setMinWords(value: string): void {
    const n = Number(value);
    if (!Number.isInteger(n) || n < this.minWordsFloor || n > MAX_MIN_MATCH_WORDS) return;
    this.pendingMin = n;
    this.flushMinWords();
  }

  private flushMinWords(): void {
    const report = this.report;
    const n = this.pendingMin;
    if (this.busy || n === null || !report) return;
    this.pendingMin = null;
    if (n === this.minWordsInUse) return;
    const requestId = newSimilarityRequestId();
    void this.run(() => this.api.setMinMatchWords(this.id, n, report.revision, requestId),
      view => `Matches shorter than ${n} words are not counted now. Similarity is now ${isReport(view) ? overallText(view.overallPercent, view.matchedWords) : ''}.`);
  }

  setSort(value: string): void {
    this.sortBy = value === 'essay' ? 'essay' : 'percent';
    this.announce(this.sortBy === 'essay' ? 'Sources sorted by order in the essay.' : 'Sources sorted by percentage.');
  }

  /** Makes a match current and its source selected and visible in the list (which scrolls to its row). */
  private focusMatch(match: number): void {
    const m = this.matchList[match];
    this.currentMatch = match;
    this.selectedSourceId = m.sourceId;
    if (this.tab === 'overview' && !this.visibleCounted.some(s => s.sourceId === m.sourceId) && this.counted.some(s => s.sourceId === m.sourceId)) this.showAllSources = true;
    this.cdr.detectChanges();
    const list = this.listScroller?.nativeElement;
    const row = list?.querySelector<HTMLElement>(`[data-source="${m.sourceId}"]`);
    if (list && row) scrollWithin(list, row);
  }

  /** Scrolls the essay panel to a highlight and pulses it for a moment (a static outline when motion is reduced). */
  private showMatch(match: number): void {
    const box = this.textScroller?.nativeElement;
    const mark = box?.querySelector<HTMLElement>(`mark[data-match="${match}"]`);
    if (!box || !mark) return;
    scrollWithin(box, mark);
    box.querySelectorAll('.similarity-mark--pulse').forEach(el => el.classList.remove('similarity-mark--pulse'));
    void mark.offsetWidth;   // restart the animation
    mark.classList.add('similarity-mark--pulse');
    if (this.pulseTimer) clearTimeout(this.pulseTimer);
    this.pulseTimer = setTimeout(() => { mark.classList.remove('similarity-mark--pulse'); this.pulseTimer = null; }, PULSE_MS);
  }

  open(source: SimilaritySource): void {
    if (!source.open) return;
    const { studentId, classId, assignmentId, submissionId } = source.open;
    void this.router.navigate(['/teacher/my-classes/detail/student-submissions', studentId], { queryParams: { classId, assignmentId, submissionId } });
  }

  async downloadPdf(): Promise<void> {
    if (this.busy || !this.report) return;
    this.busy = true; this.error = ''; this.cdr.markForCheck();
    try {
      const blob = await this.api.pdf(this.id);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url; link.download = 'similarity-report.pdf';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      this.error = 'The similarity PDF could not be created. Please try again.';
    } finally { this.busy = false; this.cdr.markForCheck(); }
  }
}
