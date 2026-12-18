import { ComponentFixture, TestBed } from '@angular/core/testing';

import { FooterLp } from './footer-lp';
import { routedComponentProviders } from '../../../../testing/standalone-test-providers';

describe('FooterLp', () => {
  let component: FooterLp;
  let fixture: ComponentFixture<FooterLp>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [FooterLp], providers: [...routedComponentProviders()]
    })
    .compileComponents();

    fixture = TestBed.createComponent(FooterLp);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('shows the Rubrilo logo (icon + name) as ONE image (the on-teal variant on the teal footer), with no old brand', () => {
    const el = fixture.nativeElement as HTMLElement;
    const logo = el.querySelector<HTMLImageElement>('img[src="logo_and_icon/logo/rubrilo-logo-horizontal-on-teal@512w.png"]');
    expect(logo).withContext('logo rendered').not.toBeNull();
    expect(logo!.getAttribute('alt')).toBe('Rubrilo');
    expect([logo!.getAttribute('width'), logo!.getAttribute('height')]).toEqual(['512', '164']);
    expect(logo!.closest('a, h2')?.textContent?.trim()).withContext('no separate name text beside the logo').toBe('');
    expect(el.innerHTML).not.toContain('rubrilo-symbol');
    expect(el.textContent).toContain('by Rubrilo Team');
    expect(el.textContent!.split('support@roznahub.com').join('')).not.toMatch(/Rozna|Co-Marker/i);
  });

  it('has only links that go somewhere: Home, Privacy Policy, Terms of Use, and the real contact links (no "#" links)', () => {
    const links = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll<HTMLAnchorElement>('a'));
    expect(links.map(link => link.textContent!.trim().replace(/\s+/g, ' '))).toEqual(
      ['Home', 'Privacy Policy', 'Terms of Use', 'support@roznahub.com', 'WhatsApp +968 90188959']);
    expect(links.map(link => link.getAttribute('href'))).toEqual(
      ['/', '/privacy-policy', '/term-and-condition', 'mailto:support@roznahub.com', 'https://wa.me/96890188959']);
    expect(fixture.nativeElement.textContent).not.toContain('Term of Services');
    expect(fixture.nativeElement.textContent).not.toMatch(/Career|Blog|About Us|Help Center|Guides/u);
  });

  it('Contact: a mail link and a WhatsApp link that says it opens a new tab', () => {
    const el = fixture.nativeElement as HTMLElement;
    const contact = Array.from(el.querySelectorAll('h3')).find(heading => heading.textContent!.trim() === 'Contact');
    expect(contact).withContext('Contact heading').toBeDefined();
    const whatsapp = el.querySelector<HTMLAnchorElement>('a[href="https://wa.me/96890188959"]')!;
    expect(whatsapp.target).toBe('_blank');
    expect(whatsapp.rel.split(' ')).toEqual(jasmine.arrayContaining(['noopener', 'noreferrer']));
    expect(whatsapp.getAttribute('aria-label')).toBe('WhatsApp +968 90188959 (opens in a new tab)');
    expect(el.querySelector('a[href="mailto:support@roznahub.com"]')?.textContent?.trim()).toBe('support@roznahub.com');
  });
});
