import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { LegalDocument, LegalSection, useLegalPageMeta } from '../legal/legal-document';
import { SUPPORT_EMAIL, SUPPORT_MAILTO, WHATSAPP_DISPLAY, WHATSAPP_URL } from '../../../shared/rubrilo-contact';

/** Contents list and section headings: one list, so the two never differ. */
export const TERMS_SECTIONS: readonly LegalSection[] = [
  { id: 'acceptance', title: 'Acceptance and eligibility' },
  { id: 'definitions', title: 'Key terms used here' },
  { id: 'accounts', title: 'Accounts and security' },
  { id: 'teacher-duties', title: 'Responsibilities of teachers and institutions' },
  { id: 'payments', title: 'Plans, credits, payment and no-refund policy' },
  { id: 'content-rights', title: 'Your content and the licence you give us' },
  { id: 'ai', title: 'AI features: what they can and cannot do' },
  { id: 'acceptable-use', title: 'Acceptable use' },
  { id: 'ip', title: 'Our intellectual property' },
  { id: 'third-party', title: 'Third-party services and links' },
  { id: 'availability', title: 'Availability, changes and support' },
  { id: 'termination', title: 'Suspension, termination and your data' },
  { id: 'disclaimers', title: 'Disclaimers' },
  { id: 'liability', title: 'Limitation of liability' },
  { id: 'indemnity', title: 'Indemnity' },
  { id: 'law', title: 'Governing law and disputes' },
  { id: 'changes', title: 'Changes to these Terms' },
  { id: 'general', title: 'General' },
  { id: 'contact', title: 'Contact us' },
];

export const TERMS_TITLE = 'Terms of Use · Rubrilo';
export const TERMS_DESCRIPTION = 'The terms that govern the use of Rubrilo, the AI-assisted writing and speaking marking platform for teachers.';

/** Terms of Use (/terms and the older /term-and-condition). Text: the supplied document, with the owner's decisions of 2026-12-18. */
@Component({
  selector: 'app-tnc-page',
  imports: [LegalDocument, RouterLink],
  templateUrl: './tnc-page.html',
  styleUrl: '../legal/legal-content.css',
})
export class TncPage {
  readonly sections = TERMS_SECTIONS;
  readonly h = Object.fromEntries(TERMS_SECTIONS.map(section => [section.id, section.title])) as Record<string, string>;
  readonly email = SUPPORT_EMAIL;
  readonly mailto = SUPPORT_MAILTO;
  readonly whatsapp = WHATSAPP_DISPLAY;
  readonly whatsappUrl = WHATSAPP_URL;

  constructor() { useLegalPageMeta(TERMS_TITLE, TERMS_DESCRIPTION); }
}
