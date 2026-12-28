import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { SubscriptionApiService } from '../../api/subscription-api.service';
import { routedComponentProviders } from '../../../testing/standalone-test-providers';
import { CheckoutComponent } from './checkout';
import { AccountStateService } from '../../services/account-state.service';
import { CreditsApiService } from '../../api/credits-api.service';
import { PayPalSdkLoaderService } from '../../services/paypal-sdk-loader.service';

// Unfinished plan checkout: popup closed, another tab, reload, Try Again.
const GENERIC = 'Secure checkout is temporarily unavailable. Please try again.';
const PENDING_CODE = 'BILLING_CHECKOUT_PENDING';
const PENDING_MESSAGE = 'Finish or cancel the existing plan checkout first.';
const REFUSED = 'Payment confirmation requires review before cancellation.';
const future = () => new Date(Date.now() + 600000).toISOString();
const quote = (quoteId: string, finalAmount = '20.00') => ({ quoteId, expiresAt: future(), currency: 'USD', baseAmount: finalAmount,
  prorationCredit: '0.00', discountAmount: '0.00', finalAmount, transition: 'purchase', promo: null });
const pending = (overrides: Record<string, unknown> = {}) => ({ attemptId: '11111111-1111-4111-8111-111111111111', planSlug: 'pro',
  billingPeriod: 'monthly', amount: '20.00', currency: 'USD', status: 'approval_pending', expiresAt: future(), ...overrides });
const plan = { name: 'Pro', slug: 'pro', price: 20, currency: 'USD', billingInterval: 'month', paymentProvider: 'paypal',
  display: { title: 'Pro', description: '', priceLabel: '$20', cta: 'Upgrade' }, features: {} };
const httpError = (status: number, error: Record<string, unknown>) => new HttpErrorResponse({ status, error });

interface ButtonOptions {
  fundingSource: unknown;
  createOrder(): Promise<string>;
  onApprove(data: unknown): Promise<void>;
  onCancel(): Promise<void> | void;
  onError?(error: unknown): void;
}

