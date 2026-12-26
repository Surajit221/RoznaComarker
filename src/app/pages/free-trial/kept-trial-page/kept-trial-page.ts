import { ChangeDetectionStrategy, Component, ElementRef, Injector, OnDestroy, OnInit, afterNextRender, inject, signal, viewChild } from '@angular/core';
import { DatePipe } from '@angular/common';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { FreeTrialApi, type KeptTrial, type TrialResult } from '../free-trial-api';
import { FreeTrialResult } from '../free-trial-result';
import { TRIAL_VIEW_MODE, type TrialViewMode } from '../trial-view-mode';

/** The kept try whose photo the result view shows (set before the view is made, one view per try). */
class KeptView implements TrialViewMode {
  readonly kept = true;
  id = '';
  constructor(private readonly api: FreeTrialApi) {}
  photo(page: number): Promise<Blob> { return this.api.keptPhoto(this.id, page); }
}

type Load = 'loading' | 'ready' | 'none' | 'failed';

/**
 * "Your free try" (/teacher/free-try, /student/free-try): the free try the account kept, as it was shown on /try (the first part of the
 * writing marked; nothing marked again, no credit used), with the account offers taken out (TRIAL_VIEW_MODE). Its owner can delete it.
 * An account that kept tries from more than one browser picks one; the newest opens first.
 */
@Component({
  selector: 'app-kept-trial-page',
  imports: [DatePipe, RouterLink, FreeTrialResult],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './kept-trial-page.html',
  styleUrl: './kept-trial-page.css',
  providers: [{ provide: TRIAL_VIEW_MODE, useFactory: () => new KeptView(inject(FreeTrialApi)) }],
})
export class KeptTrialPage implements OnInit, OnDestroy {
  private readonly api = inject(FreeTrialApi);
  private readonly view = inject(TRIAL_VIEW_MODE) as KeptView;
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly dialog = viewChild<ElementRef<HTMLDialogElement>>('confirm');
  /** "teacher" or "student", from the route's data: where My Classes is. */
  readonly role = inject(ActivatedRoute).snapshot.data['role'] === 'student' ? 'student' : 'teacher';

  readonly load = signal<Load>('loading');
  readonly kept = signal<KeptTrial[]>([]);
  readonly current = signal<{ id: string; submittedAt: string | null; result: TrialResult } | null>(null);
  readonly deleting = signal(false);
  readonly confirming = signal(false);
  readonly notice = signal('');
  readonly deleteError = signal('');
  private request = 0;
  private destroyed = false;

  ngOnInit(): void { void this.refresh(); }
  ngOnDestroy(): void { this.destroyed = true; }

  async refresh(open?: string): Promise<void> {
    this.load.set('loading');
    try {
      const kept = await this.api.kept();
      if (this.destroyed) return;
      this.kept.set(kept);
      if (!kept.length) { this.current.set(null); this.load.set('none'); return; }
      await this.show(kept.find(item => item.id === open)?.id ?? kept[0].id);
    } catch {
      if (!this.destroyed) this.load.set('failed');
    }
  }

  async show(id: string): Promise<void> {
    const request = ++this.request;
    this.load.set('loading');
    try {
      const kept = await this.api.keptResult(id);
      if (request !== this.request || this.destroyed) return;
      this.view.id = kept.id;
      this.current.set(kept);
      this.load.set('ready');
    } catch {
      if (request === this.request && !this.destroyed) this.load.set('failed');
    }
  }

  askDelete(): void {
    this.deleteError.set('');
    this.confirming.set(true);
    afterNextRender(() => {
      const dialog = this.dialog()?.nativeElement;
      if (dialog && !dialog.open) { if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', ''); }
      dialog?.querySelector<HTMLElement>('[data-kept-cancel]')?.focus();
    }, { injector: this.injector });
  }
  cancelDelete(): void {
    if (this.deleting()) return;
    this.closeConfirm();
    afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>('[data-kept-delete]')?.focus(), { injector: this.injector });
  }
  onCancelEvent(event: Event): void { event.preventDefault(); this.cancelDelete(); }

  async confirmDelete(): Promise<void> {
    const current = this.current();
    if (!current || this.deleting()) return;
    this.deleting.set(true); this.deleteError.set('');
    try {
      await this.api.deleteKept(current.id);
      this.closeConfirm();
      this.notice.set('Your free try was deleted.');
      await this.refresh();
      afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>('[data-kept-heading], #trial-title')?.focus(), { injector: this.injector });
    } catch {
      this.deleteError.set('We could not delete your free try. Please try again.');
    } finally {
      this.deleting.set(false);
    }
  }

  private closeConfirm(): void {
    const dialog = this.dialog()?.nativeElement;
    if (dialog?.open) dialog.close();
    this.confirming.set(false);
  }
}
