import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Router, provideRouter } from '@angular/router';
import { environment } from '../../../environments/environment';
import type { TrialResult } from './free-trial-api';
import { FreeTrialResult } from './free-trial-result';
import { trialLegendItems } from './free-trial-view';
import { claimKeepIntent, forgetKeepIntent } from './keep-intent';
import { TRIAL_VIEW_MODE } from './trial-view-mode';

// Invented sample texts, not a student's.
const result: TrialResult = {
  text: 'She go to school. It is <b>nice</b> there.',
  corrections: [{ symbol: 'VT', symbolLabel: 'Verb tense', category: 'GRAMMAR', quotedText: 'go', suggestedText: 'goes', message: 'Use the third person.', startChar: 4, endChar: 6 }],
  correctionsAvailable: true, words: { total: 72, shown: 8, locked: 64, label: '+64 more words not marked in the free try' },
};
/** A second visitor: another text, other words, other corrections. */
const other: TrialResult = {
  text: 'My brother swim every day and he are happy.',
  corrections: [
    { symbol: 'VT', category: 'GRAMMAR', quotedText: 'swim', suggestedText: 'swims', message: 'Use the third person.', startChar: 11, endChar: 15 },
    { symbol: 'SVA', category: 'GRAMMAR', quotedText: 'are', suggestedText: 'is', message: 'One person, one verb.', startChar: 33, endChar: 36 },
    { symbol: 'WC', category: 'VOCABULARY', quotedText: 'happy', suggestedText: 'cheerful', message: 'Try a stronger word.', startChar: 37, endChar: 42 },
  ],
  correctionsAvailable: true, words: { total: 300, shown: 9, locked: 291, label: '+291 more words not marked in the free try' },
};
/** What the server must never send. If it ever did, none of it may reach the page. */
const planted = { ...other, score: 8787, grade: 'SECRETGRADE', feedback: 'SECRETFEEDBACK', hiddenText: 'SECRETWORDS',
  detailedFeedback: { areasForImprovement: [{ category: 'CONTENT', explanation: 'SECRETEXPLANATION' }] } } as TrialResult;

