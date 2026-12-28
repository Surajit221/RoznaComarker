import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ChangeDetectorRef, Component, OnDestroy, OnInit } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { BackendPlan } from '../../api/plans-api.service';
import { SubscriptionApiService, BillingQuote, type PendingPlanCheckout } from '../../api/subscription-api.service';
import { billingFailure } from '../../api/billing-admin-api.service';
import {
  billingIntervalUnit,
  formatPlanPeriod,
  formatPlanPrice,
} from '../../utils/billing-price.util';
import { CreditsApiService, type PayPalCapabilities } from '../../api/credits-api.service';
import { AutoRenewCheckoutComponent } from './auto-renew-checkout';
import { AccountStateService } from '../../services/account-state.service';
import {
  PayPalSdkLoaderService,
  type PayPalButtonInstance,
  type PayPalOnApproveActions,
  type PayPalSdkConfig,
} from '../../services/paypal-sdk-loader.service';

const GENERIC_CHECKOUT_ERROR = 'Secure checkout is temporarily unavailable. Please try again.';
/** Create-order refusals whose server message is shown as is. */
const SHOWN_CREATE_FAILURES = ['BILLING_QUOTE_EXPIRED', 'BILLING_QUOTE_CHANGED', 'LEGACY_SUBSCRIPTION_ACTIVE'];

function isPendingCheckout(value: unknown): value is PendingPlanCheckout {
  const item = value as PendingPlanCheckout | null;
  return !!item && typeof item === 'object' && typeof item.attemptId === 'string' && typeof item.planSlug === 'string' &&
    typeof item.amount === 'string' && typeof item.currency === 'string';
}

@Component({
  selector: 'app-checkout',
  standalone: true,
  imports: [CommonModule, RouterModule, FormsModule, AutoRenewCheckoutComponent],
  templateUrl: './checkout.html',
  styleUrl: './checkout.css',
})
export class CheckoutComponent implements OnInit, OnDestroy {
  plan: BackendPlan | null = null;
  loading = true;
  errorMessage = '';
  billingConflict = false;
  quote: BillingQuote | null = null;
  promoCode = '';
  promoError = '';
  quoting = false;
  orderStarted = false;
  private embeddedCheckout: any;
  private initializing = false;
  private destroyed = false;
  private initializationSequence = 0;
  planCode = 'starter_monthly';
  billingPeriod: 'monthly' | 'annual' = 'monthly';
  paymentProvider: 'stripe' | 'paypal' = 'paypal';
  paypalSubmitting = false;
  paypalButtonEligible = false;
  cardButtonEligible = false;
  paypalCheckoutAttemptId: string | null = null;
  /** Another unfinished checkout holds this account's checkout slot. */
  pendingCheckout: PendingPlanCheckout | null = null;
  cancellingPending = false;
  pendingCancelRefused = false;
  pendingCancelMessage = '';
  noticeMessage = '';
  /** The server's PayPal mode: the sandbox (test money) is labelled on the page. */
  paymentEnvironment: 'sandbox' | 'live' | null = null;
  /** The server offers no checkout (for example live PayPal that is not switched on yet): no payment buttons at all. */
  paymentUnavailable = false;
  /** Set when the server offers auto-renewal (PAYPAL_AUTO_RENEWAL_ENABLED): the buyer then chooses how to pay. */
  renewalOffer: PayPalCapabilities | null = null;
  payMode: 'once' | 'renew' = 'once';
  /** Auto-renewal is already on, so a one-time payment is refused; only another auto-renewing plan can be chosen. */
  renewOnly = false;
  private createFailureShown = false;
  private popupCancelPromise: Promise<void> | null = null;
  private paypalButtons: PayPalButtonInstance[] = [];
  private paypalSdkConfig?: PayPalSdkConfig;
  private paypalOrderCreatePromise: Promise<string> | null = null;
  private paypalCapturePromise: Promise<void> | null = null;
  constructor(
    private subscriptions: SubscriptionApiService,
    private router: Router,
    private route: ActivatedRoute,
    private credits: CreditsApiService,
    private accountState: AccountStateService,
    private paypalSdk: PayPalSdkLoaderService,
    private cdr: ChangeDetectorRef,
  ) {}

