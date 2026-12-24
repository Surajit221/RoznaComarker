import { ComponentFixture, TestBed } from '@angular/core/testing';

import { LandingPage } from './landing-page';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { environment } from '../../../environments/environment';
import { DISMISSED_KEY } from '../../components/lp/guest-records-banner/guest-records-banner';
import { removeStorage } from '../../auth/safe-browser-storage';
import { Router, provideRouter } from '@angular/router';

describe('LandingPage', () => {
  let component: LandingPage;
  let fixture: ComponentFixture<LandingPage>;

  beforeEach(async () => {
    localStorage.removeItem('backend_jwt'); removeStorage(DISMISSED_KEY);
    await TestBed.configureTestingModule({
      imports: [LandingPage],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])]
    })
    .compileComponents();

    fixture = TestBed.createComponent(LandingPage);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('shows the guest records strip above the hero while guest submission is on; after the X the focus goes to the page heading', async () => {
    const http = TestBed.inject(HttpTestingController);
    http.expectOne(`${environment.apiUrl}/guest/status`).flush({ success: true, data: { enabled: true } });
    http.expectOne(`${environment.apiUrl}/trial/status`).flush({ success: true, data: { enabled: false, available: false } });
    await fixture.whenStable(); fixture.detectChanges();
    const banner = fixture.nativeElement.querySelector('[data-guest-records-banner]') as HTMLElement;
    const hero = fixture.nativeElement.querySelector('#home') as HTMLElement;
    expect(hero.contains(banner)).toBeFalse();
    expect(banner.compareDocumentPosition(hero) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    (banner.querySelector('[data-dismiss]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[data-guest-records-banner]')).toBeNull();
    expect(document.activeElement).toBe(hero.querySelector('h1'));
    removeStorage(DISMISSED_KEY);
    http.verify();
  });

  it('hides the banner while guest submission is off', async () => {
    const http = TestBed.inject(HttpTestingController);
    http.expectOne(`${environment.apiUrl}/guest/status`).flush({ success: true, data: { enabled: false } });
    http.expectOne(`${environment.apiUrl}/trial/status`).flush({ success: true, data: { enabled: false, available: false } });
    await fixture.whenStable(); fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[data-guest-records-banner]')).toBeNull();
  });

  describe('the hero buttons', () => {
    let http: HttpTestingController;
    beforeEach(() => {
      http = TestBed.inject(HttpTestingController);
      http.expectOne(`${environment.apiUrl}/guest/status`).flush({ success: true, data: { enabled: false } });
    });
    const trial = () => http.expectOne(`${environment.apiUrl}/trial/status`);
    const button = () => fixture.nativeElement.querySelector('[data-try-for-free]') as HTMLAnchorElement | null;
    const settle = async () => { await fixture.whenStable(); fixture.detectChanges(); };
    const heroParts = () => [...(fixture.nativeElement.querySelector('#home .text-center') as HTMLElement).children].map(child => child.tagName);
    const row = () => fixture.nativeElement.querySelector('#home [data-hero-actions]') as HTMLElement | null;
    /** Text and link of every button in the row, in order. */
    const rowLinks = () => [...row()!.querySelectorAll('a')].map(link => [link.textContent!.trim(), link.getAttribute('href')]);
    const pictureTop = () => (fixture.nativeElement.querySelector('#home figure') as HTMLElement).getBoundingClientRect().top;

    it('puts "Try a Sample" (to /try) beside "Get Started" (to /login), in one row between the introduction and the picture, when a free try is available', async () => {
      expect(button()).toBeNull();
      trial().flush({ success: true, data: { enabled: true, available: true } }); await settle();
      expect(button()!.textContent!.trim()).toBe('Try a Sample');
      expect(row()!.contains(button())).toBeTrue();
      expect(rowLinks()).toEqual([['Get Started', '/login'], ['Try a Sample', '/try']]);
      expect(heroParts()).toEqual(['H1', 'P', 'DIV', 'FIGURE']);
    });

    it('moves nothing when "Try a Sample" appears: the row and the picture keep their place and height', async () => {
      const req = trial();
      // Let the guest strip's own (already sent) answer land first: while it waits it holds its place, which is not ours to measure.
      await new Promise(resolve => setTimeout(resolve));
      fixture.detectChanges();
      expect(rowLinks()).withContext('before the status answer').toEqual([['Get Started', '/login']]);
      const before = { top: pictureTop(), height: row()!.getBoundingClientRect().height };
      req.flush({ success: true, data: { enabled: true, available: true } }); await settle();
      expect(button()).not.toBeNull();
      const widths = `window ${innerWidth} px, row ${row()!.getBoundingClientRect().width} px, buttons ${[...row()!.querySelectorAll('a')].map(link => link.getBoundingClientRect().width).join(' + ')} px`;
      expect(pictureTop()).withContext(widths).toBe(before.top);
      expect(row()!.getBoundingClientRect().height).toBe(before.height);
    });

    for (const [name, data] of [['off', { enabled: false, available: false }], ['on but unavailable', { enabled: true, available: false }],
      ['answered with something else', { enabled: true, available: 'yes' }], ['answered without data', undefined]] as const) {
      it(`shows only "Get Started" (to /login) while the trial is ${name}`, async () => {
        trial().flush({ success: true, data }); await settle();
        expect(button()).toBeNull();
        expect(rowLinks()).toEqual([['Get Started', '/login']]);
        expect(heroParts()).toEqual(['H1', 'P', 'DIV', 'FIGURE']);
        expect(fixture.nativeElement.textContent).not.toContain('Try a Sample');
      });
    }

    it('shows only "Get Started" when the status cannot be read', async () => {
      trial().flush('x', { status: 500, statusText: 'Server Error' }); await settle();
      expect(button()).toBeNull();
      expect(rowLinks()).toEqual([['Get Started', '/login']]);
    });

    it('narrows the buttons and their gap below 640 px (so both fit on a 360 px phone) and keeps them as they were from 640 px up', async () => {
      trial().flush({ success: true, data: { enabled: true, available: true } }); await settle();
      const links = [...row()!.querySelectorAll('a')] as HTMLElement[];
      expect(links.length).toBe(2);
      // Below 640 px: 16 px side padding and an 8 px gap. Karma's window is wider, so these are read from the classes.
      for (const link of links) expect([...link.classList]).withContext(link.textContent!.trim()).toEqual(jasmine.arrayContaining(['px-4', 'sm:px-6']));
      expect([...row()!.classList]).toEqual(jasmine.arrayContaining(['gap-2', 'sm:gap-4']));
      // From 640 px up the look is unchanged: 24 px side padding (btn-3d-style) and a 16 px gap, read from the page.
      expect(innerWidth).withContext('karma window must be at least 640 px wide for this part').toBeGreaterThanOrEqual(640);
      for (const link of links) {
        expect([getComputedStyle(link).paddingLeft, getComputedStyle(link).paddingRight]).withContext(link.textContent!.trim()).toEqual(['24px', '24px']);
      }
      expect(getComputedStyle(row()!).columnGap).toBe('16px');
    });

    it('opens the sign-in page from the hero "Get Started"', async () => {
      trial().flush({ success: true, data: { enabled: false, available: false } }); await settle();
      const navigate = spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);
      (row()!.querySelector('a') as HTMLAnchorElement).click();
      expect(navigate).toHaveBeenCalledTimes(1);
      expect(String(navigate.calls.mostRecent().args[0])).toBe('/login');
    });
  });

  it('the "Get Started Today" button at the bottom opens the sign-in page', () => {
    const section = fixture.nativeElement.querySelector('section[aria-labelledby="cta-heading"]') as HTMLElement;
    const links = [...section.querySelectorAll('a, button')] as HTMLElement[];
    expect(links.length).toBe(1);
    expect(links[0].tagName).toBe('A');
    expect(links[0].textContent!.trim()).toBe('Get Started');
    expect(links[0].getAttribute('href')).toBe('/login');
    expect(links[0].getAttribute('aria-label')).toBe('Get started with Rubrilo');
    const navigate = spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);
    links[0].click();
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(String(navigate.calls.mostRecent().args[0])).toBe('/login');
  });

  it('shows the whole dashboard picture: the green section starts below it, not over it', () => {
    const img = (fixture.nativeElement.querySelector('#home picture img') as HTMLImageElement).getBoundingClientRect();
    const green = (fixture.nativeElement.querySelector('#about-us') as HTMLElement).getBoundingClientRect();
    // The height the picture takes at its width (1637 x 961), whether or not the file has loaded yet.
    const bottom = img.top + img.width * 961 / 1637;
    expect(img.width).toBeGreaterThan(100);
    expect(green.top).toBeGreaterThanOrEqual(Math.floor(bottom));
  });

  it('promises nothing it cannot prove: the card reads "Built for Real Classrooms" with a plain line, and nothing says "guaranteed"', () => {
    const root = fixture.nativeElement as HTMLElement;
    const card = Array.from(root.querySelectorAll('h3')).find(h => h.textContent?.trim() === 'Built for Real Classrooms');
    expect(card).withContext('card heading').toBeTruthy();
    expect(card!.nextElementSibling?.textContent?.trim()).toBe('Made for everyday marking, from one essay to a whole class.');
    expect(root.textContent).not.toMatch(/guarantee/i);
    expect(root.textContent).not.toContain('Satisfaction');
  });

  it('loads the Rubrilo hero eagerly with its real size and a WebP source', () => {
    const hero = fixture.nativeElement.querySelector('#home picture img') as HTMLImageElement;
    expect(hero.getAttribute('src')).toBe('img/landing/rubrilo-dashboard-hero.png');
    expect(hero.getAttribute('width')).toBe('1637');
    expect(hero.getAttribute('height')).toBe('961');
    expect(hero.getAttribute('loading')).toBe('eager');
    expect(hero.getAttribute('fetchpriority')).toBe('high');
    expect(hero.alt).toContain('Rubrilo');
    expect(fixture.nativeElement.querySelector('#home picture source[type="image/webp"]').getAttribute('srcset'))
      .toBe('img/landing/rubrilo-dashboard-hero.webp');
  });

  it('shows the four step screenshots in one shared 3:2 frame', () => {
    const frames = [...fixture.nativeElement.querySelectorAll('#how-it-works figure')] as HTMLElement[];
    expect(frames.length).toBe(4);
    const names = ['step-01-create-class', 'step-02-upload-essay', 'step-03-ai-analysis', 'step-04-review'];
    frames.forEach((frame, i) => {
      expect(frame.classList).toContain('landing-step-shot');
      const img = frame.querySelector('img') as HTMLImageElement;
      expect(img.getAttribute('src')).toBe(`img/landing/${names[i]}.png`);
      expect(img.getAttribute('width')).toBe('1500');
      expect(img.getAttribute('height')).toBe('1000');
      expect(img.getAttribute('loading')).toBe('lazy');
      expect(img.alt.length).toBeGreaterThan(20);
      // One WebP source for every screen size (no phone-only source pointing at files that do not exist).
      const sources = [...frame.querySelectorAll('source')];
      expect(sources.length).toBe(1);
      expect(sources[0].getAttribute('media')).toBeNull();
      expect(sources[0].getAttribute('srcset')).toBe(`img/landing/${names[i]}.webp 1500w, img/landing/${names[i]}@2x.webp 3000w`);
      expect(sources[0].getAttribute('sizes')).toBe('(min-width: 1280px) 720px, 760px');
      const style = getComputedStyle(frame);
      expect(style.aspectRatio).toBe('3 / 2');
      expect(getComputedStyle(img).objectFit).toBe('cover');
      expect(getComputedStyle(img).objectPosition).toBe('50% 0%');
    });
    const radii = new Set(frames.map(f => getComputedStyle(f).borderTopLeftRadius));
    expect(radii.size).toBe(1);
  });

  it('no longer points at the old RoznaHub screenshots', () => {
    const sources = [...fixture.nativeElement.querySelectorAll('img, source')]
      .map((el: Element) => `${el.getAttribute('src') || ''} ${el.getAttribute('srcset') || ''}`).join(' ');
    for (const old of ['hero-banner.png', 'create-new-class-screen.png', 'upload-essay-screen.png', 'steps/ai-analyze.png', 'steps/feedback.png']) {
      expect(sources).not.toContain(old);
    }
  });

  it('makes no numeric claim it cannot prove', () => {
    const text = (fixture.nativeElement as HTMLElement).textContent!;
    expect(text).not.toMatch(/80%|5,000|50\+ countries|satisfied teachers/u);
    expect(text).toContain('Save Hours of Manual Marking');
  });
});
