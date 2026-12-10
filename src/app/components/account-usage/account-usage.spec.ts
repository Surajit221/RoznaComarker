import { ComponentFixture, TestBed } from '@angular/core/testing';
import { AccountUsage } from './account-usage';
import { buildAccountUsageViewModel, clampedUsagePercent, monthlyCreditUsage, preciseStoragePercent, schoolCreditsLeft } from './account-usage.model';
import type { InstitutionContext } from '../../api/institution-api.service';

const wallet: any = { plan: 'essential', monthlyCredits: 100, monthlyCreditsUsed: 96, monthlyCreditsRemaining: 4,
  purchasedCredits: 20, bonusCredits: 10, availableCredits: 34, billingCycleStart: '2026-08-12', billingCycleEnd: '2026-09-12',
  resetDate: '2026-09-12', usagePercent: 96, nudgeThresholds: { soft: 50, warning: 80 }, warningAcknowledged: false };
const subscription: any = { plan: { name: 'Essential', slug: 'essential', price: 15, currency: 'USD', billingInterval: 'month', popular: false,
  features: { storageMB: 500 }, display: { title: 'Essential' } }, planStartedAt: null, planExpiresAt: null,
  usage: { storageMB: 250 }, billing: null };

describe('account usage calculations', () => {
  it('keeps purchased and bonus credits out of monthly percentage', () => {
    expect(monthlyCreditUsage(wallet).percent).toBe(96);
    expect(clampedUsagePercent(750, 500)).toBe(100);
    expect(buildAccountUsageViewModel(wallet, subscription).storageUsagePercent).toBe(50);
  });

  it('uses authoritative bytes and preserves a non-zero percentage below one percent', () => {
    expect(preciseStoragePercent(0, 500 * 1024 * 1024, 0, 500)).toBe(0);
    expect(preciseStoragePercent(2.25 * 1024 * 1024, 500 * 1024 * 1024, 2, 500)).toBe(0.45);
    expect(preciseStoragePercent(250 * 1024 * 1024, 500 * 1024 * 1024, 250, 500)).toBe(50);
    expect(preciseStoragePercent(600 * 1024 * 1024, 500 * 1024 * 1024, 600, 500)).toBe(100);
    const value = buildAccountUsageViewModel(wallet, { ...subscription,
      storage: { usedBytes: 2.25 * 1024 * 1024, limitBytes: 500 * 1024 * 1024 }, usage: { storageMB: 2 } });
    expect(value.storageUsagePercent).toBe(0.45);
  });
});

describe('AccountUsage storage indicator', () => {
  let fixture: ComponentFixture<AccountUsage>;
  beforeEach(async () => { await TestBed.configureTestingModule({ imports: [AccountUsage] }).compileComponents();
    fixture = TestBed.createComponent(AccountUsage); fixture.componentInstance.wallet = wallet; fixture.componentInstance.subscription = subscription; fixture.detectChanges(); });

  it('shows compact server-provided storage in MB and has no usage modal trigger (its one button is Add credits)', () => {
    expect(fixture.nativeElement.textContent).toContain('250 MB / 500 MB');
    expect(fixture.nativeElement.textContent).toContain('50%');
    expect(fixture.nativeElement.querySelector('[role="dialog"]')).toBeNull();
    // changed on purpose: the credits line is now the one button (it opens Add credits); storage stays plain text
    const buttons = [...fixture.nativeElement.querySelectorAll('button')] as HTMLElement[];
    expect(buttons.map((b) => b.getAttribute('data-testid'))).toEqual(['account-credits']);
    expect(fixture.nativeElement.querySelector('[data-testid="account-storage-indicator"] button')).toBeNull();
    expect(fixture.componentInstance.ringUsagePercent).toBe(50);
  });

  it('keeps a 2 GB allowance explicitly normalized to 2048 MB', () => {
    fixture.componentInstance.subscription = { ...subscription, plan: { ...subscription.plan,
      features: { ...subscription.plan.features, storageMB: 2048 } }, usage: { storageMB: 0 } };
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('0 MB / 2048 MB');
  });

  it('shows a safe unavailable state without NaN', () => {
    fixture.componentInstance.subscription = null; fixture.componentInstance.subscriptionError = true; fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Storage unavailable');
    expect(fixture.nativeElement.innerHTML).not.toContain('NaN');
  });
});

describe('school credits a teacher can still use', () => {
  const school = (over: Partial<InstitutionContext>): InstitutionContext => ({ id: 'i1', name: 'Demo School', status: 'ACTIVE', role: 'TEACHER',
    managedByInstitution: true, sharedCreditRemaining: 120, myUsage: 0, myLimit: null, cycleStart: '2026-12-01', cycleEnd: '2027-01-01', ...over });

  it('is the shared balance without a personal limit, and never more than the limit left or the shared balance', () => {
    expect(schoolCreditsLeft(school({}))).toBe(120);
    expect(schoolCreditsLeft(school({ myLimit: 50, myUsage: 20 }))).toBe(30);
    expect(schoolCreditsLeft(school({ sharedCreditRemaining: 5, myLimit: 50, myUsage: 0 }))).toBe(5);
    expect(schoolCreditsLeft(school({ myLimit: 10, myUsage: 15 }))).toBe(0);
    expect(schoolCreditsLeft(school({ myLimit: 0 }))).toBe(0);
    expect(schoolCreditsLeft(null)).toBeNull();
    expect(schoolCreditsLeft(school({ sharedCreditRemaining: NaN }))).toBeNull();
  });
});

