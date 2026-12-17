import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { AdminAccounts } from './admin-accounts';
import { AdminUsersApiService, type AdminAccount, type RoleChangePreview, type StudentChangePreview } from '../../api/admin-users-api.service';
import { AlertService } from '../../services/alert.service';

describe('AdminAccounts', () => {
  const ana: AdminAccount = { _id: 'u1', email: 'ana.lima@example.com', displayName: 'Ana Lima', role: 'student', accountStatus: 'active', isActive: true, createdAt: null };
  const tess: AdminAccount = { _id: 'u2', email: 'tess@example.com', displayName: 'Tess Teacher', role: 'teacher', accountStatus: 'active', isActive: true, createdAt: null };
  const boss: AdminAccount = { _id: 'u3', email: 'boss@example.com', displayName: null, role: 'admin', accountStatus: 'active', isActive: true, createdAt: null };
  const preview = (over: Partial<RoleChangePreview> = {}): RoleChangePreview => ({ user: ana, eligible: true, reason: null,
    studentData: { activeClasses: 2, leftClasses: 1, submissions: 1, notifications: 3 }, ...over });
  let fixture: ComponentFixture<AdminAccounts>;
  let api: jasmine.SpyObj<AdminUsersApiService>;
  let alerts: jasmine.SpyObj<AlertService>;
  const dom = () => fixture.nativeElement as HTMLElement;
  const dialog = () => dom().querySelector<HTMLElement>('[role="alertdialog"]');
  const settle = async () => { fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges(); };

  beforeEach(async () => {
    api = jasmine.createSpyObj('AdminUsersApiService', ['search', 'preview', 'changeToTeacher', 'previewToStudent', 'changeToStudent', 'changeStatus', 'audit']);
    api.search.and.resolveTo({ users: [ana, tess, boss], pagination: { page: 1, limit: 25, total: 3, pages: 1 } });
    api.preview.and.resolveTo(preview());
    alerts = jasmine.createSpyObj('AlertService', ['showError', 'showSuccess']);
    await TestBed.configureTestingModule({ imports: [AdminAccounts], providers: [
      { provide: AdminUsersApiService, useValue: api }, { provide: AlertService, useValue: alerts }] }).compileComponents();
    fixture = TestBed.createComponent(AdminAccounts);
    await settle();
  });
  afterEach(() => { document.body.style.overflow = ''; });

  it('lists accounts with their role in words; only an active student has "Change to teacher"', () => {
    const rows = Array.from(dom().querySelectorAll('[data-account]'));
    expect(rows.map(r => r.querySelector('.role-badge')!.textContent!.trim())).toEqual(['Role: Student', 'Role: Teacher', 'Role: Admin']);
    expect(rows.map(r => Boolean(r.querySelector('[data-change-to-teacher]')))).toEqual([true, false, false]);
    expect(rows[0].querySelector('[data-change-to-teacher]')!.getAttribute('aria-label')).toBe('Change Ana Lima to teacher');
  });

  it('searches by email or name', async () => {
    const input = dom().querySelector<HTMLInputElement>('#account-search')!;
    input.value = 'ana.lima'; input.dispatchEvent(new Event('input'));
    dom().querySelector<HTMLFormElement>('form[role="search"]')!.dispatchEvent(new Event('submit'));
    await settle();
    expect(api.search.calls.mostRecent().args).toEqual(['ana.lima', 1, { role: '', status: '' }]);
  });

  it('the confirmation names the user and says what will happen; Cancel changes nothing and returns focus', async () => {
    const button = dom().querySelector<HTMLButtonElement>('[data-change-to-teacher]')!;
    button.click(); await settle();
    await new Promise(r => setTimeout(r));
    const d = dialog()!;
    expect(d.getAttribute('aria-modal')).toBe('true');
    expect(d.querySelector('h2')!.textContent).toContain('Change Ana Lima to a teacher?');
    expect(d.textContent).toContain('ana.lima@example.com');
    expect(d.textContent).toContain('same login, email and account ID');
    expect(d.textContent).toContain('signed out on every device');
    expect(d.textContent).toContain('free plan and an Assessment Credits wallet');
    expect(d.textContent).toContain('2 classes joined, 1 submission and 3 notifications');
    expect(d.textContent).toContain('no grade changes');
    expect(document.activeElement).toBe(d.querySelector('[data-cancel]'));
    d.querySelector<HTMLButtonElement>('[data-cancel]')!.click(); await settle();
    await new Promise(r => setTimeout(r));
    expect(dialog()).toBeNull();
    expect(api.changeToTeacher).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(button);
  });

  it('Escape closes the confirmation', async () => {
    dom().querySelector<HTMLButtonElement>('[data-change-to-teacher]')!.click(); await settle();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); await settle();
    expect(dialog()).toBeNull();
  });

  it('confirm: one request even on a double click, the row shows Teacher, a success message', async () => {
    let finish!: () => void;
    api.changeToTeacher.and.returnValue(new Promise(resolve => { finish = () => resolve({ user: { ...ana, role: 'teacher' }, changedAt: 'x', idempotent: false }); }));
    dom().querySelector<HTMLButtonElement>('[data-change-to-teacher]')!.click(); await settle();
    const confirm = dialog()!.querySelector<HTMLButtonElement>('[data-confirm]')!;
    confirm.click(); confirm.click(); fixture.componentInstance.confirmChange(); fixture.detectChanges();
    expect(api.changeToTeacher).toHaveBeenCalledTimes(1);
    expect(confirm.disabled).toBeTrue();
    finish(); await settle();
    expect(dialog()).toBeNull();
    expect(dom().querySelector('[data-account="ana.lima@example.com"] .role-badge')!.textContent!.trim()).toBe('Role: Teacher');
    expect(dom().querySelector('[data-account="ana.lima@example.com"] [data-change-to-teacher]')).toBeNull();
    expect(alerts.showSuccess).toHaveBeenCalledOnceWith('Account changed to teacher', 'Ana Lima is now a teacher. They need to sign in again to see the teacher pages.');
  });

  it('a failure keeps the confirmation open with a fixed message; the retry sends the same request id', async () => {
    api.changeToTeacher.and.rejectWith(new HttpErrorResponse({ status: 500, error: { message: 'RAW SERVER TEXT' } }));
    dom().querySelector<HTMLButtonElement>('[data-change-to-teacher]')!.click(); await settle();
    dialog()!.querySelector<HTMLButtonElement>('[data-confirm]')!.click(); await settle();
    expect(dialog()!.querySelector('[data-change-error]')!.textContent).toContain('The account could not be changed. Please try again.');
    expect(dom().textContent).not.toContain('RAW SERVER TEXT');
    dialog()!.querySelector<HTMLButtonElement>('[data-confirm]')!.click(); await settle();
    const ids = api.changeToTeacher.calls.all().map(c => c.args[1]);
    expect(ids.length).toBe(2);
    expect(ids[0]).toBe(ids[1]);
    expect(ids[0].length).toBeGreaterThanOrEqual(8);
  });

  it('already a teacher (changed meanwhile): the confirmation says so and offers only Close', async () => {
    api.preview.and.resolveTo(preview({ user: { ...ana, role: 'teacher' }, eligible: false, reason: 'ALREADY_TEACHER' }));
    dom().querySelector<HTMLButtonElement>('[data-change-to-teacher]')!.click(); await settle();
    expect(dialog()!.textContent).toContain('This account is already a teacher.');
    expect(dialog()!.querySelector('[data-confirm]')).toBeNull();
    expect(dialog()!.querySelector('[data-cancel]')!.textContent!.trim()).toBe('Close');
  });

  it('a 403 answer is shown as a fixed message', async () => {
    api.changeToTeacher.and.rejectWith(new HttpErrorResponse({ status: 403, error: { code: 'FORBIDDEN' } }));
    dom().querySelector<HTMLButtonElement>('[data-change-to-teacher]')!.click(); await settle();
    dialog()!.querySelector<HTMLButtonElement>('[data-confirm]')!.click(); await settle();
    expect(dialog()!.textContent).toContain('Only admins can change accounts.');
  });

  // ---- Icon buttons, badges, filters, status dialogs, history ----
  const row = (email: string) => dom().querySelector<HTMLElement>(`[data-account="${email}"]`)!;
  const actions = (email: string) => Array.from(row(email).querySelectorAll<HTMLButtonElement>('[data-action]')).map(b => b.getAttribute('data-action'));
  const press = async (email: string, action: string) => { row(email).querySelector<HTMLButtonElement>(`[data-action="${action}"]`)!.click(); await settle(); };

  it('each row: role and status as text badges; icon buttons for what the account allows; none but History on an admin', () => {
    expect(Array.from(dom().querySelectorAll('.status-badge')).map(b => b.textContent!.trim())).toEqual(['Status: Active', 'Status: Active', 'Status: Active']);
    expect(actions('ana.lima@example.com')).toEqual(['to-teacher', 'suspend', 'remove', 'history']);
    expect(actions('tess@example.com')).toEqual(['to-student', 'suspend', 'remove', 'history']);
    expect(actions('boss@example.com')).toEqual(['history']);
  });

  it('icon buttons: a Boxicons icon hidden from screen readers, a tooltip, an aria-label naming the account, 44px, red when destructive', () => {
    const expected: Record<string, [string, string, string, boolean]> = {
      'to-teacher': ['bx-chalkboard', 'Change to teacher', 'Change Ana Lima to teacher', false],
      suspend: ['bx-block', 'Suspend account', 'Suspend Ana Lima', true],
      remove: ['bx-trash', 'Remove account', 'Remove Ana Lima', true],
      history: ['bx-history', 'History', 'Show the history of Ana Lima', false],
    };
    for (const [action, [icon, tooltip, label, danger]] of Object.entries(expected)) {
      const button = row('ana.lima@example.com').querySelector<HTMLButtonElement>(`[data-action="${action}"]`)!;
      const i = button.querySelector('i.bx')!;
      expect([action, i.classList.contains(icon), i.getAttribute('aria-hidden')]).toEqual([action, true, 'true']);
      expect([action, button.getAttribute('data-tooltip'), button.getAttribute('aria-label')]).toEqual([action, tooltip, label]);
      expect([action, button.classList.contains('danger')]).toEqual([action, danger]);
      const box = button.getBoundingClientRect();
      expect([action, box.width >= 44 && box.height >= 44]).toEqual([action, true]);
      expect(button.textContent!.trim()).toBe('');   // the name is in the aria-label, not in visible text
    }
    expect(row('tess@example.com').querySelector('[data-action="to-student"]')!.getAttribute('aria-label')).toBe('Change Tess Teacher to student');
    // The tooltip is drawn from the attribute (shown on hover and keyboard focus).
    expect(getComputedStyle(row('ana.lima@example.com').querySelector('[data-action="suspend"]')!, '::after').content).toBe('"Suspend account"');
    // The other page buttons use the same icon style.
    const searchButton = dom().querySelector<HTMLButtonElement>('[data-search]')!;
    expect([searchButton.classList.contains('icon-btn'), searchButton.getAttribute('aria-label'), searchButton.getAttribute('data-tooltip')]).toEqual([true, 'Search accounts', 'Search']);
  });

  it('filters by role and status', async () => {
    const role = dom().querySelector<HTMLSelectElement>('[data-filter-role]')!;
    role.value = 'teacher'; role.dispatchEvent(new Event('change')); await settle();
    expect(api.search.calls.mostRecent().args).toEqual(['', 1, { role: 'teacher', status: '' }]);
    const status = dom().querySelector<HTMLSelectElement>('[data-filter-status]')!;
    status.value = 'removed'; status.dispatchEvent(new Event('change')); await settle();
    expect(api.search.calls.mostRecent().args).toEqual(['', 1, { role: 'teacher', status: 'removed' }]);
    expect(role.labels!.length).toBe(1);
    expect(status.labels!.length).toBe(1);
  });

  it('suspend: the dialog names the account and says what happens; focus on Cancel; confirm is red; a reason is sent; one request on a double click', async () => {
    let finish!: () => void;
    api.changeStatus.and.returnValue(new Promise(resolve => { finish = () => resolve({ user: { ...ana, accountStatus: 'suspended', isActive: false }, changed: true, idempotent: false, firebase: 'ok' }); }));
    row('ana.lima@example.com').querySelector<HTMLButtonElement>('[data-action="suspend"]')!.click(); await settle(); await new Promise(r => setTimeout(r));
    const d = dialog()!;
    expect(d.getAttribute('aria-modal')).toBe('true');
    expect(d.querySelector('h2')!.textContent).toContain('Suspend Ana Lima?');
    expect(d.textContent).toContain('signed out on every device at once');
    expect(d.textContent).toContain('This account is suspended or removed. Contact your administrator.');
    expect(d.textContent).toContain('no grade or score changes');
    expect(document.activeElement).toBe(d.querySelector('[data-cancel]'));
    const confirm = d.querySelector<HTMLButtonElement>('[data-confirm]')!;
    expect(confirm.classList.contains('admin-btn-danger')).toBeTrue();
    expect(confirm.textContent!.trim()).toBe('Suspend account');
    const reason = d.querySelector<HTMLTextAreaElement>('#account-action-reason')!;
    reason.value = 'Repeated misuse'; reason.dispatchEvent(new Event('input')); await settle();
    confirm.click(); confirm.click(); fixture.detectChanges();
    expect(api.changeStatus).toHaveBeenCalledTimes(1);
    const [id, action, requestId, sent] = api.changeStatus.calls.mostRecent().args;
    expect([id, action, sent]).toEqual(['u1', 'suspend', 'Repeated misuse']);
    expect(requestId.length).toBeGreaterThanOrEqual(8);
    finish(); await settle(); await new Promise(r => setTimeout(r));
    expect(dialog()).toBeNull();
    expect(row('ana.lima@example.com').querySelector('.status-badge')!.textContent!.trim()).toBe('Status: Suspended');
    expect(actions('ana.lima@example.com')).toEqual(['unsuspend', 'remove', 'history']);
    expect(alerts.showSuccess).toHaveBeenCalledOnceWith('Account suspended', 'Ana Lima is suspended and signed out on every device.');
  });

  it('remove: the dialog names the account; the removed account leaves the normal list', async () => {
    api.changeStatus.and.resolveTo({ user: { ...ana, accountStatus: 'removed', isActive: false }, changed: true, idempotent: false, firebase: 'ok' });
    await press('ana.lima@example.com', 'remove');
    expect(dialog()!.querySelector('h2')!.textContent).toContain('Remove Ana Lima?');
    expect(dialog()!.textContent).toContain('Nothing is deleted');
    expect(dialog()!.textContent).toContain('restore the account from the Removed filter');
    dialog()!.querySelector<HTMLButtonElement>('[data-confirm]')!.click(); await settle();
    expect(dom().querySelector('[data-account="ana.lima@example.com"]')).toBeNull();
  });

  it('Firebase not updated: the success message says the server already refuses the account', async () => {
    api.changeStatus.and.resolveTo({ user: { ...ana, accountStatus: 'suspended', isActive: false }, changed: true, idempotent: false, firebase: 'failed' });
    await press('ana.lima@example.com', 'suspend');
    dialog()!.querySelector<HTMLButtonElement>('[data-confirm]')!.click(); await settle();
    expect(alerts.showSuccess.calls.mostRecent().args[1]).toContain('the server already refuses this account');
  });

  it('a refused action (changed meanwhile) keeps the dialog open with a fixed message', async () => {
    api.changeStatus.and.rejectWith(new HttpErrorResponse({ status: 409, error: { code: 'INVALID_STATUS', message: 'RAW SERVER TEXT' } }));
    await press('ana.lima@example.com', 'suspend');
    dialog()!.querySelector<HTMLButtonElement>('[data-confirm]')!.click(); await settle();
    expect(dialog()!.querySelector('[data-change-error]')!.textContent).toContain('no longer in a state that allows this');
    expect(dom().textContent).not.toContain('RAW SERVER TEXT');
  });

  it('teacher to student: blocked with the counts and only Close; allowed: says plan and credits are kept', async () => {
    const blocked: StudentChangePreview = { user: tess, eligible: false, reason: 'TEACHER_HAS_DATA',
      blockers: { classes: 2, assignmentsWithWork: 1, institutionRoles: 0 }, keeps: { plan: 'Free', credits: 10 } };
    api.previewToStudent.and.resolveTo(blocked);
    await press('tess@example.com', 'to-student');
    expect(dialog()!.querySelector('h2')!.textContent).toContain('Change Tess Teacher to a student?');
    const why = dialog()!.querySelector('[data-blocked]')!.textContent!;
    expect(why).toContain('2 classes');
    expect(why).toContain('1 assignment with student work');
    expect(why).toContain('0 institution roles');
    expect(dialog()!.querySelector('[data-confirm]')).toBeNull();
    dialog()!.querySelector<HTMLButtonElement>('[data-cancel]')!.click(); await settle();
    api.previewToStudent.and.resolveTo({ ...blocked, eligible: true, reason: null, blockers: { classes: 0, assignmentsWithWork: 0, institutionRoles: 0 } });
    api.changeToStudent.and.resolveTo({ user: { ...tess, role: 'student' }, changedAt: 'x', idempotent: false, keeps: { plan: 'Free', credits: 10 } });
    await press('tess@example.com', 'to-student');
    expect(dialog()!.textContent).toContain('Their plan (Free) and Assessment Credits (10) are kept.');
    expect(dialog()!.querySelector('[data-confirm]')!.classList.contains('admin-btn-danger')).toBeTrue();
    dialog()!.querySelector<HTMLButtonElement>('[data-confirm]')!.click(); await settle();
    expect(row('tess@example.com').querySelector('.role-badge')!.textContent!.trim()).toBe('Role: Student');
  });

  it('history: a dialog listing who did what, when and why; Escape closes it', async () => {
    api.audit.and.resolveTo([{ _id: 'a1', action: 'USER_SUSPENDED', at: '2026-12-01T10:00:00.000Z', by: { _id: 'u3', email: 'boss@example.com', displayName: 'Boss' },
      before: { accountStatus: 'active' }, after: { accountStatus: 'suspended' }, reason: 'Repeated misuse' }]);
    await press('ana.lima@example.com', 'history');
    const d = dom().querySelector<HTMLElement>('[data-dialog="history"]')!;
    expect(d.getAttribute('role')).toBe('dialog');
    expect(d.querySelector('h2')!.textContent).toContain('History of Ana Lima');
    expect(d.textContent).toContain('Suspended');
    expect(d.textContent).toContain('active → suspended');
    expect(d.textContent).toContain('by Boss');
    expect(d.textContent).toContain('Reason: Repeated misuse');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); await settle();
    expect(dom().querySelector('[data-dialog="history"]')).toBeNull();
  });

  it('history: a role change the person made themselves has its own label', async () => {
    api.audit.and.resolveTo([{ _id: 'a2', action: 'USER_ROLE_CHANGED_SELF', at: '2026-12-01T10:00:00.000Z', by: { _id: 'u1', email: 'ana.lima@example.com', displayName: 'Ana Lima' },
      before: { role: 'student' }, after: { role: 'teacher' }, reason: null }]);
    await press('ana.lima@example.com', 'history');
    const content = dom().querySelector<HTMLElement>('[data-dialog="history"]')!.textContent!;
    expect(content).toContain('Role changed by the account owner');
    expect(content).toContain('student → teacher');
    expect(content).not.toContain('USER_ROLE_CHANGED_SELF');
  });
});
