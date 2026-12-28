import { Injectable } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';

import { environment } from '../../environments/environment';
import type { BackendPlan } from './plans-api.service';

type BackendResponse<T> = {
  success: boolean;
  data: T;
  message?: string;
};
export interface BillingQuote {
  quoteId: string; expiresAt: string; planSlug: string; billingPeriod: 'monthly' | 'annual'; currency: string;
  baseAmount: string; prorationCredit: string; subtotalBeforeDiscount: string; discountAmount: string; finalAmount: string;
  transition: 'purchase' | 'upgrade' | 'downgrade' | 'renewal'; promo: { code: string } | null;
}

export type BackendSubscriptionUsage = {
  classes: number;
  assignments: number;
  students: number;
  submissions: number;
  storageMB: number;
  aiFlashcards?: number;
  aiWorksheets?: number;
};

export interface AutoRenewal {
  planSlug: string; billingPeriod: 'monthly' | 'annual'; amount: string; currency: string; nextChargeAt: string | null;
  /** The last charge failed. The plan stays on until graceEndsAt (set once the paid term has ended). */
  paymentProblem: boolean; graceEndsAt: string | null;
}
export interface AutoRenewalPreview {
  planSlug: string; billingPeriod: 'monthly' | 'annual'; amount: string; currency: string;
  /** null: charged at once. */
  firstChargeAt: string | null; planStartsAt: string | null; nextChargeAt: string;
  replaces: { planSlug: string; billingPeriod: 'monthly' | 'annual' } | null;
}
export interface AutoRenewalResult {
  state: 'active' | 'scheduled' | 'pending' | 'review' | 'ended'; planSlug: string; firstChargeAt: string | null; planStartsAt: string | null;
}

export type BackendMySubscription = {
  plan: BackendPlan;
  planStartedAt: string | null;
  planExpiresAt: string | null;
  entitlement?: { id: string; source: 'paypal' | 'admin'; billingPeriod: 'monthly' | 'annual' | 'custom';
    startsAt: string; endsAt: string | null; autoRenew: boolean } | null;
  nextEntitlement?: { id: string; planSlug: string; billingPeriod: 'monthly' | 'annual' | 'custom';
    startsAt: string; endsAt: string | null } | null;
  /** The subscription that renews by itself. null or missing: nothing renews. */
  renewal?: AutoRenewal | null;
  usage: BackendSubscriptionUsage;
  storage?: { usedBytes: number; limitBytes: number | null; usedMb: number; limitMb: number | null; percent: number | null };
  billing: {
    provider?: 'stripe' | 'paypal';
    customerConfigured: boolean;
    subscriptionId: string | null;
    status: string | null;
    currentPeriodEnd: string | null;
    cancelAtPeriodEnd: boolean;
    paymentIssue: boolean;
    canManageSubscription?: boolean;
    canCancel?: boolean;
    canChangePlan?: boolean;
    planCode?: string;
    billingPeriod?: 'monthly' | 'annual';
    subscriptionStatus?: string | null;
    pendingPlanChange?: boolean;
    pendingTargetPlanCode?: string | null;
    pendingBillingPeriod?: 'monthly' | 'annual' | null;
    pendingChangeAttemptId?: string | null;
    pendingChangeApprovalUrl?: string | null;
    pendingCancellation?: boolean;
  } | null;
  referrals?: {
    code: string;
    count: number;
    attributed: number;
    qualified: number;
    rewarded: number;
    pending: number;
    reviewRequired: number;
    bonusCreditsEarned: number;
    rewardCreditsEach: number;
    cap?: number;
    referrals: Array<{ id: string; name: string; status: 'ATTRIBUTED' | 'QUALIFIED' | 'REWARDED' | 'REJECTED' | 'REVIEW_REQUIRED'; date: string }>;
  } | null;
};

export type PayPalPlanPurchase = {
  attemptId: string;
  orderId?: string;
  status: string;
  fulfilled: boolean;
  failureCode?: string;
  retryable?: boolean;
  message?: string;
  entitlement?: { id: string; status: string; startsAt: string; endsAt: string };
};

/** The owner's unfinished plan checkout, as the server summarises it (no PayPal order id). */
export interface PendingPlanCheckout {
  attemptId: string;
  planSlug: string;
  billingPeriod: 'monthly' | 'annual';
  amount: string;
  currency: string;
  status: string;
  expiresAt: string | null;
}

@Injectable({ providedIn: 'root' })
export class SubscriptionApiService {
  constructor(private http: HttpClient) {}

  private getApiBaseUrl(): string {
    return environment.apiUrl;
  }

  private logHttpError(context: string, err: unknown) {
    if (err instanceof HttpErrorResponse) {
      // Status and the server's error code only: the address and message would repeat ids from the URL.
      console.error(`[${context}] HTTP error`, { status: err.status, code: err.error?.code });
      return;
    }

    console.error(`[${context}] Unknown error`, err);
  }

  async getMySubscription(): Promise<BackendMySubscription> {
    const apiBaseUrl = this.getApiBaseUrl();

    try {
      const resp = await firstValueFrom(
        this.http.get<BackendResponse<BackendMySubscription>>(`${apiBaseUrl}/subscription/me`)
      );
      return resp.data;
    } catch (err: unknown) {
      this.logHttpError('getMySubscription', err);
      throw err;
    }
  }

