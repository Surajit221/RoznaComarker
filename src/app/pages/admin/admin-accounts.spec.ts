import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { AdminAccounts } from './admin-accounts';
import { AdminUsersApiService, type AdminAccount, type RoleChangePreview } from '../../api/admin-users-api.service';
import { AlertService } from '../../services/alert.service';

describe('AdminAccounts', () => {
  const ana: AdminAccount = { _id: 'u1', email: 'ana.lima@example.com', displayName: 'Ana Lima', role: 'student', isActive: true, createdAt: null };
  const tess: AdminAccount = { _id: 'u2', email: 'tess@example.com', displayName: 'Tess Teacher', role: 'teacher', isActive: true, createdAt: null };
  const boss: AdminAccount = { _id: 'u3', email: 'boss@example.com', displayName: null, role: 'admin', isActive: true, createdAt: null };
  const preview = (over: Partial<RoleChangePreview> = {}): RoleChangePreview => ({ user: ana, eligible: true, reason: null,
    studentData: { activeClasses: 2, leftClasses: 1, submissions: 1, notifications: 3 }, ...over });
  let fixture: ComponentFixture<AdminAccounts>;
  let api: jasmine.SpyObj<AdminUsersApiService>;
  let alerts: jasmine.SpyObj<AlertService>;
  const dom = () => fixture.nativeElement as HTMLElement;
  const dialog = () => dom().querySelector<HTMLElement>('[role="alertdialog"]');
  const settle = async () => { fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges(); };

  beforeEach(async () => {
    api = jasmine.createSpyObj('AdminUsersApiService', ['search', 'preview', 'changeToTeacher']);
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
    expect(api.search.calls.mostRecent().args).toEqual(['ana.lima', 1]);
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
});
