import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { Router, RouterLinkActive } from '@angular/router';
import { Subject } from 'rxjs';

import { AuthService } from '../../auth/auth.service';
import { BackendNotification, NotificationApiService } from '../../api/notification-api.service';
import { SubscriptionApiService } from '../../api/subscription-api.service';
import { CreditsApiService } from '../../api/credits-api.service';
import { DeviceService } from '../../services/device.service';
import { NotificationRealtimeService } from '../../services/notification-realtime.service';
import { RoleService } from '../../services/role.service';
import { DashboardLayout } from './dashboard-layout';
import { routedComponentProviders } from '../../../testing/standalone-test-providers';
import { AccountStateService } from '../../services/account-state.service';
import { InstitutionApiService, type InstitutionContext } from '../../api/institution-api.service';
import { PricingCatalogStateService } from '../../services/pricing-catalog-state.service';
import { logoLinks } from '../../../testing/home-logo-link';

describe('DashboardLayout subscription ownership', () => {
  let fixture: ComponentFixture<DashboardLayout>;

  function jwtFor(role: 'teacher' | 'student'): string {
    return `${btoa('{}')}.${btoa(JSON.stringify({ role }))}.signature`;
  }

  async function render(
    role: 'teacher' | 'student',
    billing: any = null,
    viewport: 'desktop' | 'mobile' = 'desktop',
    unreadCount = 0,
    realtimeNotifications = new Subject<BackendNotification>(),
    creditApiOverrides: Record<string, any> = {},
    institution: InstitutionContext | null = null
  ) {
    const realtimeEvents = new Subject<any>();
    const getMine = jasmine.createSpy('getMine').and.callFake(() => Promise.resolve(institution));
    const getMySubscription = jasmine.createSpy('getMySubscription').and.resolveTo({
      plan: {
        name: 'Free',
        slug: 'free',
        price: 0,
        currency: 'USD',
        billingInterval: 'month',
        popular: false,
        features: {
          maxClasses: 5,
          maxStudents: 50,
          essayAnalysesPerMonth: 100,
          storageMB: 500,
          aiFlashcards: true,
          aiFlashcardsLimit: 10,
          aiWorksheets: true,
          aiWorksheetsLimit: 10,
          adaptiveLearning: true,
          adaptiveLearningLimit: 10,
          priorityAIProcessing: false,
          analyticsAccess: false,
          dedicatedSupport: false
        },
        display: {
          title: 'Free',
          description: 'Perfect to try the workflow.',
          priceLabel: '$0',
          cta: 'Get Started'
        }
      },
      planStartedAt: null,
      planExpiresAt: null,
      billing,
      usage: { classes: 0, assignments: 0, students: 0, submissions: 0, storageMB: 0 }
    });
    const createCustomerPortal = jasmine.createSpy('createCustomerPortal').and.rejectWith(new Error('stop redirect'));
    const creditsApi = {
      getWallet: jasmine.createSpy('getWallet').and.resolveTo({ plan: 'free', monthlyCredits: 25, monthlyCreditsUsed: 0,
        monthlyCreditsRemaining: 25, purchasedCredits: 0, bonusCredits: 0, availableCredits: 25,
        resetDate: '2026-09-01', billingCycleStart: '2026-08-01', billingCycleEnd: '2026-09-01',
        usagePercent: 0, nudgeThresholds: { soft: 50, warning: 80 }, warningAcknowledged: false }),
      getPacks: jasmine.createSpy('getPacks').and.resolveTo({ packs: [], paymentProvider: 'paypal' }),
      createPayPalOrder: jasmine.createSpy('createPayPalOrder'),
      capturePayPalOrder: jasmine.createSpy('capturePayPalOrder'),
      getPayPalPurchase: jasmine.createSpy('getPayPalPurchase'),
      cancelPayPalPurchase: jasmine.createSpy('cancelPayPalPurchase'),
      acknowledgeNudge: jasmine.createSpy('acknowledgeNudge').and.rejectWith(new Error('not active')),
      ...creditApiOverrides
    };
    const catalogPacks = signal<any[]>([]);
    const pricingCatalog = {
      packs: catalogPacks,
      refreshCreditPacks: jasmine.createSpy('refreshCreditPacks').and.callFake(async () => {
        const response = await creditsApi.getPacks();
        catalogPacks.set(response.packs);
      })
    };

    localStorage.setItem('backend_jwt', jwtFor(role));
    await TestBed.configureTestingModule({
      imports: [DashboardLayout],
      providers: [
        ...routedComponentProviders(),
        {
          provide: AuthService,
          useValue: {
            getBackendJwt: () => jwtFor(role),
            getMeProfile: () => Promise.resolve({
              id: `${role}-1`,
              email: `${role}@example.test`,
              displayName: `Test ${role}`,
              role
            }),
            logout: () => Promise.resolve()
          }
        },
        { provide: SubscriptionApiService, useValue: { getMySubscription, createCustomerPortal } },
        { provide: CreditsApiService, useValue: creditsApi },
        { provide: InstitutionApiService, useValue: { getMine } },
        { provide: PricingCatalogStateService, useValue: pricingCatalog },
        {
          provide: NotificationApiService,
          useValue: {
            listMyNotifications: () => Promise.resolve([]),
            getUnreadCount: () => Promise.resolve(unreadCount),
            markRead: () => Promise.resolve(),
            markAllRead: () => Promise.resolve()
          }
        },
        {
          provide: NotificationRealtimeService,
          useValue: {
            connect: () => undefined,
            disconnect: () => undefined,
            notifications$: realtimeNotifications.asObservable(),
            events$: realtimeEvents.asObservable()
          }
        },
        {
          provide: DeviceService,
          useValue: {
            isDesktop: signal(viewport === 'desktop'),
            isTablet: signal(false),
            isMobile: signal(viewport === 'mobile')
          }
        },
        { provide: RoleService, useValue: { currentRole: signal(role) } }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(DashboardLayout);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return { getMySubscription, createCustomerPortal, realtimeNotifications, realtimeEvents, creditsApi, getMine };
  }

  afterEach(() => {
    localStorage.removeItem('backend_jwt');
  });

  it('keeps the signed-in logo exactly as it was: an image, not a link', async () => {
    await render('teacher');
    expect(logoLinks(fixture.nativeElement as HTMLElement)).withContext('dashboard shell').toEqual({ shown: true, linked: 0 });
  });

  it('keeps teacher usage, Upgrade Plan, notifications, profile, and navigation visible', async () => {
    const { getMySubscription } = await render('teacher');
    const text = fixture.nativeElement.textContent;
    const subscriptionCtas = fixture.nativeElement.querySelectorAll('[data-testid="subscription-cta"]');

    expect(getMySubscription).toHaveBeenCalledTimes(1);
    expect(fixture.nativeElement.querySelector('app-chart-storage')).toBeNull();
    expect(fixture.nativeElement.querySelector('app-account-usage')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('[data-testid="account-storage-indicator"]').textContent.trim()).toContain('Storage');
    expect(fixture.nativeElement.querySelector('[data-testid="assessment-credit-wallet"]')).toBeNull();
    expect(subscriptionCtas.length).toBe(1);
    expect(subscriptionCtas[0].textContent.trim()).toBe('Upgrade Plan');
    expect(text).toContain('My Classes');
    expect(fixture.nativeElement.querySelector('#notif-menu')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('#user-menu')).not.toBeNull();

    const navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    subscriptionCtas[0].click();
    await fixture.whenStable();
    expect(navigate).toHaveBeenCalledWith(['/billing/paypal/manage']);
  });

  it('reacts to shared subscription and storage changes without recreating the layout', async () => {
    await render('teacher');
    const state = TestBed.inject(AccountStateService);
    state.subscription.set({ ...state.subscription()!, billing: { provider: 'paypal', status: 'ACTIVE', subscriptionId: 'I-LIVE',
      customerConfigured: true, currentPeriodEnd: null, cancelAtPeriodEnd: false, paymentIssue: false, canManageSubscription: true },
      usage: { ...state.subscription()!.usage, storageMB: 250 } });
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[data-testid="subscription-cta"]').textContent.trim()).toBe('Manage Plan');
    expect(fixture.nativeElement.querySelector('[data-testid="account-storage-indicator"]').textContent).toContain('250 MB / 500 MB');
  });

  it('receives a credit usage notification in realtime and ignores duplicate SSE delivery', async () => {
    const { realtimeNotifications } = await render('teacher');
    const notification = { _id: 'credit-nudge-50', type: 'credit_usage_nudge',
      title: 'Half of your monthly credits used', description: '50 monthly credits remain.',
      recipient: 'teacher-1', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() } as BackendNotification;
    realtimeNotifications.next(notification); realtimeNotifications.next(notification); fixture.detectChanges();
    expect(fixture.componentInstance.notifications.filter((item) => item._id === notification._id)).toHaveSize(1);
    expect(fixture.componentInstance.unreadCount).toBe(1);
    expect(fixture.componentInstance.iconFor(notification).icon).toBe('bxs-wallet');
  });

  it('refreshes wallet and referral summary from a realtime referral reward without reloading', async () => {
    const { realtimeEvents } = await render('teacher');
    const state = TestBed.inject(AccountStateService);
    const refresh = spyOn(state, 'refresh').and.resolveTo();
    realtimeEvents.next({ type: 'credits_updated', data: { type: 'referral_reward', referralId: 'ref-1' } });
    await fixture.whenStable();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('does not fetch or render subscription controls for students', async () => {
    const { getMySubscription } = await render('student');
    const text = fixture.nativeElement.textContent;

    expect(getMySubscription).not.toHaveBeenCalled();
    expect(fixture.nativeElement.querySelector('app-chart-storage')).toBeNull();
    expect(fixture.nativeElement.querySelectorAll('[data-testid="subscription-cta"]').length).toBe(0);
    expect(text).not.toContain('Upgrade Plan');
    expect(text).not.toContain('Manage Plan');
    expect(text).not.toContain('Manage Billing');
    expect(text).toContain('My Classes');
    expect(fixture.nativeElement.querySelector('#notif-menu')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('#user-menu')).not.toBeNull();
  });

  it('shows Manage Plan for an active Starter teacher', async () => {
    const { createCustomerPortal } = await render('teacher', { status: 'active', paymentIssue: false });
    const subscriptionCtas = fixture.nativeElement.querySelectorAll('[data-testid="subscription-cta"]');
    expect(subscriptionCtas.length).toBe(1);
    expect(subscriptionCtas[0].textContent.trim()).toBe('Manage Plan');
    const navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    subscriptionCtas[0].click();
    await fixture.whenStable();
    expect(navigate).toHaveBeenCalledWith(['/billing/paypal/manage']);
    expect(createCustomerPortal).not.toHaveBeenCalled();
  });

  it('opens native PayPal management without creating a Stripe portal', async () => {
    const { createCustomerPortal } = await render('teacher', { provider: 'paypal', status: 'ACTIVE', paymentIssue: false,
      subscriptionId: 'I-SAFE', canManageSubscription: true });
    const navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    const button = fixture.nativeElement.querySelector('[data-testid="subscription-cta"]');
    expect(button.textContent.trim()).toBe('Manage Plan');
    button.click(); await fixture.whenStable();
    expect(navigate).toHaveBeenCalledWith(['/billing/paypal/manage']);
    expect(createCustomerPortal).not.toHaveBeenCalled();
  });

  it('shows Manage Billing for a teacher with a payment issue', async () => {
    await render('teacher', { status: 'past_due', paymentIssue: true });
    const subscriptionCtas = fixture.nativeElement.querySelectorAll('[data-testid="subscription-cta"]');
    expect(subscriptionCtas.length).toBe(1);
    expect(subscriptionCtas[0].textContent.trim()).toBe('Manage Billing');
  });

  // renamed on purpose: the compact row now also shows the credits left (one line, not the old permanent wallet detail)
  it('shows one compact mobile storage row with the credits left and no permanent credit detail', async () => {
    await render('teacher', null, 'mobile');
    const row = fixture.nativeElement.querySelector('[data-testid="mobile-teacher-account-row"]');
    const ctas = fixture.nativeElement.querySelectorAll('[data-testid="subscription-cta"]');
    expect(row).not.toBeNull();
    expect(row.textContent).toContain('Storage');
    expect(row.textContent).toContain('0 MB / 500 MB');
    expect(row.querySelector('[data-testid="personal-credits"]')?.textContent?.trim()).toBe('25 credits left');
    expect(fixture.nativeElement.querySelector('.mobile-credit-warning')).toBeNull();
    expect(fixture.nativeElement.querySelector('[data-testid="mobile-assessment-credit-wallet"]')).toBeNull();
    expect(ctas.length).toBe(1);
    expect(ctas[0].textContent.trim()).toBe('Upgrade Plan');
    expect(fixture.nativeElement.querySelector('#user-menu')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('app-chart-storage')).toBeNull();
  });

  it('uses Manage Plan and Manage Billing labels in the mobile teacher row', async () => {
    await render('teacher', { status: 'active', paymentIssue: false }, 'mobile');
    expect(fixture.nativeElement.querySelector('[data-testid="subscription-cta"]').textContent.trim()).toBe('Manage Plan');
    TestBed.resetTestingModule();
    await render('teacher', { status: 'past_due', paymentIssue: true }, 'mobile');
    expect(fixture.nativeElement.querySelector('[data-testid="subscription-cta"]').textContent.trim()).toBe('Manage Billing');
  });

  it('does not render the mobile account row for students', async () => {
    await render('student', null, 'mobile');
    expect(fixture.nativeElement.querySelector('[data-testid="mobile-teacher-account-row"]')).toBeNull();
    expect(fixture.nativeElement.querySelectorAll('[data-testid="subscription-cta"]').length).toBe(0);
  });

  it('uses the existing teacher Reports route in mobile nav and removes the redundant Notification item', async () => {
    await render('teacher', null, 'mobile');
    const nav = fixture.nativeElement.querySelector('nav');
    const links = [...nav.querySelectorAll('a')] as HTMLAnchorElement[];
    const labels = links.map((link) => link.textContent?.trim());
    const reportsLink = links.find((link) => link.textContent?.trim() === 'Reports');

    // short labels on the phone (changed on purpose, so 5 or 6 items fit one row); the full names stay for screen readers
    expect(labels).toEqual(['Dashboard', 'Classes', 'Rubrics', 'Reports', 'Profile']);
    expect(links.map((link) => link.getAttribute('aria-label'))).toEqual(['Dashboard', 'My Classes', 'Rubric Library', 'Reports', 'Profile']);
    expect(labels).not.toContain('Notification');
    expect(reportsLink?.getAttribute('href')).toBe('/teacher/reports');
    expect(nav.getAttribute('aria-label')).toBe('Main navigation');
    expect(nav.querySelector('i')?.getAttribute('aria-hidden')).toBe('true');

    const reportsDebugElement = fixture.debugElement
      .queryAll(By.directive(RouterLinkActive))
      .find((item) => item.nativeElement.textContent.trim() === 'Reports');
    expect(reportsDebugElement?.injector.get(RouterLinkActive).routerLinkActiveOptions).toEqual({ exact: false });
  });

  describe('the phone bottom navigation', () => {
    const SCHOOL: InstitutionContext = { id: 'i1', name: 'Demo School', status: 'ACTIVE', role: 'ADMIN', managedByInstitution: true, sharedCreditRemaining: 120,
      myUsage: 0, myLimit: null, cycleStart: '2026-12-01', cycleEnd: '2027-01-01' };
    const navOf = () => fixture.nativeElement.querySelector('nav.fixed.bottom-0') as HTMLElement;
    const linksOf = () => [...navOf().querySelectorAll('a')] as HTMLElement[];
    const columnsOf = (el: HTMLElement) => getComputedStyle(el).gridTemplateColumns.split(' ').filter(Boolean).length;
    const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));

    for (const [name, institution, count] of [['5 items', null, 5], ['6 items (an institution administrator)', SCHOOL, 6]] as const) {
      it(`puts ${name} on one row, one column each, with no label cut off at 360px`, async () => {
        await render('teacher', null, 'mobile', 0, new Subject<BackendNotification>(), {}, institution);
        fixture.detectChanges();
        const nav = navOf();
        nav.style.right = 'auto'; nav.style.width = '360px';
        await frame();
        const links = linksOf();
        expect(links.length).toBe(count);
        expect(columnsOf(links[0].parentElement as HTMLElement)).toBe(count);
        expect(new Set(links.map((link) => Math.round(link.getBoundingClientRect().top))).size).withContext('one row').toBe(1);
        for (const link of links) {
          const label = link.querySelector('.mobile-bottom-nav__label') as HTMLElement;
          expect(getComputedStyle(label).whiteSpace).toBe('nowrap');
          expect(label.scrollWidth).withContext(`${label.textContent} fits its text`).toBeLessThanOrEqual(label.clientWidth);
          expect(label.getBoundingClientRect().right).withContext(`${label.textContent} inside its item`).toBeLessThanOrEqual(link.getBoundingClientRect().right + 0.5);
          expect(label.getBoundingClientRect().left).toBeGreaterThanOrEqual(link.getBoundingClientRect().left - 0.5);
        }
        if (count === 6) expect(linksOf()[5].getAttribute('aria-label')).toBe('Institution');
      });
    }

    it('keeps the page clear of the navigation: the bottom padding follows the measured navigation height', async () => {
      await render('teacher', null, 'mobile');
      const shell = fixture.nativeElement.querySelector('.dashboard-shell') as HTMLElement;
      const content = fixture.nativeElement.querySelector('main.dashboard-main > div') as HTMLElement;
      expect(content.classList).toContain('mobile-nav-clearance');
      expect(content.classList).not.toContain('pb-20');
      navOf().style.height = '150px';
      await frame();
      expect(shell.style.getPropertyValue('--mobile-bottom-nav-height')).toBe('150px');
      expect(parseFloat(getComputedStyle(content).paddingBottom)).toBe(150 + 16);
      navOf().style.height = '90px';
      await frame();
      expect(shell.style.getPropertyValue('--mobile-bottom-nav-height')).toBe('90px');
      expect(parseFloat(getComputedStyle(content).paddingBottom)).toBe(90 + 16);
    });

    it('stops measuring when the navigation goes away (a detail page) and on destroy', async () => {
      await render('teacher', null, 'mobile');
      const shell = fixture.nativeElement.querySelector('.dashboard-shell') as HTMLElement;
      const component = fixture.componentInstance;
      component.showBottomNav.set(false);
      fixture.detectChanges();
      await frame();
      expect(shell.style.getPropertyValue('--mobile-bottom-nav-height')).toBe('');
      component.showBottomNav.set(true);
      fixture.detectChanges();
      await frame();
      expect(shell.style.getPropertyValue('--mobile-bottom-nav-height')).toBe(`${navOf().getBoundingClientRect().height}px`);
      const disconnect = spyOn(ResizeObserver.prototype, 'disconnect').and.callThrough();
      fixture.destroy();
      expect(disconnect).toHaveBeenCalled();
    });

    it('leaves the student navigation as it was (4 items, full labels, one row)', async () => {
      await render('student', null, 'mobile');
      const links = linksOf();
      expect(links.map((link) => link.textContent?.trim())).toEqual(['Dashboard', 'My Classes', 'Notification', 'Profile']);
      expect(columnsOf(links[0].parentElement as HTMLElement)).toBe(4);
    });
  });

  it('keeps student mobile navigation role-specific without exposing teacher Reports', async () => {
    await render('student', null, 'mobile');
    const nav = fixture.nativeElement.querySelector('nav');
    const links = [...nav.querySelectorAll('a')] as HTMLAnchorElement[];
    const labels = links.map((link) => link.textContent?.trim());
    const hrefs = links.map((link) => link.getAttribute('href'));

    expect(labels).toEqual(['Dashboard', 'My Classes', 'Notification', 'Profile']);
    expect(labels).not.toContain('Reports');
    expect(hrefs).toEqual([
      '/student/dashboard',
      '/student/my-classes',
      '/student/my-notification',
      '/student/my-profile'
    ]);
  });

  it('shows teacher and student unread counts from the shared layout source and hides zero', async () => {
    await render('teacher', null, 'mobile', 5);
    expect(fixture.nativeElement.querySelector('[data-testid="mobile-notification-badge"]').textContent.trim()).toBe('5');

    TestBed.resetTestingModule();
    await render('student', null, 'mobile', 3);
    expect(fixture.nativeElement.querySelector('[data-testid="mobile-notification-badge"]').textContent.trim()).toBe('3');

    TestBed.resetTestingModule();
    await render('student', null, 'mobile', 0);
    expect(fixture.nativeElement.querySelector('[data-testid="mobile-notification-badge"]')).toBeNull();
  });

  it('updates and caps the mobile badge when the existing realtime service emits', async () => {
    const { realtimeNotifications } = await render('teacher', null, 'mobile', 99);
    realtimeNotifications.next({ _id: 'new-1', type: 'test', title: 'New', description: 'New', recipient: 'teacher-1' } as BackendNotification);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[data-testid="mobile-notification-badge"]').textContent.trim()).toBe('99+');
  });

  it('opens each role existing notification route from the mobile bell', async () => {
    await render('teacher', null, 'mobile', 5);
    const router = TestBed.inject(Router);
    const navigate = spyOn(router, 'navigate').and.resolveTo(true);
    fixture.nativeElement.querySelector('[data-testid="mobile-notification"] button').click();
    expect(navigate).toHaveBeenCalledWith(['/', 'teacher', 'my-notification']);

    TestBed.resetTestingModule();
    await render('student', null, 'mobile', 3);
    const studentNavigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    fixture.nativeElement.querySelector('[data-testid="mobile-notification"] button').click();
    expect(studentNavigate).toHaveBeenCalledWith(['/', 'student', 'my-notification']);
  });

  it('opens Add Credits and renders authoritative backend pack values', async () => {
    const pack = { name: 'Occasional', code: 'TOPUP_SMALL', credits: 10, price: 4.99, currency: 'USD',
      allowedPlans: ['free'], displayOrder: 1 };
    const getPacks = jasmine.createSpy('getPacks').and.resolveTo({ packs: [pack], paymentProvider: 'paypal' });
    await render('teacher', null, 'desktop', 0, new Subject<BackendNotification>(), { getPacks });
    await fixture.componentInstance.onAddCredits(); fixture.detectChanges();
    const dialog = fixture.nativeElement.querySelector('[role="dialog"]');
    expect(getPacks).toHaveBeenCalledTimes(1); expect(dialog.textContent).toContain('10 Credits');
    expect(dialog.textContent).toContain('$4.99'); expect(dialog.textContent).toContain('Choose pack');
  });

  it('DashboardLayout startup does not trigger duplicate account requests', async () => {
    const { getMySubscription, creditsApi } = await render('teacher');
    expect(getMySubscription).toHaveBeenCalledTimes(1);
    expect(creditsApi.getWallet).toHaveBeenCalledTimes(1);
  });

  it('focus event within TTL does not refetch', async () => {
    const { getMySubscription, creditsApi } = await render('teacher');
    await fixture.componentInstance.refreshAccountOnFocus();
    expect(getMySubscription).toHaveBeenCalledTimes(1);
    expect(creditsApi.getWallet).toHaveBeenCalledTimes(1);
  });

  it('focus event after TTL refetches', async () => {
    const { getMySubscription, creditsApi } = await render('teacher');
    const state = TestBed.inject(AccountStateService);
    (state as any).subscriptionRefreshedAt = 0;
    (state as any).creditsRefreshedAt = 0;
    await fixture.componentInstance.refreshAccountOnFocus();
    expect(getMySubscription).toHaveBeenCalledTimes(2);
    expect(creditsApi.getWallet).toHaveBeenCalledTimes(2);
  });

  describe('credits left in the banner', () => {
    const SCHOOL: InstitutionContext = { id: 'i1', name: 'Demo School', status: 'ACTIVE', role: 'TEACHER', managedByInstitution: true,
      sharedCreditRemaining: 1200, myUsage: 20, myLimit: 100, cycleStart: '2026-12-01', cycleEnd: '2027-01-01' };
    const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    const q = (selector: string) => fixture.nativeElement.querySelector(selector) as HTMLElement;

    for (const [name, institution, failWallet] of [
      ['a personal teacher', null, false],
      ['a school teacher (personal and school lines)', SCHOOL, false],
      ['a teacher whose credits cannot load', null, true]
    ] as const) {
      it(`fits ${name} next to storage at 360px without making the phone header taller`, async () => {
        const overrides = failWallet ? { getWallet: jasmine.createSpy('getWallet').and.rejectWith(new Error('offline')) } : {};
        await render('teacher', null, 'mobile', 0, new Subject<BackendNotification>(), overrides, institution);
        fixture.detectChanges();
        const header = q('header.mobile-dashboard-header');
        header.style.right = 'auto'; header.style.width = '360px';
        await frame();
        const row = q('[data-testid="mobile-teacher-account-row"]');
        const credits = row.querySelector('[data-testid="account-credits"]') as HTMLElement;
        const plan = row.querySelector('[data-testid="subscription-cta"]') as HTMLElement;
        expect(credits).withContext('credits shown in the phone row').not.toBeNull();
        const lines = [...credits.querySelectorAll('[data-testid$="-credits"]')] as HTMLElement[];
        expect(lines.length).toBe(institution ? 2 : 1);
        if (failWallet) expect(lines[0].textContent?.trim()).toBe('Credits unavailable');
        for (const line of lines) {
          expect(line.scrollWidth).withContext(`${line.textContent} not cut off`).toBeLessThanOrEqual(line.clientWidth);
          expect(line.getBoundingClientRect().right).withContext(`${line.textContent} clear of the plan button`).toBeLessThanOrEqual(plan.getBoundingClientRect().left);
          expect(line.getBoundingClientRect().bottom).toBeLessThanOrEqual(row.getBoundingClientRect().bottom);
        }
        // phone layout: credits stacked under the storage line (same left edge), without the desktop 'Credits' heading
        const storageLine = (row.querySelector('[data-testid="account-storage-indicator"] small') as HTMLElement).getBoundingClientRect();
        expect(lines[0].getBoundingClientRect().top).withContext('credits below storage').toBeGreaterThanOrEqual(storageLine.bottom - 0.5);
        expect(Math.abs(lines[0].getBoundingClientRect().left - storageLine.left)).withContext('same left edge').toBeLessThan(1);
        expect(getComputedStyle(credits.querySelector('strong') as HTMLElement).display).toBe('none');
        // the tap area reaches past the small text line (the storage line above it is not interactive)
        const first = lines[0].getBoundingClientRect();
        const hit = document.elementFromPoint(first.left + first.width / 2, first.top - 5);
        expect(hit === credits || credits.contains(hit)).withContext('a tap just above the credits line opens Add credits').toBeTrue();
        const withCredits = header.getBoundingClientRect().height;
        credits.style.display = 'none';
        await frame();
        expect(withCredits).withContext('header height with and without credits').toBeCloseTo(header.getBoundingClientRect().height, 1);
      });
    }

    it('opens Add credits when the credits are tapped on the phone, and when clicked on the desktop header', async () => {
      for (const viewport of ['mobile', 'desktop'] as const) {
        TestBed.resetTestingModule();
        await render('teacher', null, viewport);
        expect(q('[role="dialog"]')).toBeNull();
        (q('[data-testid="account-credits"]') as HTMLButtonElement).click();
        await fixture.whenStable(); fixture.detectChanges();
        expect(q('[role="dialog"]')?.textContent).withContext(viewport).toContain('Add Assessment Credits');
      }
    });

    it('updates personal and school credits in place after a credits_updated event', async () => {
      const { realtimeEvents, creditsApi, getMine } = await render('teacher', null, 'mobile', 0, new Subject<BackendNotification>(), {}, SCHOOL);
      expect(q('[data-testid="school-credits"]').textContent?.trim()).toBe('School: 80 left');
      creditsApi.getWallet.and.resolveTo({ ...(await creditsApi.getWallet()), availableCredits: 7 });
      getMine.and.resolveTo({ ...SCHOOL, myUsage: 90 });
      const walletCalls = creditsApi.getWallet.calls.count(); const schoolCalls = getMine.calls.count();
      realtimeEvents.next({ type: 'credits_updated', data: { type: 'assessment' } });
      await fixture.whenStable(); fixture.detectChanges();
      expect(creditsApi.getWallet.calls.count()).toBe(walletCalls + 1);
      expect(getMine.calls.count()).toBe(schoolCalls + 1);
      expect(q('[data-testid="personal-credits"]').textContent?.trim()).toBe('Personal: 7 left');
      expect(q('[data-testid="school-credits"]').textContent?.trim()).toBe('School: 10 left');
    });

    it('does not ask for school credits after a credits_updated event when the teacher has no school', async () => {
      const { realtimeEvents, creditsApi, getMine } = await render('teacher', null, 'mobile');
      const schoolCalls = getMine.calls.count();
      creditsApi.getWallet.and.resolveTo({ ...(await creditsApi.getWallet()), availableCredits: 3 });
      realtimeEvents.next({ type: 'credits_updated', data: { type: 'assessment' } });
      await fixture.whenStable(); fixture.detectChanges();
      expect(getMine.calls.count()).toBe(schoolCalls);
      expect(q('[data-testid="personal-credits"]').textContent?.trim()).toBe('3 credits left');
    });
  });

});
