import { CommonModule } from '@angular/common';
import { Component, ElementRef, HostListener, OnDestroy, OnInit, ViewChild, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { AdminUsersApiService, type AdminAccount, type RoleChangeBlock, type RoleChangePreview } from '../../api/admin-users-api.service';
import { AlertService } from '../../services/alert.service';

const ROLE_LABELS: Record<string, string> = { student: 'Student', teacher: 'Teacher', admin: 'Admin' };
const BLOCK_TEXT: Record<RoleChangeBlock, string> = {
  ADMIN_ACCOUNT: 'Admin accounts cannot be changed.',
  ALREADY_TEACHER: 'This account is already a teacher.',
  NOT_A_STUDENT: 'Only student accounts can be changed to a teacher. This account has not chosen a role yet.',
  ACCOUNT_INACTIVE: 'This account is deactivated, so it cannot be changed.',
};
const ERROR_TEXT: Record<string, string> = { ...BLOCK_TEXT, USER_NOT_FOUND: 'This account no longer exists.',
  ROLE_CHANGED_MEANWHILE: 'This account was changed meanwhile. Search again to see its current role.' };

/** Admin: find an account by email or name, see its role, and change a student account to a teacher (after a confirmation). */
@Component({ selector: 'app-admin-accounts', standalone: true, imports: [CommonModule, FormsModule],
  templateUrl: './admin-accounts.html', styleUrl: './admin-accounts.css' })
export class AdminAccounts implements OnInit, OnDestroy {
  private readonly api = inject(AdminUsersApiService);
  private readonly alerts = inject(AlertService);
  confirmDialog?: ElementRef<HTMLElement>;
  /** When the confirmation is drawn, keyboard focus moves to Cancel (the safe choice). */
  @ViewChild('confirmDialog') set dialogRef(ref: ElementRef<HTMLElement> | undefined) {
    const opened = Boolean(ref && !this.confirmDialog);
    this.confirmDialog = ref;
    if (opened) ref!.nativeElement.querySelector<HTMLButtonElement>('[data-cancel]')?.focus();
  }

  query = '';
  readonly accounts = signal<AdminAccount[]>([]);
  readonly loading = signal(false);
  readonly loadError = signal('');
  readonly page = signal(1);
  readonly pages = signal(1);
  readonly total = signal(0);

  /** The open confirmation: the account and what it has, or null. */
  readonly confirming = signal<RoleChangePreview | null>(null);
  readonly previewLoading = signal(false);
  readonly changing = signal(false);
  readonly changeError = signal('');
  /** One request id per confirmation: a second click or a retry sends the same one. */
  private requestId = '';
  private trigger: HTMLElement | null = null;

  async ngOnInit(): Promise<void> { await this.load(1); }
  ngOnDestroy(): void { document.body.style.overflow = ''; }

  roleLabel(role: string | null): string { return role ? ROLE_LABELS[role] || role : 'No role yet'; }
  name(account: AdminAccount): string { return account.displayName || account.email; }
  blockText(reason: RoleChangeBlock | null): string { return reason ? BLOCK_TEXT[reason] : ''; }
  count(n: number, one: string, many: string): string { return `${n} ${n === 1 ? one : many}`; }

  search(): Promise<void> { return this.load(1); }

  async load(page: number): Promise<void> {
    this.loading.set(true); this.loadError.set('');
    try {
      const result = await this.api.search(this.query.trim(), page);
      this.accounts.set(result.users); this.page.set(result.pagination.page);
      this.pages.set(Math.max(1, result.pagination.pages)); this.total.set(result.pagination.total);
    } catch { this.loadError.set('Accounts could not be loaded. Please try again.'); }
    finally { this.loading.set(false); }
  }

  async openConfirm(account: AdminAccount, event: Event): Promise<void> {
    if (this.previewLoading() || this.confirming()) return;
    this.trigger = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
    this.previewLoading.set(true); this.changeError.set('');
    try {
      const preview = await this.api.preview(account._id);
      this.requestId = crypto.randomUUID();
      this.confirming.set(preview);
      document.body.style.overflow = 'hidden';
    } catch (error) {
      this.alerts.showError('Account details unavailable', this.errorText(error));
    } finally { this.previewLoading.set(false); }
  }

  closeConfirm(): void {
    if (this.changing()) return;
    this.confirming.set(null); this.changeError.set(''); document.body.style.overflow = '';
    const trigger = this.trigger; this.trigger = null;
    setTimeout(() => trigger?.focus());
  }

  async confirmChange(): Promise<void> {
    const preview = this.confirming();
    if (!preview || !preview.eligible || this.changing()) return;
    this.changing.set(true); this.changeError.set('');
    try {
      const result = await this.api.changeToTeacher(preview.user._id, this.requestId);
      this.accounts.update(list => list.map(a => (a._id === result.user._id ? { ...a, role: result.user.role } : a)));
      this.changing.set(false);
      this.closeConfirm();
      this.alerts.showSuccess('Account changed to teacher',
        `${this.name(preview.user)} is now a teacher. They need to sign in again to see the teacher pages.`);
    } catch (error) {
      this.changing.set(false);
      this.changeError.set(this.errorText(error));
    }
  }

  @HostListener('document:keydown', ['$event'])
  onKeydown(event: KeyboardEvent): void {
    const dialog = this.confirmDialog?.nativeElement;
    if (!this.confirming() || !dialog) return;
    if (event.key === 'Escape') { event.preventDefault(); this.closeConfirm(); return; }
    if (event.key !== 'Tab') return;
    // Keep keyboard focus inside the confirmation.
    const items = Array.from(dialog.querySelectorAll<HTMLElement>('button:not([disabled])'));
    if (!items.length) return;
    const first = items[0], last = items[items.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    else if (!dialog.contains(document.activeElement)) { event.preventDefault(); first.focus(); }
  }

  private errorText(error: unknown): string {
    const code = error instanceof HttpErrorResponse ? error.error?.code : undefined;
    if (code && ERROR_TEXT[code]) return ERROR_TEXT[code];
    if (error instanceof HttpErrorResponse && error.status === 403) return 'Only admins can change accounts.';
    if (error instanceof HttpErrorResponse && error.status === 429) return 'Too many changes in a short time. Please wait a few minutes and try again.';
    return 'The account could not be changed. Please try again.';
  }
}
