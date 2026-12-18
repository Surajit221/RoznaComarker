/** An outside service that receives content from Rubrilo and returns a result (shown in the Privacy Policy, in this order). */
export interface OutsideService {
  /** Display name, as the reader should see it. */
  readonly name: string;
  /** What it does for us and, in plain words, what it receives. One clause, no full stop (the page adds it). */
  readonly use: string;
}

/**
 * >>> OUTSIDE SERVICES NAMED IN THE PRIVACY POLICY ("How our AI works with your data", referred to from "Who we share data with"). <<<
 * The ONE place to change them. Owner's confirmed list (from the production configuration), 2026-12-19.
 * Do not add a provider here until the owner confirms it is in use in production. Speech-to-text is described without a name until
 * the owner confirms which provider handles it.
 */
export const AI_PROVIDERS: readonly OutsideService[] = [
  { name: 'OpenRouter', use: 'AI feedback and marking (it routes requests to the underlying AI models, including Google Gemini)' },
  { name: 'Google Cloud Vision', use: 'reading handwriting from images' },
  { name: 'LanguageTool (the public LanguageTool service)', use: 'grammar checks; the text being checked is sent to it' },
  { name: 'Copyleaks and Copyscape', use: 'plagiarism checks' },
  { name: 'Unsplash', use: 'image search; only the search words are sent' },
];
