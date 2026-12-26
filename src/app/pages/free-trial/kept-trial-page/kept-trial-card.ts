import { ChangeDetectionStrategy, Component, OnInit, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { FreeTrialApi } from '../free-trial-api';

/** On My Classes: the way to "Your free try", only when the account kept one. Shows nothing while loading or when the call fails. */
@Component({
  selector: 'app-kept-trial-card',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (count() > 0) {
      <section class="kept-banner" aria-labelledby="kept-banner-title" data-kept-trial-card>
        <div>
          <h2 id="kept-banner-title" class="kept-banner__title">Your free try</h2>
          <p class="kept-banner__text">{{ count() > 1 ? 'You kept ' + count() + ' free tries in your account.' : 'You kept your free try in your account.' }}</p>
        </div>
        <a class="kept-banner__link" [routerLink]="['/', role(), 'free-try']" data-kept-trial-link>Open your free try</a>
      </section>
    }
  `,
  styles: [`
    .kept-banner { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .75rem 1rem; margin-bottom: 1rem;
      padding: 1rem 1.25rem; border-radius: 1rem; background: #fff; border: 1px solid #99d5d5; color: #1f2937; }
    .kept-banner__title { margin: 0; font-size: 1.1rem; font-weight: 700; color: #134e4a; }
    .kept-banner__text { margin: .25rem 0 0; }
    .kept-banner__link { display: inline-flex; align-items: center; min-height: 44px; padding: .5rem 1.1rem; border-radius: .6rem; background: #006d6e;
      color: #fff; font-weight: 600; text-decoration: none; }
    .kept-banner__link:focus-visible { outline: 3px solid #155eef; outline-offset: 2px; }
  `],
})
export class KeptTrialCard implements OnInit {
  readonly role = input.required<'teacher' | 'student'>();
  readonly count = signal(0);
  private readonly api = inject(FreeTrialApi);

  ngOnInit(): void {
    this.api.kept().then(kept => this.count.set(kept.length), () => this.count.set(0));
  }
}
