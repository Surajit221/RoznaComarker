import { ChangeDetectionStrategy, Component, ElementRef, Injector, Input, afterNextRender, inject, signal, viewChild } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../../environments/environment';
import { AuthService } from '../../../auth/auth.service';
import { ModalDialog } from '../../../shared/modal-dialog/modal-dialog';

export interface RoleChangeBlockers {
  ownedClasses: number;
  joinedClasses: number;
  submissions: number;
  institutionRoles: number;
  paidSubscription: boolean;
}
interface RoleChangeCheck { allowed: boolean; role: string | null; to: 'student' | 'teacher' | null; blockers: RoleChangeBlockers }
type State = 'closed' | 'loading' | 'load-error' | 'blocked' | 'ready' | 'submitting' | 'submit-error';

const NONE: RoleChangeBlockers = { ownedClasses: 0, joinedClasses: 0, submissions: 0, institutionRoles: 0, paidSubscription: false };
const NOT_CHANGED = 'Your role could not be changed. Nothing was changed. Please try again.';
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * "Change my role" on the student and teacher profile pages (GET/POST /api/users/me/role-change). Allowed only for an account with no
 * classes, submissions, institution role or paid subscription; otherwise it shows the counts and asks the person to contact an
 * administrator. The same account (login, email) keeps working; on success it signs out and the login page asks the person to sign in
 * again with the new role. Text by interpolation only.
 */
