import type { TrialResult } from './free-trial-api';
import { trialMarks } from './free-trial-marks';

const base: TrialResult = { text: '', corrections: [], correctionsAvailable: true, words: { total: 0, shown: 0, locked: 0, label: null } };

describe('trialMarks', () => {
  it('splits the text into words and keeps paragraphs', () => {
    const { words } = trialMarks({ ...base, text: ' She go\nhome.\n\nThen rest' });
    expect(words.map(word => word.text)).toEqual(['She', 'go', 'home.', 'Then', 'rest']);
    expect(words.map(word => word.separatorBefore)).toEqual([' ', ' ', ' ', '\n\n', ' ']);
  });

  it('puts a correction on exactly the words its positions touch, also when the same word comes twice', () => {
    const text = 'She go and we go home', at = text.lastIndexOf('go');
    const { words, annotations } = trialMarks({ ...base, text, corrections: [
      { symbol: 'VT', category: 'GRAMMAR', quotedText: 'go', suggestedText: 'went', message: 'Wrong tense', startChar: at, endChar: at + 2 },
      { symbol: 'WO', symbolLabel: 'Word order', quotedText: 'She go', startChar: 0, endChar: 6 },
    ] });
    const marked = (index: number) => annotations[index].wordIds!.map(id => words.findIndex(word => word.id === id));
    expect(marked(0)).toEqual([4]);
    expect(marked(1)).toEqual([0, 1]);
    expect(annotations[0]).toEqual(jasmine.objectContaining({ symbol: 'VT', category: 'GRAMMAR', message: 'Wrong tense', suggestedText: 'went' }));
    expect(annotations[1].message).toBe('Word order');
    // Quoted with the spaces around it: the neighbours are not marked.
    const spaced = trialMarks({ ...base, text, corrections: [{ startChar: 3, endChar: 7 }] });
    expect(spaced.annotations[0].wordIds).toEqual([spaced.words[1].id]);
  });
});
