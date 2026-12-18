import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';
import { AuthService } from '../../auth/auth.service';
import { NotificationApiService, type BackendNotification } from '../../api/notification-api.service';
import { AccountStateService } from '../../services/account-state.service';
import { DeviceService } from '../../services/device.service';
import { NotificationRealtimeService } from '../../services/notification-realtime.service';
import { RoleService } from '../../services/role.service';
import { PricingCatalogStateService } from '../../services/pricing-catalog-state.service';
import { httpTestingProviders, routedComponentProviders } from '../../../testing/standalone-test-providers';
import { DashboardLayout } from './dashboard-layout';

// The header around every signed-in page: each part appears when its own answer is there. The slowest one (the plan) holds back neither
// the name, nor the Institution entry, nor live notifications. Made-up data only.
function deferred<T>() { let resolve!: (value: T) => void, reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; }); return { promise, resolve, reject }; }

describe('DashboardLayout: parts appear on their own', () => {
  let fixture: ComponentFixture<DashboardLayout>;
  let me: ReturnType<typeof deferred<unknown>>, plan: ReturnType<typeof deferred<unknown>>, institution: ReturnType<typeof deferred<unknown>>;
  let connect: jasmine.Spy, disconnect: jasmine.Spy;
  let notifications: Subject<BackendNotification>;
  const settle = async () => { await new Promise((done) => setTimeout(done)); fixture.detectChanges(); };
  const menu = () => fixture.componentInstance.mainMenu.map((item) => item.name);

  beforeEach(async () => {
    me = deferred(); plan = deferred(); institution = deferred(); notifications = new Subject();
    connect = jasmine.createSpy('connect'); disconnect = jasmine.createSpy('disconnect');
    localStorage.setItem('backend_jwt', `${btoa('{}')}.${btoa(JSON.stringify({ role: 'teacher' }))}.signature`);
    await TestBed.configureTestingModule({ imports: [DashboardLayout], providers: [...routedComponentProviders(), ...httpTestingProviders,
      { provide: AuthService, useValue: { getBackendJwt: () => 'token', getMeProfile: () => me.promise, logout: () => Promise.resolve() } },
      { provide: AccountStateService, useValue: { subscription: signal(null), wallet: signal(null), institution: signal(null), subscriptionLoading: signal(true),
        creditsLoading: signal(false), subscriptionError: signal(false), creditsError: signal(false),
        refreshSubscriptionIfStale: () => plan.promise, refreshCreditsIfStale: () => Promise.resolve(null), refreshInstitutionIfStale: () => institution.promise,
        refreshIfStale: () => Promise.resolve(), refresh: () => Promise.resolve() } },
      { provide: PricingCatalogStateService, useValue: { packs: signal([]), refreshCreditPacks: () => Promise.resolve() } },
      { provide: NotificationApiService, useValue: { listMyNotifications: () => Promise.resolve([]), getUnreadCount: () => Promise.resolve(0) } },
      { provide: NotificationRealtimeService, useValue: { connect, disconnect, notifications$: notifications, events$: new Subject() } },
      { provide: DeviceService, useValue: { isDesktop: signal(true), isTablet: signal(false), isMobile: signal(false) } },
      { provide: RoleService, useValue: { currentRole: signal('teacher') } }] }).compileComponents();
    fixture = TestBed.createComponent(DashboardLayout);
    fixture.detectChanges();
    await settle();
  });
  afterEach(() => localStorage.removeItem('backend_jwt'));

  it('connects live notifications at once', () => { expect(connect).toHaveBeenCalledTimes(1); });

  it('shows the name while the plan is still loading', async () => {
    me.resolve({ displayName: 'Test Teacher', email: 'teacher@example.test', photoURL: '/uploads/avatars/me.png' });
    await settle();
    expect(fixture.componentInstance.meName).toBe('Test Teacher');
    expect(fixture.nativeElement.textContent).toContain('Test Teacher');
    expect(fixture.componentInstance.avatarUrl).toContain('/uploads/avatars/me.png');
  });

  it('shows the Institution entry, once, while the plan and the profile are still loading', async () => {
    expect(menu()).not.toContain('Institution');
    institution.resolve({ institution: { name: 'Made-up School' } });
    await settle();
    expect(menu().filter((name) => name === 'Institution').length).toBe(1);
    plan.resolve(null); me.resolve({ email: 'teacher@example.test' });
    await settle();
    expect(menu().filter((name) => name === 'Institution').length).toBe(1);
    expect(fixture.componentInstance.mainMenuMobile.filter((item) => item.name === 'Institution').length).toBe(1);
  });

  it('one failed part changes nothing for the others', async () => {
    me.reject(new Error('offline')); plan.reject(new Error('offline')); institution.resolve({ institution: { name: 'Made-up School' } });
    await settle();
    expect(fixture.componentInstance.meName).toBe('');
    expect(menu()).toContain('Institution');
  });

  it('a layout that was left while parts were loading does not reconnect, and stops listening', async () => {
    expect(notifications.observed).toBeTrue();
    const before = connect.calls.count();
    fixture.destroy();
    plan.resolve(null); me.resolve({ email: 'teacher@example.test' }); institution.resolve(null);
    await new Promise((done) => setTimeout(done));
    expect(connect.calls.count()).toBe(before);
    expect(disconnect).toHaveBeenCalled();
    expect(notifications.observed).toBeFalse();
  });
});
