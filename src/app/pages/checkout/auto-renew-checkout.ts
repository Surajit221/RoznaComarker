import { ChangeDetectorRef, Component, EventEmitter, Input, OnDestroy, OnInit, Output, inject } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { Router, RouterModule } from '@angular/router';
import { AutoRenewalPreview, SubscriptionApiService } from '../../api/subscription-api.service';
import { billingFailure } from '../../api/billing-admin-api.service';
import { PayPalButtonInstance, PayPalSdkConfig, PayPalSdkLoaderService } from '../../services/paypal-sdk-loader.service';
import { formatOmanDay } from '../../utils/oman-date.util';

const UNAVAILABLE = 'Auto-renewal is temporarily unavailable. Please try again.';

/** The auto-renewal choice at checkout: what is charged and when, the buyer's agreement, then the PayPal subscription buttons. */
@Component({
  selector: 'app-auto-renew-checkout',
  standalone: true,
  imports: [FormsModule, RouterModule],
  templateUrl: './auto-renew-checkout.html',
  styleUrl: './checkout.css',
})
export class AutoRenewCheckoutComponent implements OnInit, OnDestroy {
  @Input({ required: true }) planCode!: string;
  @Input({ required: true }) billingPeriod!: 'monthly' | 'annual';
  @Input({ required: true }) clientId!: string;
  @Input() testMode = false;
  /** The page also offers the one-time payment. */
  @Input() canPayOnce = true;
  /** The server has another price than this page. */
  @Output() priceChanged = new EventEmitter<void>();

  private readonly api = inject(SubscriptionApiService);
  private readonly sdk = inject(PayPalSdkLoaderService);
  private readonly router = inject(Router);
  private readonly cdr = inject(ChangeDetectorRef);

  preview: AutoRenewalPreview | null = null;
  loading = true;
  agreed = false;
  error = '';
  notice = '';
  paypalEligible = false;
  cardEligible = false;
  readonly formatDay = formatOmanDay;

  private attemptId: string | null = null;
  private createFailed = false;
  private mounted = false;
  private destroyed = false;
  private buttons: PayPalButtonInstance[] = [];
  private sdkConfig?: PayPalSdkConfig;

  get price(): string { return `${this.preview?.currency} ${this.preview?.amount}`; }
  /** PayPal itself decides, differently each time, whether a card buyer must create an account. */
  get accountHint(): string { return `If PayPal asks you to create an account and you don't want one, close the window and try again${this.canPayOnce ? ', or choose Pay once' : ''}.`; }
  get every(): string { return this.billingPeriod === 'annual' ? 'every year' : 'every month'; }

  ngOnInit(): Promise<void> { return this.load(); }

  async load(): Promise<void> {
    this.loading = true; this.error = ''; this.agreed = false; this.release();
    try {
      this.preview = await this.api.previewAutoRenewal(this.planCode, this.billingPeriod);
    } catch (error: unknown) {
      this.preview = null; this.error = this.messageOf(error);
    } finally { this.loading = false; this.cdr.detectChanges(); }
  }

  /** The buttons are loaded once the buyer has agreed, and hidden again if the box is cleared. */
  async agree(value: boolean): Promise<void> {
    this.agreed = value; this.notice = '';
    if (!value || this.mounted || !this.preview) return;
    this.mounted = true;
    try {
      this.sdkConfig = { clientId: this.clientId, currency: this.preview.currency, mode: 'subscription' };
      const sdk = await this.sdk.loadButtons(this.sdkConfig);
      if (this.destroyed) { this.release(); return; }
      const paypal = sdk.Buttons(this.options(sdk.FUNDING.PAYPAL)); const card = sdk.Buttons(this.options(sdk.FUNDING.CARD));
      this.buttons = [paypal, card];
      this.paypalEligible = paypal.isEligible(); this.cardEligible = card.isEligible();
      if (!this.paypalEligible && !this.cardEligible) throw new Error('NO_FUNDING');
      this.cdr.detectChanges();
      await Promise.all([
        ...(this.paypalEligible ? [paypal.render('#auto-renew-paypal-button')] : []),
        ...(this.cardEligible ? [card.render('#auto-renew-card-button')] : []),
      ]);
    } catch { if (!this.destroyed) { this.release(); this.agreed = false; this.error = UNAVAILABLE; this.cdr.detectChanges(); } }
  }

  private options(fundingSource: unknown): Record<string, unknown> {
    return {
      fundingSource,
      createSubscription: async () => {
        this.error = ''; this.notice = ''; this.createFailed = false;
        this.attemptId ??= globalThis.crypto.randomUUID();
        try {
          const { amount, currency } = this.preview!;
          const created = await this.api.createAutoRenewal(this.planCode, this.billingPeriod, this.attemptId, { amount, currency });
          return created.subscriptionId;
        } catch (error: unknown) {
          // A refusal made nothing, so the next try is a new checkout. After a lost answer the same attempt finds what was made.
          if (error instanceof HttpErrorResponse && error.status >= 400 && error.status < 500) this.attemptId = null;
          this.createFailed = true; this.error = this.messageOf(error);
          if (billingFailure(error).code === 'AUTO_RENEWAL_PRICE_CHANGED') await this.showNewPrice();
          this.cdr.detectChanges();
          throw error;
        }
      },
      onApprove: () => this.router.navigate(['/checkout/success'], { queryParams: { provider: 'paypal', renewal: this.attemptId } }),
      onCancel: () => { this.notice = `You closed PayPal. Nothing was charged and your plan has not changed. ${this.accountHint}`; this.cdr.detectChanges(); },
      onError: () => { if (!this.createFailed) this.error = UNAVAILABLE; this.cdr.detectChanges(); },
    };
  }

  /** The buyer must agree again, to the new price. The buttons stay loaded, hidden until then. */
  private async showNewPrice(): Promise<void> {
    this.agreed = false; this.cdr.detectChanges(); this.priceChanged.emit();
    try { this.preview = await this.api.previewAutoRenewal(this.planCode, this.billingPeriod); }
    catch { this.preview = null; }
  }
  private messageOf(error: unknown): string {
    return (error instanceof HttpErrorResponse && error.status < 500 && billingFailure(error).message) || UNAVAILABLE;
  }
  private release(): void {
    for (const button of this.buttons) button.close?.();
    this.buttons = []; this.mounted = false; this.paypalEligible = false; this.cardEligible = false;
    if (this.sdkConfig) this.sdk.release(this.sdkConfig);
    this.sdkConfig = undefined;
  }
  ngOnDestroy(): void { this.destroyed = true; this.release(); }
}
