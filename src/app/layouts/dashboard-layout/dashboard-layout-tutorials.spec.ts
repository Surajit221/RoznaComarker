import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Route, Routes } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { NEVER } from 'rxjs';

import { AuthService } from '../../auth/auth.service';
import { CreditsApiService } from '../../api/credits-api.service';
import { InstitutionApiService } from '../../api/institution-api.service';
import { NotificationApiService } from '../../api/notification-api.service';
import { SubscriptionApiService } from '../../api/subscription-api.service';
import { DeviceService } from '../../services/device.service';
import { NotificationRealtimeService } from '../../services/notification-realtime.service';
import { PricingCatalogStateService } from '../../services/pricing-catalog-state.service';
import { RoleService } from '../../services/role.service';
import { TUTORIALS } from '../../components/teacher/page-tutorial/page-tutorials';
import { TEACHER_ROUTE } from '../../pages/teachers/teacher.routes';
import { STUDENT_ROUTE } from '../../pages/students/student.routes';
import { FLASHCARD_ROUTES } from '../../pages/flashcards/flashcard.routes';
import { WORKSHEET_ROUTES } from '../../pages/worksheets/worksheet.routes';
import { httpTestingProviders } from '../../../testing/standalone-test-providers';

@Component({ template: '<p>page</p>' })
class AnyPage {}

/** The app's real route tables with every page replaced by a stand-in, so a new route is covered as soon as it exists. */
const standIn = (routes: Routes): Routes => routes.filter(r => r.redirectTo === undefined).map(r => {
  const copy: Route = { path: r.path };
  if (r.data) copy.data = r.data;
  if (r.children) { copy.component = r.component; copy.children = standIn(r.children); } else copy.component = AnyPage;
  return copy;
});
const ROUTES: Routes = [
  { path: '', children: standIn(TEACHER_ROUTE) }, { path: '', children: standIn(STUDENT_ROUTE) },
  { path: 'flashcards', children: standIn(FLASHCARD_ROUTES) }, { path: 'worksheets', children: standIn(WORKSHEET_ROUTES) },
];
const urls = (routes: Routes, base = ''): string[] => standIn(routes).flatMap(r => {
  const here = [base, (r.path ?? '').replace(/:\w+/g, 'x1')].filter(Boolean).join('/');
  return r.children ? urls(r.children, here) : [`/${here}`];
});

describe('DashboardLayout tutorial button', () => {
  const CREATE = '/teacher/my-classes', DETAIL = '/teacher/my-classes/detail/x1', REVIEW = '/teacher/my-classes/detail/student-submissions/x1';
  const reviewFiles = () => [TUTORIALS['reviewWriting'], TUTORIALS['editCorrections']];
  let flags: boolean[] = [];

  beforeEach(() => { flags = reviewFiles().map(t => !!t?.published); });
  afterEach(() => { reviewFiles().forEach((t, i) => { if (t) t.published = flags[i]; }); localStorage.removeItem('backend_jwt'); });

  async function open(role: 'teacher' | 'student', first = '/teacher/dashboard') {
    const jwt = `${btoa('{}')}.${btoa(JSON.stringify({ role }))}.signature`;
    localStorage.setItem('backend_jwt', jwt);
    TestBed.configureTestingModule({ providers: [
      ...httpTestingProviders, provideRouter(ROUTES),
      { provide: AuthService, useValue: { getBackendJwt: () => jwt, logout: () => Promise.resolve(), getMeProfile: () => Promise.resolve({ id: 'u1', email: 'u@example.test', displayName: 'U', role }) } },
      { provide: SubscriptionApiService, useValue: { getMySubscription: () => new Promise(() => undefined) } },
      { provide: CreditsApiService, useValue: { getWallet: () => new Promise(() => undefined) } },
      { provide: InstitutionApiService, useValue: { getMine: () => Promise.resolve(null) } },
      { provide: PricingCatalogStateService, useValue: { packs: signal([]), refreshCreditPacks: () => Promise.resolve() } },
      { provide: NotificationApiService, useValue: { listMyNotifications: () => Promise.resolve([]), getUnreadCount: () => Promise.resolve(0) } },
      { provide: NotificationRealtimeService, useValue: { connect: () => undefined, disconnect: () => undefined, notifications$: NEVER, events$: NEVER } },
      { provide: DeviceService, useValue: { isDesktop: signal(true), isTablet: signal(false), isMobile: signal(false) } },
      { provide: RoleService, useValue: { currentRole: signal(role) } },
    ] });
    const harness = await RouterTestingHarness.create();
    const label = async (url: string) => {
      await harness.navigateByUrl(url); harness.detectChanges(); await harness.fixture.whenStable(); harness.detectChanges();
      const root = harness.fixture.nativeElement as HTMLElement;
      expect(root.textContent).withContext(url).toContain('page');
      const button = root.querySelector('[data-tutorial-button]');
      expect(root.querySelector('main')?.classList.contains('page-tutorial-clearance') ?? false).withContext(`clearance on ${url}`).toBe(!!button);
      return button?.getAttribute('aria-label') ?? (button ? 'menu' : null);
    };
    await label(first);
    return label;
  }

  it('shows each page its own tutorial, and nothing on any other teacher page', async () => {
    const label = await open('teacher', CREATE);
    const shown: Record<string, string> = {};
    for (const url of [...urls(TEACHER_ROUTE), ...urls(FLASHCARD_ROUTES, 'flashcards'), ...urls(WORKSHEET_ROUTES, 'worksheets')]) {
      const text = await label(url); if (text) shown[url] = text;
    }
    expect(shown).toEqual({ [CREATE]: 'Tutorial: Create a class', [DETAIL]: 'Tutorial: Add a writing assignment', [REVIEW]: 'menu' });
  });

  it('shows both tutorials of the review page in a menu, and no button while its files are not published', async () => {
    const label = await open('teacher');
    expect(reviewFiles().map(t => t?.published)).toEqual([true, true]);
    reviewFiles().forEach(t => { t.published = false; });
    expect(await label(REVIEW)).toBeNull();
    reviewFiles().forEach(t => { t.published = true; });
    await label(CREATE);
    expect(await label(REVIEW)).toBe('menu');
    reviewFiles()[1].published = false;
    await label(CREATE);
    expect(await label(REVIEW)).withContext('one of the two: no menu').toBe('Tutorial: Review a submission');
  });

  it('an open tutorial survives a move inside its page and ends with the page', async () => {
    const label = await open('teacher', DETAIL);
    document.querySelector<HTMLElement>('[data-tutorial-button]')!.click();
    const dialog = () => document.querySelector<HTMLDialogElement>('[data-tutorial-dialog]');
    expect(dialog()!.open).toBeTrue();
    await label(`${DETAIL}?tab=2`);
    expect(dialog()!.open).withContext('only the address changed').toBeTrue();
    await label(CREATE);
    expect(dialog()!.open).withContext('another page').toBeFalse();
    await label('/teacher/dashboard');
    expect(dialog()).toBeNull();
  });

  it('never shows a student anything, on the student pages or on a teacher address', async () => {
    const teacher = await open('teacher', CREATE);
    expect(await teacher(CREATE)).withContext('the same address for a teacher').not.toBeNull();
    TestBed.resetTestingModule();
    const label = await open('student', '/student/dashboard');
    for (const url of [...urls(STUDENT_ROUTE).filter(u => u.startsWith('/student')), CREATE, DETAIL]) expect(await label(url)).withContext(url).toBeNull();
  });
});
