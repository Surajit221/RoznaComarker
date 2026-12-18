import {
  Component, DestroyRef, Directive, ElementRef, Injector, NgZone, afterNextRender, computed, inject, input, signal,
} from '@angular/core';
import { DOCUMENT, Location } from '@angular/common';
import { Meta, Title } from '@angular/platform-browser';
import { ActivatedRoute, Router, RouterLink, Scroll } from '@angular/router';
import { SUPPORT_MAILTO } from '../../../shared/rubrilo-contact';

export interface LegalSection { readonly id: string; readonly title: string; }
export type LegalPageKind = 'terms' | 'privacy';

/** Shown on both documents. */
export const LEGAL_EFFECTIVE_DATE = '18 December 2026';
export const LEGAL_UPDATED_DATE = '18 December 2026';
export const LEGAL_VERSION = '1.0';

/** The back-to-top button appears after this much scrolling. */
const BACK_TO_TOP_AFTER = 600;
/** The contents list is a toggle (closed by default) at this width and below. */
const NARROW_MAX = 900;

/**
 * The frame of the Terms of Use and Privacy Policy pages (the supplied design, outside the landing layout): the white bar with the logo
 * (a link home) and the two document tabs, the title band with the dates and the Print button, the contents list beside the text, the
 * footer, and the back-to-top button. The document's own text is projected (ng-content).
 *
 * No inline script and no inline handlers: the contents list comes from `sections`, its highlight from an IntersectionObserver
 * (disconnected on destroy), printing, back-to-top and the narrow-screen toggle are component code.
 *
 * Anchors: the app's router jumps to the top after every navigation (scrollPositionRestoration, no anchor scrolling), so a jump inside
 * the page is NOT a navigation: the link scrolls to the section itself and writes the #id into the address with Location.replaceState.
 * Arriving from another address with a #id (a link from the other document, or opening /privacy#children directly) is a navigation:
 * the section is scrolled to when the router's own Scroll event arrives, which comes after its jump to the top.
 */
@Component({
  selector: 'app-legal-document',
  standalone: true,
  imports: [RouterLink],
  templateUrl: './legal-document.html',
  styleUrl: './legal-document.css',
})
export class LegalDocument {
  readonly page = input.required<LegalPageKind>();
  readonly heading = input.required<string>();
  readonly lead = input.required<string>();
  readonly sections = input.required<readonly LegalSection[]>();

  readonly effective = LEGAL_EFFECTIVE_DATE;
  readonly updated = LEGAL_UPDATED_DATE;
  readonly version = LEGAL_VERSION;
  readonly mailto = SUPPORT_MAILTO;

  /** The section being read (contents highlight). */
  readonly active = signal<string | null>(null);
  readonly tocOpen = signal(false);
  readonly showTop = signal(false);
  readonly sectionIds = computed(() => new Set(this.sections().map(section => section.id)));

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly document = inject(DOCUMENT);
  private readonly location = inject(Location);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly zone = inject(NgZone);
  private readonly injector = inject(Injector);
  private observer: IntersectionObserver | null = null;

  constructor() {
    const destroyRef = inject(DestroyRef);
    const view = this.document.defaultView;

    const routerEvents = this.router.events.subscribe(event => {
      // Router.events receives the Scroll event BEFORE the router's own scroller jumps to the top in the same dispatch: scroll once that
      // dispatch is over, or the jump undoes it.
      if (event instanceof Scroll && event.anchor) { const anchor = event.anchor; queueMicrotask(() => this.scrollToSection(anchor, 'auto')); }
    });
    destroyRef.onDestroy(() => routerEvents.unsubscribe());

    const onScroll = () => {
      const show = (view?.scrollY ?? 0) > BACK_TO_TOP_AFTER;
      if (show !== this.showTop()) this.zone.run(() => this.showTop.set(show));
    };

    afterNextRender(() => {
      const sections = Array.from(this.host.nativeElement.querySelectorAll<HTMLElement>('section[id]'))
        .filter(section => this.sectionIds().has(section.id));
      if (view && 'IntersectionObserver' in view) {
        this.observer = new view.IntersectionObserver(entries => {
          const seen = entries.filter(entry => entry.isIntersecting).map(entry => (entry.target as HTMLElement).id);
          if (seen.length) this.zone.run(() => this.active.set(seen[seen.length - 1]));
        }, { rootMargin: '-90px 0px -70% 0px' });
        sections.forEach(section => this.observer!.observe(section));
      }
      view?.addEventListener('scroll', onScroll, { passive: true });
      onScroll();
      // Opened at an address with a #id: scroll there once the page is drawn (the router's Scroll event repeats it after its jump).
      const fragment = this.currentFragment();
      if (fragment) this.scrollToSection(fragment, 'auto');
    });

    destroyRef.onDestroy(() => {
      this.observer?.disconnect();
      this.observer = null;
      view?.removeEventListener('scroll', onScroll);
    });
  }

