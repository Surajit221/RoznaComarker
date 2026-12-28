// The Terms of Use and Privacy Policy pages (the supplied documents as Angular pages): no placeholder left, the real contact details,
// anchors (inside the page and from the other document), the contents list and its highlight, printing, back to top, title and
// description, and clean-up on leaving. Written before the pages (each fails on the old pages).
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Location } from '@angular/common';
import { provideLocationMocks } from '@angular/common/testing';
import { Meta, Title } from '@angular/platform-browser';
import { NavigationEnd, Event as RouterEvent, Router, Scroll, provideRouter, withInMemoryScrolling } from '@angular/router';
import { Subject } from 'rxjs';
import { RouterTestingHarness } from '@angular/router/testing';
import { TncPage } from '../tnc-page/tnc-page';
import { PpPage } from '../pp-page/pp-page';
import { AI_PROVIDERS } from './legal-providers';

@Component({ template: '<p>home</p>', standalone: true })
class HomeStub {}

const ROUTES = [
  { path: '', component: HomeStub },
  { path: 'terms', component: TncPage },
  { path: 'term-and-condition', component: TncPage },
  { path: 'privacy', component: PpPage },
  { path: 'privacy-policy', component: PpPage },
];
const PAGES = [
  { url: '/terms', name: 'Terms of Use', title: 'Terms of Use · Rubrilo', description: 'The terms that govern the use of Rubrilo' },
  { url: '/privacy', name: 'Privacy Policy', title: 'Privacy Policy · Rubrilo', description: 'How Rubrilo collects, uses and protects' },
];
const settle = async () => { for (let i = 0; i < 4; i++) { await new Promise(resolve => setTimeout(resolve)); } };

/** A stand-in IntersectionObserver: records what is observed and lets a test report a section as visible. */
class FakeObserver {
  static last: FakeObserver | null = null;
  observed: Element[] = [];
  disconnect = jasmine.createSpy('disconnect');
  constructor(readonly callback: IntersectionObserverCallback) { FakeObserver.last = this; }
  observe(target: Element) { this.observed.push(target); }
  unobserve() { /* not used */ }
  takeRecords() { return []; }
  show(target: Element) { this.callback([{ isIntersecting: true, target } as unknown as IntersectionObserverEntry], this as unknown as IntersectionObserver); }
}

