import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TRIAL_TOKEN_KEY, TRIAL_VISITOR_KEY } from '../../free-trial/free-trial-api';
import { KEEP_INTENT_KEY } from '../../free-trial/keep-intent';
import { FREE_TRIAL_CONSENT } from '../../free-trial/free-trial-consent';
import { LegalAnchor, LegalDocument, LegalSection, useLegalPageMeta } from '../legal/legal-document';
import { AI_PROVIDERS } from '../legal/legal-providers';
import { SUPPORT_EMAIL, SUPPORT_MAILTO, WHATSAPP_DISPLAY, WHATSAPP_URL } from '../../../shared/rubrilo-contact';

/** Contents list and section headings: one list, so the two never differ. */
export const PRIVACY_SECTIONS: readonly LegalSection[] = [
  { id: 'roles', title: 'Who is responsible for your data' },
  { id: 'collect', title: 'The personal data we collect' },
  { id: 'use', title: 'How we use personal data and our legal bases' },
  { id: 'ai', title: 'How our AI works with your data' },
  { id: 'children', title: 'Children and students' },
  { id: 'sharing', title: 'Who we share data with' },
  { id: 'transfers', title: 'International data transfers' },
  { id: 'retention', title: 'How long we keep data' },
  { id: 'security', title: 'How we protect data' },
  { id: 'rights', title: 'Your privacy rights' },
  { id: 'cookies', title: 'Cookies and similar technologies' },
  { id: 'changes', title: 'Changes to this Policy' },
  { id: 'contact', title: 'Contact us and complaints' },
];

export const PRIVACY_TITLE = 'Privacy Policy · Rubrilo';
export const PRIVACY_DESCRIPTION = 'How Rubrilo collects, uses and protects the personal data of teachers, students and institutions.';

/** Privacy Policy (/privacy and the older /privacy-policy). Text: the supplied document, with the owner's decisions of 2026-12-18. */
@Component({
  selector: 'app-pp-page',
  imports: [LegalDocument, LegalAnchor, RouterLink],
  templateUrl: './pp-page.html',
  styleUrl: '../legal/legal-content.css',
})
export class PpPage {
  readonly sections = PRIVACY_SECTIONS;
  readonly h = Object.fromEntries(PRIVACY_SECTIONS.map(section => [section.id, section.title])) as Record<string, string>;
  readonly email = SUPPORT_EMAIL;
  readonly mailto = SUPPORT_MAILTO;
  readonly whatsapp = WHATSAPP_DISPLAY;
  readonly whatsappUrl = WHATSAPP_URL;
  /** The AI providers' names after "speech-to-text providers" (legal-providers.ts), or nothing while that list is empty. */
  readonly outsideServices = AI_PROVIDERS;
  /** The very sentence and browser entries that /try uses. */
  readonly freeTryConsent = FREE_TRIAL_CONSENT;
  readonly freeTryVisitorKey = TRIAL_VISITOR_KEY;
  readonly freeTryTokenKey = TRIAL_TOKEN_KEY;
  readonly freeTryKeepKey = KEEP_INTENT_KEY;

  constructor() { useLegalPageMeta(PRIVACY_TITLE, PRIVACY_DESCRIPTION); }
}
