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

  it('blurs the rest of the last checked line and everything below it, never a checked word', () => {
    const { lock } = trialPhotoPages(result())[0];
    const last = WORDS[5].bbox!;
    expect(lock!.whole).toBeFalse();
    const [line, below] = lock!.areas;
    expect(line.left).toBeGreaterThanOrEqual(last.x + last.w);
    expect(line.top + line.height).toBeLessThanOrEqual(below.top + 0.0001);
    expect([line.left + line.width, below.left, below.width, below.top + below.height]).toEqual([100, 0, 100, 100]);
    for (const shown of WORDS) {
      const { x, y, w, h } = shown.bbox!;
      for (const area of lock!.areas) {
        const overlaps = x < area.left + area.width && x + w > area.left && y < area.top + area.height && y + h > area.top;
        expect(overlaps).withContext(shown.text).toBeFalse();
      }
    }
  });

  it('when the last checked word has no position, blurs only below the line of the last word that has one', () => {
    const words = [...WORDS.slice(0, 5), { ...WORDS[5], bbox: null }];
    const { lock } = trialPhotoPages(result({ photo: { ...result().photo!, words } }))[0];
    expect(lock!.areas.length).toBe(1);
    expect(lock!.areas[0].left).toBe(0);
    expect(lock!.areas[0].top).toBeGreaterThan(WORDS[4].bbox!.y + WORDS[4].bbox!.h);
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
    expect(second).toEqual({ page: 2, words: [], annotations: [], geometry: null, lock: { areas: [{ left: 0, top: 0, width: 100, height: 100 }], whole: true } });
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
