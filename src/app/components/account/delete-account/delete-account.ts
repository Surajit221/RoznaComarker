import { ChangeDetectionStrategy, Component, ElementRef, Injector, Input, afterNextRender, inject, signal, viewChild } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../../environments/environment';
import { AuthService } from '../../../auth/auth.service';
import { ModalDialog } from '../../../shared/modal-dialog/modal-dialog';

interface DeletionCheck {
  allowed: boolean;
  role: string;
  blockers: { activeClasses: number; paidSubscription: boolean };
  confirmWord: string;
}
type State = 'closed' | 'loading' | 'load-error' | 'blocked' | 'ready' | 'submitting' | 'submit-error';

const CONFIRM_WORD = 'DELETE';
const NOT_CHANGED = 'Your account could not be deleted. Nothing was changed. Please try again.';

/**
 * Bug 2: "Delete Account" on the student and teacher profile pages. Soft delete (GET/POST /api/users/me/deletion): the account is turned off
 * and signed out everywhere; work and grades are kept; an admin can restore it. Asks the server first what stops it (active classes the
 * person owns, also as a former teacher; a renewing subscription) and shows the counts; otherwise the person types DELETE. On success it signs out and the login page
 * says the account was deleted. Text by interpolation only.
 */
@Component({
  selector: 'app-delete-account',
  imports: [ModalDialog],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <button #trigger type="button" [class]="buttonClass" data-delete-account (click)="openDialog()">Delete Account</button>
    <app-modal-dialog [open]="state() !== 'closed'" [dismissible]="state() !== 'submitting'" [closeOnEscape]="true"
      labelledBy="delete-account-title" maxWidthClass="max-w-[520px]" (closed)="closeDialog()">
      <div class="delete-account" data-delete-account-dialog>
        <h2 #title id="delete-account-title" tabindex="-1">Delete your account?</h2>
        @switch (state()) {
          @case ('loading') { <p role="status">Checking your account…</p> }
          @case ('load-error') {
            <p role="alert" class="delete-account-error">{{ error() }}</p>
            <div class="delete-account-actions">
              <button type="button" class="delete-account-secondary" (click)="closeDialog()">Close</button>
              <button type="button" class="delete-account-secondary" (click)="load()">Try again</button>
            </div>
          }
          @case ('blocked') {
            <p data-delete-blocked>Your account cannot be deleted yet:</p>
            <ul>
              @if (role() === 'admin') { <li>Admin accounts are managed on the Accounts page.</li> }
              @if (blockers().activeClasses) {
                <li data-blocker="classes">You have {{ blockers().activeClasses }} active class{{ blockers().activeClasses === 1 ? '' : 'es' }}. {{ role() === 'student' ? 'Change your role back to teacher and archive' : 'Archive' }} {{ blockers().activeClasses === 1 ? 'it' : 'them' }} on My Classes first.</li>
              }
              @if (blockers().paidSubscription) {
                <li data-blocker="subscription">Your subscription still renews. Cancel it first; the rest of the paid period is simply not used.</li>
              }
            </ul>
            <div class="delete-account-actions">
              <button type="button" class="delete-account-secondary" (click)="closeDialog()">Close</button>
            </div>
          }
          @default {
            <p>If you delete your account:</p>
            <ul>
              <li>It is turned off and you are signed out on every device.</li>
              @if (role() === 'teacher') { <li>Your classes, assignments and your students' work and grades are kept.</li> }
              @else { <li>Your submissions and grades are kept for your teacher's records.</li> }
              <li>This email cannot be used for a new account while the deleted one exists. An administrator can restore it if this was a mistake.</li>
            </ul>
            <label for="delete-account-confirm">Type {{ confirmWord }} to confirm</label>
            <input #confirmInput id="delete-account-confirm" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false"
              [value]="typed()" (input)="typed.set(confirmInput.value)" [disabled]="state() === 'submitting'"
              [attr.aria-describedby]="state() === 'submit-error' ? 'delete-account-error' : null" (keydown.enter)="submit()" />
            @if (state() === 'submit-error') { <p id="delete-account-error" role="alert" class="delete-account-error">{{ error() }}</p> }
            <div class="delete-account-actions">
              <button type="button" class="delete-account-secondary" [disabled]="state() === 'submitting'" (click)="closeDialog()">Cancel</button>
              <button type="button" class="delete-account-danger" data-delete-confirm [disabled]="!canSubmit()"
                [attr.aria-busy]="state() === 'submitting'" (click)="submit()">{{ state() === 'submitting' ? 'Deleting…' : 'Delete my account' }}</button>
            </div>
          }
        }
      </div>
    </app-modal-dialog>
  `,
  styles: [`
    .delete-account { text-align: left; color: #1f2937; }
    .delete-account h2 { margin: 0 0 12px; font-size: 22px; font-weight: 700; outline: none; }
    .delete-account p { margin: 0 0 8px; font-size: 15px; line-height: 22px; }
    .delete-account ul { margin: 0 0 14px; padding-left: 20px; list-style: disc; font-size: 15px; line-height: 22px; }
    .delete-account li { margin-bottom: 4px; }
    .delete-account label { display: block; font-weight: 700; font-size: 15px; margin-bottom: 6px; }
    .delete-account input { width: 100%; min-height: 44px; border: 2px solid #d1d5db; border-radius: 10px; padding: 8px 12px; font-size: 16px; }
    .delete-account input:focus-visible { outline: 3px solid #2563eb; outline-offset: 1px; }
    .delete-account-error { color: #b42318; font-weight: 600; margin-top: 8px; }
    .delete-account-actions { display: flex; flex-wrap: wrap; gap: 12px; justify-content: flex-end; margin-top: 16px; }
    .delete-account-actions button { min-height: 44px; padding: 8px 16px; border-radius: 10px; font-weight: 700; }
    .delete-account-secondary { background: #fff; border: 2px solid #d1d5db; color: #1f2937; }
    .delete-account-danger { background: #b42318; border: 2px solid #b42318; color: #fff; }
    .delete-account-danger:disabled, .delete-account-secondary:disabled { opacity: .55; cursor: not-allowed; }
    .delete-account-actions button:focus-visible { outline: 3px solid #2563eb; outline-offset: 2px; }
  `]
})
export class DeleteAccount {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  /** The trigger button's classes (each page keeps its own look). */
  @Input() buttonClass = '';

  readonly confirmWord = CONFIRM_WORD;
  readonly state = signal<State>('closed');
  readonly role = signal('student');
  readonly blockers = signal({ activeClasses: 0, paidSubscription: false });
  readonly typed = signal('');
  readonly error = signal('');
  private readonly trigger = viewChild<ElementRef<HTMLButtonElement>>('trigger');
  private readonly title = viewChild<ElementRef<HTMLElement>>('title');
  private requestId = '';

  private url(): string { return `${environment.apiUrl}/users/me/deletion`; }

  canSubmit(): boolean {
    return this.typed().trim() === CONFIRM_WORD && ['ready', 'submit-error'].includes(this.state());
  }

  openDialog(): void {
    this.typed.set('');
    this.error.set('');
    this.requestId = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `del-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    void this.load();
  }

  async load(): Promise<void> {
    this.state.set('loading');
    this.focusTitle();
    try {
      const resp = await firstValueFrom(this.http.get<{ success: boolean; data: DeletionCheck }>(this.url()));
      this.role.set(resp.data.role || 'student');
      this.blockers.set(resp.data.blockers || { activeClasses: 0, paidSubscription: false });
      this.state.set(resp.data.allowed ? 'ready' : 'blocked');
    } catch {
      this.error.set('Your account could not be checked. Please try again.');
      this.state.set('load-error');
    }
  }

  closeDialog(): void {
    if (this.state() === 'submitting') return;
    this.state.set('closed');
    afterNextRender(() => this.trigger()?.nativeElement.focus(), { injector: this.injector });
  }

  async submit(): Promise<void> {
    if (!this.canSubmit()) return;
    this.state.set('submitting');
    try {
      await firstValueFrom(this.http.post(this.url(), { confirm: this.typed().trim(), requestId: this.requestId }));
      await this.signOut('deleted');
    } catch (err) {
      const e = err instanceof HttpErrorResponse ? err : null;
      const code = e?.error?.code;
      if (code === 'ACCOUNT_DELETE_BLOCKED') {
        this.blockers.set(e!.error.blockers || this.blockers());
        this.state.set('blocked');
        return;
      }
      // The account is no longer active (deleted by an earlier attempt whose answer was lost, or turned off by an admin): sign out.
      if (code === 'ACCOUNT_INACTIVE') { await this.signOut('blocked'); return; }
      this.error.set(typeof e?.error?.message === 'string' && e.status !== 500 ? e.error.message : NOT_CHANGED);
      this.state.set('submit-error');
    }
  }

  private async signOut(account: 'deleted' | 'blocked'): Promise<void> {
    await this.auth.logout().catch(() => undefined);
    this.state.set('closed');
    await this.router.navigate(['/login'], { queryParams: { account } });
  }

  private focusTitle(): void {
    afterNextRender(() => this.title()?.nativeElement.focus(), { injector: this.injector });
  }
}
