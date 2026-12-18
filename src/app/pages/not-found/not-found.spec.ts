import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../../app.routes';
import { NotFoundPage } from './not-found';
import { EXPECTED_HOME_LOGO_LINK, homeLogoLink } from '../../../testing/home-logo-link';

/** A made-up, unsigned backend token: only its role and expiry are read in the browser. */
function signIn(role: string | null): void {
  const payload = btoa(JSON.stringify({ ...(role ? { role } : {}), exp: Math.floor(Date.now() / 1000) + 3600 })).replace(/=+$/u, '');
  localStorage.setItem('backend_jwt', `e30.${payload}.made-up`);
}

describe('NotFoundPage', () => {
  afterEach(() => localStorage.removeItem('backend_jwt'));

  async function render() {
    await TestBed.configureTestingModule({ imports: [NotFoundPage], providers: [provideRouter([])] }).compileComponents();
    const fixture = TestBed.createComponent(NotFoundPage); fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    return { el, links: Array.from(el.querySelectorAll('.content-card a')).map(a => [a.textContent!.trim(), a.getAttribute('href')]) };
  }

  it('signed out: says the page does not exist, with links to the home page and to sign in', async () => {
    const { el, links } = await render();
    expect(el.querySelector('h1')?.textContent).toContain('Page not found');
    expect(links).toEqual([['Go to the home page', '/'], ['Sign in', '/login']]);
  });

  for (const [role, target] of [['teacher', '/teacher/my-classes'], ['student', '/student/my-classes'], ['admin', '/admin/credits']]) {
    it(`signed in as ${role}: a link back to ${target}`, async () => {
      signIn(role);
      const { links } = await render();
      expect(links).toEqual([['Back to your classes', target], ['Go to the home page', '/']].map(([text, href]) =>
        role === 'admin' && href !== '/' ? ['Back to the admin pages', href] : [text, href]) as string[][]);
    });
  }

  it('signed in without a role yet: the link goes to choosing a role', async () => {
    signIn(null);
    const { links } = await render();
    expect(links[0]).toEqual(['Choose your role', '/select-role']);
  });

  it('the logo links to the home page', async () => {
    const { el } = await render();
    expect(homeLogoLink(el.querySelector('app-public-brand'))).withContext('not found').toEqual(EXPECTED_HOME_LOGO_LINK);
  });

  it('the heading takes the focus, so a screen reader announces it', async () => {
    const { el } = await render();
    await new Promise(resolve => setTimeout(resolve));
    expect(document.activeElement === el.querySelector('h1') || el.querySelector('h1')?.getAttribute('tabindex') === '-1').toBeTrue();
  });
});

describe('Unknown addresses', () => {
  it('show the not-found page at the address that was typed, instead of sending everyone to sign in', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/no-such-page/at-all');
    expect(harness.routeNativeElement?.textContent).toContain('Page not found');
    expect(TestBed.inject(Router).url).toBe('/no-such-page/at-all');
  });

  it('the wildcard route is the last route and is not a redirect', () => {
    const last = routes[routes.length - 1];
    expect(last.path).toBe('**');
    expect(last.redirectTo).toBeUndefined();
  });
});
