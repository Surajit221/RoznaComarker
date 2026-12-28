/* eslint-disable @typescript-eslint/no-explicit-any -- loose test doubles */
// Auto-renewal in the pages: nothing of it shows unless the server offers it; the buyer sees price and dates and agrees before any button;
// the return page never claims a payment that is not confirmed; the plan page shows the next charge, a failed payment and the way to stop.
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { SubscriptionApiService } from '../../api/subscription-api.service';
import { CreditsApiService } from '../../api/credits-api.service';
import { AccountStateService } from '../../services/account-state.service';
import { PayPalSdkLoaderService } from '../../services/paypal-sdk-loader.service';
import { PricingCatalogStateService } from '../../services/pricing-catalog-state.service';
import { routedComponentProviders } from '../../../testing/standalone-test-providers';
import { CheckoutComponent } from './checkout';
import { CheckoutSuccessComponent } from './checkout-success';
import { PayPalManageComponent } from '../paypal-manage/paypal-manage';

const plan: any = { name: 'Essential', slug: 'essential', price: 9.99, annualPrice: 99, currency: 'USD', billingInterval: 'month', paymentProvider: 'paypal',
  features: { essayAnalysesPerMonth: 100 }, display: { title: 'Essential', description: '', priceLabel: '$9.99', cta: 'Choose' } };
const pro: any = { ...plan, name: 'Pro', slug: 'pro', price: 19.99, display: { ...plan.display, title: 'Pro' } };
const quote: any = { quoteId: 'q', expiresAt: new Date(Date.now() + 600000).toISOString(), baseAmount: '9.99', prorationCredit: '0.00', subtotalBeforeDiscount: '9.99',
  discountAmount: '0.00', finalAmount: '9.99', currency: 'USD', transition: 'purchase', promo: null };
const terms: any = { planSlug: 'essential', billingPeriod: 'monthly', amount: '9.99', currency: 'USD', firstChargeAt: null, planStartsAt: null, nextChargeAt: '2028-01-28T19:59:59.999Z', replaces: null };
const ROUTE = { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ planCode: 'essential' }), queryParamMap: convertToParamMap({}), data: {} } } };
const refused = (code: string, message: string, status = 409) => new HttpErrorResponse({ status, error: { code, message } });