describe('Legal pages (Terms of Use, Privacy Policy)', () => {
  let realObserver: typeof IntersectionObserver;
  let scrollIntoView: jasmine.Spy;
  // A link the page fails to handle must fail its test, not reload the test page: this last listener records whether the page
  // cancelled the click, then cancels it.
  let pageCancelled: boolean | null = null;
  const stopRealNavigation = (event: Event) => { pageCancelled = event.defaultPrevented; event.preventDefault(); };
  beforeEach(() => { pageCancelled = null; document.addEventListener('click', stopRealNavigation); });
  afterEach(() => document.removeEventListener('click', stopRealNavigation));

  beforeEach(() => {
    realObserver = window.IntersectionObserver;
    (window as unknown as { IntersectionObserver: unknown }).IntersectionObserver = FakeObserver;
    FakeObserver.last = null;
    scrollIntoView = spyOn(Element.prototype, 'scrollIntoView');
    TestBed.configureTestingModule({ providers: [provideRouter(ROUTES, withInMemoryScrolling({ scrollPositionRestoration: 'enabled' })), provideLocationMocks()] });
  });
  afterEach(() => { (window as unknown as { IntersectionObserver: unknown }).IntersectionObserver = realObserver; });

  let shared: RouterTestingHarness | null = null;
  afterEach(() => { shared = null; });
  /** Opens an address (one harness per test, reused by later calls in the same test). */
  async function open(url: string) {
    const harness = shared ??= await RouterTestingHarness.create();
    await harness.navigateByUrl(url);
    harness.detectChanges();
    await settle();
    harness.detectChanges();
    return { harness, root: harness.routeNativeElement as HTMLElement };
  }

  for (const page of PAGES) {
    describe(page.name, () => {
      it('shows no placeholder: no [bracketed] text, no highlighted fill-ins, no template values', async () => {
        const { root } = await open(page.url);
        const text = root.textContent!.replace(/\s+/g, ' ');
        expect(text).toContain(page.name);
        expect(text.match(/\[[^\]]*\]/g)).withContext('bracketed text').toBeNull();
        expect(root.querySelector('mark')).withContext('highlighted fill-in').toBeNull();
        // No trial of a paid plan is offered; the names of the free try's three browser entries are the one place for that word.
        const own = text.replace('comarker:free-trial-visitor', '').replace('comarker:free-trial-token', '').replace('comarker:free-trial-keep-intent', '');
        for (const banned of ['yourdomain', 'your-website', 'e.g. Stripe', 'Stripe', 'Company legal name', 'registered address', 'commercial registration',
          'CR number', 'country of registration', 'DPO', 'data protection officer', 'Representative', 'Cookie settings', 'sub-processor',
          'trademark', '17 December', '90 days', '35 days', 'and renew automatically', 'paid plans renew until you cancel', 'trial', 'online dispute-resolution']) {
          expect(own.toLowerCase()).withContext(banned).not.toContain(banned.toLowerCase());
        }
        expect(Array.from(root.querySelectorAll('td')).some(cell => cell.textContent!.trim() === 'Analytics')).withContext('analytics row').toBeFalse();
        expect(root.querySelector('[data-effective]')?.textContent).toBe('18 December 2026');
        expect(root.querySelector('[data-updated]')?.textContent).toBe('18 December 2026');
      });

      it('uses only the real contact details: support@roznahub.com and WhatsApp https://wa.me/96890188959', async () => {
        const { root } = await open(page.url);
        const texts: string[] = [];
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) texts.push(walker.currentNode.textContent ?? '');
        const emails = new Set(texts.join(' ').match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g));
        expect([...emails]).toEqual(['support@roznahub.com']);
        const mailtos = Array.from(root.querySelectorAll<HTMLAnchorElement>('a[href^="mailto:"]'));
        expect(mailtos.length).toBeGreaterThan(1);
        mailtos.forEach(link => expect(link.getAttribute('href')).toBe('mailto:support@roznahub.com'));
        expect(root.querySelector('[data-contact-email]')?.getAttribute('href')).toBe('mailto:support@roznahub.com');
        const whatsapp = root.querySelector<HTMLAnchorElement>('[data-contact-whatsapp]')!;
        expect(whatsapp.getAttribute('href')).toBe('https://wa.me/96890188959');
        expect(whatsapp.textContent!.trim()).toBe('+968 90188959');
        expect(whatsapp.target).toBe('_blank');
        expect(whatsapp.rel).toContain('noopener');
        expect(whatsapp.getAttribute('aria-label')).toBe('WhatsApp +968 90188959 (opens in a new tab)');
        expect(Array.from(root.querySelectorAll('a[href*="wa.me"]')).map(a => a.getAttribute('href'))).toEqual(['https://wa.me/96890188959']);
      });

      it('has no inline script or inline handler, and shows the app logo (not an embedded image) as a link home', async () => {
        const { root } = await open(page.url);
        expect(root.querySelector('script')).toBeNull();
        for (const element of Array.from(root.querySelectorAll('*'))) {
          const inline = Array.from(element.attributes).filter(attribute => /^on/i.test(attribute.name)).map(attribute => attribute.name);
          expect(inline).withContext(element.tagName).toEqual([]);
        }
        expect(root.innerHTML).not.toContain('data:image');
        const home = root.querySelector<HTMLAnchorElement>('header.bar a[aria-label="Rubrilo home"]')!;
        expect(home.getAttribute('href')).toBe('/');
        expect(home.querySelector('img')?.getAttribute('src')).toBe('logo_and_icon/logo/rubrilo-logo-horizontal-fullcolor@512w.png');
        const tabs = Array.from(root.querySelectorAll<HTMLAnchorElement>('header.bar nav a'));
        expect(tabs.map(tab => [tab.textContent!.trim(), tab.getAttribute('href'), tab.getAttribute('aria-current')])).toEqual([
          ['Terms of Use', '/terms', page.url === '/terms' ? 'page' : null], ['Privacy Policy', '/privacy', page.url === '/privacy' ? 'page' : null]]);
      });

      it('builds the contents list from the sections: same titles, in order, each pointing at its section on this page', async () => {
        const { root } = await open(page.url);
        const sections = Array.from(root.querySelectorAll<HTMLElement>('main section[id]'));
        const links = Array.from(root.querySelectorAll<HTMLAnchorElement>('nav.toc a'));
        expect(sections.length).toBeGreaterThan(10);
        expect(links.map(link => link.getAttribute('href'))).toEqual(sections.map(section => `${page.url}#${section.id}`));
        expect(links.map(link => link.textContent!.trim())).toEqual(sections.map(section => section.querySelector('h2')!.textContent!.trim()));
      });

      it('a contents link scrolls to its section, writes the #id into the address and moves the focus, without a navigation', async () => {
        const { root } = await open(page.url);
        const router = TestBed.inject(Router), location = TestBed.inject(Location);
        const navigate = spyOn(router, 'navigateByUrl').and.callThrough();
        scrollIntoView.calls.reset();
        const link = Array.from(root.querySelectorAll<HTMLAnchorElement>('nav.toc a'))[3];
        const id = link.getAttribute('href')!.split('#')[1];
        const click = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
        link.dispatchEvent(click);
        expect(pageCancelled).toBeTrue();
        expect(scrollIntoView).toHaveBeenCalledTimes(1);
        expect((scrollIntoView.calls.mostRecent().object as HTMLElement).id).toBe(id);
        expect(location.path(true)).toBe(`${page.url}#${id}`);
        expect(document.activeElement).toBe(root.querySelector(`section[id="${id}"] h2`));
        expect(navigate).not.toHaveBeenCalled();
      });

      it('a ctrl-click on a contents link is left to the browser (new tab)', async () => {
        const { root } = await open(page.url);
        scrollIntoView.calls.reset();
        const click = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ctrlKey: true });
        root.querySelector<HTMLAnchorElement>('nav.toc a')!.addEventListener('click', event => event.preventDefault(), { once: true });
        root.querySelector<HTMLAnchorElement>('nav.toc a')!.dispatchEvent(click);
        expect(scrollIntoView).not.toHaveBeenCalled();
      });

      it('the skip link moves to the text', async () => {
        const { root } = await open(page.url);
        scrollIntoView.calls.reset();
        root.querySelector<HTMLAnchorElement>('a.skip')!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        expect(pageCancelled).toBeTrue();
        expect((scrollIntoView.calls.mostRecent().object as HTMLElement).id).toBe('content');
        expect(document.activeElement).toBe(root.querySelector('main#content'));
      });

      it('highlights the section being read, and on leaving disconnects the observer and stops listening to scrolling', async () => {
        const removed = spyOn(window, 'removeEventListener').and.callThrough();
        const { root, harness } = await open(page.url);
        const observer = FakeObserver.last!;
        const sections = Array.from(root.querySelectorAll('main section[id]'));
        expect(observer.observed).toEqual(sections);
        observer.show(sections[2]);
        harness.detectChanges();
        const links = Array.from(root.querySelectorAll<HTMLAnchorElement>('nav.toc a'));
        expect(links.filter(link => link.classList.contains('on'))).toEqual([links[2]]);
        expect(links[2].getAttribute('aria-current')).toBe('location');
        expect(links[1].getAttribute('aria-current')).toBeNull();
        await harness.navigateByUrl('/');
        expect(observer.disconnect).toHaveBeenCalled();
        expect(removed.calls.allArgs().some(([type]) => type === 'scroll')).toBeTrue();
      });

      it('the Print button opens the browser print dialog', async () => {
        const print = spyOn(window, 'print');
        const { root } = await open(page.url);
        root.querySelector<HTMLButtonElement>('button[data-print]')!.click();
        expect(print).toHaveBeenCalledTimes(1);
      });

      it('back to top appears after scrolling down and scrolls to the top', async () => {
        const scrollTo = spyOn(window, 'scrollTo');
        const { root, harness } = await open(page.url);
        expect(root.querySelector('[data-top]')).toBeNull();
        Object.defineProperty(window, 'scrollY', { configurable: true, get: () => 900 });
        try {
          window.dispatchEvent(new Event('scroll'));
          harness.detectChanges();
          const top = root.querySelector<HTMLButtonElement>('[data-top]')!;
          expect(top.getAttribute('aria-label')).toBe('Back to top');
          top.click();
          expect(scrollTo.calls.mostRecent().args[0] as unknown).toEqual(jasmine.objectContaining({ top: 0 }));
        } finally { delete (window as unknown as { scrollY?: number }).scrollY; }
      });

      it('the contents toggle (narrow screens) opens and closes, with aria-expanded', async () => {
        const { root, harness } = await open(page.url);
        const toggle = root.querySelector<HTMLButtonElement>('button.tocBtn')!;
        expect(toggle.getAttribute('aria-expanded')).toBe('false');
        toggle.click(); harness.detectChanges();
        expect(toggle.getAttribute('aria-expanded')).toBe('true');
        expect(root.querySelector('nav.toc')!.classList).toContain('open');
        toggle.click(); harness.detectChanges();
        expect(toggle.getAttribute('aria-expanded')).toBe('false');
      });

      it('on a narrow screen, a link in the open contents list closes the list BEFORE scrolling (the section must not move after)', async () => {
        spyOnProperty(window, 'innerWidth').and.returnValue(360);
        const { root, harness } = await open(page.url);
        root.querySelector<HTMLButtonElement>('button.tocBtn')!.click(); harness.detectChanges();
        const list = root.querySelector('nav.toc')!;
        expect(list.classList).toContain('open');
        const openWhenScrolled: boolean[] = [];
        scrollIntoView.calls.reset();
        scrollIntoView.and.callFake(() => { openWhenScrolled.push(list.classList.contains('open')); });
        const link = Array.from(root.querySelectorAll<HTMLAnchorElement>('nav.toc a'))[2];
        const id = link.getAttribute('href')!.split('#')[1];
        link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
        expect(pageCancelled).toBeTrue();
        await settle(); harness.detectChanges(); await settle();
        expect(openWhenScrolled).toEqual([false]);
        expect((scrollIntoView.calls.mostRecent().object as HTMLElement).id).toBe(id);
        expect(root.querySelector<HTMLButtonElement>('button.tocBtn')!.getAttribute('aria-expanded')).toBe('false');
        expect(TestBed.inject(Location).path(true)).toBe(`${page.url}#${id}`);
        expect(document.activeElement).toBe(root.querySelector(`section[id="${id}"] h2`));
      });

      it('sets its own title and description, and puts the previous ones back on leaving', async () => {
        const title = TestBed.inject(Title), meta = TestBed.inject(Meta);
        title.setTitle('Rubrilo'); meta.updateTag({ name: 'description', content: 'App description' });
        const { harness } = await open(page.url);
        expect(title.getTitle()).toBe(page.title);
        expect(meta.getTag('name="description"')?.content).toContain(page.description);
        await harness.navigateByUrl('/');
        expect(title.getTitle()).toBe('Rubrilo');
        expect(meta.getTag('name="description"')?.content).toBe('App description');
      });
    });
  }

  // The router's own jump to the top (scrollPositionRestoration) starts only when the app boots, so these unit tests cannot see it:
  // the browser QA (scripts/qa-legal-pages.cjs) checks that the section is still in view after it. Here: the section is scrolled to
  // and its heading takes the focus, on load, and again when the router reports its Scroll event with the anchor.
  it('opening an address with a #id scrolls to that section and focuses its heading (/privacy#children, /terms#ai, /privacy-policy#retention)', async () => {
    let order: string[] = [];
    scrollIntoView.and.callFake(function (this: HTMLElement) { order.push(this.id); });
    for (const [url, id] of [['/privacy#children', 'children'], ['/terms#ai', 'ai'], ['/privacy-policy#retention', 'retention']]) {
      order = [];
      const { root } = await open(url);
      await new Promise(resolve => setTimeout(resolve, 50));
      expect(order).withContext(url).toContain(id);
      expect(document.activeElement).withContext(url).toBe(root.querySelector(`section[id="${id}"] h2`));
      await open('/');
    }
  });

  // In the app, the router hands its Scroll event to Router.events subscribers (this page) BEFORE its own RouterScroller jumps to the
  // top in the same dispatch (the Router subscribed first). The RouterScroller is not started in TestBed, so a stand-in subscribed
  // after the page plays its part: the page's scroll must come after that jump, or the reader is left at the top.
  it('when the router reports its Scroll event, the page scrolls to the anchor AFTER the router\'s jump to the top', async () => {
    const { root } = await open('/privacy');
    const router = TestBed.inject(Router), order: string[] = [];
    const routerScroller = router.events.subscribe(event => { if (event instanceof Scroll) order.push('top'); });
    scrollIntoView.calls.reset();
    scrollIntoView.and.callFake(function (this: HTMLElement) { order.push(this.id); });
    (router.events as Subject<RouterEvent>).next(new Scroll(new NavigationEnd(9, '/privacy#cookies', '/privacy#cookies'), null, 'cookies'));
    await settle();
    routerScroller.unsubscribe();
    expect(order).toEqual(['top', 'cookies']);
    expect(document.activeElement).toBe(root.querySelector('section[id="cookies"] h2'));
  });

  it('a link to the other document lands on the right section (Terms → Privacy Policy #children)', async () => {
    const { harness } = await open('/terms');
    const link = (harness.routeNativeElement as HTMLElement).querySelector<HTMLAnchorElement>('a[href="/privacy#children"]')!;
    expect(link).withContext('link to /privacy#children').not.toBeNull();
    scrollIntoView.calls.reset();
    link.click();
    await settle(); await new Promise(resolve => setTimeout(resolve, 50));
    harness.detectChanges();
    expect(TestBed.inject(Location).path(true)).toBe('/privacy#children');
    expect(scrollIntoView.calls.all().some(call => (call.object as HTMLElement).id === 'children')).toBeTrue();
  });

  it('the older addresses show the same documents', async () => {
    const terms = await open('/term-and-condition');
    expect(terms.harness.routeDebugElement!.componentInstance).toBeInstanceOf(TncPage);
    expect(terms.root.querySelector('h1')?.textContent).toBe('Terms of Use');
    const privacy = await open('/privacy-policy');
    expect(privacy.harness.routeDebugElement!.componentInstance).toBeInstanceOf(PpPage);
    expect(privacy.root.querySelector('h1')?.textContent).toBe('Privacy Policy');
  });

  it('Privacy Policy: retention, providers, transfers and the AI wording match the owner\'s decisions', async () => {
    const { root } = await open('/privacy');
    const text = root.textContent!.replace(/\s+/g, ' ');
    expect(text).toContain('we delete or anonymise it after we verify your identity, within 30 days, except records the law requires us to keep');
    expect(text).toContain('typically 7 to 10 years');
    expect(text).toContain('For a limited time, then overwritten or deleted');
    expect(text).toContain('hosting and storage (Hostinger, virtual private server), our database (MongoDB Atlas)');
    expect(text).toContain('email delivery (Hostinger SMTP)');
    expect(text).toContain('payment processing (PayPal)');
    expect(text).toContain('the AI, text-recognition, speech-to-text, grammar-checking, plagiarism-checking and image-search services listed under How our AI works with your data, payment processing (PayPal), email delivery (Hostinger SMTP) and support by email and WhatsApp.');
    expect(text).toContain('Separation of data between classes and Institutions, and logging and monitoring. Our database provider may keep backups for a limited time.');
    expect(text).not.toMatch(/in line with the EU AI Act|Clear labelling|Global Privacy Control|GPC|school official|regular backups|customer support tools/);
    expect(text).toContain('where our hosting, database, AI and other outside service providers operate');
    expect(text).toContain('We do not use your content to train our own AI models. Our AI providers process content to return results to us, under their own terms.');
    expect(text).not.toContain('general-purpose AI models');
    expect(text).not.toMatch(/contractually prohibited/i);
  });

  it('Privacy Policy: the outside services that receive content are exactly the confirmed list, in plain words', async () => {
    const { root } = await open('/privacy');
    const list = root.querySelector('section[id="ai"] [data-outside-services]');
    expect(list).withContext('list in "How our AI works with your data"').toBeTruthy();
    expect(Array.from(list!.querySelectorAll('li')).map(li => li.textContent!.replace(/\s+/g, ' ').trim())).toEqual([
      'OpenRouter: AI feedback and marking (it routes requests to the underlying AI models, including Google Gemini).',
      'Google Cloud Vision: reading handwriting from images.',
      'LanguageTool (the public LanguageTool service): grammar checks; the text being checked is sent to it.',
      'Copyleaks and Copyscape: plagiarism checks.',
      'ElevenLabs (via OpenRouter): turns speaking recordings into text; recordings are sent to it, and zero data retention is requested.',
      'Unsplash: image search; only the search words are sent.',
      'WhatsApp (Meta): support messages; used only if you contact us there.',
    ]);
    expect(AI_PROVIDERS.map(service => service.name)).toEqual(['OpenRouter', 'Google Cloud Vision', 'LanguageTool (the public LanguageTool service)', 'Copyleaks and Copyscape',
      'ElevenLabs (via OpenRouter)', 'Unsplash', 'WhatsApp (Meta)']);
    const section = root.querySelector('section[id="ai"]')!.textContent!.replace(/\s+/g, ' ');
    expect(section).toContain('Student voice recordings for speaking tasks leave our servers for this purpose: they are sent to be turned into text.');
    expect(section).toContain('Our pages also use icons and fonts loaded from third-party servers (unpkg and Google Fonts).');
    expect(section).not.toMatch(/zero data retention is (guaranteed|ensured)|no data is (kept|retained)/i);
  });

  it('neither page claims compliance with a law: the laws are named as ones the Policy is written with in mind', async () => {
    for (const url of ['/privacy', '/terms']) {
      const { root } = await open(url);
      expect(root.textContent!.replace(/\s+/g, ' ')).withContext(url)
        .not.toMatch(/written to meet|designed to (meet|comply)|(fully )?complian(t|ce) with|complies with|meets the requirements/i);
    }
    const { root } = await open('/privacy');
    expect(root.textContent!.replace(/\s+/g, ' ')).toContain('It is written with these laws in mind: the EU and UK General Data Protection Regulation (GDPR), '
      + 'the Sultanate of Oman Personal Data Protection Law (Royal Decree 6/2022) and its Executive Regulation, the California Consumer Privacy Act as amended (CCPA/CPRA), '
      + 'the US Children’s Online Privacy Protection Act (COPPA), the US Family Educational Rights and Privacy Act (FERPA) for schools that use us, and the transparency rules of the EU AI Act.');
  });

  it('neither page names a provider that is not in use, or claims a contract about providers\' use of data', async () => {
    for (const url of ['/privacy', '/terms']) {
      const { root } = await open(url);
      const text = root.textContent!.replace(/\s+/g, ' ');
      expect(text).withContext(url).not.toMatch(/OpenAI|Anthropic|Groq|Deepgram/);
      expect(text).withContext(url).not.toMatch(/contracts? (that|which) (protect|limit|prohibit)/i);
    }
    const { root } = await open('/terms');
    expect(root.textContent!.replace(/\s+/g, ' ')).toContain('Some AI features are powered by outside providers, listed in our Privacy Policy, that process content to return results to us, under their own terms.');
  });

  it('Terms of Use: prepaid plans, credits and the 30-day deletion match the owner\'s decisions', async () => {
    const { root } = await open('/terms');
    const text = root.textContent!.replace(/\s+/g, ' ');
    expect(text).toContain('do not renew automatically');
    expect(text).toContain('A new price applies to new purchases. A running auto-renewal keeps the price you agreed to until you cancel it or change plan.');
    expect(text).toContain('Purchased Credits do not expire while your account exists.');
    expect(text).toContain('a plan started on the 28th runs to the end of the 28th of the next month, and included Credits reset on the 29th');
    expect(text).toContain('A monthly plan gets new included Credits only when you buy another period.');
    expect(text).toContain('When you upgrade, included Credits you have already used in the current period are subtracted from the new plan’s Credits until the next reset.');
    expect(text).toContain('payment provider PayPal');
    expect(text).toContain('USD 100');
    expect(text).toContain('the laws of the Sultanate of Oman');
    expect(text).toContain('The courts of Muscat, Sultanate of Oman');
    expect(text).toContain('we delete or anonymise your data after we verify your identity, within 30 days');
    expect(text).toContain('We do not use your content to train our own AI models. Our AI providers process content to return results to us, under their own terms.');
    expect(text).toContain('© 2026 Rubrilo.');
  });

});