@Component({
  selector: 'app-change-role',
  imports: [ModalDialog],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <button #trigger type="button" [class]="buttonClass" data-change-role (click)="openDialog()">Change my role</button>
    <app-modal-dialog [open]="state() !== 'closed'" [dismissible]="state() !== 'submitting'" [closeOnEscape]="true"
      labelledBy="change-role-title" maxWidthClass="max-w-[520px]" (closed)="closeDialog()">
      <div class="change-role" data-change-role-dialog>
        <h2 #title id="change-role-title" tabindex="-1">{{ heading() }}</h2>
        @switch (state()) {
          @case ('loading') { <p role="status">Checking your account…</p> }
          @case ('load-error') {
            <p role="alert" class="change-role-error">{{ error() }}</p>
            <div class="change-role-actions">
              <button type="button" class="change-role-secondary" (click)="closeDialog()">Close</button>
              <button type="button" class="change-role-secondary" (click)="load()">Try again</button>
            </div>
          }
          @case ('blocked') {
            @if (!to()) {
              <p data-role-blocked>{{ role() === 'admin' ? 'Admin accounts cannot change their role here.' : 'Choose your role first.' }}</p>
            } @else {
              <p data-role-blocked>You cannot change your role yourself, because your account already has:</p>
              <ul>
                @for (item of blockerLines(); track item.key) { <li [attr.data-blocker]="item.key">{{ item.text }}</li> }
              </ul>
              <p class="change-role-strong">To change your role, please contact an administrator.</p>
            }
            <div class="change-role-actions">
              <button type="button" class="change-role-secondary" (click)="closeDialog()">Close</button>
            </div>
          }
          @default {
            <p>If you change your account from {{ role() }} to {{ to() }}:</p>
            <ul>
              <li>You keep the same account: the same email, sign-in and profile.</li>
              @if (to() === 'teacher') {
                <li>You can create classes and assignments. Your teacher account starts on the free plan, as when signing up as a teacher.</li>
              } @else {
                <li>You can join classes and submit work. Teacher tools are no longer available; your plan and credits are kept.</li>
              }
              <li>You are signed out now and sign in again to continue as a {{ to() }}.</li>
              <li>You can change back later, as long as the account has no classes or submissions.</li>
            </ul>
            @if (state() === 'submit-error') { <p id="change-role-error" role="alert" class="change-role-error">{{ error() }}</p> }
            <div class="change-role-actions">
              <button type="button" class="change-role-secondary" [disabled]="state() === 'submitting'" (click)="closeDialog()">Cancel</button>
              <button type="button" class="change-role-primary" data-change-role-confirm [disabled]="state() === 'submitting'"
                [attr.aria-busy]="state() === 'submitting'" [attr.aria-describedby]="state() === 'submit-error' ? 'change-role-error' : null"
                (click)="submit()">{{ state() === 'submitting' ? 'Changing…' : 'Change to ' + to() }}</button>
            </div>
          }
        }
      </div>
    </app-modal-dialog>
  `,
  styles: [`
    .change-role { text-align: left; color: #1f2937; }
    .change-role h2 { margin: 0 0 12px; font-size: 22px; font-weight: 700; outline: none; }
    .change-role p { margin: 0 0 8px; font-size: 15px; line-height: 22px; }
    .change-role ul { margin: 0 0 14px; padding-left: 20px; list-style: disc; font-size: 15px; line-height: 22px; }
    .change-role li { margin-bottom: 4px; }
    .change-role-strong { font-weight: 700; }
    .change-role-error { color: #b42318; font-weight: 600; margin-top: 8px; }
    .change-role-actions { display: flex; flex-wrap: wrap; gap: 12px; justify-content: flex-end; margin-top: 16px; }
    .change-role-actions button { min-height: 44px; padding: 8px 16px; border-radius: 10px; font-weight: 700; }
    .change-role-secondary { background: #fff; border: 2px solid #d1d5db; color: #1f2937; }
    .change-role-primary { background: #203864; border: 2px solid #152e5e; color: #fff; }
    .change-role-primary:disabled, .change-role-secondary:disabled { opacity: .55; cursor: not-allowed; }
    .change-role-actions button:focus-visible { outline: 3px solid #2563eb; outline-offset: 2px; }
  `]
})
export class ChangeRole {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  /** The trigger button's classes (each page keeps its own look). */
  @Input() buttonClass = '';

  readonly state = signal<State>('closed');
  readonly role = signal<string | null>(null);
  readonly to = signal<'student' | 'teacher' | null>(null);
  readonly blockers = signal<RoleChangeBlockers>(NONE);
  readonly error = signal('');
  private readonly trigger = viewChild<ElementRef<HTMLButtonElement>>('trigger');
  private readonly title = viewChild<ElementRef<HTMLElement>>('title');
  private requestId = '';

  private url(): string { return `${environment.apiUrl}/users/me/role-change`; }

  heading(): string {
    return this.to() && this.state() !== 'blocked' ? `Change your role to ${this.to()}?` : 'Change your role';
  }

  blockerLines(): { key: string; text: string }[] {
    const b = this.blockers();
    const lines: { key: string; text: string }[] = [];
    if (b.ownedClasses) lines.push({ key: 'owned', text: `${plural(b.ownedClasses, 'class', 'classes')} you created (archived classes count too)` });
    if (b.joinedClasses) lines.push({ key: 'joined', text: `${plural(b.joinedClasses, 'class', 'classes')} you joined (classes you left count too)` });
    if (b.submissions) lines.push({ key: 'submissions', text: plural(b.submissions, 'submission', 'submissions') });
    if (b.institutionRoles) lines.push({ key: 'institution', text: plural(b.institutionRoles, 'institution role', 'institution roles') });
    if (b.paidSubscription) lines.push({ key: 'subscription', text: 'a paid subscription that still renews' });
    return lines;
  }

  openDialog(): void {
    this.error.set('');
    this.requestId = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `role-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    void this.load();
  }

  async load(): Promise<void> {
    this.state.set('loading');
    this.focusTitle();
    try {
      const resp = await firstValueFrom(this.http.get<{ success: boolean; data: RoleChangeCheck }>(this.url()));
      this.role.set(resp.data.role);
      this.to.set(resp.data.to);
      this.blockers.set(resp.data.blockers || NONE);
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
    if (!['ready', 'submit-error'].includes(this.state()) || !this.to()) return;
    this.state.set('submitting');
    try {
      await firstValueFrom(this.http.post(this.url(), { to: this.to(), requestId: this.requestId }));
      await this.auth.logout().catch(() => undefined);
      this.state.set('closed');
      await this.router.navigate(['/login'], { queryParams: { account: 'role-changed' } });
    } catch (err) {
      const e = err instanceof HttpErrorResponse ? err : null;
      if (e?.error?.code === 'ROLE_CHANGE_BLOCKED') {
        this.blockers.set(e.error.blockers || this.blockers());
        this.state.set('blocked');
        return;
      }
      this.error.set(typeof e?.error?.message === 'string' && e.status !== 500 ? e.error.message : NOT_CHANGED);
      this.state.set('submit-error');
    }
  }

  private focusTitle(): void {
    afterNextRender(() => this.title()?.nativeElement.focus(), { injector: this.injector });
  }
}
