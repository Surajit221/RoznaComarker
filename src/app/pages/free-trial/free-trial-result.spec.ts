import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { TrialResult } from './free-trial-api';
import { FreeTrialResult } from './free-trial-result';

const result: TrialResult = {
  text: 'She go to school. It is <b>nice</b> there.',
  corrections: [{ symbol: 'VT', symbolLabel: 'Verb tense', category: 'GRAMMAR', quotedText: 'go', suggestedText: 'goes', message: 'Use the third person.', startChar: 4, endChar: 6 }],
  correctionsAvailable: true, words: { total: 72, shown: 8, locked: 64, label: '+64 more words locked' },
};

describe('FreeTrialResult', () => {
  let fixture: ComponentFixture<FreeTrialResult>;
  const root = () => fixture.nativeElement as HTMLElement;
  const text = () => root().textContent!.replace(/\s+/g, ' ').trim();
  const show = (value: TrialResult) => {
    TestBed.configureTestingModule({ imports: [FreeTrialResult], providers: [provideRouter([])] });
    fixture = TestBed.createComponent(FreeTrialResult);
    fixture.componentRef.setInput('result', value);
    fixture.detectChanges();
  };

  it('shows the text as plain text, with the mark on the wrong word and the colour explained in words', () => {
    show(result);
    expect([...root().querySelectorAll('.correction-highlight')].map(mark => mark.textContent!.trim())).toEqual(['go']);
    expect(root().querySelector('.text')!.textContent).toContain('<b>nice</b>');
    expect(root().querySelector('.text b')).toBeNull();
    expect([...root().querySelectorAll('.legend li')].map(item => item.textContent!.trim())).toEqual(['Grammar']);
    expect(root().querySelector('[data-trial-words]')!.textContent).toBe('The first 8 of 72 words were checked.');
  });

  it('names each category once', () => {
    const [go] = result.corrections;
    show({ ...result, corrections: [go, { ...go, startChar: 0, endChar: 3 }, { ...go, category: 'Mechanics', startChar: 7, endChar: 9 }] });
    expect([...root().querySelectorAll('.legend li')].map(item => item.textContent!.trim())).toEqual(['Grammar', 'Mechanics']);
  });

  it('opens the correction from the keyboard', () => {
    show(result);
    root().querySelector('.correction-highlight')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    fixture.detectChanges();
    const tooltip = document.querySelector('.transcript-tooltip')!;
    expect(tooltip.textContent).toContain('Use the third person.');
    expect(tooltip.textContent).toContain('goes');
  });

  it('shows how many words are locked, and locked cards for the score and the feedback, without any data', () => {
    show({ ...result, score: 87, grade: 'B+', feedback: 'SECRET feedback' } as TrialResult); // even if the server sent it by mistake
    expect(root().querySelector('[data-trial-locked-words]')!.textContent).toContain('+64 more words locked');
    for (const [id, title] of [['score', 'Score'], ['feedback', 'Detailed feedback']]) {
      const card = root().querySelector(`[data-trial-locked="${id}"]`)!;
      expect(card.getAttribute('aria-label')).toBe(`${title}, locked`);
      expect(card.querySelector('svg')).not.toBeNull();
      expect(card.querySelectorAll('.bars[aria-hidden="true"] i').length).toBe(3);
      expect(card.querySelector('.bars')!.textContent).toBe('');
      expect(card.textContent).not.toMatch(/\d/);
    }
    expect(text()).not.toMatch(/SECRET|87|B\+/);
    expect([...root().querySelectorAll('*')].some(element => getComputedStyle(element).filter.includes('blur'))).toBeFalse();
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

  it('offers an account first and the prices second, and never says that either unlocks this result', () => {
    show(result);
    const links = [...root().querySelectorAll<HTMLAnchorElement>('.next a')];
    expect(links.map(link => [link.textContent!.trim(), link.getAttribute('href')])).toEqual([['Create a free account', '/register'], ['See pricing', '/pricing']]);
    expect(links.map(link => link.classList.contains('primary'))).toEqual([true, false]);
    expect(text()).not.toMatch(/\bunlock|upgrade|\bbuy|see (the|your) (score|full|rest)/i);
    expect(text()).toContain('This free result is not moved into an account.');
  });
});