  /** The address of this page without its #id (the page may be open at /terms or at the older /term-and-condition). */
  pagePath(): string {
    return this.location.path(false).split('#')[0].split('?')[0] || '/';
  }

  /** href of an in-page link: a real address, so "open in a new tab" and copying the link still work. */
  hrefFor(id: string): string {
    return `${this.location.prepareExternalUrl(this.pagePath())}#${id}`;
  }

  /** A click on an in-page link (contents, skip link, "see your rights"). Modified clicks keep the browser's own behaviour. */
  goTo(id: string, event?: MouseEvent): void {
    if (event && (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)) return;
    event?.preventDefault();
    if (!this.host.nativeElement.querySelector(`[id="${CSS.escape(id)}"]`)) return;
    this.location.replaceState(`${this.pagePath()}#${id}`);
    const behavior: ScrollBehavior = this.reducedMotion() ? 'auto' : 'smooth';
    // On a narrow screen the open contents list sits above the text: close it first and scroll once it is gone, or the section
    // moves up by the list's height after the scroll.
    if (this.tocOpen() && (this.document.defaultView?.innerWidth ?? Infinity) <= NARROW_MAX) {
      this.tocOpen.set(false);
      afterNextRender(() => { this.scrollToSection(id, behavior); }, { injector: this.injector });
      return;
    }
    this.scrollToSection(id, behavior);
  }

  /** Scrolls a section (or the main text) of THIS page into view and moves the keyboard focus to its heading. False if no such id. */
  scrollToSection(id: string, behavior: ScrollBehavior): boolean {
    const target = this.host.nativeElement.querySelector<HTMLElement>(`[id="${CSS.escape(id)}"]`);
    if (!target) return false;
    target.scrollIntoView({ behavior, block: 'start' });
    const focusable = target.matches('main') ? target : target.querySelector<HTMLElement>('h2');
    if (focusable) {
      if (!focusable.hasAttribute('tabindex')) focusable.setAttribute('tabindex', '-1');
      focusable.focus({ preventScroll: true });
    }
    if (this.sectionIds().has(id)) this.active.set(id);
    return true;
  }

  toggleToc(): void { this.tocOpen.update(open => !open); }

  print(): void { this.document.defaultView?.print(); }

  toTop(): void {
    this.document.defaultView?.scrollTo({ top: 0, behavior: this.reducedMotion() ? 'auto' : 'smooth' });
  }

  private currentFragment(): string | null {
    return this.route.snapshot.fragment || null;
  }

  private reducedMotion(): boolean {
    return !!this.document.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  }
}

/**
 * An in-page link inside a document's text: `<a appLegalAnchor="rights">your rights</a>`. Same behaviour as a contents link (scrolls, keeps
 * the address in step, no navigation).
 */
@Directive({
  selector: 'a[appLegalAnchor]',
  standalone: true,
  host: { '[attr.href]': 'doc.hrefFor(appLegalAnchor())', '(click)': 'doc.goTo(appLegalAnchor(), $event)' },
})
export class LegalAnchor {
  readonly appLegalAnchor = input.required<string>();
  protected readonly doc = inject(LegalDocument);
}

/** Sets the page title and description while a document is open, and puts the previous ones back when it closes. */
export function useLegalPageMeta(title: string, description: string): void {
  const titles = inject(Title), meta = inject(Meta);
  const previousTitle = titles.getTitle();
  const previousDescription = meta.getTag('name="description"')?.getAttribute('content') ?? null;
  titles.setTitle(title);
  meta.updateTag({ name: 'description', content: description });
  inject(DestroyRef).onDestroy(() => {
    titles.setTitle(previousTitle);
    if (previousDescription === null) meta.removeTag('name="description"');
    else meta.updateTag({ name: 'description', content: previousDescription });
  });
}
