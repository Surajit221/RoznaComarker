import { Injectable, signal, inject } from '@angular/core';
import { CreditsApiService, type AssessmentCreditWallet } from '../api/credits-api.service';
import { SubscriptionApiService, type BackendMySubscription } from '../api/subscription-api.service';
import { InstitutionApiService, type InstitutionContext } from '../api/institution-api.service';
import { backendAccountId } from '../auth/backend-token.util';
import { AccountScope } from '../core/account-scope/account-scope';

@Injectable({ providedIn: 'root' })
export class AccountStateService {
  readonly subscription = signal<BackendMySubscription | null>(null);
  readonly wallet = signal<AssessmentCreditWallet | null>(null);
  readonly institution = signal<InstitutionContext | null>(null);
  readonly subscriptionLoading = signal(false);
  readonly creditsLoading = signal(false);
  readonly subscriptionError = signal(false);
  readonly creditsError = signal(false);
  private subscriptionRefreshedAt = 0;
  private creditsRefreshedAt = 0;
  private institutionRefreshedAt = 0;
  private subscriptionRequest: Promise<BackendMySubscription | null> | null = null;
  private creditsRequest: Promise<AssessmentCreditWallet | null> | null = null;
  private institutionRequest: Promise<InstitutionContext | null> | null = null;

  constructor(private subscriptions: SubscriptionApiService, private credits: CreditsApiService, private institutions: InstitutionApiService) {
    inject(AccountScope).onReset(() => this.reset());
  }

  /** Another account signed in (or none): nothing of the previous one stays in the header, and running answers are ignored. */
  reset(): void {
    this.subscription.set(null); this.wallet.set(null); this.institution.set(null);
    this.subscriptionLoading.set(false); this.creditsLoading.set(false); this.subscriptionError.set(false); this.creditsError.set(false);
    this.subscriptionRefreshedAt = 0; this.creditsRefreshedAt = 0; this.institutionRefreshedAt = 0;
    this.subscriptionRequest = null; this.creditsRequest = null; this.institutionRequest = null;
  }

  refreshInstitution(): Promise<InstitutionContext | null> {
    if (this.institutionRequest) return this.institutionRequest;
    const account = backendAccountId(); // an answer that arrives after the account changed is dropped
    const request: Promise<InstitutionContext | null> = this.institutions.getMine()
      .then(value => { if (backendAccountId() !== account) return this.institution(); this.institution.set(value); this.institutionRefreshedAt = Date.now(); return value; })
      .catch(() => this.institution()).finally(() => { if (this.institutionRequest === request) this.institutionRequest = null; });
    this.institutionRequest = request;
    return request;
  }

  refreshSubscription(): Promise<BackendMySubscription | null> {
    if (this.subscriptionRequest) return this.subscriptionRequest;
    this.subscriptionLoading.set(true);
    const account = backendAccountId();
    const request: Promise<BackendMySubscription | null> = this.subscriptions.getMySubscription()
      .then((value) => {
        if (backendAccountId() !== account) return this.subscription();
        this.subscription.set(value); this.subscriptionError.set(false); this.subscriptionRefreshedAt = Date.now(); return value;
      })
      .catch(() => { if (backendAccountId() === account) this.subscriptionError.set(true); return this.subscription(); })
      .finally(() => { if (this.subscriptionRequest === request) { this.subscriptionLoading.set(false); this.subscriptionRequest = null; } });
    this.subscriptionRequest = request;
    return request;
  }

  refreshCredits(): Promise<AssessmentCreditWallet | null> {
    if (this.creditsRequest) return this.creditsRequest;
    this.creditsLoading.set(true);
    const account = backendAccountId();
    const request: Promise<AssessmentCreditWallet | null> = this.credits.getWallet()
      .then((value) => {
        if (backendAccountId() !== account) return this.wallet();
        this.wallet.set(value); this.creditsError.set(false); this.creditsRefreshedAt = Date.now(); return value;
      })
      .catch(() => { if (backendAccountId() === account) this.creditsError.set(true); return this.wallet(); })
      .finally(() => { if (this.creditsRequest === request) { this.creditsLoading.set(false); this.creditsRequest = null; } });
    this.creditsRequest = request;
    return request;
  }

  refreshSubscriptionIfStale(maxAgeMs = 30_000): Promise<BackendMySubscription | null> {
    if (this.subscriptionRequest) return this.subscriptionRequest;
    if (this.subscription() && Date.now() - this.subscriptionRefreshedAt < maxAgeMs) {
      return Promise.resolve(this.subscription());
    }
    return this.refreshSubscription();
  }

  refreshCreditsIfStale(maxAgeMs = 30_000): Promise<AssessmentCreditWallet | null> {
    if (this.creditsRequest) return this.creditsRequest;
    if (this.wallet() && Date.now() - this.creditsRefreshedAt < maxAgeMs) {
      return Promise.resolve(this.wallet());
    }
    return this.refreshCredits();
  }

  refreshInstitutionIfStale(maxAgeMs = 60_000): Promise<InstitutionContext | null> {
    if (this.institutionRequest) return this.institutionRequest;
    if (this.institution() && Date.now() - this.institutionRefreshedAt < maxAgeMs) {
      return Promise.resolve(this.institution());
    }
    return this.refreshInstitution();
  }

  async refresh(): Promise<void> { await Promise.all([this.refreshSubscription(), this.refreshCredits(), this.refreshInstitution()]); }
  async refreshIfStale(subscriptionMaxAgeMs = 30_000, creditsMaxAgeMs = 30_000, institutionMaxAgeMs = 60_000): Promise<void> {
    await Promise.all([
      this.refreshSubscriptionIfStale(subscriptionMaxAgeMs),
      this.refreshCreditsIfStale(creditsMaxAgeMs),
      this.refreshInstitutionIfStale(institutionMaxAgeMs)
    ]);
  }
}