describe('FreeTrialResult', () => {
  let fixture: ComponentFixture<FreeTrialResult>;
  const root = () => fixture.nativeElement as HTMLElement;
  const text = () => root().textContent!.replace(/\s+/g, ' ').trim();
  const show = (value: TrialResult) => {
    TestBed.configureTestingModule({ imports: [FreeTrialResult], providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()] });
    fixture = TestBed.createComponent(FreeTrialResult);
    fixture.componentRef.setInput('result', value);
    fixture.detectChanges();
  };
  const section = (name: string) => root().querySelector(`[data-trial-section="${name}"]`) as HTMLElement;
  const placeholders = () => [...root().querySelectorAll<HTMLElement>('[data-locked-placeholder]')];
  const words = (element: Element) => element.textContent!.replace(/\s+/g, ' ').trim();

  it('shows the text as plain text, with the mark on the wrong word, and how many words were checked', () => {
    show(result);
    expect([...root().querySelectorAll('.correction-highlight')].map(mark => mark.textContent!.trim())).toEqual(['go']);
    expect(root().querySelector('.text')!.textContent).toContain('<b>nice</b>');
    expect(root().querySelector('.text b')).toBeNull();
    expect(root().querySelector('[data-trial-words]')!.textContent).toBe('The first 8 of 72 words were checked.');
  });

  it('shows the real page\'s fixed Correction Legend: every symbol, with its category colours', () => {
    show(result);
    const badges = [...section('legend').querySelectorAll<HTMLElement>('.correction-badge')];
    expect(badges.map(badge => badge.textContent!.trim())).toEqual(trialLegendItems().map(item => item.symbol));
    expect(getComputedStyle(badges[0]).backgroundColor).toBe('rgb(255, 194, 133)');
    expect(words(section('legend'))).toContain('Correction Legend');
    // As on the real page, the long legend is for wide screens only; the karma window is narrower than 768 px.
    expect(innerWidth).withContext('karma window must be 768 px or narrower here').toBeLessThanOrEqual(768);
    expect(getComputedStyle(section('legend')).display).toBe('none');
  });

  it('opens the correction from the keyboard', () => {
    show(result);
    root().querySelector('.correction-highlight')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    fixture.detectChanges();
    const tooltip = document.querySelector('.transcript-tooltip')!;
    expect(tooltip.textContent).toContain('Use the third person.');
    expect(tooltip.textContent).toContain('goes');
  });

  it('has the parts of the real result page, in its order', () => {
    show(result);
    expect([...root().querySelectorAll('[data-trial-section]')].map(element => element.getAttribute('data-trial-section')))
      .toEqual(['header', 'info', 'score', 'statistics', 'legend', 'text', 'feedback', 'strengths', 'evaluation', 'studio', 'next']);
    // The real page's frame: the score, statistics and legend in the narrow column, the text and the feedback in the wide one.
    expect(section('score').closest('.lg\\:col-span-1')).not.toBeNull();
    expect(section('feedback').closest('.lg\\:col-span-3')).not.toBeNull();
    expect(root().querySelector('.submission-review-page')).not.toBeNull();
  });

  it('has the real header: "Your free result", a locked "View AI-assisted Evaluation" that goes to it, and a free account', () => {
    show(result);
    const header = section('header');
    expect(header.querySelector('h1')!.textContent!.trim()).toBe('Your free result');
    const evaluation = header.querySelector('[data-trial-evaluation-button]') as HTMLButtonElement;
    expect(words(evaluation)).toBe('View AI-assisted Evaluation');
    expect(evaluation.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    const scroll = spyOn(section('evaluation'), 'scrollIntoView');
    evaluation.click();
    expect(scroll).toHaveBeenCalledTimes(1);
    const account = header.querySelector('a[href="/register"]')!;
    expect(words(account)).toBe('Create a free account to see your full result');
  });

  it('locks the score: a fixed ring that shows "–", never a number', () => {
    show(other);
    const score = section('score');
    expect(score.querySelector('app-locked-block [data-locked-label]')!.textContent!.trim()).toBe('Score');
    expect(words(score.querySelector('[data-locked-placeholder]')!)).toContain('Overall Score');
    expect(words(score.querySelector('[data-locked-placeholder]')!)).toContain('–');
    expect(score.textContent).not.toMatch(/\d/);
  });

  it('counts the Correction Statistics from the shown corrections only, and says so', () => {
    show(other);
    const statistics = section('statistics');
    const value = (category: string) => statistics.querySelector(`[data-statistic="${category}"] [data-statistic-value]`)!.textContent!.trim();
    expect(['grammar', 'vocabulary', 'mechanics', 'content', 'organization'].map(value)).toEqual(['2', '1', '0', '0', '0']);
    expect(statistics.querySelector('[data-statistic="grammar"] [data-statistic-codes]')!.textContent!.trim()).toBe('SVA 1 · VT 1');
    expect(words(statistics)).toContain('In the first 9 words');
    expect(statistics.querySelector('app-locked-block')).toBeNull();
  });

  it('shows the two real feedback cards and the locked cards in one grid', () => {
    show(other);
    const grid = section('feedback').querySelector('.feedback-grid')!;
    const cards = [...grid.children] as HTMLElement[];
    expect(cards.slice(0, 2).map(card => card.querySelector('h5')!.textContent!.trim())).toEqual(['Grammar', 'Vocabulary']);
    expect(cards.slice(0, 2).every(card => card.tagName === 'ARTICLE' && card.classList.contains('feedback-card'))).toBeTrue();
    expect(words(cards[0])).toContain('2 issues');
    expect(words(cards[0])).toContain('“swim”');
    expect(words(cards[0])).toContain('Suggested: swims');
    expect(cards[0].querySelector('.score-badge')).toBeNull();
    const locked = cards.slice(2);
    expect(locked.length).toBe(3);
    expect(locked.every(card => card.tagName === 'APP-LOCKED-BLOCK' && card.classList.contains('feedback-card'))).toBeTrue();
    expect(words(section('feedback'))).toContain('From the corrections in the first 9 words');
  });

  it('locks the strengths, the action steps, the AI-assisted Evaluation and the Adaptive Writing Studio', () => {
    show(other);
    for (const [name, label] of [['strengths', 'Strengths and action steps'], ['evaluation', 'Rubric scores'], ['studio', 'Adaptive Writing Studio']]) {
      expect(section(name).querySelector('app-locked-block [data-locked-label]')!.textContent!.trim()).withContext(name).toBe(label);
    }
    expect(words(section('strengths').querySelector('[data-locked-placeholder]')!)).toContain('Evidence-based Strengths');
    expect(words(section('strengths').querySelector('[data-locked-placeholder]')!)).toContain('Prioritized Action Steps');
    expect(words(section('evaluation'))).toContain('AI-assisted Evaluation');
    expect(section('evaluation').textContent).not.toMatch(/\d/);
    expect(words(section('studio').querySelector('[data-locked-placeholder] app-trial-studio-teaser')!)).toContain('Writing Skill Analysis');
    expect(section('studio').textContent).not.toMatch(/\d/);
  });

  describe('the uploaded file, as on the real page', () => {
    const withPhoto: TrialResult = { ...result, corrections: [{ ...result.corrections[0], wordIds: ['w2'] }],
      photo: { status: 'ready', pages: [{ page: 1, width: 400, height: 500, locked: false }], words: [
        { id: 'w1', page: 1, text: 'She', bbox: { x: 10, y: 10, w: 10, h: 4 }, separatorBefore: '' },
        { id: 'w2', page: 1, text: 'go', bbox: { x: 24, y: 10, w: 8, h: 4 }, separatorBefore: ' ' }] } };
    const toggle = () => root().querySelector('[data-trial-view-toggle]') as HTMLButtonElement | null;
    const cardTitle = () => words(toggle()!.closest('.rounded-3xl')!.querySelector('h2')!);
    const order = () => [...root().querySelectorAll('[data-trial-section]')].map(element => element.getAttribute('data-trial-section'));
    /** Press the switch, then let the page draw (not whenStable: it would wait for the photo request, which these tests leave open). */
    async function press(): Promise<void> {
      const before = toggle()!;
      before.click();
      for (let i = 0; i < 50 && (toggle() === before || document.activeElement !== toggle()); i += 1) { fixture.detectChanges(); await new Promise(resolve => setTimeout(resolve, 10)); }
    }

    it('opens on "Student\'s Uploaded File": the visitor\'s photo with its marks, and "View Student Transcribed Text"', () => {
      show(withPhoto);
      expect(cardTitle()).toBe('Student\'s Uploaded File');
      expect([words(toggle()!), toggle()!.classList.contains('btn-warning')]).toEqual(['View Student Transcribed Text', true]);
      expect(section('uploaded').querySelector('app-trial-uploaded-view')).not.toBeNull();
      expect(order()).toEqual(['header', 'info', 'uploaded', 'evaluation', 'studio', 'next']);
      TestBed.inject(HttpTestingController).expectOne(`${environment.apiUrl}/trial/photo/1`);
    });

    it('the button switches to "Student\'s Transcribed Text" and back, as on the real page, and keeps the focus on the button', async () => {
      show(withPhoto);
      document.body.appendChild(fixture.nativeElement);
      await press();
      expect(cardTitle()).toBe('Student\'s Transcribed Text');
      expect(words(toggle()!)).toBe('View Student Uploaded File');
      expect(document.activeElement).toBe(toggle());
      expect(order()).toEqual(['header', 'info', 'score', 'statistics', 'legend', 'text', 'feedback', 'strengths', 'evaluation', 'studio', 'next']);
      expect(root().querySelector('app-trial-uploaded-view')).toBeNull();
      await press();
      expect(cardTitle()).toBe('Student\'s Uploaded File');
      expect(document.activeElement).toBe(toggle());
      fixture.nativeElement.remove();
    });

    it('without a photo from the server (an older one): the transcribed text, with the real title and no button', () => {
      show(result);
      expect(toggle()).toBeNull();
      expect(words(section('text').closest('.rounded-3xl')!.querySelector('h2')!)).toBe('Student\'s Transcribed Text');
      expect(root().querySelector('app-trial-uploaded-view')).toBeNull();
    });
  });

  describe('while it is marked, as the real page while it is analysed', () => {
    const marking = (preview: File | null, progress: unknown = { stage: 'corrections', percent: 50, message: 'Analyzing writing corrections' }) => {
      TestBed.configureTestingModule({ imports: [FreeTrialResult], providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()] });
      fixture = TestBed.createComponent(FreeTrialResult);
      fixture.componentRef.setInput('result', null);
      fixture.componentRef.setInput('progress', progress);
      fixture.componentRef.setInput('preview', preview);
      fixture.detectChanges();
    };
    const photo = new File([new Uint8Array([0xff, 0xd8, 0xff])], 'mine.jpg', { type: 'image/jpeg' });

    it('the real progress bar at the top, the same sections in the same order, and nothing from a result', () => {
      marking(photo);
      const order = [...root().querySelectorAll('[data-trial-section], app-analysis-progress')].map(element => element.getAttribute('data-trial-section') ?? 'progress');
      expect(order).toEqual(['header', 'progress', 'info', 'uploaded', 'evaluation', 'studio', 'next']);
      expect(words(root().querySelector('app-analysis-progress .stage')!)).toBe('Analyzing writing corrections 50%');
      expect(root().querySelector('app-analysis-progress .help')!.textContent).toContain('Progress reflects completed stages, not an estimated completion time.');
      expect(words(section('info').querySelector('[data-trial-words]')!)).toBe('Your writing is being checked.');
      expect(words(section('uploaded').querySelector('h2')!)).toBe("Student's Uploaded File");
      expect(root().querySelector('[data-trial-view-toggle], app-tokenized-transcript, app-correction-statistics, app-trial-uploaded-view, .correction-highlight')).toBeNull();
      expect(words(root().querySelector('[data-trial-ready]')!)).toBe('');
    });

    it('shows the visitor\'s own picture from this browser, and lets it go when the result comes', () => {
      const revoke = spyOn(URL, 'revokeObjectURL').and.callThrough();
      marking(photo);
      const image = root().querySelector<HTMLImageElement>('[data-trial-preview]')!;
      expect([image.src.startsWith('blob:'), image.alt]).toEqual([true, 'Your uploaded file']);
      const url = image.src;
      fixture.componentRef.setInput('result', result); fixture.detectChanges();
      expect(root().querySelector('[data-trial-preview], app-analysis-progress')).toBeNull();
      expect(revoke).toHaveBeenCalledWith(url);
      expect(words(root().querySelector('[data-trial-ready]')!)).toBe('Your result is ready.');
    });

    it('a PDF, or a page opened again later: no picture, a sentence instead', () => {
      marking(new File(['%PDF'], 'mine.pdf', { type: 'application/pdf' }));
      expect(root().querySelector('[data-trial-preview]')).toBeNull();
      expect(words(root().querySelector('[data-trial-preview-none]')!)).toBe('Your file appears here with its marks when the result is ready.');
    });

    it('without a stage from the server: the bar moves without a percent', () => {
      marking(photo, null);
      expect(words(root().querySelector('app-analysis-progress .stage')!)).toBe('Checking your writing');
      expect(root().querySelector('app-analysis-progress [role="progressbar"]')!.getAttribute('aria-valuenow')).toBeNull();
    });
  });

  it('asks the server nothing', () => {
    show(other);
    TestBed.inject(HttpTestingController).verify();
    expect(section('studio')).not.toBeNull();
  });

  it('leaves out Teacher Comments, Similarity, the assignment card and the uploaded file', () => {
    show(other);
    expect(section('header')).not.toBeNull();
    expect(text()).not.toMatch(/Teacher Comments|Similarity|Uploaded File|Assignment\b|Class:/);
    expect(root().querySelector('[data-assignment-brief], app-similarity-percent-card, app-correction-overlay, textarea')).toBeNull();
  });

  it('puts exactly the same placeholder in every lock, whatever the visitor sent', () => {
    show(result);
    const first = placeholders().map(element => element.innerHTML);
    TestBed.resetTestingModule();
    show(other);
    const second = placeholders().map(element => element.innerHTML);
    expect(first.length).toBeGreaterThanOrEqual(8);
    expect(second).toEqual(first);
  });

  describe('the Grammar card of the AI-assisted Evaluation', () => {
    const evaluation = { grammar: { score: 24.5, maxScore: 25, comment: '1 grammar issue detected. Overall control is strong, with limited revision needed.' }, words: 8 };
    const card = () => section('evaluation').querySelector<HTMLElement>('[data-trial-grammar]');
    const lockedRows = () => [...section('evaluation').querySelectorAll('app-locked-block [data-locked-placeholder] p.text-xl')].map(row => row.textContent!.trim());

    it('shows the Grammar row as the server sent it, says that it is based on the preview only, and keeps every other row locked', () => {
      show({ ...result, evaluation });
      expect(card()!.querySelector('h3')!.textContent!.trim()).toBe('Grammar');
      expect(words(card()!.querySelector('[data-trial-grammar-score]')!)).toBe('24.5 / 25');
      expect(card()!.querySelector('[data-trial-grammar-comment]')!.textContent!.trim()).toBe(evaluation.grammar.comment);
      expect(card()!.querySelector('[data-trial-grammar-scope]')!.textContent!.trim()).toBe('Based only on the preview: the 8 words checked above.');
      expect(card()!.closest('app-locked-block')).toBeNull();
      expect(section('evaluation').querySelector('app-locked-block [data-locked-label]')!.textContent!.trim()).toBe('Rubric scores');
      expect(lockedRows()).toEqual(['Vocabulary', 'Organization & Structure', 'Content & Task Achievement', 'Spelling & Punctuation']);
      expect(section('evaluation').querySelector('app-locked-block')!.textContent).not.toMatch(/\d/);
      // Written as on the real page: a whole score with one decimal, the maximum as it is.
      TestBed.resetTestingModule();
      show({ ...result, evaluation: { grammar: { ...evaluation.grammar, score: 25 }, words: 1 } });
      expect(words(card()!.querySelector('[data-trial-grammar-score]')!)).toBe('25.0 / 25');
      expect(card()!.querySelector('[data-trial-grammar-scope]')!.textContent!.trim()).toBe('Based only on the preview: the 1 word checked above.');
    });

    for (const [name, value] of [['missing (an older server)', undefined], ['null (not finished, or grammar scoring off)', null],
      ['above its maximum', { grammar: { ...evaluation.grammar, score: 26 } , words: 8 }], ['without a comment', { grammar: { ...evaluation.grammar, comment: ' ' }, words: 8 }],
      ['without a maximum', { grammar: { ...evaluation.grammar, maxScore: 0 }, words: 8 }], ['without its words', { grammar: evaluation.grammar, words: 0 }],
      ['not a number', { grammar: { ...evaluation.grammar, score: '24' }, words: 8 }]] as const) {
      it(`keeps every row locked when the card is ${name}`, () => {
        show({ ...result, evaluation: value as TrialResult['evaluation'] });
        expect(card()).toBeNull();
        expect(lockedRows()).toEqual(['Grammar', 'Vocabulary', 'Organization & Structure', 'Content & Task Achievement', 'Spelling & Punctuation']);
        expect(section('evaluation').textContent).not.toMatch(/\d/);
      });
    }

    it('shows no other row, score or feedback even if the server sent one by mistake', () => {
      show({ ...planted, evaluation: { ...evaluation, vocabulary: { score: 8787, maxScore: 20, comment: 'SECRETVOCABULARY' }, overall: 8787 } } as TrialResult);
      expect(text()).not.toMatch(/8787|SECRET/);
      expect(lockedRows()).toEqual(['Vocabulary', 'Organization & Structure', 'Content & Task Achievement', 'Spelling & Punctuation']);
    });

    it('shows no card while the try is marked', () => {
      TestBed.configureTestingModule({ imports: [FreeTrialResult], providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()] });
      fixture = TestBed.createComponent(FreeTrialResult);
      fixture.detectChanges();
      expect(card()).toBeNull();
      expect(lockedRows().length).toBe(5);
    });
  });

  it('every lock says "Create a free account to see your full result": seen on each lock with a button, heard on every lock', () => {
    show(result);
    const sentence = 'Create a free account to see your full result';
    const locks = [...root().querySelectorAll<HTMLElement>('[data-locked-block]')];
    const reasons = [...root().querySelectorAll<HTMLElement>('[data-locked-reason]')].map(element => element.textContent!.trim());
    // Score, Strengths and action steps, Rubric scores, Adaptive Writing Studio (the photo lock: trial-uploaded-view.spec).
    expect(reasons).toEqual([sentence, sentence, sentence, sentence]);
    expect(locks.length).toBeGreaterThanOrEqual(8);
    for (const lock of locks) expect(lock.getAttribute('aria-label')).toBe(`${lock.querySelector('[data-locked-label]')!.textContent!.trim()}: ${sentence}`);
    expect(root().querySelector('#trial-evaluation-note')!.textContent!.trim()).toBe(sentence);
    expect(root().innerHTML).not.toContain('Not part of this preview');
  });

  it('never puts a score, feedback or hidden word in the page, even if the server sent one by mistake; only the locks are blurred', () => {
    show(planted);
    expect(root().innerHTML).not.toMatch(/8787|SECRET/);
    const blurred = [...root().querySelectorAll('*')].filter(element => getComputedStyle(element).filter.includes('blur'));
    expect(blurred.length).toBeGreaterThanOrEqual(8);
    expect(blurred.every(element => element.hasAttribute('data-locked-placeholder'))).toBeTrue();
    expect(blurred.every(element => element.getAttribute('aria-hidden') === 'true' && element.hasAttribute('inert'))).toBeTrue();
  });

  it('offers a free account in a bar at the bottom of phones only', () => {
    show(result);
    const bar = root().querySelector('[data-trial-sticky]') as HTMLElement;
    expect([words(bar.querySelector('a')!), bar.querySelector('a')!.getAttribute('href')]).toEqual(['Create a free account to see your full result', '/register']);
    expect(innerWidth).withContext('karma window must be at least 640 px wide here').toBeGreaterThanOrEqual(640);
    expect(getComputedStyle(bar).display).toBe('none');
  });

  it('has no locked bar when the whole text was checked', () => {
    show({ ...result, words: { total: 8, shown: 8, locked: 0, label: null } });
    expect(root().querySelector('[data-trial-locked-words]')).toBeNull();
    expect(root().querySelector('[data-trial-words]')!.textContent).toBe('All 8 words were checked.');
  });

  it('says so when there are no corrections, and says something else when they could not be made', () => {
    show({ ...result, corrections: [] });
    const note = () => root().querySelector('[data-trial-no-corrections]')!.textContent;
    expect(note()).toBe('No corrections were found in this part.');
    fixture.componentRef.setInput('result', { ...result, corrections: [], correctionsAvailable: false });
    fixture.detectChanges();
    expect(note()).toBe('The corrections for this text could not be prepared.');
  });

  describe('Download Feedback PDF', () => {
    const pdfButton = () => section('header').querySelector('[data-trial-pdf-button]') as HTMLButtonElement;
    const dialog = () => root().querySelector('dialog[data-trial-pdf-dialog]') as HTMLDialogElement;
    const settle = async () => { fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges(); };
    afterEach(() => { if (dialog()?.open) dialog().close(); fixture.destroy(); });

    it('sits in the header after the evaluation button, with a lock, as a button that opens a dialog', () => {
      show(result);
      const buttons = [...section('header').querySelectorAll('button, a')].map(element => words(element));
      expect(buttons).toEqual(['View AI-assisted Evaluation', 'Download Feedback PDF', 'Create a free account to see your full result']);
      expect(pdfButton().getAttribute('aria-haspopup')).toBe('dialog');
      expect(pdfButton().querySelector('svg[aria-hidden="true"]')).not.toBeNull();
      expect(dialog().open).toBeFalse();
    });

    it('says that PDFs come with an account, offers the account and the log in, and makes no file and no call', async () => {
      const objectUrl = spyOn(URL, 'createObjectURL').and.callThrough(), popup = spyOn(window, 'open'), fetcher = spyOn(window, 'fetch').and.callThrough();
      show(result);
      document.body.appendChild(fixture.nativeElement);
      pdfButton().click();
      await settle();
      expect(dialog().open).toBeTrue();
      expect(words(dialog().querySelector('p')!)).toBe('The PDF comes with your full result, which you see with a free account.');
      expect([...dialog().querySelectorAll('a')].map(link => [words(link), link.getAttribute('href')])).toEqual([['Create a free account', '/register'], ['Log in', '/login']]);
      expect(dialog().getAttribute('aria-labelledby')).toBe(dialog().querySelector('h2')!.id);
      expect(document.activeElement).toBe(dialog().querySelector('a[href="/register"]'));
      expect(words(dialog())).not.toMatch(/\bunlock|upgrade|\bbuy/i);
      TestBed.inject(HttpTestingController).verify();
      expect(objectUrl).not.toHaveBeenCalled();
      expect(popup).not.toHaveBeenCalled();
      expect(fetcher).not.toHaveBeenCalled();
      expect(root().querySelector('a[download]')).toBeNull();
    });

    it('closes with Escape, with Close and on the backdrop, and gives the focus back to the button', async () => {
      show(result);
      document.body.appendChild(fixture.nativeElement);
      for (const close of [
        () => dialog().dispatchEvent(new Event('cancel', { cancelable: true })),
        () => (dialog().querySelector('[data-pdf-close]') as HTMLButtonElement).click(),
        () => dialog().dispatchEvent(new MouseEvent('click', { bubbles: true })),
      ]) {
        pdfButton().click();
        await settle();
        expect(dialog().open).toBeTrue();
        close();
        await settle();
        expect(dialog().open).toBeFalse();
        expect(document.activeElement).toBe(pdfButton());
        expect(document.documentElement.style.overflow).not.toBe('hidden');
      }
    });

    it('keeps Tab inside the dialog', async () => {
      show(result);
      document.body.appendChild(fixture.nativeElement);
      pdfButton().click();
      await settle();
      const close = dialog().querySelector('[data-pdf-close]') as HTMLButtonElement, account = dialog().querySelector('a[href="/register"]') as HTMLElement;
      close.focus();
      const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
      close.dispatchEvent(tab);
      expect(tab.defaultPrevented).toBeTrue();
      expect(document.activeElement).toBe(account);
      const back = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true });
      account.dispatchEvent(back);
      expect(document.activeElement).toBe(close);
    });
  });

  it('offers an account first and the prices second, says what the full result has, and never says that a payment is needed for it', () => {
    show(result);
    const links = [...root().querySelectorAll<HTMLAnchorElement>('.next a')];
    expect(links.map(link => [link.textContent!.trim(), link.getAttribute('href')])).toEqual([['Create a free account to see your full result', '/register'], ['See pricing', '/pricing']]);
    expect(links.map(link => link.classList.contains('primary'))).toEqual([true, false]);
    expect(text()).not.toMatch(/\bunlock|upgrade|\bbuy/i);
    expect(text()).toContain('With a free account your whole text is checked: all corrections, all scores, detailed feedback, practice and a PDF.');
    expect(text()).toContain('your whole text is sent to our AI services to be checked once per account.');
  });
});

