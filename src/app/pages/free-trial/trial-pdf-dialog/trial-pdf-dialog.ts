import { ChangeDetectionStrategy, Component, ElementRef, Injector, OnDestroy, afterNextRender, effect, inject, input, output, untracked, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';

/**
 * "Download Feedback PDF" on the free result: a free try has no PDF, so this only says so and offers an account. It makes no file and asks
 * the server nothing (no HttpClient here on purpose). A native modal <dialog>, as components/teacher/annotation-controls/confirm-dialog.ts:
 * top layer, Escape and the backdrop close it, Tab stays inside, the page does not scroll behind it.
 */
@Component({
  selector: 'app-trial-pdf-dialog',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './trial-pdf-dialog.html',
  styleUrl: './trial-pdf-dialog.css',
})
export class TrialPdfDialog implements OnDestroy {
  readonly open = input(false);
  readonly closed = output<void>();

  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly injector = inject(Injector);
  private savedOverflow: string | null = null;

  constructor() {
    effect(() => {
      const open = this.open(), dialog = this.dialog().nativeElement;
      untracked(() => { if (open) this.show(dialog); else this.hide(dialog); });
    });
  }

  ngOnDestroy(): void { this.unlockScroll(); }

  private show(dialog: HTMLDialogElement): void {
    if (!dialog.open) {
      if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', '');
    }
    this.lockScroll();
    afterNextRender(() => dialog.querySelector<HTMLElement>('[data-pdf-account]')?.focus(), { injector: this.injector });
  }
  private hide(dialog: HTMLDialogElement): void {
    if (dialog.open) dialog.close();
    this.unlockScroll();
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

  /** Escape: the owner closes it, so that the focus goes back to its button. */
  onCancelEvent(event: Event): void { event.preventDefault(); this.closed.emit(); }
  /** The dialog element itself is only the backdrop area: its content sits in an inner card. */
  onDialogClick(event: MouseEvent): void { if (event.target === this.dialog().nativeElement) this.closed.emit(); }
  /** Tab and Shift+Tab cycle inside the dialog. */
  onKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Tab') return;
    const stops = [...this.dialog().nativeElement.querySelectorAll<HTMLElement>('a, button')];
    const first = stops[0], last = stops[stops.length - 1];
    if (!first || !last) return;
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }
}
