import { CommonModule } from '@angular/common';
import { Component, EventEmitter, Input, Output } from '@angular/core';
import type { AssessmentCreditWallet } from '../../api/credits-api.service';
import type { BackendMySubscription } from '../../api/subscription-api.service';
import type { InstitutionContext } from '../../api/institution-api.service';
import { buildAccountUsageViewModel, schoolCreditsLeft } from './account-usage.model';

@Component({ selector: 'app-account-usage', standalone: true, imports: [CommonModule],
  templateUrl: './account-usage.html', styleUrl: './account-usage.css' })
export class AccountUsage {
  readonly ringRadius = 9;
  readonly ringCircumference = 2 * Math.PI * this.ringRadius;
  @Input() wallet: AssessmentCreditWallet | null = null;
  @Input() subscription: BackendMySubscription | null = null;
  @Input() creditsLoading = false;
  @Input() subscriptionLoading = false;
  @Input() creditsError = false;
  @Input() subscriptionError = false;
  @Input() planButtonLabel = 'Manage Plan';
  @Input() institution: InstitutionContext | null = null;
  /** Asks the page to open Add credits. */
  @Output() readonly addCredits = new EventEmitter<void>();
  get usage() { return buildAccountUsageViewModel(this.wallet, this.subscription); }
  get ringUsagePercent(): number | null { return this.usage.storageUsagePercent; }
  get ringDashOffset(): number { return this.ringUsagePercent === null ? this.ringCircumference : this.ringCircumference - (this.ringUsagePercent / 100) * this.ringCircumference; }
  get ringIsDanger(): boolean { return this.ringUsagePercent !== null && this.ringUsagePercent >= 90; }
  get storageLabel(): string {
    if (this.subscriptionLoading) return 'Loading storage';
    if (this.subscriptionError || this.usage.storageUsedMB === null || this.usage.storageLimitMB === null) return 'Storage unavailable';
    return `${this.mb(this.usage.storageUsedMB)} / ${this.mb(this.usage.storageLimitMB)}`;
  }
  get personalCredits(): number | null { return this.usage.totalAvailableCredits; }
  get schoolCredits(): number | null { return schoolCreditsLeft(this.institution); }
  /** The personal line; a known balance stays on screen while it refreshes. */
  get personalCreditsLabel(): string {
    const value = this.personalCredits;
    if (this.institution) return `Personal: ${value !== null ? `${this.count(value)} left` : this.creditsError ? 'unavailable' : 'loading'}`;
    if (value === null) return this.creditsError ? 'Credits unavailable' : 'Loading credits';
    return value === 0 ? 'No credits left' : value === 1 ? '1 credit left' : `${this.count(value)} credits left`;
  }
  get schoolCreditsLabel(): string { const value = this.schoolCredits; return `School: ${value === null ? 'unavailable' : `${this.count(value)} left`}`; }
  get creditsAriaLabel(): string {
    return this.institution
      ? `Personal credits: ${this.personalCreditsLabel.slice('Personal: '.length)}. School credits: ${this.schoolCreditsLabel.slice('School: '.length)}. Add credits`
      : `Assessment credits: ${this.personalCreditsLabel}. Add credits`;
  }
  get ariaLabel(): string { return this.ringUsagePercent === null ? this.storageLabel : `${this.storageLabel}, ${this.ringUsagePercent} percent used`; }
  private count(value: number): string { return value.toLocaleString('en-US'); }
  private mb(value: number): string { return value > 0 && value < 1
    ? `${Math.max(1, Math.round(value * 1024))} KB` : `${Number(value.toFixed(2))} MB`; }
}
