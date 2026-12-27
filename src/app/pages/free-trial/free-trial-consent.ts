/**
 * PENDING LEGAL APPROVAL. The only place with the sentence a visitor must agree to before a free try. "7 days" is the server's
 * FREE_TRIAL_RETENTION_DAYS default: change both together. The server
 * records which version of this sentence was agreed to (CONSENT_VERSION in its config/freeTrial.js): a new sentence needs a new version there.
 */
export const FREE_TRIAL_CONSENT = 'I am 18 or older and this is my own writing, or I have permission to use it. I agree that it is sent to the outside '
  + 'AI services listed in the Privacy Policy to create this result, and deleted after 7 days unless it is kept in my Rubrilo account.';

/**
 * PENDING LEGAL APPROVAL. The two ways to agree that a free try is kept in an account and its whole text checked once. On /try: pressing "Create a free account to see your
 * full result" (LOCK_REASON; the note next to it, `note`, says what happens), then it is kept at the sign-in that follows. In the account: pressing
 * "Keep in my account" on the banner (keep-trial-prompt). The server records which one, with the version of the text (KEEP_METHODS in its
 * config/freeTrial.js), so a new text needs a new version there.
 */
export const FREE_TRIAL_KEEP = {
  title: 'Keep your free try?',
  about: 'Your free try',
  text: 'A free try made on this browser is not in your account yet. Keep the essay, its picture and its result in your account: they stay until you '
    + 'delete them or delete your account, and your whole text is sent to our AI services to be checked once, so that you see the full result. If you do not keep them, they are deleted 7 days after the try.',
  /** The same offer to an account that used its one full check on another try (recorded as banner_preview). */
  textPreview: 'A free try made on this browser is not in your account yet. Keep the essay, its picture and its result in your account: they stay until you '
    + 'delete them or delete your account. Your account has already used its one full check on another free try, so this one shows the first part of your '
    + 'writing only. If you do not keep them, they are deleted 7 days after the try.',
  keep: 'Keep in my account',
  kept: 'Your free try is saved in your account. Open it to see your full result. It stays until you delete it or delete your account.',
  keptPreview: 'Your free try is saved in your account. It shows the first part of your writing only, because your account has already used its one full check '
    + 'on another free try. It stays until you delete it or delete your account.',
  waiting: 'Your free try is still being marked. You can keep it here when it is ready.',
  waitingAuto: 'Your free try is still being marked. It is saved in your account when it is ready. Please stay signed in on this browser until then.',
  note: 'Press “Create a free account to see your full result”, then create an account or log in on this browser: your text, its picture and this result '
    + 'are saved in that account, and your whole text is sent to our AI services to be checked once per account. They stay until you delete them or delete your '
    + 'account. Otherwise they are deleted after 7 days.',
} as const;

/**
 * PENDING LEGAL APPROVAL. A try kept before the whole text was checked: pressing `check` sends it (FULL_CONSENT_VERSION in the server's
 * config/freeTrial.js records the version of these words). `note` is always next to the button.
 */
export const FREE_TRIAL_FULL = {
  check: 'Check my whole text',
  note: 'This free try shows the first part of your writing only. Press the button to have your whole text sent to our AI services and to see the full result. '
    + 'This is done once per account and uses none of your credits.',
  checking: 'We are checking your whole text. This can take a few minutes. You can leave this page and come back later. Until then you see the first part below.',
  failed: 'We could not finish checking your whole text. You can try again. The result of the first part is below.',
  failedForGood: 'We could not check your whole text. The result of the first part stays here.',
  used: 'Your account has already used its one full check on another free try. This one shows the first part of your writing only.',
  off: 'The full check is not available right now. Please come back later. The result of the first part is below.',
} as const;