  async getCheckoutPlan(planCode = 'starter_monthly'): Promise<BackendPlan> {
    const resp = await firstValueFrom(
      this.http.get<BackendResponse<BackendPlan>>(`${this.getApiBaseUrl()}/subscription/checkout-plan`, { params: { planCode } })
    );
    return resp.data;
  }

  async createCheckoutSession(planCode: string, checkoutAttemptId: string, billingPeriod: 'monthly' | 'annual' = 'monthly'): Promise<{ clientSecret: string }> {
    const resp = await firstValueFrom(
      this.http.post<BackendResponse<{ clientSecret: string }>>(
        `${this.getApiBaseUrl()}/subscription/checkout-session`, { planCode, billingPeriod, checkoutAttemptId }
      )
    );
    return resp.data;
  }

  async createPayPalSubscription(planCode: string, checkoutAttemptId: string, billingPeriod: 'monthly' | 'annual' = 'monthly'): Promise<{ checkoutAttemptId: string; subscriptionId: string; approvalUrl: string; status: string }> {
    const resp = await firstValueFrom(this.http.post<BackendResponse<{ checkoutAttemptId: string; subscriptionId: string; approvalUrl: string; status: string }>>(
      `${this.getApiBaseUrl()}/subscription/paypal/create`, { planCode, checkoutAttemptId, billingPeriod }
    ));
    return resp.data;
  }
  async getBillingQuote(planSlug: string, billingPeriod: 'monthly' | 'annual', promoCode?: string): Promise<BillingQuote> {
    const response = await firstValueFrom(this.http.post<BackendResponse<BillingQuote>>(`${this.getApiBaseUrl()}/billing/quote`,
      { planSlug, billingPeriod, ...(promoCode ? { promoCode } : {}) }));
    return response.data;
  }
  async getPendingPayPalPlanOrder(): Promise<PendingPlanCheckout | null> {
    const resp = await firstValueFrom(this.http.get<BackendResponse<{ pendingCheckout: PendingPlanCheckout | null }>>(
      `${this.getApiBaseUrl()}/subscription/paypal/orders/pending`));
    return resp.data?.pendingCheckout ?? null;
  }
  async cancelPayPalPlanOrder(checkoutAttemptId: string): Promise<void> {
    await firstValueFrom(this.http.post(`${this.getApiBaseUrl()}/subscription/paypal/orders/cancel`, { checkoutAttemptId }));
  }
  async createPayPalPlanOrder(planCode: string, checkoutAttemptId: string, billingPeriod: 'monthly' | 'annual', quoteId?: string):
    Promise<{ attemptId: string; orderId: string; status: string }> {
    const resp = await firstValueFrom(this.http.post<BackendResponse<{ attemptId: string; orderId: string; status: string }>>(
      `${this.getApiBaseUrl()}/subscription/paypal/orders/create`, { planCode, billingPeriod, checkoutAttemptId, ...(quoteId ? { quoteId } : {}) }));
    return resp.data;
  }
  async capturePayPalPlanOrder(checkoutAttemptId: string): Promise<PayPalPlanPurchase> {
    const resp = await firstValueFrom(this.http.post<BackendResponse<PayPalPlanPurchase>>(
      `${this.getApiBaseUrl()}/subscription/paypal/orders/capture`, { checkoutAttemptId }));
    return resp.data;
  }
  async getPayPalPlanPurchase(checkoutAttemptId: string): Promise<PayPalPlanPurchase> {
    const resp = await firstValueFrom(this.http.get<BackendResponse<PayPalPlanPurchase>>(
      `${this.getApiBaseUrl()}/subscription/paypal/orders/${encodeURIComponent(checkoutAttemptId)}`));
    return resp.data;
  }
  async reconcilePayPalSubscription(checkoutAttemptId:string):Promise<{attemptId:string;subscriptionId:string;status:string;active:boolean}>{
    const resp=await firstValueFrom(this.http.post<BackendResponse<{attemptId:string;subscriptionId:string;status:string;active:boolean}>>(
      `${this.getApiBaseUrl()}/subscription/paypal/reconcile`,{checkoutAttemptId}));return resp.data;
  }