describe('AccountUsage credits left', () => {
  let fixture: ComponentFixture<AccountUsage>;
  const SCHOOL: InstitutionContext = { id: 'i1', name: 'Demo School', status: 'ACTIVE', role: 'TEACHER', managedByInstitution: true,
    sharedCreditRemaining: 1200, myUsage: 20, myLimit: 100, cycleStart: '2026-12-01', cycleEnd: '2027-01-01' };
  const el = (id: string) => fixture.nativeElement.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const set = (values: Partial<AccountUsage>) => { Object.assign(fixture.componentInstance, values); fixture.detectChanges(); };

  beforeEach(async () => { await TestBed.configureTestingModule({ imports: [AccountUsage] }).compileComponents();
    fixture = TestBed.createComponent(AccountUsage); set({ wallet, subscription }); });

  it('shows the assessment credits left in words, and an empty balance in warning colour and in words', () => {
    expect(el('personal-credits')?.textContent?.trim()).toBe('34 credits left');
    expect(el('account-credits')?.classList).not.toContain('is-empty');
    const normalColour = getComputedStyle(el('personal-credits') as HTMLElement).color;
    set({ wallet: { ...wallet, availableCredits: 1 } });
    expect(el('personal-credits')?.textContent?.trim()).toBe('1 credit left');
    set({ wallet: { ...wallet, availableCredits: 1250 } });
    expect(el('personal-credits')?.textContent?.trim()).toBe('1,250 credits left');
    set({ wallet: { ...wallet, availableCredits: 0 } });
    expect(el('personal-credits')?.textContent?.trim()).toBe('No credits left');
    expect(el('account-credits')?.classList).toContain('is-empty');
    expect(getComputedStyle(el('personal-credits') as HTMLElement).color).withContext('warning colour').not.toBe(normalColour);
    expect(el('school-credits')).toBeNull();
  });

  it('is a real button named for screen readers that asks to open Add credits', () => {
    const button = el('account-credits') as HTMLButtonElement;
    const emitted = spyOn(fixture.componentInstance.addCredits, 'emit');
    expect(button.tagName).toBe('BUTTON');
    expect(button.type).toBe('button');
    expect(button.getAttribute('aria-label')).toBe('Assessment credits: 34 credits left. Add credits');
    expect(button.title).toBe('Add credits');
    button.click();
    expect(emitted).toHaveBeenCalledTimes(1);
  });

  it('says when credits are loading or unavailable, and keeps a known balance while it refreshes', () => {
    set({ wallet: null, creditsLoading: true });
    expect(el('personal-credits')?.textContent?.trim()).toBe('Loading credits');
    set({ creditsLoading: false, creditsError: true });
    expect(el('personal-credits')?.textContent?.trim()).toBe('Credits unavailable');
    expect(fixture.nativeElement.innerHTML).not.toContain('NaN');
    set({ wallet, creditsLoading: true, creditsError: false });
    expect(el('personal-credits')?.textContent?.trim()).toBe('34 credits left');
  });

  it('shows credits when storage fails, and storage when credits fail', () => {
    set({ subscription: null, subscriptionError: true });
    expect(el('account-storage-indicator')?.textContent).toContain('Storage unavailable');
    expect(el('personal-credits')?.textContent?.trim()).toBe('34 credits left');
    set({ subscription, subscriptionError: false, wallet: null, creditsError: true });
    expect(el('account-storage-indicator')?.textContent).toContain('250 MB / 500 MB');
    expect(el('personal-credits')?.textContent?.trim()).toBe('Credits unavailable');
  });

  it('shows personal and school credits on separate, labelled lines for a school teacher', () => {
    set({ institution: SCHOOL });
    expect(el('personal-credits')?.textContent?.trim()).toBe('Personal: 34 left');
    expect(el('school-credits')?.textContent?.trim()).toBe('School: 80 left');
    expect(el('account-credits')?.getAttribute('aria-label')).toBe('Personal credits: 34 left. School credits: 80 left. Add credits');
    set({ institution: { ...SCHOOL, myUsage: 100 } });
    expect(el('school-credits')?.textContent?.trim()).toBe('School: 0 left');
    expect(el('school-credits')?.classList).toContain('is-empty');
    expect(el('personal-credits')?.classList).not.toContain('is-empty');
    set({ wallet: null, creditsError: true });
    expect(el('personal-credits')?.textContent?.trim()).toBe('Personal: unavailable');
    expect(el('school-credits')?.textContent?.trim()).toBe('School: 0 left');
  });
});
