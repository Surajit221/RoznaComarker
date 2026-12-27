// What the Privacy Policy and the Terms of Use say about the free try (/try). The facts here are the ones the code keeps: the whole file is read
// by an outside AI service, at most the first 100 words are marked, everything is deleted after 7 days unless it is kept in an
// account (then it never expires and stays until its owner deletes it or their account), up to three entries stay in the browser.
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { TRIAL_TOKEN_KEY, TRIAL_VISITOR_KEY } from '../../free-trial/free-trial-api';
import { FREE_TRIAL_CONSENT } from '../../free-trial/free-trial-consent';
import { KEEP_INTENT_KEY } from '../../free-trial/keep-intent';
import { PpPage } from '../pp-page/pp-page';
import { TncPage } from '../tnc-page/tnc-page';

const clean = (element: Element | null | undefined) => (element?.textContent ?? '').replace(/\s+/g, ' ').trim();

describe('The free try in the legal pages', () => {
  function open(page: typeof PpPage | typeof TncPage): { root: HTMLElement; text: string; row: (title: string, section: string) => string; item: (title: string) => string } {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent<PpPage | TncPage>(page);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    return { root, text: clean(root),
      row: (title, section) => clean([...root.querySelectorAll(`#${section} tr`)].find(row => clean(row.querySelector('td')) === title)),
      item: title => clean([...root.querySelectorAll('li')].find(item => clean(item.querySelector('b')) === title)) };
  }

  describe('Privacy Policy', () => {
    it('says what is collected: no name or email, the recorded consent, and the two scrambled values', () => {
      const row = open(PpPage).row('Free try data', 'collect');
      for (const part of ['the file you upload', 'the text read from it', 'the result we create', 'the date and time', 'We do not ask for your name or email address', 'random number for your browser', 'IP address', 'scrambled form']) expect(row).toContain(part);
    });

    it('says that the consent is the visitor’s own, and how to withdraw it or have the try deleted early', () => {
      const { root, row } = open(PpPage);
      expect(row('Give you a free try without an account: read your file, mark its first words and show you the corrections', 'use')).toContain('Your own consent, which you give by ticking the box before you upload');
      const note = [...root.querySelectorAll('#use p')].find(item => clean(item).startsWith('For a free try'))!;
      expect(clean(note)).toBe('For a free try, you can withdraw your consent, or have your upload and result deleted early, by emailing support@roznahub.com with the date and time of your try. We ask for these because a free try holds no name or email address. A free try kept in your account can be deleted at any time from its page in your account.');
      expect(note.querySelector('a')!.getAttribute('href')).toBe('mailto:support@roznahub.com');
    });

    it('says that keeping a free try in an account is the visitor\'s own choice, and what is then recorded', () => {
      const { row } = open(PpPage);
      expect(row('Keep a free try in your account and check its whole text, when you choose to', 'use')).toContain('Your own consent, which you give by pressing “Create a free account to see your full result” before you create an account or log in, or by pressing “Keep in my account” or “Check my whole text” when you are signed in');
      expect(row('Free try data', 'collect')).toContain('If you choose to keep your free try in an account, we link the upload and the result to that account, and record when and how you chose to keep it and which version of the sentence you agreed to. We then check your whole text once, and keep that full result and the practice answers you give in it.');
    });

    it('says truthfully what the outside AI services get: the whole file to read it, then only the first 100 words, and the whole text once it is kept', () => {
      const { text, item } = open(PpPage);
      expect(item('Free try.')).toBe('Free try. Your whole file is sent to an outside AI service that reads it and turns it into text. After that, only the first part of the text (up to 100 words) is sent on to be marked. The rest of the text is not sent to any AI service for marking, unless you keep the free try in an account. Then your whole text is sent to be marked, once per account. If you use the practice in your full result, your text and your practice answers are sent to an AI service too. The outside services are the ones listed above.');
      expect(text).not.toMatch(/rest( of the text)? is not sent to any AI( service)?[.,]/i);
      expect(item('Human review, not automated decisions.')).toContain('The free try is different: no teacher looks at its result.');
    });

    it('shows exactly the sentence that the visitor ticks on /try', () => {
      const { item, root } = open(PpPage);
      expect(clean(root.querySelector('[data-free-try-consent]'))).toBe(FREE_TRIAL_CONSENT);
      expect(item('Free try (no school or teacher).')).toContain('you must be 18 or older, or have permission');
      expect(clean(root.querySelector('#children .short'))).toContain('The free try is the one exception');
    });

    it('says how long a free try is kept, with what stays a little longer', () => {
      const row = open(PpPage).row('Free try (upload, text, results, practice answers and the record of your consent)', 'retention');
      for (const part of ['Not kept in an account: deleted after 7 days, or earlier if you ask us', 'Kept in your account: it does not expire, and stays until you delete it or delete your account', 'After that we keep only a note that your account has used its one full check', 'If we suspend or remove your account, a kept free try stays with the account like the rest of your work, so it is back if the account is restored, and it is then deleted with the account’s other data.', 'about three more months', 'about three days']) expect(row).toContain(part);
    });

    it('names the three browser entries that the free try really uses', () => {
      const row = open(PpPage).row('Free try', 'cookies');
      expect([TRIAL_VISITOR_KEY, TRIAL_TOKEN_KEY]).toEqual(['comarker:free-trial-visitor', 'comarker:free-trial-token']);
      expect(row).toContain(TRIAL_VISITOR_KEY); expect(row).toContain(TRIAL_TOKEN_KEY); expect(row).toContain(KEEP_INTENT_KEY);
      expect(row).toContain('They hold no text from your file');
      expect(row).toContain('You can clear them in your browser');
    });

    it('keeps every sentence about teachers, students and guests as it was', () => {
      const { text } = open(PpPage);
      for (const sentence of ['Where a teacher allows submission without login: the student’s name and email address and their submission.',
        'Where we rely on consent, you can withdraw it at any time without affecting processing that took place before.',
        'students use Rubrilo through their teacher or school, which is responsible for getting any consent the law requires.',
        'they can only join a class or submit work when a teacher invites them (class code, class link, QR code or assignment link).',
        'For children under 13 we rely on the school or teacher, acting for the parent', 'Same as the assignment they belong to',
        'Browser storage that remembers choices such as dismissed notices and view settings']) expect(text).toContain(sentence);
    });
  });

  describe('Terms of Use', () => {
    it('says who may use the free try and what it is', () => {
      const { item, row } = open(TncPage);
      expect(item('Free try.')).toBe('Free try. A visitor can try Rubrilo once without an account and without a teacher. You must be 18 or older and use your own writing, or have permission to use it, and you agree to this yourself before you upload.');
      expect(row('Free try', 'definitions')).toContain('One use of Rubrilo without an account: you upload one file, up to its first 100 words are marked, and you see the corrections. You see a score and detailed feedback for your whole text only when you keep the free try in an account.');
    });

    it('says that it is free, limited, and kept in an account only when the visitor chooses to', () => {
      const { text, root } = open(TncPage);
      expect(clean(root.querySelector('#payments'))).toContain('The free try costs nothing and uses none of your Credits.');
      expect(text).toContain('The free try can be used once per browser, and the number of free tries is limited. It may be changed or withdrawn at any time. Your upload and the result are deleted after 7 days, unless within those 7 days they are kept in an account. If you press “Create a free account to see your full result” and then create an account or log in on the same browser, they are kept in that account. If you sign in without pressing it, we ask you first. When a free try is kept, your whole text is marked, once per account, and you see the full result. It uses none of your Credits. The number of full results per day and of practice answers checked by AI is limited. Another free try kept in the same account shows the first part only. A free try kept before this was offered is marked in full only if you press “Check my whole text”. A kept free try does not expire: it stays until you delete it or delete your account.');
      expect(text).toContain('Free plans may have limits and may be changed or withdrawn at any time.');
      expect(text).toContain('Marking a submission uses Credits from the teacher’s account when it is marked.');
    });
  });
});
