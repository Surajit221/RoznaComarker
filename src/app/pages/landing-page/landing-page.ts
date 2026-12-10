import { Component } from '@angular/core';
import { GuestRecordsBanner } from '../../components/lp/guest-records-banner/guest-records-banner';

@Component({
  selector: 'app-landing-page',
  imports: [GuestRecordsBanner],
  templateUrl: './landing-page.html',
  styleUrl: './landing-page.css',
})
export class LandingPage {

}
