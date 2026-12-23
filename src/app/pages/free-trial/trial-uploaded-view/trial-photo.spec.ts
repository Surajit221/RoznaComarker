import type { TrialPhotoWord, TrialResult } from '../free-trial-api';
import { TRIAL_FILE_ID, trialPhotoPages } from './trial-photo';

// Invented words, not a student's: two lines of three words each on an 800 x 1000 picture.
const box = (column: number, row: number) => ({ x: 10 + column * 20, y: 10 + row * 6, w: 15, h: 4 });
const word = (index: number, text: string, separatorBefore: string, page = 1, placed = true): TrialPhotoWord =>
  ({ id: `w${index}`, page, text, bbox: placed ? box((index - 1) % 3, Math.floor((index - 1) / 3)) : null, separatorBefore });
const WORDS = [word(1, 'She', ''), word(2, 'go', ' '), word(3, 'home.', ' '), word(4, 'We', '\n'), word(5, 'was', ' '), word(6, 'happy.', ' ')];
const result = (over: Partial<TrialResult> = {}): TrialResult => ({
  text: 'She go home.\nWe was happy.', correctionsAvailable: true,
  corrections: [{ symbol: 'T', category: 'GRAMMAR', quotedText: 'go', suggestedText: 'goes', message: 'Use the third person.', startChar: 4, endChar: 6, wordIds: ['w2'] },
    { symbol: 'AGR', category: 'GRAMMAR', quotedText: 'was', suggestedText: 'were', message: 'Agreement.', startChar: 16, endChar: 19, wordIds: ['w5'] }],
  words: { total: 40, shown: 6, locked: 34, label: '+34 more words locked' },
  photo: { status: 'ready', pages: [{ page: 1, width: 800, height: 1000, locked: false }], words: WORDS },
  ...over,
});

