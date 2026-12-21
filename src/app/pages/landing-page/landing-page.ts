import { Component, OnInit, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { GuestRecordsBanner } from '../../components/lp/guest-records-banner/guest-records-banner';
import { FreeTrialStatusService } from '../../services/free-trial-status.service';

@Component({
  selector: 'app-landing-page',
  imports: [GuestRecordsBanner, RouterLink],
  templateUrl: './landing-page.html',
  styleUrl: './landing-page.css',
})
export class LandingPage implements OnInit {
  private readonly trial = inject(FreeTrialStatusService);
  /** Only when the server says a free try is available now; while it is off or unknown the page is as it was. */
  readonly tryForFree = signal(false);

  ngOnInit(): void {
    this.trial.read().then(status => this.tryForFree.set(status.available), () => { /* no answer: no button */ });
  }
}
