import { Injectable, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom, timeout } from 'rxjs';
import { environment } from '../../environments/environment';
import { AccountScope } from '../core/account-scope/account-scope';
import { CacheService } from './cache.service';

export interface DraftLimitConfig { enabled: boolean; min: number; max: number; default: number; }
const OFF: DraftLimitConfig = { enabled: false, min: 2, max: 10, default: 3 };

/**
 * Whether the teacher's assignment form offers "Maximum drafts" (backend DRAFT_LIMIT_ENABLED), and its bounds. Fails closed: any error or
 * malformed answer keeps the field hidden, so the form sends exactly what it sent before. One request for all forms, kept for a few
 * minutes for the account that asked (CacheService); signing out or in switches it off until the next account has its own answer.
 */
@Injectable({ providedIn: 'root' })
export class DraftLimitFeature {
  private http = inject(HttpClient);
  readonly config = signal<DraftLimitConfig>(OFF);
  private readonly cache = inject(CacheService);

  constructor() { inject(AccountScope).onReset(() => this.config.set(OFF)); }

  async load(): Promise<DraftLimitConfig> {
    const account = this.cache.account();
    const config = await this.cache.shared('draft-limit-config', async () => {
      const data = (await firstValueFrom(this.http.get<{ data: DraftLimitConfig }>(`${environment.apiUrl}/assignments/draft-limit/config`).pipe(timeout(5000))))?.data;
      if (data && typeof data.enabled === 'boolean' && Number.isInteger(data.min) && Number.isInteger(data.max) && Number.isInteger(data.default)) return data;
      throw new Error('Malformed draft limit settings');
    }).catch(() => OFF);
    if (this.cache.account() === account) this.config.set(config); // an answer for the previous account changes nothing
    return config;
  }
}