describe('Auto-renewal checkout', () => {
  let api: any; let capabilities: any; let sdkCalls: any[]; let options: any[]; let fixture: ComponentFixture<CheckoutComponent>; let navigate: jasmine.Spy;
  const el = () => fixture.nativeElement as HTMLElement;
  const settle = async () => { for (let i = 0; i < 4; i++) { fixture.detectChanges(); await fixture.whenStable(); } fixture.detectChanges(); };
  async function open() {
    await TestBed.configureTestingModule({ imports: [CheckoutComponent], providers: [...routedComponentProviders(), ROUTE,
      { provide: SubscriptionApiService, useValue: api }, { provide: CreditsApiService, useValue: { getPayPalCapabilities: () => Promise.resolve(capabilities) } },
      { provide: AccountStateService, useValue: { refreshSubscription: () => Promise.resolve({}) } },
      { provide: PayPalSdkLoaderService, useValue: { loadButtons: (config: any) => { sdkCalls.push(config); return Promise.resolve({ FUNDING: { PAYPAL: 'paypal', CARD: 'card' },
        Buttons: (value: any) => { options.push(value); return { isEligible: () => true, render: (id: string) => { expect(el().querySelector(id)).withContext(id).not.toBeNull(); return Promise.resolve(); }, close: () => undefined }; } }); }, release: () => undefined } }] }).compileComponents();
    navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    fixture = TestBed.createComponent(CheckoutComponent); await settle();
  }
  const choose = async (value: string) => { el().querySelector<HTMLInputElement>(`input[name="pay-mode"][value="${value}"]`)!.click(); await settle(); };
  const agree = async () => { el().querySelector<HTMLInputElement>('input[name="auto-renew-consent"]')!.click(); await settle(); };
  const subscriptionOptions = () => options.filter(item => item.createSubscription);

  beforeEach(() => {
    sdkCalls = []; options = [];
    capabilities = { paypalCheckout: true, clientId: 'client', environment: 'sandbox', autoRenewal: true, autoRenewalPlans: [{ planSlug: 'essential', billingPeriod: 'monthly' }] };
    api = { getCheckoutPlan: () => Promise.resolve(plan), getBillingQuote: jasmine.createSpy().and.resolveTo(quote), getPendingPayPalPlanOrder: () => Promise.resolve(null),
      previewAutoRenewal: jasmine.createSpy().and.resolveTo(terms), createAutoRenewal: jasmine.createSpy().and.resolveTo({ subscriptionId: 'I-1' }) };
  });

  for (const off of [false, undefined]) {
    it(`shows only the one-time payment when the server does not offer auto-renewal (${off})`, async () => {
      capabilities = { ...capabilities, autoRenewal: off }; await open();
      expect(el().querySelector('.pay-mode')).toBeNull(); expect(el().textContent).not.toContain('automatically');
      expect(el().querySelector('#paypal-subscription-button')).not.toBeNull(); expect(sdkCalls.map(call => call.mode)).toEqual(['capture']);
      expect(api.previewAutoRenewal).not.toHaveBeenCalled();
    });
  }

  it('shows only the one-time payment when this plan and period cannot renew at the current price', async () => {
    capabilities.autoRenewalPlans = [{ planSlug: 'essential', billingPeriod: 'annual' }, { planSlug: 'pro', billingPeriod: 'monthly' }]; await open();
    expect(el().querySelector('.pay-mode')).toBeNull(); expect(el().querySelector('#paypal-subscription-button')).not.toBeNull();
  });

  it('a price that changed meanwhile: shows the new one, clears the agreement, and the next try sends the new price', async () => {
    await open(); await choose('renew'); await agree(); const [button] = subscriptionOptions();
    api.createAutoRenewal.and.rejectWith(refused('AUTO_RENEWAL_PRICE_CHANGED', 'The price has changed to USD 12.99. Please check it and agree again.')); api.previewAutoRenewal.and.resolveTo({ ...terms, amount: '12.99' });
    api.getCheckoutPlan = () => Promise.resolve({ ...plan, price: 12.99 }); api.getBillingQuote.and.resolveTo({ ...quote, finalAmount: '12.99', baseAmount: '12.99', subtotalBeforeDiscount: '12.99' });
    await button.createSubscription().catch(() => undefined); button.onError(new Error('x')); await settle();
    const page = el().querySelector('app-auto-renew-checkout')!; expect(page.querySelector('[role="alert"]')!.textContent).toContain('The price has changed to USD 12.99. Please check it and agree again.');
    expect(page.textContent).toContain('USD 12.99 every month'); expect(el().textContent).not.toContain('9.99');
    expect(page.querySelector<HTMLInputElement>('input[name="auto-renew-consent"]')!.checked).toBeFalse(); expect(el().querySelector('#auto-renew-card-button')!.closest('[hidden]')).not.toBeNull();
    api.createAutoRenewal.and.resolveTo({ subscriptionId: 'I-2' }); await agree(); expect(el().querySelector('#auto-renew-card-button')!.closest('[hidden]')).toBeNull(); expect(await button.createSubscription()).toBe('I-2');
    const calls = api.createAutoRenewal.calls.allArgs(); expect(calls.map((args: any[]) => args[3].amount)).toEqual(['9.99', '12.99']); expect(calls[1][2]).not.toBe(calls[0][2]);
  });

  it('offers both, with one-time payment chosen first', async () => {
    await open(); const radios = Array.from(el().querySelectorAll<HTMLInputElement>('input[name="pay-mode"]'));
    expect(radios.map(radio => [radio.value, radio.checked])).toEqual([['once', true], ['renew', false]]);
    expect(el().querySelector('fieldset.pay-mode legend')?.textContent).toContain('How do you want to pay?'); expect(el().querySelector('app-auto-renew-checkout')).toBeNull();
  });

  it('shows price, first and next charge, and loads the buttons only after the buyer agrees', async () => {
    await open(); await choose('renew');
    const text = el().querySelector('app-auto-renew-checkout')!.textContent!.replace(/\s+/g, ' ');
    for (const part of ['USD 9.99 every month', 'Today', 'Jan 28, 2028', 'until you cancel', 'Account & Plan']) expect(text).toContain(part);
    expect(el().querySelector<HTMLInputElement>('input[name="auto-renew-consent"]')!.checked).toBeFalse(); expect(subscriptionOptions().length).toBe(0);
    expect(el().querySelector('#paypal-subscription-button')!.closest('[hidden]')).not.toBeNull(); expect(el().textContent).not.toContain('Amount due today');
    await agree(); expect(sdkCalls.at(-1).mode).toBe('subscription'); expect(subscriptionOptions().length).toBe(2);
    expect(el().querySelector('#auto-renew-card-button')!.closest('[hidden]')).toBeNull();
    await agree(); expect(el().querySelector('#auto-renew-card-button')!.closest('[hidden]')).not.toBeNull();
    await choose('once'); expect(el().querySelector('#paypal-subscription-button')!.closest('[hidden]')).toBeNull(); expect(el().textContent).toContain('Amount due today');
  });

  it('names a later first charge and what it replaces', async () => {
    api.previewAutoRenewal.and.resolveTo({ ...terms, firstChargeAt: '2028-01-28T08:00:00Z', planStartsAt: '2028-01-28T20:00:00Z', nextChargeAt: '2028-02-28T19:59:59.999Z', replaces: { planSlug: 'pro', billingPeriod: 'monthly' } });
    await open(); await choose('renew'); const text = el().querySelector('app-auto-renew-checkout')!.textContent!.replace(/\s+/g, ' ');
    expect(text).toContain('starting on Jan 28, 2028'); expect(text).toContain('This plan starts on Jan 29, 2028'); expect(text).toContain('This replaces the auto-renewal you have now'); expect(text).not.toContain('Today');
  });

  it('two clicks use one checkout; approval goes to the confirmation page; closing PayPal changes nothing', async () => {
    await open(); await choose('renew'); await agree(); const [button] = subscriptionOptions();
    expect(await Promise.all([button.createSubscription(), button.createSubscription()])).toEqual(['I-1', 'I-1']);
    const ids = api.createAutoRenewal.calls.allArgs().map((args: any[]) => args[2]); expect(ids[0]).toBe(ids[1]); expect(api.createAutoRenewal.calls.argsFor(0).slice(0, 2)).toEqual(['essential', 'monthly']);
    button.onCancel(); await settle(); expect(el().textContent).toContain('Nothing was charged');
    await button.onApprove(); expect(navigate).toHaveBeenCalledWith(['/checkout/success'], { queryParams: { provider: 'paypal', renewal: ids[0] } });
  });

  it('shows the server\'s reason and starts a new checkout next time; a lost answer keeps the same one', async () => {
    await open(); await choose('renew'); await agree(); const [button] = subscriptionOptions(); const failOnce = async (error: unknown) => {
      api.createAutoRenewal.and.rejectWith(error); await button.createSubscription().catch(() => undefined); button.onError(new Error('x')); await settle(); };
    await failOnce(refused('BILLING_CHECKOUT_PENDING', 'Finish or cancel the existing plan checkout first.')); expect(el().querySelector('app-auto-renew-checkout [role="alert"]')!.textContent).toContain('Finish or cancel');
    await failOnce(refused('X', 'internal detail', 502)); expect(el().textContent).not.toContain('internal detail');
    await failOnce(refused('X', 'internal detail', 502)); const ids = api.createAutoRenewal.calls.allArgs().map((args: any[]) => args[2]);
    expect(ids[1]).not.toBe(ids[0]); expect(ids[2]).toBe(ids[1]);
  });

  it('tells a card buyer what to do when PayPal asks for an account, once on the page, also after closing PayPal', async () => {
    const hint = 'If PayPal asks you to create an account and you don\'t want one, close the window and try again, or choose Pay once.'; const times = () => el().textContent!.split(hint).length - 1;
    await open(); await choose('renew'); expect(times()).toBe(0); await agree(); expect(times()).toBe(1); expect(el().querySelector('[data-testid="account-hint"]')).not.toBeNull();
    subscriptionOptions()[0].onCancel(); await settle(); expect(times()).toBe(1); expect(el().querySelector('app-auto-renew-checkout [aria-live="polite"]')!.textContent).toContain(`Nothing was charged and your plan has not changed. ${hint}`);
  });
  it('does not mention Pay once when only auto-renewal can be chosen', async () => {
    api.getBillingQuote.and.rejectWith(refused('AUTO_RENEWAL_ACTIVE', 'Auto-renewal is on for this account.')); await open(); await agree();
    const text = el().querySelector('[data-testid="account-hint"]')!.textContent!; expect(text).toContain('close the window and try again.'); expect(text).not.toContain('Pay once');
  });

  it('when auto-renewal is already on, only another auto-renewing plan can be chosen', async () => {
    api.getBillingQuote.and.rejectWith(refused('AUTO_RENEWAL_ACTIVE', 'Auto-renewal is on for this account.')); await open();
    expect(el().querySelector('.pay-mode')).toBeNull(); expect(el().querySelector('app-auto-renew-checkout')).not.toBeNull(); expect(subscriptionOptions().length).toBe(0);
  });
  it('and with the switch off it says why the payment is refused', async () => {
    capabilities.autoRenewal = false; api.getBillingQuote.and.rejectWith(refused('AUTO_RENEWAL_ACTIVE', 'Auto-renewal is on for this account.')); await open();
    expect(el().querySelector('[role="alert"]')!.textContent).toContain('Auto-renewal is on for this account.');
  });
  it('a refused preview shows the reason and no agreement', async () => {
    api.previewAutoRenewal.and.rejectWith(refused('ALREADY_RENEWING', 'This plan already renews automatically.')); await open(); await choose('renew');
    expect(el().querySelector('app-auto-renew-checkout [role="alert"]')!.textContent).toContain('already renews automatically'); expect(el().querySelector('input[name="auto-renew-consent"]')).toBeNull();
  });
});

