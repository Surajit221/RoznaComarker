import { ComponentFixture, TestBed } from '@angular/core/testing';

import { LandingPage } from './landing-page';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { environment } from '../../../environments/environment';

describe('LandingPage', () => {
  let component: LandingPage;
  let fixture: ComponentFixture<LandingPage>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [LandingPage],
      providers: [provideHttpClient(), provideHttpClientTesting()]
    })
    .compileComponents();

    fixture = TestBed.createComponent(LandingPage);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('shows the guest records banner under the hero text only while guest submission is on', async () => {
    const http = TestBed.inject(HttpTestingController);
    http.expectOne(`${environment.apiUrl}/guest/status`).flush({ success: true, data: { enabled: true } });
    await fixture.whenStable(); fixture.detectChanges();
    const banner = fixture.nativeElement.querySelector('#home [data-guest-records-banner]') as HTMLElement;
    expect(banner.textContent).toContain('Submitted work without an account?');
    // Under the hero text, above the dashboard picture.
    expect(fixture.nativeElement.querySelector('#home p')!.compareDocumentPosition(banner) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(banner.compareDocumentPosition(fixture.nativeElement.querySelector('#home figure')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    http.verify();
  });

  it('hides the banner while guest submission is off', async () => {
    const http = TestBed.inject(HttpTestingController);
    http.expectOne(`${environment.apiUrl}/guest/status`).flush({ success: true, data: { enabled: false } });
    await fixture.whenStable(); fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[data-guest-records-banner]')).toBeNull();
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
});