  async previewAutoRenewal(planCode: string, billingPeriod: 'monthly' | 'annual'): Promise<AutoRenewalPreview> {
    const resp = await firstValueFrom(this.http.get<BackendResponse<AutoRenewalPreview>>(
      `${this.getApiBaseUrl()}/subscription/paypal/auto-renewal/preview`, { params: { planCode, billingPeriod } }));
    return resp.data;
  }
  /** `agreed`: the price on the page when the buyer agreed. The server refuses if it is another one by now. */
  async createAutoRenewal(planCode: string, billingPeriod: 'monthly' | 'annual', checkoutAttemptId: string, agreed: { amount: string; currency: string }): Promise<{ subscriptionId: string }> {
    const resp = await firstValueFrom(this.http.post<BackendResponse<{ subscriptionId: string }>>(
      `${this.getApiBaseUrl()}/subscription/paypal/auto-renewal/create`,
      { planCode, billingPeriod, checkoutAttemptId, agreedAmount: agreed.amount, agreedCurrency: agreed.currency }));
    return resp.data;
  }
  async reconcileAutoRenewal(checkoutAttemptId: string): Promise<AutoRenewalResult> {
    const resp = await firstValueFrom(this.http.post<BackendResponse<AutoRenewalResult>>(
      `${this.getApiBaseUrl()}/subscription/paypal/auto-renewal/reconcile`, { checkoutAttemptId }));
    return resp.data;
  }
  async cancelAutoRenewal(): Promise<{ pending: boolean; planEndsAt: string | null }> {
    const resp = await firstValueFrom(this.http.post<BackendResponse<{ pending: boolean; planEndsAt: string | null }>>(
      `${this.getApiBaseUrl()}/subscription/paypal/auto-renewal/cancel`, {}));
    return resp.data;
  }

  async createCustomerPortal(): Promise<{ url: string }> {
    const resp = await firstValueFrom(
      this.http.post<BackendResponse<{ url: string }>>(
        `${this.getApiBaseUrl()}/subscription/customer-portal`, {}
      )
    );
    return resp.data;
  }

  async cancelPayPalSubscription(): Promise<{ pending: boolean; alreadyTerminal: boolean; status: string; attemptId: string | null }> {
    const resp = await firstValueFrom(this.http.post<BackendResponse<{ pending: boolean; alreadyTerminal: boolean; status: string; attemptId: string | null }>>(
      `${this.getApiBaseUrl()}/subscription/paypal/cancel`, {}
    ));
    return resp.data;
  }

  async changePayPalPlan(targetPlanCode: string, changeAttemptId: string, billingPeriod: 'monthly' | 'annual' = 'monthly'): Promise<{
    attemptId: string; status: string; targetPlanCode: string; requiresApproval: boolean; approvalUrl: string | null;
  }> {
    const resp = await firstValueFrom(this.http.post<BackendResponse<{
      attemptId: string; status: string; targetPlanCode: string; requiresApproval: boolean; approvalUrl: string | null;
    }>>(`${this.getApiBaseUrl()}/subscription/paypal/change-plan`, { targetPlanCode, changeAttemptId, billingPeriod }));
    return resp.data;
  }

  async markPayPalPlanChangeCancelled(changeAttemptId: string): Promise<void> {
    await firstValueFrom(this.http.post(`${this.getApiBaseUrl()}/subscription/paypal/change-plan/cancelled`, { changeAttemptId }));
  }

  async reconcilePayPalManagement(): Promise<{ status: string; pendingCancellation: boolean; cancelledOrTerminal: boolean }> {
    const resp = await firstValueFrom(this.http.post<BackendResponse<{ status: string; pendingCancellation: boolean; cancelledOrTerminal: boolean }>>(
      `${this.getApiBaseUrl()}/subscription/paypal/reconcile-management`, {}
    ));
    return resp.data;
  }

  async getChangePlanContext(targetPlanCode: string, changeAttemptId: string, billingPeriod: 'monthly' | 'annual' = 'monthly'): Promise<{
    changeAttemptId: string;
    providerSubscriptionId: string;
    targetPayPalPlanId: string;
    targetPlanCode: string;
    currency: string;
    targetPlanName: string;
    targetPlanPrice: number;
    targetBillingInterval: string;
  }> {
    const resp = await firstValueFrom(this.http.post<BackendResponse<{
      changeAttemptId: string;
      providerSubscriptionId: string;
      targetPayPalPlanId: string;
      targetPlanCode: string;
      currency: string;
      targetPlanName: string;
      targetPlanPrice: number;
      targetBillingInterval: string;
    }>>(`${this.getApiBaseUrl()}/subscription/paypal/change-plan/context`, { targetPlanCode, changeAttemptId, billingPeriod }));
    if (!resp.success) {
      throw new Error(resp.message || 'Failed to fetch plan change context');
    }
    return resp.data;
  }

  async claimPayPalSdkChange(changeAttemptId: string): Promise<void> {
    await firstValueFrom(this.http.post(
      `${this.getApiBaseUrl()}/subscription/paypal/change-plan/claim-sdk`, { changeAttemptId }));
  }

  async reconcilePlanChange(changeAttemptId: string): Promise<{ status: string; targetPlanCode: string; providerStatus: string }> {
    const resp = await firstValueFrom(this.http.post<BackendResponse<{ status: string; targetPlanCode: string; providerStatus: string }>>(
      `${this.getApiBaseUrl()}/subscription/paypal/change-plan/reconcile`, { changeAttemptId }
    ));
    if (!resp.success) {
      throw new Error(resp.message || 'Failed to reconcile plan change');
    }
    return resp.data;
  }

  async claimReferral(code: string): Promise<{ applied: boolean }> {
    const resp = await firstValueFrom(this.http.post<BackendResponse<{ applied: boolean }>>(
      `${this.getApiBaseUrl()}/users/me/referral`, { code }
    ));
    return resp.data;
  }
}
