import { CommonModule } from '@angular/common';
import { Component, ElementRef, EventEmitter, HostListener, Input, OnDestroy, Output, ViewChild } from '@angular/core';

@Component({
  selector: 'app-bottomsheet-dialog',
  imports: [CommonModule],
  templateUrl: './bottomsheet-dialog.html',
  styleUrl: './bottomsheet-dialog.css',
})
export class BottomsheetDialog implements OnDestroy {
  @Input() open = false;
  /** false: the backdrop and Escape do not close the sheet (e.g. while files are uploading). Its own buttons still can. */
  @Input() dismissible = true;
  /** Opt-in: the id of the visible title. Gives the sheet role="dialog", aria-modal="true" and aria-labelledby (no slide under reduced motion). */
  @Input() labelledBy: string | null = null;
  @Output() closed = new EventEmitter<void>();

  visible = false;
  show = false;

  /**
   * While shown, the backdrop covers only the visible part of the screen (window.visualViewport: smaller while the on-screen keyboard is
   * open), so the sheet, which scrolls inside and never grows past it, keeps its top on screen. The focused field is kept in view above
   * buttons pinned at the bottom of the sheet ([data-sheet-actions]).
   */
  @ViewChild('backdrop') set backdropElement(ref: ElementRef<HTMLElement> | undefined) { this.track(ref?.nativeElement ?? null); }
  private backdrop: HTMLElement | null = null;
  private viewport: VisualViewport | null = null;
  private readonly fit = () => this.fitToViewport();
  private readonly onFocusIn = () => requestAnimationFrame(() => this.keepFocusedVisible());

  ngOnChanges() {
    if (this.open) {
      this.visible = true;
      // sedikit delay untuk memicu animasi slide up
      setTimeout(() => (this.show = true), 10);
    } else {
      this.show = false;
      // tunggu transisi selesai baru sembunyikan DOM
      setTimeout(() => (this.visible = false), 300);
    }
  }

  @HostListener('document:keydown.escape')
  onEscape() {
    this.close();
  }

  close() {
    if (this.dismissible) this.closed.emit();
  }

  ngOnDestroy(): void {
    this.untrack();
  }

  /** The browser's visual viewport, when it has one. */
  protected readViewport(): VisualViewport | null {
    return typeof window === 'undefined' ? null : window.visualViewport ?? null;
  }

  private track(backdrop: HTMLElement | null): void {
    if (backdrop === this.backdrop) return;
    this.untrack();
    if (!backdrop) return;
    this.backdrop = backdrop;
    backdrop.addEventListener('focusin', this.onFocusIn);
    this.viewport = this.readViewport();
    this.viewport?.addEventListener('resize', this.fit);
    this.viewport?.addEventListener('scroll', this.fit);
    this.fitToViewport();
  }

  private untrack(): void {
    this.viewport?.removeEventListener('resize', this.fit);
    this.viewport?.removeEventListener('scroll', this.fit);
    this.backdrop?.removeEventListener('focusin', this.onFocusIn);
    this.viewport = null;
    this.backdrop = null;
  }

  private fitToViewport(): void {
    const backdrop = this.backdrop, viewport = this.viewport;
    if (!backdrop || !viewport) return;
    backdrop.style.top = `${viewport.offsetTop}px`;
    backdrop.style.bottom = 'auto';
    backdrop.style.height = `${viewport.height}px`;
    requestAnimationFrame(() => this.keepFocusedVisible());
  }

  /** Scrolls the sheet so the focused field is fully visible: below its top and above the pinned buttons (a pinned button stays put). */
  private keepFocusedVisible(): void {
    const panel = this.backdrop?.querySelector<HTMLElement>('[data-sheet-panel]');
    const field = document.activeElement as HTMLElement | null;
    if (!panel || !field || !panel.contains(field)) return;
    const actions = panel.querySelector<HTMLElement>('[data-sheet-actions]');
    if (actions?.contains(field)) return;
    const sheet = panel.getBoundingClientRect(), rect = field.getBoundingClientRect();
    const top = sheet.top + 8;
    const bottom = Math.min(sheet.bottom, actions ? actions.getBoundingClientRect().top : sheet.bottom) - 8;
    if (rect.top < top || rect.height > bottom - top) panel.scrollTop -= top - rect.top;
    else if (rect.bottom > bottom) panel.scrollTop += rect.bottom - bottom;
  }
}
