// The legal pages' addresses in the real app routes: /terms and /privacy, and the older /term-and-condition and /privacy-policy, show
// the same pages (no redirect: the address stays), each page loaded on its own (not in the landing page's bundle), outside the
// landing layout.
import { TestBed } from '@angular/core/testing';
import { Location } from '@angular/common';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideLocationMocks } from '@angular/common/testing';
import { Route, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../../app.routes';
import { LANDINGPAGE_ROUTE } from './landing-page.route';
import { TncPage } from './tnc-page/tnc-page';
import { PpPage } from './pp-page/pp-page';

const ADDRESSES: [string, unknown][] = [['/terms', TncPage], ['/term-and-condition', TncPage], ['/privacy', PpPage], ['/privacy-policy', PpPage]];

describe('Legal page routes', () => {
  beforeEach(() => TestBed.configureTestingModule({ providers: [provideRouter(routes), provideLocationMocks(), provideHttpClient(), provideHttpClientTesting()] }));

  for (const [url, page] of ADDRESSES) {
    it(`${url} shows the ${page === TncPage ? 'Terms of Use' : 'Privacy Policy'} at that same address`, async () => {
      const harness = await RouterTestingHarness.create();
      const shown = await harness.navigateByUrl(url);
      expect(shown).toBeInstanceOf(page as never);
      expect(TestBed.inject(Location).path()).toBe(url);
      expect(harness.routeNativeElement?.querySelector('app-navbar-no-menu-lp')).toBeNull();
    });
  }

  it('each legal address is a top-level lazily loaded page (no landing layout, nothing in the landing bundle)', () => {
    const legal = LANDINGPAGE_ROUTE.filter((route: Route) => ['terms', 'term-and-condition', 'privacy', 'privacy-policy'].includes(route.path ?? ''));
    expect(legal.map(route => route.path)).toEqual(['terms', 'term-and-condition', 'privacy', 'privacy-policy']);
    for (const route of legal) {
      expect(route.loadComponent).withContext(route.path!).toEqual(jasmine.any(Function));
      expect(route.component).withContext(route.path!).toBeUndefined();
      expect(route.redirectTo).withContext(route.path!).toBeUndefined();
    }
    const nested = LANDINGPAGE_ROUTE.flatMap(route => route.children ?? []).map(route => route.path);
    expect(nested).not.toContain('term-and-condition');
    expect(nested).not.toContain('privacy-policy');
  });
});
