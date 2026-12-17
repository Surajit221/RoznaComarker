import { ChangeDetectionStrategy, Component, ElementRef, Injector, OnDestroy, afterNextRender, computed, inject, output, signal, viewChild } from '@angular/core';
import { AssignmentApiService, type SettingsReevaluationStartResult, type SettingsReevaluationSummary } from '../../../api/assignment-api.service';
import { AlertService } from '../../../services/alert.service';
import { INCLUDE_REVIEWED_LABEL, offerableCount, settingsReevaluationCopy, settingsReevaluationResultText, shortfallText } from './settings-reevaluation-text';

let sequence = 0;
const newRequestId = () => (globalThis.crypto?.randomUUID?.() || `${Date.now()}${Math.random()}`).replace(/[^A-Za-z0-9]/g, '').slice(0, 32);

/**
 * "Re-evaluate with the new AI settings?": offered after a teacher saves a change to an assignment's AI settings (offer), and from the
 * submissions view's note (show). Reading the count changes nothing; "Not now" changes nothing. Credits are spent only on "Re-evaluate all",
 * and never when the balance shown is too low. Reviewed submissions (or with the teacher's own criterion scores) are skipped unless the
 * teacher ticks "Include already reviewed submissions". A native modal <dialog> (top layer, page behind inert, Escape = Not now, focus kept
 * inside and returned on close), as the annotation editor's confirm dialog.
 */
@Component({
  selector: 'app-settings-reevaluation-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './settings-reevaluation-dialog.html',
  styleUrl: './settings-reevaluation-dialog.css',
})
export class SettingsReevaluationDialog implements OnDestroy {
  private readonly api = inject(AssignmentApiService);
  private readonly alert = inject(AlertService);
  private readonly injector = inject(Injector);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  readonly started = output<SettingsReevaluationStartResult>();
  readonly closed = output<void>();

  readonly summary = signal<SettingsReevaluationSummary | null>(null);
  readonly afterSave = signal(false);
  readonly includeReviewed = signal(false);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly isOpen = signal(false);
  readonly includeLabel = INCLUDE_REVIEWED_LABEL;
  readonly titleId = `settings-reevaluation-title-${++sequence}`;
  readonly introId = `settings-reevaluation-intro-${sequence}`;
  readonly warningId = `settings-reevaluation-warning-${sequence}`;
  readonly includeId = `settings-reevaluation-include-${sequence}`;
  private requestId = newRequestId();
  private savedOverflow: string | null = null;

  readonly copy = computed(() => {
    const summary = this.summary();
    return summary ? settingsReevaluationCopy(summary, { afterSave: this.afterSave(), includeReviewed: this.includeReviewed() }) : null;
  });
  readonly shortfall = computed(() => { const s = this.summary(); return s ? shortfallText(s, this.includeReviewed()) : null; });
  readonly runCount = computed(() => { const s = this.summary(); return s ? s.eligibleCount + (this.includeReviewed() ? s.reviewedCount : 0) : 0; });
  readonly canConfirm = computed(() => !this.busy() && this.runCount() > 0 && !this.shortfall() && this.summary()?.availableCredits !== null);

  ngOnDestroy(): void { this.unlockScroll(); }

  /** After a save that changed the AI settings: asks the server, and opens only when there is something to re-evaluate. */
  async offer(assignmentId: string): Promise<boolean> {
    let summary: SettingsReevaluationSummary;
    try { summary = await this.api.getSettingsReevaluationSummary(assignmentId); } catch { return false; }
    if (offerableCount(summary) < 1) return false;
    this.show(summary, { afterSave: true });
    return true;
  }

  /** From the submissions view's note, with the summary it already has. */
  show(summary: SettingsReevaluationSummary, { afterSave = false }: { afterSave?: boolean } = {}): void {
    this.summary.set(summary);
    this.afterSave.set(afterSave);
    this.includeReviewed.set(false);
    this.error.set(null);
    this.busy.set(false);
    this.requestId = newRequestId();
    this.isOpen.set(true);
    const dialog = this.dialog().nativeElement;
    if (!dialog.open) { if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', ''); }
    this.lockScroll();
    // Credits are spent only on an explicit choice: focus starts on "Not now".
    afterNextRender(() => dialog.querySelector<HTMLElement>('[data-not-now]')?.focus(), { injector: this.injector });
  }

  notNow(): void {
    if (this.busy()) return;
    this.close();
  }

  toggleInclude(event: Event): void {
    this.includeReviewed.set((event.target as HTMLInputElement).checked);
    this.error.set(null);
  }

  async confirm(): Promise<void> {
    const summary = this.summary();
    if (!summary || !this.canConfirm()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      const result = await this.api.startSettingsReevaluation(summary.assignmentId,
        { requestId: this.requestId, settingsVersion: summary.settingsVersion, includeReviewed: this.includeReviewed() });
      this.busy.set(false);
      this.close();
      this.alert.showToast(settingsReevaluationResultText(result), result.queuedCount > 0 ? 'success' : 'warning');
      this.started.emit(result);
    } catch (error: unknown) {
      this.busy.set(false);
      const body = (error as { error?: { code?: string; message?: string } } | null)?.error;
      if (body?.code === 'INSUFFICIENT_ASSESSMENT_CREDITS' && body.message) this.error.set(body.message);
      else if (body?.code === 'SETTINGS_CHANGED') {
        this.error.set('The AI settings changed again. The counts below are now up to date; check them and try again.');
        this.requestId = newRequestId();
        try { this.summary.set(await this.api.getSettingsReevaluationSummary(summary.assignmentId)); } catch { /* keep the old counts */ }
      } else this.error.set("The re-evaluation couldn't be started. Please try again.");
    }
  }

  /** Escape: the browser would close the dialog itself; "Not now" decides instead (and nothing happens while starting). */
  onCancelEvent(event: Event): void { event.preventDefault(); this.notNow(); }
  onDialogClick(event: MouseEvent): void { if (event.target === this.dialog().nativeElement) this.notNow(); }
  /** Tab and Shift+Tab stay inside the dialog. */
  onKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Tab') return;
    const items = [...this.dialog().nativeElement.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled])')];
    const first = items[0], last = items[items.length - 1];
    if (!first || !last) return;
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }

  private close(): void {
    const dialog = this.dialog().nativeElement;
    if (dialog.open) dialog.close();
    this.unlockScroll();
    this.isOpen.set(false);
    this.closed.emit();
  }
  private lockScroll(): void {
    if (this.savedOverflow !== null || typeof document === 'undefined') return;
    this.savedOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
  }
  private unlockScroll(): void {
    if (this.savedOverflow === null || typeof document === 'undefined') return;
    document.documentElement.style.overflow = this.savedOverflow;
    this.savedOverflow = null;
  }
}
