import { Injectable, inject } from '@angular/core';
import { backendAccountId } from '../auth/backend-token.util';
import { AccountScope } from '../core/account-scope/account-scope';

export interface CacheItem<T> {
  data: T;
  timestamp: number;
  ttl: number; // Time to live in milliseconds
}

/**
 * Short-lived, in-memory answers of user-specific requests. Every entry belongs to one account (the id in the stored backend token):
 * another account, or no token at all, never gets it. Callers that store an answer after a request pass the account they captured
 * before sending it, so an answer that arrives after the account changed is filed under the account that asked. Emptied on every
 * account change (AccountScope). Nothing is written to browser storage.
 */
@Injectable({
  providedIn: 'root'
})
export class CacheService {
  private cache = new Map<string, CacheItem<any>>();
  private readonly DEFAULT_TTL = 5 * 60 * 1000; // 5 minutes
  /** Requests of shared() that are still running, per account. */
  private running = new Map<string, Promise<unknown>>();

  constructor() {
    inject(AccountScope).onReset(() => this.clear());
  }

  /** The account the next request belongs to: capture it before sending, pass it to set() with the answer. */
  account(): string | null {
    return backendAccountId();
  }

  private scoped(account: string, key: string): string {
    return `${account}\u0000${key}`;
  }

  set<T>(key: string, data: T, ttl: number = this.DEFAULT_TTL, account: string | null = this.account()): void {
    if (!account) return;
    const item: CacheItem<T> = {
      data,
      timestamp: Date.now(),
      ttl
    };
    this.cache.set(this.scoped(account, key), item);
  }

  get<T>(key: string, account: string | null = this.account()): T | null {
    if (!account) return null;
    const scopedKey = this.scoped(account, key);
    const item = this.cache.get(scopedKey);
    if (!item) return null;

    // Check if item has expired
    if (Date.now() - item.timestamp > item.ttl) {
      this.cache.delete(scopedKey);
      return null;
    }

    return item.data as T;
  }

  /**
   * One request for everyone who asks for the same thing: while it runs they share it, afterwards its answer is kept for the ttl. Only
   * within one account (see above); a failure is never kept. Without a token nothing is shared.
   */
  shared<T>(key: string, load: () => Promise<T>, ttl: number = this.DEFAULT_TTL): Promise<T> {
    const account = this.account();
    if (!account) return load();
    const kept = this.get<T>(key, account);
    if (kept !== null) return Promise.resolve(kept);
    const scopedKey = this.scoped(account, key);
    const current = this.running.get(scopedKey) as Promise<T> | undefined;
    if (current) return current;
    const request = load()
      .then((data) => { if (this.running.get(scopedKey) === request) this.set(key, data, ttl, account); return data; })
      .finally(() => { if (this.running.get(scopedKey) === request) this.running.delete(scopedKey); });
    this.running.set(scopedKey, request);
    return request;
  }

  has(key: string): boolean {
    return this.get(key) !== null;
  }

  /** Invalidation after a change: the key goes for every account. */
  delete(key: string): boolean {
    let deleted = false;
    for (const scopedKey of [...this.cache.keys()]) {
      if (scopedKey.slice(scopedKey.indexOf('\u0000') + 1) === key) deleted = this.cache.delete(scopedKey) || deleted;
    }
    return deleted;
  }

  clear(): void {
    this.cache.clear();
    this.running.clear();
  }

  // Clean up expired items
  cleanup(): void {
    const now = Date.now();
    for (const [key, item] of this.cache.entries()) {
      if (now - item.timestamp > item.ttl) {
        this.cache.delete(key);
      }
    }
  }

  // Get cache size
  size(): number {
    return this.cache.size;
  }

  /** The current account's keys (without the account part). */
  keys(): string[] {
    const account = this.account();
    if (!account) return [];
    const prefix = this.scoped(account, '');
    return Array.from(this.cache.keys()).filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length));
  }
}
