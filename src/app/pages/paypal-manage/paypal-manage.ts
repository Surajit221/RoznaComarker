import { A11yModule } from '@angular/cdk/a11y';
import { CommonModule } from '@angular/common';
import { Component, computed, HostListener } from '@angular/core';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { BackendPlan } from '../../api/plans-api.service';
import { SubscriptionApiService } from '../../api/subscription-api.service';
import { billingFailure } from '../../api/billing-admin-api.service';
import { trustedPayPalApprovalUrl } from '../../utils/trusted-navigation.util';
import { AccountStateService } from '../../services/account-state.service';
import { environment } from '../../../environments/environment';
import { ViewportScroller } from '@angular/common';
import { clampedUsagePercent, preciseStoragePercent } from '../../components/account-usage/account-usage.model';
import { CreditTopupUiService } from '../../services/credit-topup-ui.service';
import { CreditTopupComponent } from '../../components/credit-topup/credit-topup';
import { formatLastOmanDay, formatOmanDay } from '../../utils/oman-date.util';
import { BillingSelection, formatPlanPeriod, formatPlanPrice } from '../../utils/billing-price.util';
import { PricingCatalogStateService } from '../../services/pricing-catalog-state.service';
import { BillingPeriod, groupPricingPlans, primaryPricingFeatures, pricingSavingsPercent, PricingTier, selectedPricingPlan } from '../../utils/pricing-catalog-view.util';

@Component({
  selector: 'app-paypal-manage', standalone: true,
  imports: [CommonModule, RouterModule, A11yModule, CreditTopupComponent],
  templateUrl: './paypal-manage.html', styleUrl: './paypal-manage.css'
})
export class PayPalManageComponent {
  readonly subscription = computed(() => this.accountState.subscription());
  readonly wallet = computed(() => this.accountState.wallet());
  readonly plans = computed(() => this.catalog.plans());
  billingPeriod: BillingPeriod = 'monthly';
  loading = true;
  catalogLoading = true;
  catalogError: string | null = null;
  submitting: 'cancel' | 'change' | 'renewal' | null = null;
  dialog: 'cancel' | 'change' | 'renewal' | null = null;
  target: BackendPlan | null = null;
  changeAttemptId: string | null = null;
  message: string | null = null;
  error: string | null = null;
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private pollCount = 0;
  private reconcileTimer: ReturnType<typeof setTimeout> | null = null;
  private reconcileAttempt = 0;
  private readonly RECONCILE_DELAYS = [0, 1000, 2000, 3000, 5000];

  copied = false;
  constructor(private subscriptionApi: SubscriptionApiService,
    private route: ActivatedRoute, private router: Router, private accountState: AccountStateService,
    private viewport: ViewportScroller,private creditTopupUi:CreditTopupUiService,private catalog:PricingCatalogStateService) {}

  async ngOnInit(): Promise<void> {
    const result = this.route.snapshot.data['paypalChangeResult'];
    if (result === 'cancel') {
      this.message = 'Plan change cancelled. Your existing subscription remains unchanged.';
      const attempt = this.route.snapshot.queryParamMap.get('attempt');
      if (attempt) { try { await this.subscriptionApi.markPayPalPlanChangeCancelled(attempt); await this.accountState.refreshSubscription(); } catch { /* plan remains unchanged */ } }
    }
    if (result === 'success') this.message = 'Payment approval received. Confirming your new plan…';
    await this.load();
    const pendingReferral = sessionStorage.getItem('pending_referral_code');
    if (pendingReferral) {
      try { await this.subscriptionApi.claimReferral(pendingReferral); sessionStorage.removeItem('pending_referral_code'); await this.accountState.refreshSubscription(); }
      catch { /* a malformed or unavailable referral never blocks account access */ }
    }
    if (result === 'success' || this.subscription()?.billing?.pendingPlanChange || this.subscription()?.billing?.pendingCancellation) this.schedulePoll();
  }

  ngOnDestroy(): void {
    if (this.pollTimer) clearTimeout(this.pollTimer);
    if (this.reconcileTimer) clearTimeout(this.reconcileTimer);
  }

