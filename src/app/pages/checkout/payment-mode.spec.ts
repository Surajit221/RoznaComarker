import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { SubscriptionApiService } from '../../api/subscription-api.service';
import { CreditsApiService, type PayPalCapabilities } from '../../api/credits-api.service';
import { AccountStateService } from '../../services/account-state.service';
import { PayPalSdkLoaderService } from '../../services/paypal-sdk-loader.service';
import { routedComponentProviders } from '../../../testing/standalone-test-providers';
import { CheckoutComponent } from './checkout';
import { ChangePlanCheckoutComponent } from './change-plan-checkout';

/** The payment mode the server reports: the sandbox is labelled, and no payment is offered while checkout is off (live not switched on). */
const MODES: Record<'sandbox' | 'live' | 'off', Partial<PayPalCapabilities>> = {
  sandbox: { provider: 'paypal', environment: 'sandbox', clientId: 'made-up-client', paypalCheckout: true },
  live: { provider: 'paypal', environment: 'live', clientId: 'made-up-client', paypalCheckout: true },
  off: { provider: 'paypal', environment: 'live', clientId: 'made-up-client', paypalCheckout: false },
};
const plan: Record<string, unknown> = { name: 'Essential Monthly', slug: 'essential_monthly', price: 24.99, currency: 'USD', billingInterval: 'month', paymentProvider: 'paypal',
  display: { title: 'Essential Monthly', description: '', priceLabel: '$24.99', cta: 'Upgrade' }, features: {} };

function sdk() {
  const loadButtons = jasmine.createSpy('loadButtons').and.resolveTo({ FUNDING: { PAYPAL: 'paypal', CARD: 'card' },
    Buttons: () => ({ isEligible: () => true, render: () => Promise.resolve(), close: () => undefined }) });
  return { loadButtons, release: () => undefined };
}

describe('Plan checkout per payment mode', () => {
  async function open(mode: keyof typeof MODES) {
    const loader = sdk();
    await TestBed.configureTestingModule({ imports: [CheckoutComponent], providers: [...routedComponentProviders(),
      { provide: CreditsApiService, useValue: { getPayPalCapabilities: () => Promise.resolve(MODES[mode]) } },
      { provide: AccountStateService, useValue: { refreshSubscription: jasmine.createSpy().and.resolveTo({}) } },
      { provide: PayPalSdkLoaderService, useValue: loader },
      { provide: SubscriptionApiService, useValue: { getCheckoutPlan: jasmine.createSpy().and.resolveTo(plan),
        getBillingQuote: jasmine.createSpy().and.resolveTo({ quoteId: 'q', expiresAt: new Date(Date.now() + 600000).toISOString(), baseAmount: '24.99',
          prorationCredit: '0.00', subtotalBeforeDiscount: '24.99', discountAmount: '0.00', finalAmount: '24.99', currency: 'USD', transition: 'upgrade' }) } },
    ] }).compileComponents();
    const fixture = TestBed.createComponent(CheckoutComponent);
    fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges();
    return { el: fixture.nativeElement as HTMLElement, loader };
  }

  it('sandbox: a clear test-mode label next to the payment buttons', async () => {
    const { el, loader } = await open('sandbox');
    expect(el.querySelector('[data-payment-test-mode]')?.textContent).toContain('Test mode');
    expect(el.querySelector('#paypal-subscription-button')).not.toBeNull();
    expect(loader.loadButtons).toHaveBeenCalled();
  });

  it('live: no test-mode label', async () => {
    const { el } = await open('live');
    expect(el.querySelector('[data-payment-test-mode]')).toBeNull();
    expect(el.querySelector('#paypal-subscription-button')).not.toBeNull();
  });

  it('checkout off: no payment button and no PayPal script, a clear message instead of "try again"', async () => {
    const { el, loader } = await open('off');
    expect(el.querySelector('.paypal-methods')).toBeNull();
    expect(loader.loadButtons).not.toHaveBeenCalled();
    expect(el.querySelector('[data-payment-unavailable]')?.textContent).toContain('Online payment is not available yet');
    expect(el.textContent).not.toContain('Try Again');
  });
});

describe('Plan change checkout per payment mode', () => {
  async function open(mode: keyof typeof MODES) {
    const loader = sdk();
    const current = { ...plan, slug: 'essential_monthly' }, target = { ...plan, name: 'Essential Annual', slug: 'essential_annual', billingInterval: 'year' };
    await TestBed.configureTestingModule({ imports: [ChangePlanCheckoutComponent], providers: [
      { provide: CreditsApiService, useValue: { getPayPalCapabilities: () => Promise.resolve(MODES[mode]) } },
      { provide: AccountStateService, useValue: { refreshSubscription: jasmine.createSpy().and.resolveTo(),
        refreshSubscriptionIfStale: jasmine.createSpy().and.resolveTo({ plan: current, subscription: { status: 'active', provider: 'paypal' }, billing: { billingPeriod: 'monthly' } }) } },
      { provide: SubscriptionApiService, useValue: { getCheckoutPlan: jasmine.createSpy().and.callFake(async (code: string) => code === 'essential_annual' ? target : current),
        getChangePlanContext: jasmine.createSpy().and.resolveTo({ changeAttemptId: 'a', currency: 'USD', providerSubscriptionId: 'I-1', targetPayPalPlanId: 'P-2' }) } },
      { provide: Router, useValue: { navigate: jasmine.createSpy(), navigateByUrl: jasmine.createSpy() } },
      { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: { get: (key: string) => key === 'target' ? 'essential_annual' : key === 'attempt' ? 'a' : null } } } },
      { provide: PayPalSdkLoaderService, useValue: loader },
    ] }).compileComponents();
    const fixture = TestBed.createComponent(ChangePlanCheckoutComponent);
    await fixture.componentInstance.ngOnInit(); fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges();
    return { el: fixture.nativeElement as HTMLElement, loader, component: fixture.componentInstance };
  }

  it('sandbox: a clear test-mode label', async () => {
    const { el, component } = await open('sandbox');
    expect(component.error).toBeFalsy();
    expect(el.querySelector('[data-payment-test-mode]')?.textContent).toContain('Test mode');
  });

  it('live: no test-mode label', async () => {
    const { el } = await open('live');
    expect(el.querySelector('[data-payment-test-mode]')).toBeNull();
  });

  it('checkout off: no payment buttons and no PayPal script, a clear message', async () => {
    const { el, loader } = await open('off');
    expect(loader.loadButtons).not.toHaveBeenCalled();
    expect(el.querySelector('.payment-method-section')).toBeNull();
    expect(el.querySelector('[data-payment-unavailable]')?.textContent).toContain('Online payment is not available yet');
    expect(el.textContent).not.toContain('Please try again');
  });
});