describe('Auto-renewal confirmation page', () => {
  async function open(...results: any[]) {
    const reconcile = jasmine.createSpy().and.returnValues(...results.map(result => result instanceof Error ? Promise.reject(result) : Promise.resolve(result)));
    (CheckoutSuccessComponent as any).renewalPollIntervalMs = 1;
    const refresh = jasmine.createSpy().and.resolveTo({});
    await TestBed.configureTestingModule({ imports: [CheckoutSuccessComponent], providers: [...routedComponentProviders(), ROUTE,
      { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap({ renewal: 'attempt-1' }), paramMap: convertToParamMap({}), data: {} } } },
      { provide: SubscriptionApiService, useValue: { reconcileAutoRenewal: reconcile } }, { provide: AccountStateService, useValue: { refreshSubscription: refresh, refreshCredits: refresh } }] }).compileComponents();
    const fixture = TestBed.createComponent(CheckoutSuccessComponent); fixture.detectChanges(); const first = fixture.nativeElement.textContent as string;
    for (let i = 0; i < 100 && !fixture.componentInstance.finishedWaiting; i++) await new Promise(done => setTimeout(done, 5));
    fixture.detectChanges(); return { first, text: (fixture.nativeElement.textContent as string).replace(/\s+/g, ' '), reconcile, refresh };
  }
  afterEach(() => { (CheckoutSuccessComponent as any).renewalPollIntervalMs = 2500; });

  it('waits, also over a failed request, and confirms only once the payment is confirmed', async () => {
    const page = await open({ state: 'pending' }, new Error('offline'), { state: 'active' });
    expect(page.first).toContain('Confirming your subscription'); expect(page.first).not.toContain('successful'); expect(page.reconcile).toHaveBeenCalledTimes(3);
    expect(page.text).toContain('Your payment is confirmed'); expect(page.refresh).toHaveBeenCalledTimes(2);
  });
  it('says that nothing was charged when the first charge is later', async () => { expect((await open({ state: 'scheduled', firstChargeAt: '2028-01-28T08:00:00Z' })).text).toContain('Nothing was charged today. PayPal takes the first payment on Jan 28, 2028'); });
  it('never claims success for a payment that is not confirmed, needs review or ended', async () => {
    const pending = await open(...Array.from({ length: 12 }, () => ({ state: 'pending' }))); expect(pending.text).toContain('Not confirmed yet'); expect(pending.text).toContain('do not subscribe again'); expect(pending.reconcile).toHaveBeenCalledTimes(12);
    TestBed.resetTestingModule(); expect((await open({ state: 'review' })).text).toContain('needs a check by our team');
    TestBed.resetTestingModule(); expect((await open({ state: 'ended' })).text).toContain('Auto-renewal did not start');
  });
});