  get billing() { return this.subscription()?.billing; }
  get currentPlan() { return this.subscription()?.plan; }
  get entitlement() { return this.subscription()?.entitlement; }
  get nextEntitlement() { return this.subscription()?.nextEntitlement; }
  get renewal() { return this.subscription()?.renewal || null; }
  /** The price of a running auto-renewal of the plan shown. It can differ from today's price. */
  get ownPrice(): string | null {
    const { renewal, currentPlan } = this;
    if (!renewal || !currentPlan || renewal.planSlug !== currentPlan.slug || renewal.billingPeriod !== this.entitlement?.billingPeriod) return null;
    return formatPlanPrice({ ...currentPlan, currency: renewal.currency, price: Number(renewal.amount), annualPrice: Number(renewal.amount) }, renewal.billingPeriod);
  }
  get renewalText(): string {
    const renewal = this.renewal;
    if (!renewal) return this.entitlement ? 'Manual renewal' : this.billing?.subscriptionId ? 'Automatic subscription' : 'Not applicable';
    if (renewal.paymentProblem) return 'Automatic: payment failed';
    return `Automatic: ${renewal.currency} ${renewal.amount}${renewal.nextChargeAt ? ` on ${formatOmanDay(renewal.nextChargeAt)}` : ''}`;
  }
  planName(slug: string): string { const plan = this.plans().find(item => item.slug === slug); return plan?.display?.title || plan?.name || slug; }
  /** This plan and period already renew by themselves, so there is nothing to buy (unless the last payment failed). */
  private isRenewing(plan: BackendPlan): boolean {
    return !!this.renewal && !this.renewal.paymentProblem && plan.slug === this.renewal.planSlug && this.billingPeriod === this.renewal.billingPeriod;
  }
  planActionLabel(plan: BackendPlan, tier: PricingTier): string {
    if (this.isRenewing(plan)) return 'Renews automatically';
    if (this.isCurrentPlan(plan)) return this.renewal?.paymentProblem ? 'Subscribe again' : this.entitlement ? 'Renew plan' : 'Current plan';
    return (tier.key === 'institution' ? plan.display.cta : '') || `Choose ${tier.title}`;
  }
  get daysRemaining(): number | null { const end=this.entitlement?.endsAt;if(!end)return null;
    return Math.max(0,Math.ceil((new Date(end).getTime()-Date.now())/86400000)); }
  get usage() { return this.subscription()?.usage; }
  get referralLink(): string { const code = this.subscription()?.referrals?.code; return code ? `${environment.FRONTEND_URL}/register?ref=${encodeURIComponent(code)}` : ''; }
  get creditPercent(): number | null { const wallet = this.wallet(); return wallet ? clampedUsagePercent(wallet.monthlyCreditsUsed, wallet.monthlyCredits) : null; }
  /** Free credits are given once; paid plan credits renew monthly. An older backend without the flag means renewing credits. */
  get creditsRenew(): boolean { return this.wallet()?.creditsRenew !== false; }
  get creditUsageMessage(): string | null {
    const wallet = this.wallet();
    const allowance = Number(wallet?.monthlyCredits);
    const used = Math.max(0, Number(wallet?.monthlyCreditsUsed) || 0);
    if (!wallet || !Number.isFinite(allowance) || allowance <= 0 || used * 100 < allowance * 80) return null;
    const remaining = Math.max(0, allowance - used);
    const additional = Math.max(0, Number(wallet.purchasedCredits) || 0) + Math.max(0, Number(wallet.bonusCredits) || 0);
    if (!this.creditsRenew) {
      if (remaining > 0) return `You've used ${used} of your ${allowance} Free assessment credits. ${remaining} remain. Free credits are given once.`;
      return additional > 0 ? `You've used all ${allowance} Free credits. Future assessments will use your additional credits.`
        : "You've used all your Free assessment credits. Choose a plan to keep assessing.";
    }
    if (remaining > 0) return `You've used ${used} of ${allowance} monthly assessment credits. ${remaining} monthly credits remain.`;
    return additional > 0
      ? `You've used all ${allowance} monthly plan credits. Future assessments will use your additional credits.`
      : "You've used all available assessment credits for this cycle.";
  }
  get storagePercent(): number | null { return preciseStoragePercent(this.subscription()?.storage?.usedBytes,this.subscription()?.storage?.limitBytes,this.usage?.storageMB,this.currentPlan?.features?.storageMB??this.currentPlan?.limits?.storageMB); }
  get storagePercentLabel():string{return this.storagePercent===null?'':`${this.storagePercent}% used`}
  get storageUsedLabel(): string { const bytes=Number(this.subscription()?.storage?.usedBytes);const mb=Number(this.usage?.storageMB||0);if(Number.isFinite(bytes)&&bytes>0&&bytes<1024*1024)return`${Math.max(1,Math.round(bytes/1024))} KB`;return`${Number(mb.toFixed(2))} MB`; }
  getTargetPlanDisplayName(): string {
    const targetCode = this.billing?.pendingTargetPlanCode;
    if (!targetCode) return targetCode || '';
    const targetPlan = this.plans().find(p => p.slug === targetCode);
    return targetPlan?.display?.title || targetPlan?.name || targetCode;
  }
  usagePercent(used: number | undefined, limit: number | null | undefined): number | null { return clampedUsagePercent(used, limit); }
  get tiers(): PricingTier[] { return groupPricingPlans(this.plans()); }
  get hasAnnualBilling(): boolean { return this.tiers.some(tier => tier.annual); }
  get maxSavingsPercent(): number | null {
    const values = this.tiers.map(pricingSavingsPercent).filter((value): value is number => value !== null);
    return values.length ? Math.max(...values) : null;
  }
  selectedPlan(tier: PricingTier): BackendPlan { return selectedPricingPlan(tier, this.billingPeriod); }
  savingsPercentForTier(tier: PricingTier): number | null { return pricingSavingsPercent(tier); }
  featuresFor(plan: BackendPlan) { return primaryPricingFeatures(plan); }
  setBillingPeriod(period: BillingPeriod): void { this.billingPeriod = period; }
  isCurrentPlan(plan: BackendPlan): boolean { return (plan.slug === this.billing?.planCode || plan.slug === this.currentPlan?.slug) && this.billingPeriod === (this.billing?.billingPeriod || 'monthly'); }
  isPlanActionDisabled(plan: BackendPlan): boolean {
    return this.isRenewing(plan) || (this.isCurrentPlan(plan) && !!this.billing?.subscriptionId) || ['custom', 'institution'].includes(plan.slug) ||
      !!this.billing?.pendingPlanChange || !!this.billing?.pendingCancellation || !!this.submitting;
  }
  formatPrice(plan: BackendPlan | null | undefined, selection?: BillingSelection): string {
    return plan ? formatPlanPrice(plan, selection) : '—';
  }
  formatPeriod(plan: BackendPlan | null | undefined, selection?: BillingSelection): string {
    return plan ? formatPlanPeriod(plan, selection) : '';
  }
  readonly formatOmanDay = formatOmanDay;
  readonly formatLastOmanDay = formatLastOmanDay;
  /** When the plan credits reset. A term that ends with this period and has no renewal gets no new credits, so that is what it says. */
  get creditRenewalText(): string {
    const reset = this.wallet()?.resetDate; const endsAt = this.entitlement?.endsAt;
    if (this.renewal?.graceEndsAt) return 'You can use the plan credits you have left. New credits come when your payment goes through.';
    if (!reset) return 'Plan credits follow the dates of your plan (Oman time). Unused plan credits do not carry over.';
    if (endsAt && !this.nextEntitlement && !this.renewal && new Date(endsAt) <= new Date(reset)) {
      return `Your plan credits can be used until the end of ${formatLastOmanDay(endsAt)} (Oman time). Renew your plan to get new credits.`;
    }
    return `Your plan credits reset on ${formatOmanDay(reset)} (Oman time). Unused plan credits do not carry over.`;
  }
  formatDate(value: string | null | undefined): string {
    if (!value) return 'Not available';
    return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(value));
  }
  async load(): Promise<void> {
    this.loading = true; this.catalogLoading = true; this.error = null; this.catalogError = null;
    const accountRequest = this.accountState.refreshSubscriptionIfStale()
      .then(() => this.accountState.refreshCreditsIfStale())
      .catch(() => { this.error = "We couldn't load your account. Please try again."; })
      .finally(() => { this.loading = false; });
    const catalogRequest = this.catalog.refresh()
      .catch(() => { this.catalogError = "We couldn't load available plans. Please try again."; })
      .finally(() => { this.catalogLoading = false; });
    await Promise.allSettled([accountRequest, catalogRequest]);
  }
  choosePlan(plan: BackendPlan): void {
    if (this.isPlanActionDisabled(plan)) return;
    if (this.billing?.provider !== 'paypal' || !this.billing?.canChangePlan) {
      void this.router.navigate(['/checkout', plan.slug], { queryParams: { billing: this.billingPeriod } }); return;
    }
    if (this.target?.slug !== plan.slug || !this.changeAttemptId) this.changeAttemptId = crypto.randomUUID();
    this.target = plan; this.dialog = 'change';
  }
  openCancel(): void { this.dialog = 'cancel'; }
  async confirmRenewalOff(): Promise<void> {
    if (this.submitting) return;
    this.submitting = 'renewal'; this.error = null;
    try {
      const result = await this.subscriptionApi.cancelAutoRenewal();
      this.message = `Auto-renewal is off. ${result.planEndsAt ? `Your plan stays on until the end of ${formatLastOmanDay(result.planEndsAt)}.` : 'Your account is on the Free plan.'}${
        result.pending ? ' We are still waiting for PayPal to confirm.' : ''}`;
      await this.accountState.refreshSubscription();
      await this.accountState.refreshCredits();
    } catch (error: unknown) { this.error = billingFailure(error).message || "We couldn't turn off auto-renewal. Please try again."; }
    finally { this.dialog = null; this.submitting = null; }
  }
  closeDialog(): void {
    if (!this.submitting) { this.dialog = null; this.target = null; this.changeAttemptId = null; }
  }
  async confirmCancel(): Promise<void> {
    if (this.submitting) return;
    this.submitting = 'cancel'; this.error = null;
    try {
      const result = await this.subscriptionApi.cancelPayPalSubscription();
      this.dialog = null;
      if (result.alreadyTerminal) {
        this.message = 'Your subscription is already cancelled.';
        await this.accountState.refreshSubscription();
        return;
      }
      this.message = 'Cancellation requested. Waiting for confirmation.';
      this.reconcileAttempt = 0;
      this.scheduleReconcile();
    } catch (error: any) { this.error = error?.error?.message || "We couldn't request cancellation. Please try again."; }
    finally { this.submitting = null; }
  }
  async confirmChange(): Promise<void> {
    if (!this.target || !this.changeAttemptId || this.submitting) return;
    this.dialog = null;
    this.router.navigate(['/checkout/change-plan'], {
      queryParams: { target: this.target.slug, attempt: this.changeAttemptId, billing: this.billingPeriod }
    });
  }
  private schedulePoll(): void {
    if (this.pollTimer || this.pollCount >= 20) return;
    this.pollTimer = setTimeout(async () => {
      this.pollTimer = null; this.pollCount += 1;
      try {
        await this.subscriptionApi.reconcilePayPalManagement();
        const next = await this.accountState.refreshSubscription();
        if (!next) { this.schedulePoll(); return; }
        if (!next.billing?.pendingPlanChange && !next.billing?.pendingCancellation) {
          await this.accountState.refreshCredits();
          this.message = next.billing?.status === 'CANCELLED' ? 'Your subscription is cancelled.' : 'Your plan is now confirmed.';
          return;
        }
      } catch { /* keep the last authoritative view while retrying */ }
      this.schedulePoll();
    }, 3000);
  }
  private async scheduleReconcile(): Promise<void> {
    if (this.reconcileAttempt >= this.RECONCILE_DELAYS.length) {
      this.message = 'Cancellation requested. Confirmation is still pending. You can safely leave this page.';
      await this.accountState.refreshSubscription();
      return;
    }
    const delay = this.RECONCILE_DELAYS[this.reconcileAttempt];
    this.reconcileTimer = setTimeout(async () => {
      this.reconcileTimer = null;
      this.reconcileAttempt += 1;
      try {
        const result = await this.subscriptionApi.reconcilePayPalManagement();
        if (result.cancelledOrTerminal) {
          await this.accountState.refreshSubscription();
          this.message = 'Your subscription is cancelled.';
          return;
        }
        if (!result.pendingCancellation) {
          await this.accountState.refreshSubscription();
          this.message = 'Your subscription status has been updated.';
          return;
        }
        this.scheduleReconcile();
      } catch {
        await this.accountState.refreshSubscription();
        this.scheduleReconcile();
      }
    }, delay);
  }
  scrollToPlans(): void { this.viewport.scrollToAnchor('available-plans'); }
  openCreditTopup(): void { this.creditTopupUi.open(); }
  async copyReferralLink(): Promise<void> {
    if (!this.referralLink) return;
    await navigator.clipboard.writeText(this.referralLink); this.copied = true;
    setTimeout(() => this.copied = false, 2000);
  }
  @HostListener('window:focus') async refreshOnFocus(): Promise<void> {
    await this.accountState.refreshIfStale();
  }
  @HostListener('document:keydown.escape') onEscape(): void { this.closeDialog(); }
  async cancelPendingPlanChange(): Promise<void> {
    if (this.submitting) return;
    const attemptId = this.billing?.pendingChangeAttemptId;
    if (!attemptId) {
      this.error = 'No pending plan change attempt found.';
      return;
    }
    this.submitting = 'change'; this.error = null;
    try {
      await this.subscriptionApi.markPayPalPlanChangeCancelled(attemptId);
      await this.accountState.refreshSubscription();
      this.message = 'Pending plan change cancelled. Your current subscription is unchanged.';
    } catch (error: any) {
      this.error = error?.error?.message || "We couldn't cancel the pending plan change. Please try again.";
    } finally {
      this.submitting = null;
    }
  }
  async resumePendingPlanChange(): Promise<void> {
    if (this.submitting) return;
    const approvalUrl = this.billing?.pendingChangeApprovalUrl;
    const attemptId = this.billing?.pendingChangeAttemptId;
    if (!attemptId) {
      this.error = 'No pending plan change attempt found.';
      return;
    }
    if (approvalUrl) {
      const url = trustedPayPalApprovalUrl(approvalUrl);
      if (!url) {
        this.error = 'The checkout approval link could not be verified.';
        return;
      }
      this.message = 'Redirecting to secure checkout…';
      if (typeof window !== 'undefined' && window.location && window.location.assign) {
        window.location.assign(url);
      }
      return;
    }
    const targetCode = this.billing?.pendingTargetPlanCode;
    if (!targetCode) {
      this.error = 'Target plan not found for pending change.';
      return;
    }
    this.submitting = 'change'; this.error = null;
    try {
      const result = await this.subscriptionApi.changePayPalPlan(targetCode, attemptId, this.billing?.pendingBillingPeriod || 'monthly');
      if (result.requiresApproval) {
        const url = trustedPayPalApprovalUrl(result.approvalUrl);
        if (!url) throw new Error('Untrusted approval URL');
        this.message = 'Redirecting to secure checkout…';
        if (typeof window !== 'undefined' && window.location && window.location.assign) {
          window.location.assign(url);
        }
        return;
      }
      this.message = 'Plan change pending. Waiting for confirmation.';
      this.schedulePoll();
    } catch (error: any) {
      this.error = error?.error?.message || "We couldn't resume the plan change. Please try again.";
    } finally {
      this.submitting = null;
    }
  }
}
