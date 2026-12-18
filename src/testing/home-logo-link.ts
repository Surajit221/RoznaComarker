/**
 * Spec helper (no test framework calls here: this folder is also type-checked with the app). The Rubrilo logo on a public or sign-in
 * page is ONE router link to the home page ("/"), named "Rubrilo home" for screen readers, around the unchanged logo image (alt
 * "Rubrilo", 512x164 so nothing moves while it loads). Specs compare `homeLogoLink(container)` with `EXPECTED_HOME_LOGO_LINK`.
 */
export const RUBRILO_LOGO_SRC = 'logo_and_icon/logo/rubrilo-logo-horizontal-fullcolor@512w.png';

export interface HomeLogoLinkFacts { links: number; href: string | null; label: string | null; src: string | null; alt: string | null; size: (string | null)[]; }

export const EXPECTED_HOME_LOGO_LINK: HomeLogoLinkFacts = {
  links: 1, href: '/', label: 'Rubrilo home', src: RUBRILO_LOGO_SRC, alt: 'Rubrilo', size: ['512', '164'],
};

/** What the logo link inside `container` looks like (null when there is no container). */
export function homeLogoLink(container: Element | null | undefined): HomeLogoLinkFacts | null {
  if (!container) return null;
  const links = Array.from(container.querySelectorAll('a'));
  const link = links[0] ?? null;
  const img = link?.querySelector('img') ?? null;
  return { links: links.length, href: link?.getAttribute('href') ?? null, label: link?.getAttribute('aria-label') ?? null,
    src: img?.getAttribute('src') ?? null, alt: img?.getAttribute('alt') ?? null, size: [img?.getAttribute('width') ?? null, img?.getAttribute('height') ?? null] };
}

/** How many Rubrilo logos `root` shows, and how many of them sit inside a link. Signed-in shells and guest upload/result pages: linked 0. */
export function logoLinks(root: Element): { shown: boolean; linked: number } {
  const logos = Array.from(root.querySelectorAll(`img[src="${RUBRILO_LOGO_SRC}"]`));
  return { shown: logos.length > 0, linked: logos.filter(logo => logo.closest('a')).length };
}
