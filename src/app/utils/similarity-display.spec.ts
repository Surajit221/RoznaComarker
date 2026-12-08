import { externalNote, flowText, notComparedText, originText, scrollWithin } from './similarity-display';

describe('notComparedText (a found source that was not compared: why, when exclusions removed its matched words)', () => {
  const t = (over: object) => notComparedText({ compared: false, ...over } as never);
  it('the reason in the page\'s words, instead of "Found but not compared"', () => {
    expect(t({ notComparedReason: 'excluded_quotes', approxWords: 9 })).toBe('Matched text excluded: inside quotation marks');
    expect(t({ notComparedReason: 'excluded_assignment_material' })).toBe('Matched text excluded: from the assignment material');
  });
  it('no reason, or one the page does not know: "Found but not compared", with the provider\'s count when there is one', () => {
    expect(t({ approxWords: 9 })).toBe('Found but not compared (about 9 words)');
    expect(t({})).toBe('Found but not compared');
    expect(t({ notComparedReason: 'something_else', approxWords: 3 })).toBe('Found but not compared (about 3 words)');
    expect(t({ notComparedReason: 'toString' })).toBe('Found but not compared');
  });
  it('a compared source: nothing', () => {
    expect(notComparedText({ compared: true, notComparedReason: 'excluded_quotes' } as never)).toBe('');
  });
});

describe('flowText (display only: the essay as flowing paragraphs, same length, same offsets)', () => {
  it('turns a single line break into a space and keeps the length', () => {
    const text = 'one two\nthree four\nfive';
    const out = flowText(text);
    expect(out).toBe('one two three four five');
    expect(out.length).toBe(text.length);
  });
  it('keeps paragraph breaks (a blank line, also with spaces or a carriage return on it) and the page separator', () => {
    expect(flowText('a\nb\n\nc\nd')).toBe('a b\n\nc d');
    expect(flowText('a\n \nb')).toBe('a\n \nb');
    expect(flowText('a\r\n\r\nb\r\nc')).toBe('a\r\n\r\nb  c');
    expect(flowText('end\n\n\f\n\nnext\nline')).toBe('end\n\n\f\n\nnext line');
  });
  it('every character that is not a single line break is unchanged, so highlight offsets stay exact', () => {
    const text = 'Line one of it\nline two\n\nNew para\r\nwith CRLF\n';
    const out = flowText(text);
    expect(out.length).toBe(text.length);
    for (let i = 0; i < text.length; i++) {
      if (text[i] !== '\n' && text[i] !== '\r') expect(out[i]).toBe(text[i]);
    }
    expect(text.slice(15, 23)).toBe(out.slice(15, 23));
  });
  it('a break at the very start or end is a single break too; empty and non-text input are safe', () => {
    expect(flowText('\nx\n')).toBe(' x ');
    expect(flowText('')).toBe('');
    expect(flowText(null as unknown as string)).toBe('');
  });
});

describe('scrollWithin (moves one panel scroller only, never the page: no scrollIntoView)', () => {
  let outer: HTMLElement;
  let box: HTMLElement;
  let items: HTMLElement[];
  beforeEach(() => {
    outer = document.createElement('div');
    outer.style.cssText = 'height: 150px; overflow: auto;';
    box = document.createElement('div');
    box.style.cssText = 'height: 100px; overflow: auto; margin-top: 400px;';
    items = Array.from({ length: 10 }, (_, i) => { const d = document.createElement('div'); d.style.height = '50px'; d.textContent = `item ${i}`; return d; });
    items.forEach(d => box.appendChild(d));
    outer.appendChild(box);
    const tail = document.createElement('div'); tail.style.height = '400px'; outer.appendChild(tail);
    document.body.appendChild(outer);
  });
  afterEach(() => outer.remove());
  it('brings an item below the visible part into view by scrolling the box only', () => {
    const page = window.scrollY;
    scrollWithin(box, items[6]);
    expect(box.scrollTop).toBeGreaterThan(0);
    const b = box.getBoundingClientRect(), r = items[6].getBoundingClientRect();
    expect(r.top).toBeGreaterThanOrEqual(b.top - 0.5);
    expect(r.bottom).toBeLessThanOrEqual(b.bottom + 0.5);
    expect(outer.scrollTop).toBe(0);
    expect(window.scrollY).toBe(page);
  });
  it('an item above is brought back; an item already visible does not move anything', () => {
    box.scrollTop = 300;
    scrollWithin(box, items[1]);
    expect(box.scrollTop).toBeLessThanOrEqual(50);
    const before = box.scrollTop;
    scrollWithin(box, items[1]);
    expect(box.scrollTop).toBe(before);
  });
  it('an element outside the box is ignored', () => {
    scrollWithin(box, outer);
    expect(box.scrollTop).toBe(0);
  });
});

