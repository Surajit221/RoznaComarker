import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';

export type AccountRole = 'student' | 'teacher' | 'admin' | null;
export interface AdminAccount { _id: string; email: string; displayName: string | null; role: AccountRole; isActive: boolean; createdAt: string | null; }
export interface AdminAccountDirectory { users: AdminAccount[]; pagination: { page: number; limit: number; total: number; pages: number }; }
/** What the account has as a student; none of it is changed by the role change. */
export interface StudentData { activeClasses: number; leftClasses: number; submissions: number; notifications: number; }
export type RoleChangeBlock = 'ADMIN_ACCOUNT' | 'ALREADY_TEACHER' | 'NOT_A_STUDENT' | 'ACCOUNT_INACTIVE';
export interface RoleChangePreview { user: AdminAccount; eligible: boolean; reason: RoleChangeBlock | null; studentData: StudentData; }
export interface RoleChangeResult { user: AdminAccount; changedAt: string; idempotent: boolean; }

/** Admin only (the server answers 403 to anyone else): find accounts, change a student account to a teacher. */
@Injectable({ providedIn: 'root' })
export class AdminUsersApiService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/admin/users`;

  async search(q: string, page = 1): Promise<AdminAccountDirectory> {
    const response = await firstValueFrom(this.http.get<AdminAccountDirectory & { success: boolean }>(this.base, { params: { q, page } }));
    return { users: response.users, pagination: response.pagination };
  }

  async preview(userId: string): Promise<RoleChangePreview> {
    const response = await firstValueFrom(this.http.get<RoleChangePreview & { success: boolean }>(`${this.base}/${encodeURIComponent(userId)}/role-change`));
    return { user: response.user, eligible: response.eligible, reason: response.reason, studentData: response.studentData };
  }

  /** requestId: the same for a retry of the same confirmation (a double click or a retry is answered as the first request). */
  async changeToTeacher(userId: string, requestId: string): Promise<RoleChangeResult> {
    const response = await firstValueFrom(this.http.post<RoleChangeResult & { success: boolean }>(
      `${this.base}/${encodeURIComponent(userId)}/change-to-teacher`, { requestId }));
    return { user: response.user, changedAt: response.changedAt, idempotent: response.idempotent };
  }
}