describe('Auto-renewal on the Account & Plan page', () => {
  let fixture: ComponentFixture<PayPalManageComponent>; let api: any;
  const renewal = { planSlug: 'essential', billingPeriod: 'monthly', amount: '9.99', currency: 'USD', nextChargeAt: '2028-01-28T10:00:00Z', paymentProblem: false, graceEndsAt: null };
  const text = () => (fixture.nativeElement.textContent as string).replace(/\s+/g, ' ');
  const button = (label: string) => Array.from(fixture.nativeElement.querySelectorAll('button') as NodeListOf<HTMLButtonElement>).find(item => item.textContent!.trim() === label);
  async function open(value: any) {
    api = { cancelAutoRenewal: jasmine.createSpy().and.resolveTo({ pending: false, planEndsAt: '2028-01-28T20:00:00Z' }) };
    const account: any = { plan, planStartedAt: null, planExpiresAt: null, usage: {}, renewal: value, billing: { provider: 'paypal', subscriptionId: null, planCode: 'essential', billingPeriod: 'monthly' },
      entitlement: { id: '1', source: 'paypal', billingPeriod: 'monthly', startsAt: '2027-12-28T06:00:00Z', endsAt: '2028-01-28T20:00:00Z', autoRenew: !!value } };
    const refresh = jasmine.createSpy().and.resolveTo(account);
    await TestBed.configureTestingModule({ imports: [PayPalManageComponent], providers: [...routedComponentProviders(), ROUTE, { provide: SubscriptionApiService, useValue: api },
      { provide: AccountStateService, useValue: { subscription: signal(account), wallet: signal({ availableCredits: 10, resetDate: value?.graceEndsAt ? null : '2028-01-28T20:00:00Z', monthlyCredits: 100, monthlyCreditsUsed: 1 }),
        refreshSubscription: refresh, refreshCredits: refresh, refreshIfStale: refresh, refreshSubscriptionIfStale: refresh, refreshCreditsIfStale: refresh } },
      { provide: CreditsApiService, useValue: {} }, { provide: PricingCatalogStateService, useValue: { plans: signal([plan, pro]), packs: signal([]), paymentProvider: signal('paypal'), refresh: () => Promise.resolve() } }] }).compileComponents();
    fixture = TestBed.createComponent(PayPalManageComponent); for (let i = 0; i < 4; i++) { fixture.detectChanges(); await fixture.whenStable(); } fixture.detectChanges();
  }

  it('without auto-renewal nothing changes', async () => {
    await open(null); expect(text()).toContain('Manual renewal'); expect(button('Renew plan')).toBeDefined(); expect(button('Turn off auto-renewal')).toBeUndefined();
    expect(text()).toContain('Renew your plan to get new credits');
  });
  it('shows the next charge, and turns it off after a confirmation that names the last day', async () => {
    await open(renewal); expect(text()).toContain('Automatic: USD 9.99 on Jan 28, 2028'); expect(button('Renews automatically')!.disabled).toBeTrue(); expect(text()).not.toContain('Renew your plan to get new credits');
    button('Turn off auto-renewal')!.click(); fixture.detectChanges(); const dialog = fixture.nativeElement.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog.textContent).toContain('until the end of Jan 28, 2028'); expect(dialog.getAttribute('aria-labelledby')).toBe('renewal-title');
    const confirm = dialog.querySelector<HTMLButtonElement>('.danger')!; confirm.click(); confirm.click(); await fixture.whenStable(); fixture.detectChanges();
    expect(api.cancelAutoRenewal).toHaveBeenCalledTimes(1); expect(fixture.nativeElement.querySelector('[role="dialog"]')).toBeNull();
    expect(fixture.nativeElement.querySelector('.notice').textContent).toContain('Your plan stays on until the end of Jan 28, 2028');
  });
  it('shows the price the subscriber agreed to, also after the plan\'s price has changed', async () => {
    const own = () => fixture.nativeElement.querySelector('[data-testid="own-price"]') as HTMLElement | null;
    await open({ ...renewal, amount: '7.50' }); expect(own()!.textContent).toBe('You pay $7.50 every month. This is the price you agreed to.');
    expect(fixture.nativeElement.querySelector('.current-card .price')).toBeNull(); TestBed.resetTestingModule();
    await open(null); expect(own()).toBeNull(); expect(fixture.nativeElement.querySelector('.current-card .price').textContent).toContain('$9.99');
  });
  it('explains a failed payment and lets the teacher subscribe again', async () => {
    await open({ ...renewal, paymentProblem: true, graceEndsAt: '2028-02-07T20:00:00Z' });
    expect(fixture.nativeElement.querySelector('[data-testid="renewal-problem"]').textContent).toContain('until the end of Feb 7, 2028'); expect(button('Subscribe again')!.disabled).toBeFalse();
    expect(text()).toContain('New credits come when your payment goes through');
  });
  it('names the next plan after a change, and shows an error when turning off fails', async () => {
    await open({ ...renewal, planSlug: 'pro', amount: '19.99' }); expect(fixture.nativeElement.querySelector('[data-testid="renewal-change"]').textContent).toContain('Next plan: Pro');
    api.cancelAutoRenewal.and.rejectWith(refused('X', 'Try later.')); await fixture.componentInstance.confirmRenewalOff(); fixture.detectChanges(); expect(fixture.nativeElement.querySelector('.error').textContent).toContain('Try later.');
  });
});