describe('originText (the source type under its name)', () => {
  const t = (origin: string | undefined, label = 'Another submission in Rubrilo') => originText({ origin, label } as never);
  it('the known types, in the page\'s words; nothing for a removed essay, an unknown type, or when it would repeat the name', () => {
    expect(t('web', 'Internet source')).toBe('Web');
    expect(t('repository', 'Published or institutional source')).toBe('Academic or repository');
    expect(t('own_class')).toBe('Rubrilo essay');
    expect(t('other_class')).toBe('Another class');
    expect(t('same_student', 'Same student, another assignment')).toBe('');
    expect(t('same_student', 'Another submission in Rubrilo')).toBe('Same student, another assignment');
    expect(t('removed', 'A submission that was removed')).toBe('');
    expect(t(undefined)).toBe('');
    expect(t('teacher_x')).toBe('');
  });
});

describe('externalNote (the internet check line under the result; never a provider name)', () => {
  const ONLY = 'Compared with other essays in Rubrilo only';
  it('a check skipped before it was sent says why', () => {
    expect(externalNote('skipped', 'daily_spend_reached')).toBe(`${ONLY}: today's internet check limit was reached.`);
    expect(externalNote('skipped', 'monthly_credits_reached')).toBe(`${ONLY}: this month's internet check limit was reached.`);
    expect(externalNote('skipped', 'too_long_for_internet')).toBe(`${ONLY}: this essay is too long for the internet check.`);
    expect(externalNote('skipped', 'out_of_credits')).toBe(`${ONLY}: the internet check has no credits left.`);
    expect(externalNote('skipped', 'service_unavailable')).toBe(`The internet check is unavailable right now. ${ONLY}.`);
    expect(externalNote('skipped', null)).toBe(`${ONLY}.`);
    expect(externalNote('skipped', 'something_else')).toBe(`${ONLY}.`);
  });
  it('a check that failed: out of credits and unavailable have their own line, anything else the general one', () => {
    expect(externalNote('failed', 'out_of_credits')).toBe(`The internet check has no credits left. ${ONLY}.`);
    expect(externalNote('failed', 'service_unavailable')).toBe(`The internet check is unavailable right now. ${ONLY}.`);
    expect(externalNote('failed', 'no_repos_or_db_to_index')).toBe(`The internet check could not be completed. ${ONLY}.`);
    expect(externalNote('failed', null)).toBe(`The internet check could not be completed. ${ONLY}.`);
  });
  it('a completed check: partial results and a reused result are named; a full new result needs no line', () => {
    expect(externalNote('completed', 'partial_results')).toBe('The internet check returned only part of its results: some internet matches may be missing.');
    expect(externalNote('completed', 'reused_unchanged_text')).toBe('This essay has not changed since its last internet check, so those internet results are shown again.');
    expect(externalNote('completed', null)).toBe('');
    expect(externalNote('completed', 'something_else')).toBe('');
    // a reason that names an object property is still an unknown reason
    expect(externalNote('completed', 'constructor')).toBe('');
    expect(externalNote('skipped', 'toString')).toBe('Compared with other essays in Rubrilo only.');
  });
  it('the other states keep their lines', () => {
    expect(externalNote('not_configured', null)).toBe(`${ONLY}.`);
    expect(externalNote('not_permitted', null)).toBe(`${ONLY}: this essay was submitted before the similarity notice.`);
    expect(externalNote('submitted', null)).toBe('Rubrilo comparison done. The internet check is still running.');
    expect(externalNote('expired', null)).toBe(`The internet check did not finish. ${ONLY}.`);
    expect(externalNote('none', null)).toBe('');
  });
  it('no line names a provider', () => {
    const states = ['skipped', 'failed', 'completed', 'not_configured', 'expired'];
    const reasons = [null, 'daily_spend_reached', 'monthly_credits_reached', 'too_long_for_internet', 'out_of_credits', 'service_unavailable', 'partial_results',
      'reused_unchanged_text'];
    for (const state of states) for (const reason of reasons) expect(externalNote(state, reason)).not.toMatch(/copyleaks|copyscape|provider|credit card/iu);
  });
});
