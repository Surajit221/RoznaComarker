import { Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';

/**
 * The Rubrilo logo (the supplied horizontal logo: icon + name in ONE image) at the top of the pages a student or guest opens from a link: guest submission, guest results and
 * the recovery page. Centred at every width. Not a link unless `homeLink` is on: then the same image sits inside one router link to the
 * home page ("Rubrilo home"). On for the recovery and not-found pages and the guest pages' error states; never on a guest upload or
 * result, where leaving would lose work. The signed-in app shell has its own logo and does not use this.
 */
@Component({
  selector: 'app-public-brand',
  standalone: true,
  imports: [RouterLink],
  template: `<div class="public-brand">@if (homeLink()) {<a class="public-brand__home" routerLink="/" aria-label="Rubrilo home"><img src="logo_and_icon/logo/rubrilo-logo-horizontal-fullcolor@512w.png" alt="Rubrilo" width="512" height="164" /></a>} @else {<img src="logo_and_icon/logo/rubrilo-logo-horizontal-fullcolor@512w.png" alt="Rubrilo" width="512" height="164" />}</div>`,
  styles: [`
    :host { display: block; }
    .public-brand { display: flex; align-items: center; justify-content: center; }
    .public-brand img { display: block; height: 40px; width: auto; max-width: 100%; }
    .public-brand__home { display: block; max-width: 100%; line-height: 0; border-radius: 8px; }
    .public-brand__home:focus-visible { outline: 3px solid #377E80; outline-offset: 4px; }
  `]
})
export class PublicBrand {
  /** Wrap the logo in a link to the home page. Off by default. */
  readonly homeLink = input(false);
}
