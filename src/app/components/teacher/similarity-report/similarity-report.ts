import { ChangeDetectionStrategy, ChangeDetectorRef, Component, ElementRef, EventEmitter, HostListener, Input, OnDestroy, Output, ViewChild, inject } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { Router } from '@angular/router';
import { SimilarityApiService, isReport, newSimilarityRequestId, similarityErrorOf, type SimilarityReport as Report, type SimilaritySource,
  type SimilarityView } from '../../../api/similarity-api.service';
import { ERROR_TEXT, NOT_ELIGIBLE_TEXT, OVERLAP_RULE_TEXT, colorFor, externalNote, flowText, notComparedText, originText, overallText, percentText,
  scrollWithin } from '../../../utils/similarity-display';
import { SimilarityText, buildSegments, type Segment } from './similarity-text';

const ACTIVE = ['queued', 'running', 'submitted'];
const POLL_MS = 4000;
const PULSE_MS = 1300;
/** The longest "shortest match counted" the server accepts (backend views.js MAX_VIEW_MIN_MATCH_WORDS). */
const MAX_MIN_MATCH_WORDS = 50;
/** How long a tap on a toolbar button shows its tooltip (touch has no hover). */
const TAP_TIP_MS = 2500;

type ToolId = 'highlights' | 'sort' | 'settings' | 'exclude' | 'restore' | 'pdf' | 'check';
type Popover = 'sort' | 'settings';
/** A toolbar icon button: its label (aria-label and tooltip), what it does, and why it is off ('' when it can be used). */
export interface SimilarityTool { id: ToolId; icon: string; label: string; text: string; off: string; badge: number; pressed: boolean | null; popover: Popover | null }
const POPOVER_ID: Record<Popover, string> = { sort: 'sim-sort-panel', settings: 'sim-settings' };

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
  readonly notComparedText = notComparedText;
  readonly overlapRule = OVERLAP_RULE_TEXT;
  /** The source row under the pointer or focus: its passages are marked in the essay. */
  rowHover: string | null = null;
  /** The sources of the passage under the pointer or focus in the essay: their rows are marked in the list. */
  textHover: string[] = [];
  /** The source list order: by own percentage (the numbers, default) or by where each source first matches the essay. */
  sortBy: 'percent' | 'essay' = 'percent';
  /** The highlight Previous / Next (or a click) last went to: its match index, or null. */
  currentMatch: number | null = null;
  /** The essay's highlights in essay order (the matches Previous / Next step through), rebuilt with each report. */
  private matchList: Segment[] = [];
  private pulseTimer: ReturnType<typeof setTimeout> | null = null;
  /** The open toolbar popover (Sort or Settings; one at a time), or null. */
  popover: Popover | null = null;
  get settingsOpen(): boolean { return this.popover === 'settings'; }
  /** The toolbar button whose tooltip is shown (hover, focus or a tap), or null. */
  tipFor: ToolId | null = null;
  private tipTimer: ReturnType<typeof setTimeout> | null = null;
  /** The last exclude / restore, to undo it (exactly those sources, through the same endpoint); cleared by the next change. */
  undo: { excluded: boolean; ids: string[]; text: string } | null = null;
  /** A shortest-match choice made while another change was being saved: saved next (only the latest). */
  private pendingMin: number | null = null;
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
  /** A transcribed essay whose internet check ran: reading errors in the transcript can hide some internet matches. */
  get transcriptNote(): string {
    return this.report?.textOrigin === 'ocr' && this.report.external.state === 'completed'
      ? 'This essay was transcribed from a photo or file. Reading errors in the transcript can hide some internet matches.' : '';
  }
  /** "Show percentage to the student" (saved with the report; the server refuses it while a check runs). */
  get studentVisible(): boolean { return this.report?.studentVisible === true; }
  get canSetStudentVisible(): boolean { return Boolean(this.report && ['completed', 'expired'].includes(this.report.state) && !this.busy); }
  /** The switch changed: saved at once; it always shows the saved state afterwards (put back when the save fails). */
  async setStudentVisible(input: HTMLInputElement): Promise<void> {
    const report = this.report;
    const show = input.checked;
    if (!report || !this.canSetStudentVisible || show === this.studentVisible) { input.checked = this.studentVisible; return; }
    const requestId = newSimilarityRequestId();
    await this.run(() => this.api.setStudentVisibility(this.id, show, report.revision, requestId),
      view => (isReport(view) && view.studentVisible ? 'The student now sees the overall percentage.' : 'The percentage is now hidden from the student.'));
    input.checked = this.studentVisible;
  }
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

  ngOnDestroy(): void { this.version++; this.stopPolling(); if (this.pulseTimer) clearTimeout(this.pulseTimer); if (this.tipTimer) clearTimeout(this.tipTimer); }

  private reset(): void {
    this.version++;
    this.stopPolling();
    this.view = null; this.hidden = true; this.error = ''; this.announcement = ''; this.selectedSourceId = null; this.checked = new Set(); this.tab = 'overview'; this.showAllSources = false;
    this.rowHover = null; this.textHover = [];
    this.matchList = []; this.currentMatch = null; this.popover = null; this.pendingMin = null; this.undo = null; this.tipFor = null;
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
    this.matchList = r ? buildSegments(r.text, r.highlights, r.sources).filter(m => m.match !== null && m.part === 0) : [];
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
    this.busy = true; this.error = ''; this.undo = null; this.cdr.markForCheck();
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
      view => this.changed(excluded, [source.sourceId], view));
  }

  /** "Excluded 3 sources. Similarity is now 20%. You can undo this." and the undo offer for exactly those sources. */
  private changed(excluded: boolean, ids: string[], view: SimilarityView): string {
    const what = `${excluded ? 'Excluded' : 'Restored'} ${ids.length} ${ids.length === 1 ? 'source' : 'sources'}.`;
    this.undo = { excluded, ids, text: what };
    return `${what} Similarity is now ${isReport(view) ? overallText(view.overallPercent, view.matchedWords) : ''}. You can undo this.`;
  }

  toggleChecked(sourceId: string, on: boolean): void {
    const next = new Set(this.checked);
    if (on) next.add(sourceId); else next.delete(sourceId);
    this.checked = next;
    this.cdr.markForCheck();
  }

  clearChecked(): void { this.checked = new Set(); this.cdr.markForCheck(); }

  /** Excludes the ticked sources one after another (each with the revision the previous one returned). */
  excludeChecked(): Promise<void> { return this.setMany([...this.checked], true, false); }

  /** Undo: the last exclude / restore reversed for exactly those sources, one after another through the same endpoint. No confirm dialog. */
  undoLast(): Promise<void> { const u = this.undo; return u ? this.setMany(u.ids, !u.excluded, true) : Promise.resolve(); }

  private async setMany(ids: string[], excluded: boolean, isUndo: boolean): Promise<void> {
    if (!ids.length || !this.report || this.busy) return;
    const version = this.version;
    this.busy = true; this.error = ''; this.undo = null; this.cdr.markForCheck();
    try {
      let view: Report = this.report;
      const done: string[] = [];
      for (const id of ids) {
        if (!view.sources.some(s => s.sourceId === id && s.excluded !== excluded)) continue;   // already so, or gone: nothing to send
        const requestId = newSimilarityRequestId();
        view = await this.api.setExcluded(this.id, id, excluded, view.revision, requestId);
        if (version !== this.version) return;
        done.push(id);
      }
      if (!isUndo) this.checked = new Set();
      this.apply(view);
      const n = `${done.length} ${done.length === 1 ? 'source' : 'sources'}`;
      if (isUndo) this.announce(`Undone: ${excluded ? `excluded ${n} again` : `restored ${n}`}. Similarity is now ${overallText(view.overallPercent, view.matchedWords)}.`);
      else this.announce(this.changed(excluded, done, view));
    } catch (error) {
      if (version === this.version) this.failWith(error);
    } finally {
      if (version === this.version) { this.busy = false; this.cdr.markForCheck(); this.flushMinWords(); }
    }
  }

  restoreAll(): Promise<void> {
    const report = this.report;
    if (!report || !this.excluded.length) return Promise.resolve();
    const ids = this.excluded.map(s => s.sourceId);
    const requestId = newSimilarityRequestId();
    return this.run(() => this.api.restoreAll(this.id, report.revision, requestId), view => this.changed(false, ids, view));
  }

  /** Hover or focus on a source row marks its passages in the essay (and leaving clears it). */
  hoverRow(sourceId: string | null): void {
    if (this.rowHover === sourceId) return;
    this.rowHover = sourceId;
    this.cdr.markForCheck();
  }

  /** Hover or focus on a passage marks the rows of its sources (owner first); [] clears them. */
  fromTextHover(ids: string[]): void {
    if (ids.length === this.textHover.length && ids.every((id, i) => id === this.textHover[i])) return;
    this.textHover = ids;
    this.cdr.markForCheck();
  }

  /** A source row: opens (or closes) its details; opening also scrolls the essay to its first highlight and pulses it. */
  select(sourceId: string | null): void {
    this.popover = null;   // a source's details open: an open popover closes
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

  setTab(tab: 'overview' | 'all'): void { this.tab = tab; this.popover = null; this.cdr.markForCheck(); }

  /** The icon toolbar beside the essay: View, Filter, Exclude, Report. A button that cannot run is aria-disabled and its tooltip says why. */
  get toolGroups(): { label: string; tools: SimilarityTool[] }[] {
    const wait = this.busy ? 'Please wait: a change is being saved.' : '';
    const ticked = this.checked.size, excluded = this.excluded.length;
    const tool = (t: Partial<SimilarityTool> & Pick<SimilarityTool, 'id' | 'icon' | 'label' | 'text'>): SimilarityTool => ({ off: '', badge: 0, pressed: null, popover: null, ...t });
    return [
      { label: 'View', tools: [tool({ id: 'highlights', icon: this.showHighlights ? 'bx-show' : 'bx-hide', label: 'Show highlights',
        text: 'Show or hide the coloured highlights in the essay.', pressed: this.showHighlights })] },
      { label: 'Filter', tools: [
        tool({ id: 'sort', icon: 'bx-sort-alt-2', label: 'Sort', text: 'Sort the sources by percentage or by order in the essay.', popover: 'sort' }),
        tool({ id: 'settings', icon: 'bx-cog', label: 'Settings', text: 'Quotes, and the shortest match that is counted.', popover: 'settings' })] },
      { label: 'Exclude', tools: [
        tool({ id: 'exclude', icon: 'bx-x-circle', label: 'Exclude selected', text: 'Exclude selected sources from the percentage. Tick sources in All sources first.',
          off: wait || (ticked ? '' : 'Select one or more sources first.'), badge: ticked }),
        tool({ id: 'restore', icon: 'bx-reset', label: 'Restore all', text: 'Put every excluded source back into the percentage.',
          off: wait || (excluded ? '' : 'Nothing is excluded.'), badge: excluded })] },
      { label: 'Report', tools: [
        tool({ id: 'pdf', icon: 'bx-download', label: 'Download PDF', text: 'Download this similarity report as a PDF (teacher only).', off: wait || this.pdfOff }),
        tool({ id: 'check', icon: 'bx-refresh', label: 'Check again', text: 'Run a new similarity check on this essay (uses one check).', off: wait || this.checkOff })] }
    ];
  }
  private get pdfOff(): string {
    const state = this.report?.state;
    return state === 'completed' || state === 'expired' ? '' : 'The PDF is ready when the internet check has finished.';
  }
  private get checkOff(): string {
    const v = this.view;
    if (!v) return 'Not available.';
    if (this.active) return 'A check is running.';
    if (!v.eligible) return this.notEligibleText;
    if (v.checksLeftForSubmission <= 0) return 'No checks left for this essay.';
    if (v.checksLeftToday <= 0) return 'No checks left today.';
    return '';
  }

  useTool(tool: SimilarityTool): void {
    if (tool.popover) { this.popover = this.popover === tool.popover ? null : tool.popover; this.cdr.markForCheck(); return; }
    this.popover = null;
    this.cdr.markForCheck();
    if (tool.off) return;   // aria-disabled: nothing happens, the tooltip says why
    if (tool.id === 'highlights') this.showHighlights = !this.showHighlights;
    else if (tool.id === 'exclude') void this.excludeChecked();
    else if (tool.id === 'restore') void this.restoreAll();
    else if (tool.id === 'pdf') void this.downloadPdf();
    else if (tool.id === 'check') void this.startCheck();
  }

  showTip(id: ToolId): void { this.tipFor = id; this.cdr.markForCheck(); }
  hideTip(id: ToolId): void { if (this.tipFor === id) { this.tipFor = null; this.cdr.markForCheck(); } }
  /** Touch and pen have no hover: a tap shows the label for a moment. */
  tapTip(event: PointerEvent, id: ToolId): void {
    if (event.pointerType === 'mouse') return;
    this.showTip(id);
    if (this.tipTimer) clearTimeout(this.tipTimer);
    this.tipTimer = setTimeout(() => { this.tipTimer = null; this.hideTip(id); }, TAP_TIP_MS);
  }

  /** A press anywhere outside the open popover and its own button closes it (a press inside never does). */
  @HostListener('document:pointerdown', ['$event'])
  onDocumentPointerDown(event: PointerEvent): void {
    const open = this.popover;
    const target = event.target as Node | null;
    if (!open || !target) return;
    const host = this.host.nativeElement as HTMLElement;
    if (host.querySelector(`#${POPOVER_ID[open]}`)?.contains(target) || host.querySelector(`#sim-tool-${open}`)?.contains(target)) return;
    this.popover = null;
    this.cdr.markForCheck();
  }

  /** Escape: closes the open popover and puts focus back on its button; otherwise hides the tooltip on screen (focus stays). */
  @HostListener('document:keydown.escape')
  onEscape(): void {
    const open = this.popover;
    if (open) {
      this.popover = null;
      this.cdr.detectChanges();
      (this.host.nativeElement as HTMLElement).querySelector<HTMLElement>(`#sim-tool-${open}`)?.focus();
    } else if (this.tipFor) {
      this.tipFor = null;
      this.cdr.markForCheck();
    }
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