describe('Checkout: unfinished plan checkout', () => {
  let buttons: ButtonOptions[];
  let sdk: { loadButtons: jasmine.Spy; release: jasmine.Spy };
  let api: Record<string, jasmine.Spy>;
  let fixture: ComponentFixture<CheckoutComponent>;

  const component = () => fixture.componentInstance;
  const text = () => (fixture.nativeElement as HTMLElement).textContent || '';
  const alertText = () => (fixture.nativeElement as HTMLElement).querySelector('[role="alert"]')?.textContent || '';
  const paypalButton = () => (fixture.nativeElement as HTMLElement).querySelector('#paypal-subscription-button');
  const button = (label: string) => Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button'))
    .find(item => (item.textContent || '').trim() === label) as HTMLButtonElement | undefined;
  const settle = async () => { for (let i = 0; i < 4; i++) { fixture.detectChanges(); await fixture.whenStable(); } fixture.detectChanges(); };
  const latest = () => buttons[buttons.length - 2];
  async function failCreate(error: unknown) {
    api['createPayPalPlanOrder'].and.rejectWith(error);
    const options = latest();
    await expectAsync(options.createOrder()).toBeRejected();
    await options.onError?.(error);
    await settle();
  }

  async function start(overrides: Record<string, jasmine.Spy> = {}) {
    buttons = [];
    sdk = { loadButtons: jasmine.createSpy('loadButtons').and.callFake(async () => ({ FUNDING: { PAYPAL: 'paypal', CARD: 'card' },
      Buttons: (options: ButtonOptions) => { buttons.push(options); return { isEligible: () => true, render: () => Promise.resolve(), close: () => undefined }; } })),
      release: jasmine.createSpy('release') };
    api = {
      getCheckoutPlan: jasmine.createSpy('getCheckoutPlan').and.resolveTo(plan),
      getBillingQuote: jasmine.createSpy('getBillingQuote').and.returnValues(...['q1', 'q2', 'q3', 'q4'].map(id => Promise.resolve(quote(id)))),
      getPendingPayPalPlanOrder: jasmine.createSpy('getPendingPayPalPlanOrder').and.resolveTo(null),
      createPayPalPlanOrder: jasmine.createSpy('createPayPalPlanOrder').and.resolveTo({ orderId: 'ORDER-1', status: 'approval_pending' }),
      cancelPayPalPlanOrder: jasmine.createSpy('cancelPayPalPlanOrder').and.resolveTo(undefined),
      ...overrides,
    };
    await TestBed.configureTestingModule({ imports: [CheckoutComponent], providers: [
      ...routedComponentProviders({ planCode: 'pro' }),
      { provide: SubscriptionApiService, useValue: api },
      { provide: CreditsApiService, useValue: { getPayPalCapabilities: () => Promise.resolve({ paypalCheckout: true, clientId: 'safe-client' }) } },
      { provide: AccountStateService, useValue: { refreshSubscription: jasmine.createSpy().and.resolveTo({}) } },
      { provide: PayPalSdkLoaderService, useValue: sdk },
    ] }).compileComponents();
    fixture = TestBed.createComponent(CheckoutComponent);
    await settle();
  }

  afterEach(() => TestBed.resetTestingModule());

  it('popup closed: cancels the server attempt, keeps the buttons and takes a fresh quote and attempt', async () => {
    await start();
    expect(await latest().createOrder()).toBe('ORDER-1');
    const first = component().paypalCheckoutAttemptId;
    await latest().onCancel();
    await settle();
    expect(api['cancelPayPalPlanOrder']).toHaveBeenCalledOnceWith(first);
    expect(component().orderStarted).toBeFalse();
    expect(component().paypalCheckoutAttemptId).toBeTruthy();
    expect(component().paypalCheckoutAttemptId).not.toBe(first);
    expect(api['getBillingQuote']).toHaveBeenCalledTimes(2);
    expect(paypalButton()).toBeTruthy();
    expect(alertText()).toBe('');
    expect(text()).toContain('Payment approval was cancelled. Your plan has not changed.');
    await latest().createOrder();
    const args = api['createPayPalPlanOrder'].calls.mostRecent().args;
    expect(args[1]).toBe(component().paypalCheckoutAttemptId);
    expect(args[3]).toBe('q2');
  });

  it('popup closed but the server refuses to cancel: shows its message, keeps the attempt, no retry loop', async () => {
    await start({ cancelPayPalPlanOrder: jasmine.createSpy('cancel').and.rejectWith(httpError(409, { code: 'BILLING_RECONCILIATION_REQUIRED', message: REFUSED })) });
    await latest().createOrder();
    const first = component().paypalCheckoutAttemptId;
    await latest().onCancel();
    await settle(); await settle();
    expect(api['cancelPayPalPlanOrder']).toHaveBeenCalledOnceWith(first);
    expect(component().paypalCheckoutAttemptId).toBe(first);
    expect(component().orderStarted).toBeTrue();
    expect(alertText()).toContain(REFUSED);
    expect(alertText()).not.toContain(GENERIC);
    expect(api['getBillingQuote']).toHaveBeenCalledTimes(1);
  });

  it('two tabs: the second tab\'s create gets 409 and shows the unfinished-checkout panel, then cancel and start again', async () => {
    await start();
    const open = pending();
    await failCreate(httpError(409, { success: false, code: PENDING_CODE, message: PENDING_MESSAGE, pendingCheckout: open }));
    expect(text()).toContain('You have an unfinished checkout for Pro (monthly), USD 20.00.');
    expect(text()).not.toContain(GENERIC);
    expect(paypalButton()).toBeNull();
    const cancel = button('Cancel it and start again');
    expect(cancel).toBeTruthy();
    cancel!.click();
    await settle();
    expect(api['cancelPayPalPlanOrder']).toHaveBeenCalledOnceWith(open.attemptId);
    expect(api['getBillingQuote']).toHaveBeenCalledTimes(2);
    expect(text()).not.toContain('You have an unfinished checkout');
    expect(paypalButton()).toBeTruthy();
    expect(component().paypalCheckoutAttemptId).not.toBe(open.attemptId);
    api['createPayPalPlanOrder'].and.resolveTo({ orderId: 'ORDER-2', status: 'approval_pending' });
    expect(await latest().createOrder()).toBe('ORDER-2');
    expect(api['createPayPalPlanOrder'].calls.mostRecent().args[3]).toBe('q2');
  });

  it('page load: an unfinished checkout from GET pending shows the panel instead of payment buttons', async () => {
    const open = pending({ planSlug: 'essential_annual', billingPeriod: 'annual', amount: '99.00' });
    await start({ getPendingPayPalPlanOrder: jasmine.createSpy('pending').and.returnValues(Promise.resolve(open), Promise.resolve(null)) });
    expect(text()).toContain('You have an unfinished checkout for Essential Annual (annual), USD 99.00.');
    expect(api['getBillingQuote']).not.toHaveBeenCalled();
    expect(sdk.loadButtons).not.toHaveBeenCalled();
    expect(paypalButton()).toBeNull();
    button('Cancel it and start again')!.click();
    await settle();
    expect(api['cancelPayPalPlanOrder']).toHaveBeenCalledOnceWith(open.attemptId);
    expect(api['getBillingQuote']).toHaveBeenCalledTimes(1);
    expect(paypalButton()).toBeTruthy();
  });

  it('panel: a refused cancel shows the server message, keeps the checkout and offers no retry loop', async () => {
    const open = pending({ status: 'failed' });
    await start({ getPendingPayPalPlanOrder: jasmine.createSpy('pending').and.resolveTo(open),
      cancelPayPalPlanOrder: jasmine.createSpy('cancel').and.rejectWith(httpError(409, { code: 'BILLING_RECONCILIATION_REQUIRED', message: REFUSED })) });
    button('Cancel it and start again')!.click();
    await settle();
    expect(api['cancelPayPalPlanOrder']).toHaveBeenCalledOnceWith(open.attemptId);
    expect(text()).toContain(REFUSED);
    expect(text()).toContain('You have an unfinished checkout');
    expect(button('Cancel it and start again')).toBeUndefined();
    expect(button('Try Again')).toBeUndefined();
    expect((fixture.nativeElement as HTMLElement).querySelector('a[href="/pricing"]')).toBeTruthy();
    expect(paypalButton()).toBeNull();
  });

  for (const code of ['BILLING_QUOTE_EXPIRED', 'BILLING_QUOTE_CHANGED', 'LEGACY_SUBSCRIPTION_ACTIVE']) {
    it(`onError shows the server message for ${code}, and Try Again takes a fresh quote and attempt`, async () => {
      await start();
      const message = `Server message for ${code}.`;
      const first = component().paypalCheckoutAttemptId;
      await failCreate(httpError(409, { success: false, code, message }));
      expect(alertText()).toContain(message);
      expect(alertText()).not.toContain(GENERIC);
      button('Try Again')!.click();
      await settle();
      expect(api['getBillingQuote']).toHaveBeenCalledTimes(2);
      expect(component().paypalCheckoutAttemptId).not.toBe(first);
      expect(paypalButton()).toBeTruthy();
    });
  }

  it('onError keeps the generic text for unknown codes and does not show their message', async () => {
    await start();
    await failCreate(httpError(409, { success: false, code: 'SOMETHING_NEW', message: 'Internal detail text' }));
    expect(alertText()).toContain(GENERIC);
    expect(alertText()).not.toContain('Internal detail text');
  });

  it('Try Again after a started order (server error) restores the buttons on the same attempt and quote', async () => {
    await start();
    await failCreate(httpError(502, { success: false, code: 'PAYPAL_ORDER_FAILED', message: 'PayPal is temporarily unavailable. Please try again.' }));
    const attempt = component().paypalCheckoutAttemptId;
    expect(component().orderStarted).toBeTrue();
    api['getPendingPayPalPlanOrder'].and.callFake(async () => pending({ attemptId: attempt, status: 'failed' }));
    api['createPayPalPlanOrder'].and.resolveTo({ orderId: 'ORDER-2', status: 'approval_pending' });
    button('Try Again')!.click();
    await settle();
    expect(paypalButton()).toBeTruthy();
    expect(component().canShowPayment).toBeTrue();
    expect(component().paypalCheckoutAttemptId).toBe(attempt);
    expect(api['getBillingQuote']).toHaveBeenCalledTimes(1);
    expect(sdk.loadButtons).toHaveBeenCalledTimes(2);
    expect(await latest().createOrder()).toBe('ORDER-2');
    expect(api['createPayPalPlanOrder'].calls.mostRecent().args[1]).toBe(attempt);
    expect(api['createPayPalPlanOrder'].calls.mostRecent().args[3]).toBe('q1');
  });

  it('Try Again never reopens an existing PayPal order: it cancels the approval-pending attempt and starts afresh', async () => {
    await start();
    expect(await latest().createOrder()).toBe('ORDER-1');
    const attempt = component().paypalCheckoutAttemptId;
    latest().onError?.(new Error('popup failed'));
    await settle();
    expect(alertText()).toContain(GENERIC);
    api['getPendingPayPalPlanOrder'].and.callFake(async () => pending({ attemptId: attempt, status: 'approval_pending' }));
    button('Try Again')!.click();
    await settle();
    expect(api['cancelPayPalPlanOrder']).toHaveBeenCalledOnceWith(attempt);
    expect(component().paypalCheckoutAttemptId).not.toBe(attempt);
    expect(api['getBillingQuote']).toHaveBeenCalledTimes(2);
    expect(paypalButton()).toBeTruthy();
  });

  for (const status of ['capturing', 'captured', 'review_required']) {
    it(`page load: a ${status} payment says it is being processed and offers neither cancel nor payment`, async () => {
      await start({ getPendingPayPalPlanOrder: jasmine.createSpy('pending').and.resolveTo(pending({ status })) });
      expect(alertText()).toContain('Your payment is being processed. Do not pay again.');
      expect(alertText()).toContain('Pro (monthly), USD 20.00');
      expect(text()).not.toContain('You have an unfinished checkout');
      expect(button('Cancel it and start again')).toBeUndefined();
      expect(paypalButton()).toBeNull();
      expect(sdk.loadButtons).not.toHaveBeenCalled();
      expect((fixture.nativeElement as HTMLElement).querySelector('.pending-checkout a[href="/pricing"]')).toBeTruthy();
    });
  }

  it('approved, but PayPal still processes the payment: shows that at once, without buttons or Try Again', async () => {
    const waiting = { status: 'capturing', fulfilled: false, failureCode: 'PAYPAL_CAPTURE_PENDING', message: 'PayPal is still processing your payment.' };
    await start({ capturePayPalPlanOrder: jasmine.createSpy('capture').and.resolveTo(waiting), getPayPalPlanPurchase: jasmine.createSpy('purchase') });
    await latest().createOrder();
    await latest().onApprove({});
    await settle();
    expect(alertText()).toContain('Your payment is being processed. Do not pay again.');
    expect(paypalButton()).toBeNull();
    expect(button('Try Again')).toBeUndefined();
    expect(button('Cancel it and start again')).toBeUndefined();
    expect(api['getPayPalPlanPurchase']).not.toHaveBeenCalled();
  });

  it('approved, but PayPal declined the payment: shows why, and Try Again starts a new checkout', async () => {
    const declined = { status: 'cancelled', fulfilled: false, failureCode: 'PAYPAL_CAPTURE_DECLINED', message: 'PayPal declined this payment.' };
    await start({ capturePayPalPlanOrder: jasmine.createSpy('capture').and.resolveTo(declined) });
    await latest().createOrder();
    const first = component().paypalCheckoutAttemptId;
    await latest().onApprove({});
    await settle();
    expect(alertText()).toContain('PayPal declined this payment.');
    button('Try Again')!.click();
    await settle();
    expect(paypalButton()).toBeTruthy();
    expect(component().paypalCheckoutAttemptId).not.toBe(first);
  });

  it('a monthly upgrade says that used credits are subtracted and when the full allowance comes; other checkouts do not', async () => {
    const line = 'Credits you have already used in this period are subtracted from the new plan’s credits. You get the full allowance when you renew the upgraded plan.';
    await start({ getBillingQuote: jasmine.createSpy('quote').and.resolveTo({ ...quote('up'), transition: 'upgrade' }) });
    expect(text()).toContain(line);
    component().billingPeriod = 'annual'; await settle();
    expect(text()).toContain('Your higher plan starts after verified payment'); expect(text()).not.toContain(line);
    component().billingPeriod = 'monthly';
    for (const transition of ['purchase', 'renewal', 'downgrade'] as const) {
      component().quote = { ...component().quote!, transition }; await settle();
      expect(text()).withContext(transition).not.toContain(line);
    }
  });

  it('Try Again after a started order the server no longer holds: fresh quote and attempt, never a blank card', async () => {
    await start();
    await failCreate(httpError(503, { success: false, code: 'PAYPAL_ORDER_PERSISTENCE_FAILED', message: 'Order confirmation is recovering. Retry shortly.' }));
    const attempt = component().paypalCheckoutAttemptId;
    button('Try Again')!.click();
    await settle();
    expect(paypalButton()).toBeTruthy();
    expect(component().paypalCheckoutAttemptId).not.toBe(attempt);
    expect(api['getBillingQuote']).toHaveBeenCalledTimes(2);
  });
});
