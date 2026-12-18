/**
 * >>> AI PROVIDERS NAMED IN THE PRIVACY POLICY (section "Who we share data with"). <<<
 * The ONE place to change them. Empty = the sentence names the kind of provider only ("AI model, text-recognition and speech-to-text
 * providers"), with no names and no placeholder. Fill with display names, for example ['Provider A', 'Provider B'].
 * Waiting for the owner's list (2026-12-18).
 */
export const AI_PROVIDERS: readonly string[] = [];

/** " (A, B and C)" after the provider kinds, or nothing while the list is empty. */
export function aiProvidersSuffix(providers: readonly string[] = AI_PROVIDERS): string {
  const names = providers.map(name => name.trim()).filter(Boolean);
  if (!names.length) return '';
  const joined = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  return ` (${joined})`;
}
