/**
 * PENDING LEGAL APPROVAL. The only place with the sentence a visitor must agree to before a free try. "7 days" is the server's
 * FREE_TRIAL_RETENTION_DAYS default: change both together. The server
 * records which version of this sentence was agreed to (CONSENT_VERSION in its config/freeTrial.js): a new sentence needs a new version there.
 */
export const FREE_TRIAL_CONSENT = 'I am 18 or older and this is my own writing, or I have permission to use it. I agree that it is sent to the outside '
  + 'AI services listed in the Privacy Policy to create this result, and deleted after 7 days.';