describe('FreeTrialResult on /try: keeping the result', () => {
  it('says how to keep the result, and that it is deleted after 7 days otherwise', () => {
    TestBed.configureTestingModule({ imports: [FreeTrialResult], providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()] });
    const fixture = TestBed.createComponent(FreeTrialResult);
    fixture.componentRef.setInput('result', result);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('[data-trial-keep-note]')!.textContent!.trim())
      .toBe('Press “Create a free account to see your full result”, then create an account or log in on this browser: your text, its picture and this result are saved in that account, and your whole text is sent to our AI services to be checked once per account. They stay until you delete them or delete your account. Otherwise they are deleted after 7 days.');
    expect(root.textContent).not.toContain('not moved into an account');
    expect(root.textContent).not.toContain('view the full feedback');
  });

  it('every account button that says "to keep this result" remembers the press; the PDF dialog\'s account and log-in links do not', () => {
    TestBed.configureTestingModule({ imports: [FreeTrialResult], providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()] });
    const fixture = TestBed.createComponent(FreeTrialResult);
    fixture.componentRef.setInput('result', result);
    fixture.detectChanges();
    spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);
    const root = fixture.nativeElement as HTMLElement;
    const buttons = [...root.querySelectorAll<HTMLAnchorElement>('a[href="/register"]')];
    expect(buttons.length).toBeGreaterThanOrEqual(7); // header, four locks, the next card, the phone bar
    for (const button of buttons) {
      forgetKeepIntent();
      expect(button.getAttribute('aria-label') ?? button.textContent!.trim()).toBe('Create a free account to see your full result');
      button.click();
      expect(claimKeepIntent('someone')).withContext(button.className).toBeTrue();
    }
    forgetKeepIntent();
    root.querySelector<HTMLElement>('[data-trial-pdf-button]')!.click();
    fixture.detectChanges();
    const dialog = root.querySelector<HTMLDialogElement>('[data-trial-pdf-dialog]')!;
    for (const link of dialog.querySelectorAll('a')) { link.click(); expect(claimKeepIntent('someone')).toBeFalse(); }
    if (dialog.open) dialog.close();
  });
});

