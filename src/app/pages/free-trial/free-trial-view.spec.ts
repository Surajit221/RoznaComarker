import { DEFAULT_CORRECTION_LEGEND } from '../../constants/correction-legend.default';
import { categoryStatistic } from '../../utils/canonical-result-state.util';
import type { TrialCorrection, TrialResult } from './free-trial-api';
import { trialBarWidths, trialFeedbackAreas, trialLegendItems, trialStatisticsState } from './free-trial-view';

// Invented sample text, not a student's.
const TEXT = 'On Saturday our class go to the museum. The guide show us a ship. My friends was very exiting in the captians cabin.';
const at = (quotedText: string, symbol: string, category: string, extra: Partial<TrialCorrection> = {}): TrialCorrection =>
  ({ symbol, category, quotedText, startChar: TEXT.indexOf(quotedText), endChar: TEXT.indexOf(quotedText) + quotedText.length, ...extra });
const CORRECTIONS = [
  at('go', 'VT', 'GRAMMAR', { symbolLabel: 'Verb Tense', message: 'Use the past tense for a finished event.', suggestedText: 'went' }),
  at('show', 'VT', 'Grammar', { message: 'Use the past tense.', suggestedText: 'showed' }),
  at('was', 'SVA', 'Grammar (Sentence & Structure)', { message: 'Plural subject, plural verb.', suggestedText: 'were' }),
  at('exiting', 'WC', 'VOCABULARY', { message: 'Choose the word for a feeling.', suggestedText: 'excited' }),
  at('captians', 'SP', 'MECHANICS', { message: 'Check the spelling.', suggestedText: "captain's" }),
  at('ship', 'XX', 'NOT A CATEGORY'),
];
const result = (corrections = CORRECTIONS, correctionsAvailable = true): TrialResult =>
  ({ text: TEXT, corrections, correctionsAvailable, words: { total: 104, shown: 24, locked: 80, label: '+80 more words not marked in the free try' } });

describe('free trial view helpers', () => {
  it('counts the shown corrections per category (any spelling of the category), and ignores unknown categories', () => {
    const state = trialStatisticsState(result());
    expect(['grammar', 'vocabulary', 'mechanics', 'content', 'organization'].map(c => categoryStatistic(state, c as never).value)).toEqual([3, 1, 1, 0, 0]);
  });

  it('says "Unavailable" in every row when the corrections could not be prepared', () => {
    const state = trialStatisticsState(result(CORRECTIONS, false));
    expect(['grammar', 'content'].map(c => categoryStatistic(state, c as never).value)).toEqual(['Unavailable', 'Unavailable']);
    expect(Object.values(trialBarWidths(result(CORRECTIONS, false)))).toEqual(['0%', '0%', '0%', '0%', '0%']);
  });

  it('draws each bar as the real page does: its share of all counted corrections, rounded', () => {
    expect(trialBarWidths(result())).toEqual({ content: '0%', organization: '0%', grammar: '60%', vocabulary: '20%', mechanics: '20%' });
    expect(trialBarWidths(result([]))).toEqual({ content: '0%', organization: '0%', grammar: '0%', vocabulary: '0%', mechanics: '0%' });
  });

  it('lists the fixed legend of the real page: every symbol once, in order, with the category colours', () => {
    const symbols = [...new Set(DEFAULT_CORRECTION_LEGEND.groups.flatMap(group => group.symbols.map(item => item.symbol.trim().toUpperCase())))];
    const items = trialLegendItems();
    expect(items.map(item => item.symbol)).toEqual(symbols);
    expect(items[0]).toEqual({ symbol: 'REL', label: 'Relevance', fill: '#FFC285', text: '#111827', edge: '#B45309' });
    expect(items.find(item => item.symbol === 'SP')).toEqual(jasmine.objectContaining({ fill: '#FFE066', edge: '#A16207' }));
  });

  it('builds the two feedback cards with the most corrections, ties in the usual category order, from the shown corrections only', () => {
    const tie = [...CORRECTIONS.slice(3), at('ship', 'SP', 'MECHANICS'), at('museum', 'WC', 'VOCABULARY')]; // Vocabulary 2, Mechanics 2
    expect(trialFeedbackAreas(result(tie)).map(area => area.category)).toEqual(['VOCABULARY', 'MECHANICS']);
    const [grammar, second] = trialFeedbackAreas(result());
    expect(second.category).toBe('VOCABULARY'); // 1 each for Vocabulary and Mechanics: Vocabulary comes first in the usual order
    expect(grammar).toEqual({
      id: 'trial_grammar', category: 'GRAMMAR', title: 'Grammar', issueCount: 3, score: 0, maxScore: 0, explanation: '',
      dominantSymbols: ['VT', 'SVA'],
      examples: [
        { correctionId: 'c0', symbol: 'VT', symbolLabel: 'Verb Tense', quotedText: 'go', message: 'Use the past tense for a finished event.', suggestedText: 'went' },
        { correctionId: 'c1', symbol: 'VT', symbolLabel: '', quotedText: 'show', message: 'Use the past tense.', suggestedText: 'showed' },
      ],
    });
  });

  it('builds no card when there are no corrections or they could not be prepared (and two when there are)', () => {
    expect(trialFeedbackAreas(result()).length).toBe(2);
    expect(trialFeedbackAreas(result([]))).toEqual([]);
    expect(trialFeedbackAreas(result(CORRECTIONS, false))).toEqual([]);
  });

  it('reads nothing but the corrections: fields the server must never send do not reach any output', () => {
    const planted = { ...result(), score: 8787, grade: 'SECRETGRADE', feedback: 'SECRETFEEDBACK', hiddenText: 'SECRETWORDS' } as TrialResult;
    const out = JSON.stringify([trialStatisticsState(planted).statistics, trialBarWidths(planted), trialFeedbackAreas(planted), trialLegendItems()]);
    expect(out.length).toBeGreaterThan(50);
    expect(out).not.toMatch(/8787|SECRET/);
  });
});
