import { CommonModule } from '@angular/common';
import { Component, ElementRef, HostListener, OnDestroy, OnInit, ViewChild, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import {
  AdminUsersApiService, type AccountFilters, type AccountStatus, type AdminAccount, type AuditEntry, type RoleChangeBlock, type RoleChangePreview,
  type StatusAction, type StudentChangeBlock, type StudentChangePreview,
} from '../../api/admin-users-api.service';
import { AlertService } from '../../services/alert.service';

const ROLE_LABELS: Record<string, string> = { student: 'Student', teacher: 'Teacher', admin: 'Admin' };
const STATUS_LABELS: Record<AccountStatus, string> = { active: 'Active', suspended: 'Suspended', removed: 'Removed' };
const BLOCK_TEXT: Record<RoleChangeBlock, string> = {
  ADMIN_ACCOUNT: 'Admin accounts cannot be changed.',
  ALREADY_TEACHER: 'This account is already a teacher.',
  NOT_A_STUDENT: 'Only student accounts can be changed to a teacher. This account has not chosen a role yet.',
  ACCOUNT_INACTIVE: 'This account is suspended or removed, so it cannot be changed.',
};
const STUDENT_BLOCK_TEXT: Record<StudentChangeBlock, string> = {
  TEACHER_HAS_DATA: 'This teacher still owns classes, assignments with student work or an institution role. Move or close them first.',
  ALREADY_STUDENT: 'This account is already a student.',
  NOT_A_TEACHER: 'Only teacher accounts can be changed to a student.',
  ACCOUNT_INACTIVE: 'This account is suspended or removed, so it cannot be changed.',
};
const ERROR_TEXT: Record<string, string> = { ...BLOCK_TEXT, ...STUDENT_BLOCK_TEXT, USER_NOT_FOUND: 'This account no longer exists.',
  ROLE_CHANGED_MEANWHILE: 'This account was changed meanwhile. Search again to see its current role.',
  STATUS_CHANGED_MEANWHILE: 'This account was changed meanwhile. Search again to see its current status.',
  INVALID_STATUS: 'This account is no longer in a state that allows this. Search again to see its current status.',
  CANNOT_TARGET_SELF: 'You cannot change your own account here.', CANNOT_TARGET_ADMIN: 'Admin accounts cannot be changed here.',
  LAST_ADMIN: 'This is the last admin account. It cannot be changed.' };
const AUDIT_LABELS: Record<string, string> = { USER_SUSPENDED: 'Suspended', USER_UNSUSPENDED: 'Unsuspended', USER_REMOVED: 'Removed',
  USER_RESTORED: 'Restored', USER_ROLE_CHANGED: 'Role changed', USER_ROLE_CHANGED_SELF: 'Role changed by the account owner',
  USER_DEACTIVATED: 'Deactivated' };

export type AccountAction = 'to-teacher' | 'to-student' | StatusAction;
interface ActionMeta { icon: string; tooltip: string; label: (name: string) => string; destructive: boolean; }
/** Every row action: a Boxicons icon, a tooltip, and an aria-label that names the account. Destructive actions are red. */
export const ACTIONS: Record<AccountAction, ActionMeta> = {
  'to-teacher': { icon: 'bx-chalkboard', tooltip: 'Change to teacher', label: n => `Change ${n} to teacher`, destructive: false },
  'to-student': { icon: 'bx-user', tooltip: 'Change to student', label: n => `Change ${n} to student`, destructive: true },
  suspend: { icon: 'bx-block', tooltip: 'Suspend account', label: n => `Suspend ${n}`, destructive: true },
  unsuspend: { icon: 'bx-check-circle', tooltip: 'Unsuspend account', label: n => `Unsuspend ${n}`, destructive: false },
  remove: { icon: 'bx-trash', tooltip: 'Remove account', label: n => `Remove ${n}`, destructive: true },
  restore: { icon: 'bx-revision', tooltip: 'Restore account', label: n => `Restore ${n}`, destructive: false },
};
const DONE: Record<StatusAction, [string, (n: string) => string]> = {
  suspend: ['Account suspended', n => `${n} is suspended and signed out on every device.`],
  unsuspend: ['Account unsuspended', n => `${n} can sign in again.`],
  remove: ['Account removed', n => `${n} is removed and signed out on every device. It can be restored from the Removed filter.`],
  restore: ['Account restored', n => `${n} is restored and can sign in again.`],
};

type Confirming =
  | { kind: 'to-teacher'; account: AdminAccount; preview: RoleChangePreview }
  | { kind: 'to-student'; account: AdminAccount; preview: StudentChangePreview }
  | { kind: StatusAction; account: AdminAccount };

/**
 * Admin: find accounts (email or name, role, status), see role and status, change a student to a teacher or a teacher to a student,
 * suspend and unsuspend, remove and restore (always after a confirmation that names the account), and read an account's history.
 * The server refuses the admin's own account and other admins; the page shows no action on admin rows.
 */
@Component({ selector: 'app-admin-accounts', standalone: true, imports: [CommonModule, FormsModule],
  templateUrl: './admin-accounts.html', styleUrl: './admin-accounts.css' })
export class AdminAccounts implements OnInit, OnDestroy {
  private readonly api = inject(AdminUsersApiService);
  private readonly alerts = inject(AlertService);
  readonly actionMeta = ACTIONS;
  confirmDialog?: ElementRef<HTMLElement>;
  /** When a dialog is drawn, keyboard focus moves to Cancel or Close (the safe choice). */
  @ViewChild('confirmDialog') set dialogRef(ref: ElementRef<HTMLElement> | undefined) {
    const opened = Boolean(ref && !this.confirmDialog);
    this.confirmDialog = ref;
    if (opened) ref!.nativeElement.querySelector<HTMLButtonElement>('[data-cancel]')?.focus();
  }

  query = '';
  roleFilter: AccountFilters['role'] = '';
  statusFilter: AccountFilters['status'] = '';
  reason = '';
  readonly accounts = signal<AdminAccount[]>([]);
  readonly loading = signal(false);
  readonly loadError = signal('');
  readonly page = signal(1);
  readonly pages = signal(1);
  readonly total = signal(0);

  /** The open confirmation, or null. */
  readonly confirming = signal<Confirming | null>(null);
  /** The open history (audit log) of one account, or null. */
  readonly history = signal<{ account: AdminAccount; entries: AuditEntry[] } | null>(null);
  readonly previewLoading = signal(false);
  readonly changing = signal(false);
  readonly changeError = signal('');
  /** One request id per confirmation: a second click or a retry sends the same one. */
  private requestId = '';
  private trigger: HTMLElement | null = null;

  async ngOnInit(): Promise<void> { await this.load(1); }
  ngOnDestroy(): void { document.body.style.overflow = ''; }

  roleLabel(role: string | null): string { return role ? ROLE_LABELS[role] || role : 'No role yet'; }
  statusLabel(status: AccountStatus): string { return STATUS_LABELS[status] || status; }
  name(account: AdminAccount): string { return account.displayName || account.email; }
  blockText(reason: RoleChangeBlock | null): string { return reason ? BLOCK_TEXT[reason] : ''; }
  studentBlockText(reason: StudentChangeBlock | null): string { return reason ? STUDENT_BLOCK_TEXT[reason] : ''; }
  count(n: number, one: string, many: string): string { return `${n} ${n === 1 ? one : many}`; }
  auditLabel(action: string): string { return AUDIT_LABELS[action] || action; }
  auditChange(entry: AuditEntry): string {
    const pick = (side: Record<string, unknown> | null) => (side ? String(side['accountStatus'] ?? side['role'] ?? '') : '');
    const from = pick(entry.before), to = pick(entry.after);
    return from && to ? `${from} → ${to}` : '';
  }

  /** The actions a row offers: none on admin accounts (the server refuses them too). */
  actionsFor(account: AdminAccount): AccountAction[] {
    if (account.role === 'admin') return [];
    if (account.accountStatus === 'removed') return ['restore'];
    if (account.accountStatus === 'suspended') return ['unsuspend', 'remove'];
    const role: AccountAction[] = account.role === 'student' ? ['to-teacher'] : account.role === 'teacher' ? ['to-student'] : [];
    return [...role, 'suspend', 'remove'];
  }

  search(): Promise<void> { return this.load(1); }

  async load(page: number): Promise<void> {
    this.loading.set(true); this.loadError.set('');
    try {
      const result = await this.api.search(this.query.trim(), page, { role: this.roleFilter, status: this.statusFilter });
      this.accounts.set(result.users); this.page.set(result.pagination.page);
      this.pages.set(Math.max(1, result.pagination.pages)); this.total.set(result.pagination.total);
    } catch { this.loadError.set('Accounts could not be loaded. Please try again.'); }
    finally { this.loading.set(false); }
  }

  /** Kept for the role change button: opens the "Change to teacher" confirmation. */
  openConfirm(account: AdminAccount, event: Event): Promise<void> { return this.openAction(account, 'to-teacher', event); }

  async openAction(account: AdminAccount, kind: AccountAction, event: Event): Promise<void> {
    if (this.previewLoading() || this.confirming() || this.history()) return;
    this.trigger = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
    this.changeError.set(''); this.reason = '';
    if (kind === 'to-teacher' || kind === 'to-student') {
      this.previewLoading.set(true);
      try {
        const next: Confirming = kind === 'to-teacher' ? { kind, account, preview: await this.api.preview(account._id) }
          : { kind, account, preview: await this.api.previewToStudent(account._id) };
        this.show(next);
      } catch (error) {
        this.alerts.showError('Account details unavailable', this.errorText(error));
      } finally { this.previewLoading.set(false); }
      return;
    }
    this.show({ kind, account });
  }

  private show(next: Confirming): void {
    this.requestId = crypto.randomUUID();
    this.confirming.set(next);
    document.body.style.overflow = 'hidden';
  }

  async openHistory(account: AdminAccount, event: Event): Promise<void> {
    if (this.previewLoading() || this.confirming() || this.history()) return;
    this.trigger = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
    this.previewLoading.set(true);
    try {
      this.history.set({ account, entries: await this.api.audit(account._id) });
      document.body.style.overflow = 'hidden';
    } catch (error) {
      this.alerts.showError('History unavailable', this.errorText(error));
    } finally { this.previewLoading.set(false); }
  }

  /** Whether the open confirmation can be confirmed (a blocked role change only offers Close). */
  canConfirm(c: Confirming): boolean { return c.kind === 'to-teacher' || c.kind === 'to-student' ? c.preview.eligible : true; }

  closeConfirm(): void {
    if (this.changing()) return;
    this.confirming.set(null); this.history.set(null); this.changeError.set(''); this.reason = '';
    document.body.style.overflow = '';
    const trigger = this.trigger; this.trigger = null;
    setTimeout(() => trigger?.focus());
  }

  async confirmChange(): Promise<void> {
    const c = this.confirming();
    if (!c || !this.canConfirm(c) || this.changing()) return;
    this.changing.set(true); this.changeError.set('');
    const who = this.name(c.account), reason = this.reason.trim() || undefined;
    try {
      if (c.kind === 'to-teacher') {
        const result = await this.api.changeToTeacher(c.account._id, this.requestId);
        this.replace(result.user);
        this.finish('Account changed to teacher', `${who} is now a teacher. They need to sign in again to see the teacher pages.`);
      } else if (c.kind === 'to-student') {
        const result = await this.api.changeToStudent(c.account._id, this.requestId, reason);
        this.replace(result.user);
        this.finish('Account changed to student', `${who} is now a student. They need to sign in again. Their plan and credits are kept.`);
      } else {
        const result = await this.api.changeStatus(c.account._id, c.kind, this.requestId, reason);
        this.replace(result.user);
        const [title, text] = DONE[c.kind];
        this.finish(title, text(who) + (result.firebase === 'failed'
          ? ' The sign-in provider could not be updated; the server already refuses this account. Run the action again later to retry.' : ''));
      }
    } catch (error) {
      this.changing.set(false);
      this.changeError.set(this.errorText(error));
    }
  }

  private replace(user: AdminAccount): void {
    this.accounts.update(list => {
      // An account that no longer matches the status filter leaves the list (a removed account leaves the normal list).
      const hidden = this.statusFilter ? user.accountStatus !== this.statusFilter : user.accountStatus === 'removed';
      return hidden ? list.filter(a => a._id !== user._id) : list.map(a => (a._id === user._id ? { ...a, ...user } : a));
    });
  }

  private finish(title: string, text: string): void {
    this.changing.set(false);
    this.closeConfirm();
    this.alerts.showSuccess(title, text);
  }

  @HostListener('document:keydown', ['$event'])
  onKeydown(event: KeyboardEvent): void {
    const dialog = this.confirmDialog?.nativeElement;
    if ((!this.confirming() && !this.history()) || !dialog) return;
    if (event.key === 'Escape') { event.preventDefault(); this.closeConfirm(); return; }
    if (event.key !== 'Tab') return;
    // Keep keyboard focus inside the dialog.
    const items = Array.from(dialog.querySelectorAll<HTMLElement>('button:not([disabled]), textarea:not([disabled])'));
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