describe('FreeTrialResult kept in an account', () => {
  let fixture: ComponentFixture<FreeTrialResult>;
  const root = () => fixture.nativeElement as HTMLElement;
  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [FreeTrialResult], providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting(),
      { provide: TRIAL_VIEW_MODE, useValue: { kept: true, photo: () => new Promise<Blob>(() => undefined) } }] });
    fixture = TestBed.createComponent(FreeTrialResult);
    fixture.componentRef.setInput('result', result);
    fixture.detectChanges();
  });

  it('is "Your free try", with the same marks and counts as on /try', () => {
    expect(root().querySelector('h1')!.textContent!.trim()).toBe('Your free try');
    expect([...root().querySelectorAll('.correction-highlight')].map(mark => mark.textContent!.trim())).toEqual(['go']);
    expect(root().querySelector('[data-trial-words]')!.textContent).toBe('The first 8 of 72 words were checked.');
  });

  it('offers no account, no PDF and no "deleted after 7 days": it is kept already', () => {
    expect(root().querySelector('a[href="/register"]')).toBeNull();
    expect(root().querySelector('[data-trial-pdf-button]')).toBeNull();
    expect(root().querySelector('[data-trial-sticky]')).toBeNull();
    expect(root().querySelector('[data-trial-section="next"]')).toBeNull();
    expect(root().textContent).not.toContain('7 days');
    expect(root().textContent).not.toContain('Create a free account');
  });

  it('every lock says only that the part is not in this preview', () => {
    const sentence = 'Not part of this preview';
    const locks = [...root().querySelectorAll<HTMLElement>('[data-locked-block]')];
    expect(locks.length).toBeGreaterThanOrEqual(8);
    for (const lock of locks) expect(lock.getAttribute('aria-label')).toBe(`${lock.querySelector('[data-locked-label]')!.textContent!.trim()}: ${sentence}`);
    expect([...root().querySelectorAll('[data-locked-reason]')].every(item => item.textContent!.trim() === sentence)).toBeTrue();
    expect(root().querySelector('#trial-evaluation-note')!.textContent!.trim()).toBe(sentence);
  });
});