  async ngOnInit(): Promise<void> {
    this.planCode = String(
      this.route.snapshot.paramMap.get('planCode') || 'starter_monthly',
    ).toLowerCase();
    this.billingPeriod =
      this.route.snapshot.queryParamMap.get('billing') === 'annual' ? 'annual' : 'monthly';
    await this.initializeCheckout();
    await this.loadRenewalOffer();
    if (this.canShowPayment) await this.mountPayPalButtons();
  }

  private async loadRenewalOffer(): Promise<void> {
    if (!this.plan || this.plan.paymentProvider !== 'paypal' || this.destroyed) return;
    try {
      const capability = await this.credits.getPayPalCapabilities();
      const renews = capability.autoRenewalPlans?.some(item => item.planSlug === this.planCode && item.billingPeriod === this.billingPeriod);
      if (capability.autoRenewal && renews && capability.paypalCheckout && capability.clientId) this.renewalOffer = capability;
    } catch { /* the one-time payment asks again and shows its own error */ }
    if (this.renewalOffer && this.renewOnly) this.payMode = 'renew';
    this.cdr.detectChanges();
  }
  /** The price changed while this page was open: the plan summary and the one-time price follow. A started order keeps its price. */
  async refreshPrice(): Promise<void> {
    try {
      this.plan = await this.subscriptions.getCheckoutPlan(this.planCode);
      if (this.quote && !this.orderStarted) this.quote = await this.subscriptions.getBillingQuote(this.planCode, this.billingPeriod, this.promoCode.trim() || undefined);
    } catch { /* the server checks the price again at every payment */ }
    if (!this.destroyed) this.cdr.detectChanges();
  }
  get canChooseRenewal(): boolean { return !!this.renewalOffer && !this.loading && !this.pendingCheckout; }
  /** The one-time payment is on the page (it stays mounted, only hidden, while auto-renewal is chosen). */
  get showsRenewal(): boolean { return this.canChooseRenewal && this.payMode === 'renew'; }

  get canShowPayment(): boolean {
    const amount = this.quote?.finalAmount;
    return !this.loading && !this.billingConflict && !this.errorMessage && !this.pendingCheckout && !!this.quote &&
      typeof amount === 'string' && Number.isFinite(Number(amount)) && Number(amount) > 0;
  }

  hasNonZeroAmount(amount: string | undefined): boolean {
    return !!amount && Number.isFinite(Number(amount)) && Number(amount) !== 0;
  }