describe('trialPhotoPages', () => {
  it('gives each page its words, with the separators the overlay knows, and the size of its picture', () => {
    const [page] = trialPhotoPages(result({ photo: { status: 'ready', pages: [{ page: 1, width: 800, height: 1000, locked: false }],
      words: [word(1, 'She', ''), word(2, 'go', ' \n\n '), word(3, 'home.', '\n')] } }));
    expect(page.words.map(item => [item.id, item.text, item.separatorBefore])).toEqual([['w1', 'She', ''], ['w2', 'go', '\n\n'], ['w3', 'home.', '\n']]);
    expect(page.words[0].bbox).toEqual({ x: 10, y: 10, w: 15, h: 4 });
    expect(page.geometry).toEqual({ version: 1, fileId: TRIAL_FILE_ID, pageNumber: 1, width: 800, height: 1000, orientation: 1, coordinateSpace: 'display-image', ambiguous: false });
  });

  it('marks each correction on the words it names, with the legend colour of its symbol', () => {
    const [page] = trialPhotoPages(result());
    expect(page.annotations.map(item => [item.symbol, item.wordIds, item.page, item.fileId, item.message, item.suggestedText]))
      .toEqual([['T', ['w2'], 1, TRIAL_FILE_ID, 'Use the third person.', 'goes'], ['AGR', ['w5'], 1, TRIAL_FILE_ID, 'Agreement.', 'were']]);
    expect(page.annotations.every(item => /^#[0-9a-f]{6}$/iu.test(item.color!) && item.color !== '#FF0000')).toBeTrue();
  });

  it('draws no mark when the words could not be placed, when the corrections failed, or for a word that is not on the page', () => {
    expect(trialPhotoPages(result({ photo: { ...result().photo!, status: 'unavailable' } }))[0].annotations).toEqual([]);
    expect(trialPhotoPages(result({ correctionsAvailable: false }))[0].annotations).toEqual([]);
    expect(trialPhotoPages(result({ corrections: [{ ...result().corrections[0], wordIds: ['w99'] }] }))[0].annotations).toEqual([]);
  });

  it('blurs the full width under the lowest checked word, with one straight edge, and fades in over the gap to the next line', () => {
    const { lock } = trialPhotoPages(result())[0];
    // Two rows of boxes 4 high, 6 apart: the second row ends at 20, the usual gap between the rows is 2. "was" on the lowest row has a mark.
    expect(lock).toEqual({ top: 20, fade: 2, marked: true, whole: false });
    // Without a mark on the lowest row, its underline needs no room.
    expect(trialPhotoPages(result({ corrections: [result().corrections[0]] }))[0].lock).toEqual({ top: 20, fade: 2, marked: false, whole: false });
    // A mark on a word of the lowest row that is a little higher than the lowest word (a sloping line) still counts.
    const sloping = [...WORDS.slice(0, 4), { ...WORDS[4], bbox: { ...WORDS[4].bbox!, y: 14.5 } }, WORDS[5]];
    expect(trialPhotoPages(result({ photo: { ...result().photo!, words: sloping } }))[0].lock!.marked).toBeTrue();
  });

  it('never blurs a checked word: a tilted line, a note in the margin, or boxes taller than the line spacing', () => {
    // The last word is not the lowest: a note in the margin further down was checked as well.
    const note: TrialPhotoWord = { id: 'w6', page: 1, text: 'note', bbox: { x: 80, y: 30, w: 10, h: 4 }, separatorBefore: ' ' };
    expect(trialPhotoPages(result({ photo: { ...result().photo!, words: [...WORDS.slice(0, 5), note, WORDS[5]] } }))[0].lock!.top).toBe(34);
    // Boxes reach into the next line (no white gap between the rows): no gap to fade in (the view fades over a few pixels).
    const tall = (index: number, column: number, row: number): TrialPhotoWord =>
      ({ id: `w${index}`, page: 1, text: `word${index}`, bbox: { x: 10 + column * 20, y: 10 + row * 6, w: 15, h: 8 }, separatorBefore: index > 1 ? ' ' : '' });
    const words = [tall(1, 0, 0), tall(2, 1, 0), tall(3, 2, 0), tall(4, 0, 1)];
    expect(trialPhotoPages(result({ words: { total: 40, shown: 4, locked: 36, label: '+36 more words locked' }, photo: { ...result().photo!, words } }))[0].lock)
      .toEqual({ top: 24, fade: 0, marked: false, whole: false });
    // Any invented page (random boxes, sloping lines): every checked box ends at or above the blur.
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let round = 0; round < 200; round++) {
      const boxes: TrialPhotoWord[] = Array.from({ length: 1 + Math.floor(random() * 30) }, (_, index) => ({ id: `w${index + 1}`, page: 1, text: 'x',
        separatorBefore: index ? ' ' : '', bbox: { x: random() * 80, y: random() * 90, w: 1 + random() * 19, h: 0.5 + random() * 9.5 } }));
      const lock = trialPhotoPages(result({ photo: { ...result().photo!, words: boxes } }))[0].lock;
      const lowest = Math.max(...boxes.map(item => item.bbox!.y + item.bbox!.h));
      if (lowest >= 100) { expect(lock).toBeNull(); continue; }
      expect(lock!.top).withContext(`round ${round}`).toBeGreaterThanOrEqual(lowest);
      expect(lock!.fade).toBeGreaterThanOrEqual(0);
      expect(lock!.top + lock!.fade).toBeLessThanOrEqual(100);
    }
  });

  it('leaves the rest of the last checked line clear; when the last checked word has no position, starts under the words that have one', () => {
    const last = WORDS[5].bbox!;
    expect(trialPhotoPages(result())[0].lock!.top).toBe(last.y + last.h);
    // The words of the second line have no position: the blur starts under the first line, the only one that is placed.
    const words = [...WORDS.slice(0, 3), ...WORDS.slice(3).map(item => ({ ...item, bbox: null }))];
    expect(trialPhotoPages(result({ photo: { ...result().photo!, words } }))[0].lock!.top).toBe(WORDS[2].bbox!.y + WORDS[2].bbox!.h);
  });

  it('a single row has no gap to fade in; a wide gap fades over one and a half words\' height at most, never past the bottom', () => {
    const one = [word(1, 'She', ''), word(2, 'go', ' ')];
    expect(trialPhotoPages(result({ photo: { ...result().photo!, words: one } }))[0].lock).toEqual({ top: 14, fade: 0, marked: true, whole: false });
    const far: TrialPhotoWord[] = [{ id: 'w1', page: 1, text: 'one', bbox: { x: 10, y: 10, w: 10, h: 4 }, separatorBefore: '' },
      { id: 'w2', page: 1, text: 'two', bbox: { x: 10, y: 30, w: 10, h: 4 }, separatorBefore: '\n' }];
    expect(trialPhotoPages(result({ photo: { ...result().photo!, words: far } }))[0].lock).toEqual({ top: 34, fade: 6, marked: true, whole: false });
    const low: TrialPhotoWord[] = [{ id: 'w1', page: 1, text: 'one', bbox: { x: 10, y: 80, w: 10, h: 4 }, separatorBefore: '' },
      { id: 'w2', page: 1, text: 'two', bbox: { x: 10, y: 94, w: 10, h: 4 }, separatorBefore: '\n' }];
    expect(trialPhotoPages(result({ photo: { ...result().photo!, words: low } }))[0].lock).toEqual({ top: 98, fade: 2, marked: true, whole: false });
    const bottom: TrialPhotoWord[] = [{ id: 'w1', page: 1, text: 'end', bbox: { x: 10, y: 90, w: 10, h: 10 }, separatorBefore: '' }];
    expect(trialPhotoPages(result({ photo: { ...result().photo!, words: bottom } }))[0].lock).toBeNull();
  });

  it('blurs nothing when every word was checked, or when the words could not be placed', () => {
    expect(trialPhotoPages(result({ words: { total: 6, shown: 6, locked: 0, label: null } }))[0].lock).toBeNull();
    expect(trialPhotoPages(result({ photo: { ...result().photo!, status: 'unavailable', words: WORDS.map(item => ({ ...item, bbox: null })) } }))[0].lock).toBeNull();
    // "unavailable" is the server's word for it: no blur and no mark even if a position came with it (the photo is shown without marks).
    const stray = trialPhotoPages(result({ photo: { ...result().photo!, status: 'unavailable' } }))[0];
    expect([stray.lock, stray.annotations.length]).toEqual([null, 0]);
  });

  it('a page after the checked part is blurred whole and gets no words; a page before the last word is not blurred', () => {
    const twoPages = result({ photo: { status: 'ready', words: WORDS, pages: [{ page: 1, width: 800, height: 1000, locked: false }, { page: 2, locked: true }] } });
    const [first, second] = trialPhotoPages(twoPages);
    expect(first.lock!.whole).toBeFalse();
    expect(second).toEqual({ page: 2, words: [], annotations: [], geometry: null, lock: { top: 0, fade: 0, marked: false, whole: true } });
    const onSecond = result({ photo: { status: 'ready', pages: [{ page: 1, width: 800, height: 1000, locked: false }, { page: 2, width: 800, height: 1000, locked: false }],
      words: [word(1, 'She', ''), word(2, 'go', ' ', 2)] } });
    const [one, two] = trialPhotoPages(onSecond);
    expect([one.lock, two.lock?.whole]).toEqual([null, false]);
    expect([one.words.map(item => item.id), two.words.map(item => item.id)]).toEqual([['w1'], ['w2']]);
  });

  it('is empty without a photo (an older server)', () => {
    expect(trialPhotoPages(result({ photo: undefined }))).toEqual([]);
  });
});
