import { AfterViewInit, Component, ElementRef, ViewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { PublicBrand } from '../../shared/public-brand/public-brand';
import { decodeBackendJwt, readUsableBackendJwt } from '../../auth/backend-token.util';

interface Way { text: string; link: string; }

/**
 * Any address the app does not know (the last route, '**'). The address stays as it was typed. A signed-in user gets a link back to their
 * own pages; anyone else gets the home page and sign-in. No request is made.
 */
@Component({
  selector: 'app-not-found',
  standalone: true,
  imports: [RouterLink, PublicBrand],
  styleUrls: ['../students/guest-submission/guest-submission.css'],
  template: `
    <main class="guest-page" aria-labelledby="not-found-title">
      <div class="guest-shell">
        <app-public-brand [homeLink]="true" />
        <section class="card content-card">
          <h1 id="not-found-title" #heading tabindex="-1">Page not found</h1>
          <p class="muted">This address does not exist on Rubrilo. Check it for typing mistakes, or use one of these links.</p>
          <p class="not-found-links">
            @for (way of ways; track way.link) { <a [routerLink]="way.link" [class.btn-primary]="$first">{{ way.text }}</a> }
          </p>
        </section>
      </div>
    </main>`,
  styles: [`.not-found-links { display: flex; flex-wrap: wrap; gap: .75rem 1.25rem; align-items: center; margin-top: 1rem; }
    .not-found-links a:not(.btn-primary) { color: #377E80; font-weight: 600; text-decoration: underline; }
    h1:focus { outline: none; }`],
})
export class NotFoundPage implements AfterViewInit {
  @ViewChild('heading') private heading?: ElementRef<HTMLElement>;
  readonly ways: Way[] = NotFoundPage.waysFor(readUsableBackendJwt());

  private static waysFor(token: string | null): Way[] {
    const home = { text: 'Go to the home page', link: '/' };
    if (!token) return [home, { text: 'Sign in', link: '/login' }];
    const role = decodeBackendJwt(token)?.role;
    if (role === 'teacher' || role === 'student') return [{ text: 'Back to your classes', link: `/${role}/my-classes` }, home];
    if (role === 'admin') return [{ text: 'Back to the admin pages', link: '/admin/credits' }, home];
    return [{ text: 'Choose your role', link: '/select-role' }, home];
  }

  ngAfterViewInit(): void { setTimeout(() => this.heading?.nativeElement.focus()); }
}
