import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';

export type AccountRole = 'student' | 'teacher' | 'admin' | null;
export type AccountStatus = 'active' | 'suspended' | 'removed';
export interface AdminAccount { _id: string; email: string; displayName: string | null; role: AccountRole; accountStatus: AccountStatus; isActive: boolean; createdAt: string | null; }
export interface AdminAccountDirectory { users: AdminAccount[]; pagination: { page: number; limit: number; total: number; pages: number }; }
export interface AccountFilters { role?: Exclude<AccountRole, null> | ''; status?: AccountStatus | ''; }
/** What the account has as a student; none of it is changed by the role change. */
export interface StudentData { activeClasses: number; leftClasses: number; submissions: number; notifications: number; }
export type RoleChangeBlock = 'ADMIN_ACCOUNT' | 'ALREADY_TEACHER' | 'NOT_A_STUDENT' | 'ACCOUNT_INACTIVE';
export interface RoleChangePreview { user: AdminAccount; eligible: boolean; reason: RoleChangeBlock | null; studentData: StudentData; }
export interface RoleChangeResult { user: AdminAccount; changedAt: string; idempotent: boolean; }
/** What blocks a teacher from becoming a student (counts), and what the account keeps. */
export interface TeacherBlockers { classes: number; assignmentsWithWork: number; institutionRoles: number; }
export interface TeacherKeeps { plan: string | null; credits: number | null; }
export type StudentChangeBlock = 'TEACHER_HAS_DATA' | 'ALREADY_STUDENT' | 'NOT_A_TEACHER' | 'ACCOUNT_INACTIVE';
export interface StudentChangePreview { user: AdminAccount; eligible: boolean; reason: StudentChangeBlock | null; blockers: TeacherBlockers; keeps: TeacherKeeps; }
export type StatusAction = 'suspend' | 'unsuspend' | 'remove' | 'restore';
export interface StatusChangeResult { user: AdminAccount; changed: boolean; idempotent: boolean; firebase: 'ok' | 'failed' | 'skipped'; }
export interface AuditEntry { _id: string; action: string; at: string; by: { _id: string; email: string; displayName: string | null } | null;
  before: Record<string, unknown> | null; after: Record<string, unknown> | null; reason: string | null; }

/** Admin only (the server answers 401 signed out and 403 to anyone else): find accounts, change roles, suspend, remove, read the audit log. */
@Injectable({ providedIn: 'root' })
export class AdminUsersApiService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/admin/users`;
  private url(userId: string, path: string): string { return `${this.base}/${encodeURIComponent(userId)}/${path}`; }

  async search(q: string, page = 1, filters: AccountFilters = {}): Promise<AdminAccountDirectory> {
    const params: Record<string, string | number> = { q, page };
    if (filters.role) params['role'] = filters.role;
    if (filters.status) params['status'] = filters.status;
    const response = await firstValueFrom(this.http.get<AdminAccountDirectory & { success: boolean }>(this.base, { params }));
    return { users: response.users, pagination: response.pagination };
  }

  async preview(userId: string): Promise<RoleChangePreview> {
    const response = await firstValueFrom(this.http.get<RoleChangePreview & { success: boolean }>(this.url(userId, 'role-change')));
    return { user: response.user, eligible: response.eligible, reason: response.reason, studentData: response.studentData };
  }

  /** requestId: the same for a retry of the same confirmation (a double click or a retry is answered as the first request). */
  async changeToTeacher(userId: string, requestId: string): Promise<RoleChangeResult> {
    const response = await firstValueFrom(this.http.post<RoleChangeResult & { success: boolean }>(this.url(userId, 'change-to-teacher'), { requestId }));
    return { user: response.user, changedAt: response.changedAt, idempotent: response.idempotent };
  }

  async previewToStudent(userId: string): Promise<StudentChangePreview> {
    const response = await firstValueFrom(this.http.get<StudentChangePreview & { success: boolean }>(this.url(userId, 'change-to-student')));
    return { user: response.user, eligible: response.eligible, reason: response.reason, blockers: response.blockers, keeps: response.keeps };
  }

  async changeToStudent(userId: string, requestId: string, reason?: string): Promise<RoleChangeResult & { keeps: TeacherKeeps }> {
    const response = await firstValueFrom(this.http.post<RoleChangeResult & { keeps: TeacherKeeps; success: boolean }>(this.url(userId, 'change-to-student'),
      { requestId, ...(reason ? { reason } : {}) }));
    return { user: response.user, changedAt: response.changedAt, idempotent: response.idempotent, keeps: response.keeps };
  }

  async changeStatus(userId: string, action: StatusAction, requestId: string, reason?: string): Promise<StatusChangeResult> {
    const response = await firstValueFrom(this.http.post<StatusChangeResult & { success: boolean }>(this.url(userId, action),
      { requestId, ...(reason ? { reason } : {}) }));
    return { user: response.user, changed: response.changed, idempotent: response.idempotent, firebase: response.firebase };
  }

  async audit(userId: string): Promise<AuditEntry[]> {
    const response = await firstValueFrom(this.http.get<{ entries: AuditEntry[]; success: boolean }>(this.url(userId, 'audit')));
    return response.entries;
  }
}