  private async initializeCheckout(): Promise<void> {
    if (this.initializing || this.destroyed) return;
    this.initializing = true;
    const sequence = ++this.initializationSequence;
    const checkoutAttemptId = this.paypalCheckoutAttemptId || globalThis.crypto.randomUUID();
    this.cleanupPayPal();
    this.loading = true;
    this.errorMessage = '';
    this.billingConflict = false;
    this.pendingCheckout = null;
    // A started order keeps its locked quote, so Try Again can show the buttons again.
    if (!this.orderStarted) this.quote = null;
    try {
      this.embeddedCheckout?.destroy?.();
      this.embeddedCheckout = undefined;
      this.plan ??= await this.subscriptions.getCheckoutPlan(this.planCode);
      if (billingIntervalUnit(this.plan) === 'year') this.billingPeriod = 'annual';
      if (this.plan.paymentProvider !== 'paypal') throw new Error('CHECKOUT_UNAVAILABLE');
      this.paymentProvider = 'paypal';
      this.paypalCheckoutAttemptId = checkoutAttemptId;
      const pending = await this.readPendingCheckout();
      if (pending && pending.attemptId !== checkoutAttemptId) {
        this.showPendingCheckout(pending);
        return;
      }
      // The server holds nothing for this started order (cancelled or expired): start afresh.
      if (this.orderStarted && pending === null) this.resetOrder(globalThis.crypto.randomUUID());
      // Never reopen an existing PayPal order: release it (the server refuses once capture started).
      if (this.orderStarted && pending?.status === 'approval_pending') {
        try {
          await this.subscriptions.cancelPayPalPlanOrder(checkoutAttemptId);
        } catch (error: unknown) {
          this.errorMessage = billingFailure(error).message || GENERIC_CHECKOUT_ERROR;
          return;
        }
        this.resetOrder(globalThis.crypto.randomUUID());
      }
      if (!this.orderStarted) this.quote = await this.subscriptions.getBillingQuote(this.planCode, this.billingPeriod, this.promoCode.trim() || undefined);
    } catch (err: any) {
      const code = err?.error?.code;
      if (code === 'ALREADY_SUBSCRIBED') {
        this.errorMessage = 'A subscription is already active. Use Manage Plan to update billing.';
      } else if (code === 'AUTO_RENEWAL_ACTIVE') {
        this.renewOnly = true;
        this.errorMessage = err.error.message || 'Auto-renewal is on for this account.';
      } else if (code === 'SUBSCRIPTION_REQUIRES_MANAGEMENT') {
        this.errorMessage =
          'Your PayPal subscription needs attention. Use Manage Plan to review billing.';
      } else if (['LEGACY_SUBSCRIPTION_ACTIVE', 'PRORATION_REVIEW_REQUIRED', 'SCHEDULED_PLAN_REVIEW_REQUIRED',
        'LEGACY_ENTITLEMENT_REVIEW_REQUIRED', 'MINIMUM_PAYMENT', 'BILLING_CHECKOUT_PENDING'].includes(code)) {
        this.billingConflict = code === 'SCHEDULED_PLAN_REVIEW_REQUIRED';
        this.errorMessage = this.billingConflict
          ? 'You already have paid plan coverage scheduled after your current plan. This upgrade cannot be calculated safely without changing that prepaid coverage.'
          : err.error.message || 'This plan change requires billing review.';
      } else {
        this.errorMessage = GENERIC_CHECKOUT_ERROR;
      }
    } finally {
      if (sequence === this.initializationSequence) this.loading = false;
      this.initializing = false;
    }
  }
  private async mountPayPalButtons(): Promise<void> {
    if (!this.plan || !this.paypalCheckoutAttemptId || !this.canShowPayment) return;
    try {
      const capability = await this.credits.getPayPalCapabilities();
      this.paymentEnvironment = capability.environment === 'sandbox' ? 'sandbox' : capability.environment === 'live' ? 'live' : null;
      if (!capability.paypalCheckout) { this.paymentUnavailable = true; this.cdr.detectChanges(); return; }
      if (!capability.clientId) throw new Error('PAYPAL_SDK_LOAD_FAILED');
      this.paypalSdkConfig = {
        clientId: capability.clientId,
        currency: this.quote?.currency || this.plan.currency || 'USD',
        mode: 'capture',
      };
      const sdk = await this.paypalSdk.loadButtons(this.paypalSdkConfig);
      if (this.destroyed) {
        this.cleanupPayPal();
        return;
      }
      const options = (fundingSource: unknown) => ({
        fundingSource,
        createOrder: async () => {
          if (this.paypalOrderCreatePromise) return this.paypalOrderCreatePromise;
          this.createFailureShown = false;
          this.noticeMessage = '';
          if (!this.quote || this.quoting || (!this.orderStarted && new Date(this.quote.expiresAt).getTime() <= Date.now())) {
            this.errorMessage = 'Refresh the price quote before paying.';
            this.createFailureShown = true;
            throw new Error('BILLING_QUOTE_EXPIRED');
          }
          this.orderStarted = true;
          this.paypalOrderCreatePromise = (async () => {
            try {
              const created = await this.subscriptions.createPayPalPlanOrder(
                this.planCode,
                this.paypalCheckoutAttemptId!,
                this.billingPeriod,
                this.quote!.quoteId,
              );
              if (!created.orderId) throw new Error('PAYPAL_ORDER_ID_MISSING');
              return created.orderId;
            } catch (error: unknown) {
              this.handleCreateFailure(error);
              throw error;
            }
          })().finally(() => {
            this.paypalOrderCreatePromise = null;
          });
          return this.paypalOrderCreatePromise;
        },
        onApprove: async (_data: unknown, actions?: PayPalOnApproveActions) => {
          if (this.paypalCapturePromise) return this.paypalCapturePromise;
          this.paypalCapturePromise = (async () => {
            this.paypalSubmitting = true;
            try {
              let result;
              try {
                result = await this.subscriptions.capturePayPalPlanOrder(
                  this.paypalCheckoutAttemptId!,
                );
              } catch (error: unknown) {
                if (this.captureErrorCode(error) === 'INSTRUMENT_DECLINED') {
                  await this.restartDeclinedFunding(actions);
                  return;
                }
                if (!this.shouldReconcileCaptureError(error)) {
                  this.errorMessage =
                    (error as any)?.error?.message ||
                    'PayPal could not complete this plan payment.';
                  return;
                }
                result = await this.subscriptions.getPayPalPlanPurchase(
                  this.paypalCheckoutAttemptId!,
                );
              }
              if (result.failureCode === 'INSTRUMENT_DECLINED') {
                await this.restartDeclinedFunding(actions);
                return;
              }
              for (
                let i = 0;
                !result.fulfilled &&
                !result.failureCode &&
                !['failed', 'cancelled', 'review_required', 'refunded'].includes(result.status) &&
                i < 4;
                i++
              ) {
                await new Promise((r) => setTimeout(r, 750));
                result = await this.subscriptions.getPayPalPlanPurchase(
                  this.paypalCheckoutAttemptId!,
                );
              }
              if (result.failureCode === 'INSTRUMENT_DECLINED') {
                await this.restartDeclinedFunding(actions);
                return;
              }
              if (result.failureCode === 'PAYPAL_CAPTURE_PENDING') {
                this.showPendingCheckout({ attemptId: this.paypalCheckoutAttemptId!, planSlug: this.planCode, billingPeriod: this.billingPeriod,
                  amount: this.quote!.finalAmount, currency: this.quote!.currency, status: result.status, expiresAt: null });
                this.cdr.detectChanges();
                return;
              }
              if (!result.fulfilled) {
                if (
                  ['failed', 'cancelled', 'review_required', 'refunded'].includes(result.status)
                ) {
                  this.errorMessage =
                    result.message || 'PayPal could not complete this plan payment.';
                  return;
                }
                this.errorMessage =
                  'Payment was approved, but plan confirmation is still pending. Retry to check this payment; do not pay again.';
                return;
              }
              await this.accountState.refreshSubscription();
              await this.router.navigate(['/checkout/success'], {
                queryParams: {
                  provider: 'paypal',
                  purchase: 'prepaid',
                  attempt: this.paypalCheckoutAttemptId,
                },
              });
            } catch {
              this.errorMessage =
                'Payment was approved, but plan confirmation is still pending. Retry to check this payment; do not pay again.';
            } finally {
              this.paypalSubmitting = false;
            }
          })().finally(() => {
            this.paypalCapturePromise = null;
          });
          return this.paypalCapturePromise;
        },
        onCancel: () => this.cancelAfterPopupClosed(),
        onError: () => {
          // createOrder already showed a known refusal (or the unfinished-checkout panel).
          if (this.createFailureShown) {
            this.createFailureShown = false;
          } else {
            this.errorMessage = GENERIC_CHECKOUT_ERROR;
          }
          this.cdr.detectChanges();
        },
      });
      const paypal = sdk.Buttons(options(sdk.FUNDING.PAYPAL));
      const card = sdk.Buttons(options(sdk.FUNDING.CARD));
      this.paypalButtons = [paypal, card];
      this.paypalButtonEligible = paypal.isEligible();
      this.cardButtonEligible = card.isEligible();
      if (typeof ngDevMode !== 'undefined' && ngDevMode)
        console.info('[PayPal Plan Order]', { cardFundingEligible: this.cardButtonEligible });
      this.cdr.detectChanges();
      await Promise.resolve();
      await Promise.all([
        ...(this.paypalButtonEligible ? [paypal.render('#paypal-subscription-button')] : []),
        ...(this.cardButtonEligible ? [card.render('#paypal-subscription-card-button')] : []),
      ]);
      if (!this.paypalButtonEligible && !this.cardButtonEligible)
        this.errorMessage = GENERIC_CHECKOUT_ERROR;
    } catch {
      this.errorMessage = GENERIC_CHECKOUT_ERROR;
      this.cdr.detectChanges();
    }
  }
  /** A 4xx from create means the server made no order for this attempt; a 5xx may have, so keep it. */
  private handleCreateFailure(error: unknown): void {
    if (!(error instanceof HttpErrorResponse) || error.status < 400 || error.status >= 500) return;
    const { code, message } = billingFailure(error);
    this.resetOrder(null);
    if (code === 'BILLING_CHECKOUT_PENDING') {
      this.createFailureShown = true;
      const pending: unknown = error.error?.pendingCheckout;
      if (isPendingCheckout(pending)) this.showPendingCheckout(pending);
      else this.errorMessage = message || 'Finish or cancel the existing plan checkout first.';
    } else if (code && SHOWN_CREATE_FAILURES.includes(code) && message) {
      this.createFailureShown = true;
      this.errorMessage = message;
    }
    this.cdr.detectChanges();
  }
  private resetOrder(attemptId: string | null): void {
    this.orderStarted = false;
    this.paypalCheckoutAttemptId = attemptId;
  }
  private async readPendingCheckout(): Promise<PendingPlanCheckout | null | undefined> {
    // undefined = unknown. The server lock still guards create, and its 409 shows the panel.
    try {
      const pending = await this.subscriptions.getPendingPayPalPlanOrder();
      return isPendingCheckout(pending) ? pending : null;
    } catch {
      return undefined;
    }
  }
  private showPendingCheckout(pending: PendingPlanCheckout): void {
    // canShowPayment is now false, so the buttons leave the page; initializeCheckout releases the SDK.
    this.resetOrder(null);
    this.pendingCheckout = pending;
    this.pendingCancelRefused = false;
    this.pendingCancelMessage = '';
    this.noticeMessage = '';
  }
  /** PayPal may already hold the money: the server refuses to cancel this checkout, so do not offer it. */
  isPaymentProcessing(pending: PendingPlanCheckout): boolean {
    return ['capturing', 'captured', 'review_required'].includes(pending.status);
  }
  pendingCheckoutLabel(pending: PendingPlanCheckout): string {
    const name = pending.planSlug.split(/[_-]+/).filter(Boolean)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(' ');
    return `${name} (${pending.billingPeriod})`;
  }
  async cancelPendingCheckout(): Promise<void> {
    const pending = this.pendingCheckout;
    if (!pending || this.cancellingPending || this.pendingCancelRefused) return;
    this.cancellingPending = true;
    this.pendingCancelMessage = '';
    try {
      await this.subscriptions.cancelPayPalPlanOrder(pending.attemptId);
    } catch (error: unknown) {
      // Refused (capture started, under review): keep the checkout and do not offer the same action again.
      this.pendingCancelRefused = error instanceof HttpErrorResponse && error.status >= 400 && error.status < 500;
      this.pendingCancelMessage = billingFailure(error).message ||
        'This checkout could not be cancelled. Please try again later.';
      return;
    } finally {
      this.cancellingPending = false;
      this.cdr.detectChanges();
    }
    this.pendingCheckout = null;
    this.resetOrder(null);
    await this.retry();
    if (this.canShowPayment) this.noticeMessage = 'The unfinished checkout was cancelled. You can pay now.';
    this.cdr.detectChanges();
  }
  /** Popup closed: release the server attempt so the next click starts a new one. */
  private cancelAfterPopupClosed(): Promise<void> {
    this.popupCancelPromise ??= (async () => {
      const attemptId = this.paypalCheckoutAttemptId;
      if (!attemptId || !this.orderStarted || this.paypalSubmitting) {
        this.noticeMessage = 'Payment approval was cancelled. Your plan has not changed.';
        return;
      }
      this.quoting = true;
      try {
        try {
          await this.subscriptions.cancelPayPalPlanOrder(attemptId);
        } catch (error: unknown) {
          this.errorMessage = billingFailure(error).message ||
            'This checkout could not be cancelled. Check this payment before paying again.';
          return;
        }
        this.resetOrder(globalThis.crypto.randomUUID());
        try {
          // Keep the shown quote until the fresh one arrives, so the buttons stay mounted.
          this.quote = await this.subscriptions.getBillingQuote(this.planCode, this.billingPeriod, this.promoCode.trim() || undefined);
        } catch {
          this.errorMessage = GENERIC_CHECKOUT_ERROR;
          return;
        }
        this.noticeMessage = 'Payment approval was cancelled. Your plan has not changed. You can pay again.';
      } finally {
        this.quoting = false;
        this.cdr.detectChanges();
      }
    })().finally(() => { this.popupCancelPromise = null; });
    return this.popupCancelPromise;
  }
  private captureErrorCode(error: unknown): string | null {
    if (!(error instanceof HttpErrorResponse)) return null;
    const code = error.error?.code;
    return typeof code === 'string' ? code : null;
  }
  private shouldReconcileCaptureError(error: unknown): boolean {
    return !(error instanceof HttpErrorResponse) || error.status === 0 || error.status >= 500;
  }
  private async restartDeclinedFunding(actions?: PayPalOnApproveActions): Promise<void> {
    this.errorMessage = '';
    if (!actions) {
      this.errorMessage =
        "PayPal couldn't use this payment method. Please choose another card or payment method.";
      return;
    }
    try {
      await actions.restart();
    } catch {
      this.errorMessage =
        "PayPal couldn't restart checkout. Please begin a new checkout and choose another card or payment method.";
    }
  }
  private cleanupPayPal(): void {
    for (const button of this.paypalButtons) button.close?.();
    this.paypalButtons = [];
    this.paypalButtonEligible = false;
    this.cardButtonEligible = false;
    if (this.paypalSdkConfig) this.paypalSdk.release(this.paypalSdkConfig);
    this.paypalSdkConfig = undefined;
  }
  ngOnDestroy(): void {
    this.destroyed = true;
    this.initializationSequence += 1;
    this.embeddedCheckout?.destroy?.();
    this.embeddedCheckout = undefined;
    this.cleanupPayPal();
  }
  features(): string[] {
    const f = this.plan?.features;
    if (!f) return [];
    const items: string[] = [];
    if (typeof f.maxClasses === 'number') items.push(`Up to ${f.maxClasses} Classes`);
    if (typeof f.maxStudents === 'number') items.push(`Up to ${f.maxStudents} Students`);
    if (typeof f.essayAnalysesPerMonth === 'number')
      items.push(`${f.essayAnalysesPerMonth} Assessment Credits/month`);
    if (f.aiFlashcards) items.push('AI Flashcards');
    if (f.aiWorksheets) items.push('AI Worksheets');
    if (f.adaptiveLearning) items.push('Adaptive Learning');
    if (typeof f.storageMB === 'number') {
      items.push(
        f.storageMB >= 1024 && f.storageMB % 1024 === 0
          ? `${f.storageMB / 1024} GB Storage`
          : `${f.storageMB} MB Storage`,
      );
    }
    if (f.priorityAIProcessing) items.push('Priority AI Processing');
    if (f.analyticsAccess) items.push('Analytics Access');
    if (f.dedicatedSupport) items.push('Dedicated Support');
    return items;
  }
  get summaryPrice(): string {
    return this.plan ? formatPlanPrice(this.plan, this.billingPeriod) : '—';
  }
  get summaryPeriod(): string {
    return this.plan ? formatPlanPeriod(this.plan, this.billingPeriod) : '';
  }
  get billingDescription(): string {
    if (this.showsRenewal) return `Renews automatically every ${this.billingPeriod === 'annual' ? 'year' : 'month'} until you cancel.`;
    return `Valid for ${this.billingPeriod === 'annual' ? '1 year' : '1 month'}. Renew manually before expiration.`;
  }
  async retry(): Promise<void> {
    await this.initializeCheckout();
    if (this.canShowPayment) await this.mountPayPalButtons();
  }
  async applyPromo(remove = false): Promise<void> {
    if (this.quoting || this.orderStarted || this.paypalSubmitting || this.billingConflict || !this.quote) return;
    const requestedCode = remove ? '' : this.promoCode.trim();
    if (!remove && !requestedCode) return;
    const previousQuote = this.quote;
    this.quoting = true; this.promoError = ''; this.quote = null;
    this.cleanupPayPal();
    try {
      this.quote = await this.subscriptions.getBillingQuote(this.planCode, this.billingPeriod, requestedCode || undefined);
      this.promoCode = requestedCode;
      this.paypalCheckoutAttemptId = crypto.randomUUID();
      this.errorMessage = '';
    } catch (error) {
      const failure = billingFailure(error);
      if (failure.code === 'SCHEDULED_PLAN_REVIEW_REQUIRED') {
        this.billingConflict = true;
        this.errorMessage = 'You already have paid plan coverage scheduled after your current plan. This upgrade cannot be calculated safely without changing that prepaid coverage.';
      } else {
        this.quote = previousQuote;
        this.promoError = failure.message || 'Unable to apply this promo code.';
      }
    }
    finally { this.quoting = false; this.cdr.detectChanges(); }
    if (this.quote && !this.destroyed) await this.mountPayPalButtons();
  }
  async restartOrder(): Promise<void> {
    if (this.paypalSubmitting || this.paypalOrderCreatePromise || this.quoting) return;
    this.quoting = true;
    try {
      await this.subscriptions.cancelPayPalPlanOrder(this.paypalCheckoutAttemptId!);
      this.orderStarted = false; this.paypalCheckoutAttemptId = null; this.quote = null;
    } catch (error) { this.errorMessage = billingFailure(error).message || 'Payment must be reconciled before starting another checkout.'; return; }
    finally { this.quoting = false; }
    await this.retry();
  }
}
