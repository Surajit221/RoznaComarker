import { CommonModule } from '@angular/common';
import { Component } from '@angular/core';
import { RouterModule } from '@angular/router';
import { SUPPORT_EMAIL, SUPPORT_MAILTO, WHATSAPP_DISPLAY, WHATSAPP_URL } from '../../../shared/rubrilo-contact';

@Component({
  selector: 'app-footer-lp',
  imports: [CommonModule, RouterModule],
  templateUrl: './footer-lp.html',
  styleUrl: './footer-lp.css',
})
/** The landing footer (also on the pricing page): Home, the two legal pages, and how to contact Rubrilo. */
export class FooterLp {
  readonly email = SUPPORT_EMAIL;
  readonly mailto = SUPPORT_MAILTO;
  readonly whatsapp = WHATSAPP_DISPLAY;
  readonly whatsappUrl = WHATSAPP_URL;
}
