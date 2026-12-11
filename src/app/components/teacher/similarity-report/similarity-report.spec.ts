import { TestBed, fakeAsync, flushMicrotasks, tick, type ComponentFixture } from '@angular/core/testing';
import { HttpTestingController } from '@angular/common/http/testing';
import { provideRouter, Router } from '@angular/router';
import { SimilarityReportPanel } from './similarity-report';
import { SimilarityText, buildSegments } from './similarity-text';
import type { SimilarityHighlight, SimilarityReport, SimilaritySource } from '../../../api/similarity-api.service';
import { OVERLAP_RULE_TEXT, SIMILARITY_COLORS, colorFor, passagePieces, underlineFor } from '../../../utils/similarity-display';
import { httpTestingProviders } from '../../../../testing/standalone-test-providers';

const API = 'http://localhost:5000/api/similarity/submissions/sub1';
const TEXT = 'alpha beta gamma delta epsilon zeta eta theta iota kappa';
const PANEL = { state: 'none', eligible: true, reason: null, wordCount: 10, checksLeftToday: 19, checksLeftForSubmission: 3, externalAvailable: true, noticeShown: true, confirmationNeeded: false };
const src = (over: Partial<SimilaritySource>): SimilaritySource => ({ sourceId: 's1', number: 1, kind: 'web', label: 'Internet source', percent: 20, words: 2,
  excluded: false, compared: true, ...over });
function report(over: Partial<SimilarityReport> = {}): SimilarityReport {
  return { ...PANEL, state: 'completed', revision: 4, checkedAt: '2026-11-27T10:00:00Z', outdated: false, text: TEXT, totalWords: 10, matchedWords: 3,
    overallPercent: 30, external: { state: 'completed', reason: null }, settings: { excludeQuotes: true, minMatchWords: 8 },
    audit: { provider: null, units: null, costUsd: null, resultCount: null },
    highlights: [{ start: 0, end: 10, sourceId: 's1' }, { start: 11, end: 16, sourceId: 's2' }],
    sources: [src({ title: 'Page <b>one</b>', url: 'https://example.test/one', viewUrl: 'https://view.example.test/c/1', spans: [{ start: 0, end: 10 }] }),
      src({ sourceId: 's2', number: 2, kind: 'internal', label: 'Another submission in Rubrilo', percent: 10, words: 1, spans: [{ start: 11, end: 16 }],
        open: { studentId: 'st1', classId: 'c1', assignmentId: 'a1', submissionId: 'x1' } }),
      src({ sourceId: 's3', number: null, kind: 'internal', label: 'Another submission in Rubrilo', percent: 0, words: 0 }),
      src({ sourceId: 's4', number: null, kind: 'web', title: 'Found page', percent: null, words: 0, compared: false, approxWords: 9 })],
    ...over } as SimilarityReport;
}

describe('SimilarityReportPanel', () => {
  let fixture: ComponentFixture<SimilarityReportPanel>;
  let http: HttpTestingController;
  const text = () => (fixture.nativeElement as HTMLElement).textContent?.replace(/\s+/g, ' ') ?? '';
  const q = <T extends Element = HTMLElement>(sel: string) => (fixture.nativeElement as HTMLElement).querySelector(sel) as T | null;
  const qa = (sel: string) => Array.from((fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>(sel));
  const button = (label: string) => qa('button').find(b => b.textContent?.trim().startsWith(label)) as HTMLButtonElement | undefined;
  const live = () => q('[aria-live="polite"]')?.textContent?.trim() ?? '';
  const tool = (id: string) => q<HTMLButtonElement>(`#sim-tool-${id}`)!;
  const tipText = (id: string) => q(`#sim-tipdesc-${id}`)?.textContent?.trim() ?? '';
  const press = (target: EventTarget, pointerType = 'mouse') => { target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType })); fixture.detectChanges(); };
  const escape = (target: EventTarget) => { target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); fixture.detectChanges(); };
  const attach = (width?: number) => { const host = fixture.nativeElement as HTMLElement; if (width) host.style.cssText = `display: block; width: ${width}px;`; document.body.appendChild(host); };

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [SimilarityReportPanel], providers: [...httpTestingProviders, provideRouter([])] });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(SimilarityReportPanel);
  });
  afterEach(() => { fixture.destroy(); http.verify(); });

  function load(data: unknown, status = 200) {
    fixture.componentInstance.submissionId = 'sub1';
    fixture.detectChanges();
    const req = http.expectOne(API);
    if (status === 200) req.flush({ success: true, data }); else req.flush({ success: false, code: 'NOT_FOUND' }, { status, statusText: 'x' });
    flushMicrotasks();
    fixture.detectChanges();
  }

  it('its hidden live region is positioned inside the panel, never against the page (it would stretch the document: a second scrollbar)', fakeAsync(() => {
    document.body.appendChild(fixture.nativeElement);
    load(report());
    const live = q('[aria-live="polite"]')!;
    expect(getComputedStyle(live).position).toBe('absolute');
    expect(live.offsetParent).not.toBeNull();
    expect((fixture.nativeElement as HTMLElement).contains(live.offsetParent)).toBeTrue();
    (fixture.nativeElement as HTMLElement).remove();
  }));

  it('passages are shown as flowing text (a line break inside a paragraph is a space)', fakeAsync(() => {
    load(report({ text: 'alpha beta\ngamma delta epsilon zeta eta theta iota kappa', highlights: [], sources: [src({ spans: [{ start: 0, end: 16 }] })] }));
    expect(fixture.componentInstance.passages(fixture.componentInstance.report!.sources[0])).toEqual(['alpha beta gamma']);
  }));

  it('shows nothing at all when the server answers 404 (feature off, or not the owner)', fakeAsync(() => {
    load(null, 404);
    expect(q('section')).toBeNull();
  }));

  it('before a check: what will be compared, the checks left, and a check that polls until the report is ready', fakeAsync(() => {
    load(PANEL);
    expect(text()).toContain('sent to an external similarity-checking service');
    expect(text()).toContain('19 checks left today · 3 left for this essay');
    button('Check similarity')!.click();
    const post = http.expectOne(`${API}/checks`);
    expect(post.request.method).toBe('POST');
    expect(post.request.headers.get('Idempotency-Key')).toMatch(/^sim_[a-f0-9]{32}$/);
    post.flush({ success: true, data: { ...PANEL, state: 'queued', checksLeftToday: 18 } });
    flushMicrotasks(); fixture.detectChanges();
    expect(text()).toContain('Checking similarity…');
    expect(button('Check similarity')).toBeUndefined();
    tick(4000);
    http.expectOne(API).flush({ success: true, data: report() });
    flushMicrotasks(); fixture.detectChanges();
    expect(text()).toContain('30% of the essay matches other text');
    expect(live()).toBe('Similarity check finished: 30% of the essay matches other text.');
    tick(10000);   // no more polling once complete
  }));

  describe('the permission confirmation (an essay without the notice, with an internet provider configured)', () => {
    const NEEDS = { ...PANEL, externalAvailable: false, noticeShown: false, confirmationNeeded: true };
    const box = () => q<HTMLInputElement>('input[name="similarity-permission"]');

    it('is shown only when needed', fakeAsync(() => {
      load({ ...PANEL, confirmationNeeded: false });
      expect(box()).toBeNull();
      fixture.componentInstance.submissionId = 'other';
      fixture.detectChanges();
      http.expectOne('http://localhost:5000/api/similarity/submissions/other').flush({ success: true, data: NEEDS });
      flushMicrotasks(); fixture.detectChanges();
      expect(box()).not.toBeNull();
      const label = box()!.closest('label')!.textContent!.replace(/\s+/g, ' ').trim();
      expect(label).toBe('I confirm I have permission to send this essay to an external similarity-checking service');
      expect(text()).toContain('Without your confirmation, this essay is compared with other essays in Rubrilo only.');
    }));

    it('not ticked: Check sends no confirmation (Rubrilo only)', fakeAsync(() => {
      load(NEEDS);
      button('Check similarity')!.click();
      const post = http.expectOne(`${API}/checks`);
      expect(post.request.body).toEqual({});
      post.flush({ success: true, data: { ...NEEDS, state: 'queued' } });
      flushMicrotasks(); fixture.destroy(); tick(4000);
    }));

    it('ticked, then Check: sends confirmPermission true; the tick is cleared afterwards', fakeAsync(() => {
      load(NEEDS);
      box()!.click(); fixture.detectChanges();
      expect(text()).not.toContain('Without your confirmation');
      button('Check similarity')!.click();
      const post = http.expectOne(`${API}/checks`);
      expect(post.request.body).toEqual({ confirmPermission: true });
      post.flush({ success: true, data: report({ ...NEEDS, state: 'completed' } as Partial<SimilarityReport>) });
      flushMicrotasks(); fixture.detectChanges();
      expect(fixture.componentInstance.permissionConfirmed).toBeFalse();
      expect(box()!.checked).toBeFalse();
    }));

    it('is not shown while a check runs', fakeAsync(() => {
      load({ ...NEEDS, state: 'queued', revision: 1 });
      expect(box()).toBeNull();
      fixture.destroy(); tick(4000);
    }));
  });

  it('an essay before the notice, and an essay that cannot be checked, say why', fakeAsync(() => {
    load({ ...PANEL, externalAvailable: false, noticeShown: false });
    expect(text()).toContain('compared within Rubrilo only');
    fixture.componentInstance.submissionId = 'other';
    fixture.detectChanges();
    http.expectOne('http://localhost:5000/api/similarity/submissions/other').flush({ success: true, data: { ...PANEL, eligible: false, reason: 'transcript_not_confirmed' } });
    flushMicrotasks(); fixture.detectChanges();
    expect(text()).toContain('needs a confirmed transcript');
    expect(button('Check similarity')).toBeUndefined();
  }));

  it('the overview: numbered sources (number and colour), the not counted ones out of the list; text by interpolation', fakeAsync(() => {
    load(report());
    const rows = qa('ol.sources li');
    expect(rows.length).toBe(2);
    expect(rows[0].textContent).toContain('1');
    expect(rows[0].textContent).toContain('Internet source');
    expect(rows[0].textContent).toContain('20%');
    expect(rows[0].querySelector('.source__number')!.getAttribute('style')).toContain('background');
    expect(text()).toContain('Page <b>one</b>');
    expect(q('ol.sources b b')).toBeNull();
  }));

  it('Previous / Next count passages, not their sentence pieces', fakeAsync(() => {
    load(report({ text: 'One two. Three four. Five six seven eight nine ten', highlights: [{ start: 0, end: 19, sourceId: 's1' }, { start: 21, end: 28, sourceId: 's2' }] }));
    expect(qa('mark.similarity-mark').length).toBe(3);
    expect(q('.match-nav__count')!.textContent!.trim()).toMatch(/\b2 matches\b/);
  }));

  it('states the overlap rule above the essay (and the essay region points to it); not while highlights are off', fakeAsync(() => {
    load(report());
    expect(q('#sim-overlap-rule')!.textContent!.trim()).toBe(OVERLAP_RULE_TEXT);
    expect(q('[data-sim-scroller="text"]')!.getAttribute('aria-describedby')).toBe('sim-overlap-rule');
    tool('highlights').click(); fixture.detectChanges();
    expect(q('#sim-overlap-rule')).toBeNull();
    expect(q('[data-sim-scroller="text"]')!.getAttribute('aria-describedby')).toBeNull();
  }));

  it('hover links both ways: a source row marks its passages (owner or shared), a passage marks the rows of all its sources', fakeAsync(() => {
    load(report({ highlights: [{ start: 0, end: 10, sourceId: 's1', alsoIn: ['s2'] }, { start: 11, end: 16, sourceId: 's2' }] }));
    const marks = () => qa('mark.similarity-mark');
    const row = (id: string) => q(`ol.sources li[data-source="${id}"] .source`)!;
    row('s2').dispatchEvent(new MouseEvent('mouseenter'));
    fixture.detectChanges();
    expect(marks().map(m => m.classList.contains('similarity-mark--hover'))).toEqual([true, true]);   // s2 owns the 2nd, shares the 1st
    row('s2').dispatchEvent(new MouseEvent('mouseleave'));
    row('s1').dispatchEvent(new FocusEvent('focus'));
    fixture.detectChanges();
    expect(marks().map(m => m.classList.contains('similarity-mark--hover'))).toEqual([true, false]);
    row('s1').dispatchEvent(new FocusEvent('blur'));
    fixture.detectChanges();
    expect(q('mark.similarity-mark--hover')).toBeNull();
    marks()[0].dispatchEvent(new MouseEvent('mouseenter'));
    fixture.detectChanges();
    expect(qa('ol.sources .source--linked').map(b => b.closest('li')!.getAttribute('data-source'))).toEqual(['s1', 's2']);
    marks()[0].dispatchEvent(new MouseEvent('mouseleave'));
    fixture.detectChanges();
    expect(q('.source--linked')).toBeNull();
    marks()[1].dispatchEvent(new FocusEvent('focus'));
    fixture.detectChanges();
    expect(qa('ol.sources .source--linked').map(b => b.closest('li')!.getAttribute('data-source'))).toEqual(['s2']);
  }));

  it('selecting a source shows its matched text, its links as given, and lets the teacher exclude it; the change is announced', fakeAsync(() => {
    load(report());
    qa('ol.sources button')[0].click();
    fixture.detectChanges();
    expect(q('.detail')!.textContent).toContain('alpha beta');
    const links = qa('.detail a').map(a => a.getAttribute('href'));
    expect(links).toEqual(['https://example.test/one', 'https://view.example.test/c/1']);
    expect(qa('.detail a').every(a => a.getAttribute('rel') === 'noopener noreferrer')).toBeTrue();
    button('Exclude this source')!.click();
    const patch = http.expectOne(`${API}/sources/s1`);
    expect(patch.request.method).toBe('PATCH');
    expect(patch.request.body).toEqual({ excluded: true, revision: 4, requestId: jasmine.stringMatching(/^sim_/) });
    patch.flush({ success: true, data: report({ revision: 5, overallPercent: 10, matchedWords: 1, sources: report().sources.map(s => s.sourceId === 's1'
      ? { ...s, excluded: true, number: null, percent: null } : s.sourceId === 's2' ? { ...s, number: 1 } : s) }) });
    flushMicrotasks(); fixture.detectChanges();
    expect(live()).toBe('Excluded 1 source. Similarity is now 10%. You can undo this.');
    expect(text()).toContain('10% of the essay matches other text');
    expect(q('.undo')!.textContent).toContain('Excluded 1 source.');
  }));

  it('an own-class source opens the submission; another teacher\'s shows its percentage only', fakeAsync(() => {
    load(report());
    const router = TestBed.inject(Router);
    const navigate = spyOn(router, 'navigate').and.resolveTo(true);
    qa('ol.sources button')[1].click();
    fixture.detectChanges();
    button('Open submission')!.click();
    expect(navigate).toHaveBeenCalledWith(['/teacher/my-classes/detail/student-submissions', 'st1'], { queryParams: { classId: 'c1', assignmentId: 'a1', submissionId: 'x1' } });
    fixture.componentInstance.select('s3');
    fixture.detectChanges();
    expect(q('.detail')!.textContent).toContain('outside your classes');
    expect(button('Open submission')).toBeUndefined();
  }));

  it('All sources: a found source whose matched text was excluded says why instead of "Found but not compared"', fakeAsync(() => {
    const quoted = src({ sourceId: 's4', number: null, kind: 'web', title: 'Found page', percent: null, words: 0, compared: false, approxWords: 9,
      notComparedReason: 'excluded_quotes' });
    const material = src({ sourceId: 's5', number: null, kind: 'web', title: 'Other page', percent: null, words: 0, compared: false,
      notComparedReason: 'excluded_assignment_material' });
    load(report({ sources: [...report().sources.slice(0, 3), quoted, material] }));
    button('All sources')!.click();
    fixture.detectChanges();
    expect(text()).toContain('Matched text excluded: inside quotation marks');
    expect(text()).toContain('Matched text excluded: from the assignment material');
    expect(text()).not.toContain('Found but not compared');
  }));

  it('All sources: tick and exclude several (each with the revision the last returned), the excluded list, restore one and restore all', fakeAsync(() => {
    load(report());
    button('All sources')!.click();
    fixture.detectChanges();
    expect(text()).toContain('Found but not compared (about 9 words)');
    const boxes = qa('.all__row input[type=checkbox]') as HTMLInputElement[];
    boxes[0].click(); boxes[1].click();
    fixture.detectChanges();
    expect(tool('exclude').getAttribute('aria-label')).toBe('Exclude selected (2)');
    tool('exclude').click();
    const first = http.expectOne(`${API}/sources/s1`);
    expect(first.request.body.revision).toBe(4);
    first.flush({ success: true, data: report({ revision: 5 }) });
    flushMicrotasks();
    const second = http.expectOne(`${API}/sources/s2`);
    expect(second.request.body.revision).toBe(5);
    const both = report({ revision: 6, overallPercent: 0, matchedWords: 0, sources: report().sources.map(s => ['s1', 's2'].includes(s.sourceId) ? { ...s, excluded: true, number: null, percent: null } : s) });
    second.flush({ success: true, data: both });
    flushMicrotasks(); fixture.detectChanges();
    expect(live()).toBe('Excluded 2 sources. Similarity is now 0%. You can undo this.');
    expect(text()).toContain('Excluded (2)');
    tool('restore').click();
    const all = http.expectOne(`${API}/sources/restore-all`);
    expect(all.request.body).toEqual({ revision: 6, requestId: jasmine.stringMatching(/^sim_/) });
    all.flush({ success: true, data: report({ revision: 7 }) });
    flushMicrotasks(); fixture.detectChanges();
    expect(live()).toBe('Restored 2 sources. Similarity is now 30%. You can undo this.');
  }));

  it('a revision conflict reloads the report from the answer and says so', fakeAsync(() => {
    load(report());
    qa('ol.sources button')[0].click(); fixture.detectChanges();
    button('Exclude this source')!.click();
    http.expectOne(`${API}/sources/s1`).flush({ success: false, code: 'SIMILARITY_REVISION_CONFLICT', data: report({ revision: 9, overallPercent: 20 }) },
      { status: 409, statusText: 'Conflict' });
    flushMicrotasks(); fixture.detectChanges();
    expect(fixture.componentInstance.report!.revision).toBe(9);
    expect(live()).toBe('This report changed and has been reloaded.');
    expect(q('[role="alert"]')).toBeNull();
  }));

  it('outdated, the external notes, the daily cap, and trying the internet check again', fakeAsync(() => {
    load(report({ outdated: true, external: { state: 'failed', reason: 'service_unavailable' }, checksLeftToday: 0 }));
    expect(text()).toContain('The essay changed after this check');
    expect(text()).toContain('The internet check is unavailable right now');
    expect(tool('check').getAttribute('aria-disabled')).toBe('true');
    expect(tipText('check')).toContain('No checks left today');
    button('Try the internet check again')!.click();
    const retry = http.expectOne(`${API}/checks/retry`);
    expect(retry.request.headers.get('Idempotency-Key')).toMatch(/^sim_/);
    retry.flush({ success: true, data: { ...report(), state: 'queued' } });
    flushMicrotasks(); fixture.detectChanges();
    expect(text()).toContain('Checking similarity…');
    fixture.destroy();
    tick(4000);
  }));

  it('a report that is still queued or running shows only the progress, never a (still empty) result', fakeAsync(() => {
    load(report({ state: 'running', sources: [], highlights: [], overallPercent: 0, matchedWords: 0 }));
    expect(text()).toContain('Checking similarity…');
    expect(text()).not.toContain('of the essay matches other text');
    expect(q('.layout')).toBeNull();
    fixture.destroy();
    tick(4000);
  }));

  it('submitted: the Rubrilo result is shown while the internet check runs', fakeAsync(() => {
    load(report({ state: 'submitted', external: { state: 'submitted', reason: null } }));
    expect(text()).toContain('Waiting for the internet check');
    expect(text()).toContain('30% of the essay matches other text');
    fixture.destroy();
    tick(4000);
  }));

  it('a cap answer is shown as its fixed message', fakeAsync(() => {
    load(PANEL);
    button('Check similarity')!.click();
    http.expectOne(`${API}/checks`).flush({ success: false, code: 'SIMILARITY_DAILY_CAP' }, { status: 429, statusText: 'Too Many' });
    flushMicrotasks(); fixture.detectChanges();
    expect(q('[role="alert"]')!.textContent).toContain('used all of today');
  }));

  it('Show highlights can be turned off', fakeAsync(() => {
    load(report());
    expect(qa('mark').length).toBe(2);
    expect(tool('highlights').getAttribute('aria-pressed')).toBe('true');
    tool('highlights').click(); fixture.detectChanges();
    expect(qa('mark').length).toBe(0);
    expect(tool('highlights').getAttribute('aria-pressed')).toBe('false');
  }));

  describe('layout: two panel scrollers with a fixed height', () => {
    const many = (n = 20) => report({ highlights: [{ start: 0, end: 10, sourceId: 's1' }],
      sources: Array.from({ length: n }, (_, i) => src({ sourceId: `s${i + 1}`, number: i + 1, kind: 'internal', label: 'Another submission in Rubrilo',
        percent: 30 - i, words: 3, spans: [{ start: 0, end: 10 }] })) });
    const scrollers = () => qa('[data-sim-scroller]');
    afterEach(() => (fixture.nativeElement as HTMLElement).remove());

    it('the essay text and the source list are the two scrollers: focusable, with an accessible name', fakeAsync(() => {
      load(report());
      expect(scrollers().map(x => [x.getAttribute('data-sim-scroller'), x.getAttribute('tabindex'), x.getAttribute('role'), x.getAttribute('aria-label')]))
        .toEqual([['text', '0', 'region', 'Essay text'], ['sources', '0', 'region', 'Source list']]);
      expect(q('[data-sim-scroller="text"] app-similarity-text')).not.toBeNull();
      expect(q('[data-sim-scroller="sources"] ol.sources')).not.toBeNull();
      expect(q('[data-sim-scroller] .overall')).toBeNull();   // the overall percentage and the tabs stay fixed above the list
      expect(q('[data-sim-scroller] [role="tablist"]')).toBeNull();
    }));
    it('the page does not grow with the number of sources: the list scrolls inside its own height', fakeAsync(() => {
      document.body.appendChild(fixture.nativeElement);
      load(many(2));
      const small = q('.layout')!.getBoundingClientRect().height;
      fixture.destroy();
      fixture = TestBed.createComponent(SimilarityReportPanel);
      document.body.appendChild(fixture.nativeElement);
      load(many(20));
      button('Show all (20)')!.click(); fixture.detectChanges();
      const list = q('[data-sim-scroller="sources"]')!;
      expect(q('.layout')!.getBoundingClientRect().height).toBeCloseTo(small, 0);
      expect(list.scrollHeight).toBeGreaterThan(list.clientHeight);
      expect(['auto', 'scroll']).toContain(getComputedStyle(list).overflowY);
      // two columns (wider than 900 px): the whole layout is at most 80% of the window (at least 420 px); one column: each scroller is fixed
      if (getComputedStyle(q('.layout')!).gridTemplateColumns.split(' ').length === 3) expect(q('.layout')!.getBoundingClientRect().height).toBeLessThanOrEqual(Math.max(420, window.innerHeight * 0.8) + 1);
      else expect(list.getBoundingClientRect().height).toBeLessThanOrEqual(461);
    }));
    it("the mouse wheel is passed on to the page at a panel's end: neither scroller sets overscroll-behavior (contain would trap it)", fakeAsync(() => {
      document.body.appendChild(fixture.nativeElement);
      load(report());
      for (const x of scrollers()) {
        expect(getComputedStyle(x).overscrollBehaviorY).toBe('auto');
        expect(['auto', 'scroll']).toContain(getComputedStyle(x).overflowY);   // still its own scroller (keyboard scrolling keeps working)
      }
    }));
    it('All sources: the selection status line sits below the list, outside the scroller (always visible)', fakeAsync(() => {
      load(many(20));
      button('All sources')!.click(); fixture.detectChanges();
      const status = q('.overview__actions [role="status"]')!;
      expect(status.textContent!.trim()).toBe('No sources selected');
      expect(status.closest('[data-sim-scroller]')).toBeNull();
      expect(status.closest('.layout__overview')).not.toBeNull();
      button('Match overview')!.click(); fixture.detectChanges();
      expect(q('.overview__actions')).toBeNull();
    }));
    it('a source opens its details inline under its row, with a chevron and aria-expanded; clicking again closes them', fakeAsync(() => {
      load(report());
      const row = qa('ol.sources li')[1];
      const btn = row.querySelector('button.source')!;
      expect(btn.getAttribute('aria-expanded')).toBe('false');
      expect(btn.querySelector('.source__chevron')!.getAttribute('aria-hidden')).toBe('true');
      (btn as HTMLElement).click(); fixture.detectChanges();
      expect(btn.getAttribute('aria-expanded')).toBe('true');
      const detail = row.querySelector('.detail')!;
      expect(detail).not.toBeNull();
      expect(btn.getAttribute('aria-controls')).toBe(detail.id);
      expect(qa('.detail').length).toBe(1);
      (btn as HTMLElement).click(); fixture.detectChanges();
      expect(btn.getAttribute('aria-expanded')).toBe('false');
      expect(q('.detail')).toBeNull();
    }));
    it('All sources: the selected source\'s details sit under its row too', fakeAsync(() => {
      load(report());
      button('All sources')!.click(); fixture.detectChanges();
      fixture.componentInstance.select('s2'); fixture.detectChanges();
      const row = qa('.all__row').find(r => r.textContent!.includes('10%'))!;
      expect(row.querySelector('.detail')).not.toBeNull();
    }));
    it('the word count sits under the essay text ("10 words", "1 word")', fakeAsync(() => {
      load(report());
      const footer = q('.text-footer')!;
      expect(footer.textContent!.trim()).toBe('10 words');
      expect(footer.closest('[data-sim-scroller]')).toBeNull();
      fixture.destroy();
      fixture = TestBed.createComponent(SimilarityReportPanel);
      load(report({ totalWords: 1 }));
      expect(q('.text-footer')!.textContent!.trim()).toBe('1 word');
    }));
    it('keyboard focus on a source or a highlight keeps it in view inside its scroller; nothing ever calls scrollIntoView', fakeAsync(() => {
      const into = spyOn(Element.prototype, 'scrollIntoView');
      document.body.appendChild(fixture.nativeElement);
      load(many(20));
      button('Show all (20)')!.click(); fixture.detectChanges();
      const list = q('[data-sim-scroller="sources"]')!;
      list.scrollTop = 0;
      const last = qa('ol.sources button.source')[19];
      last.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      const l = list.getBoundingClientRect(), r = last.getBoundingClientRect();
      expect(list.scrollTop).toBeGreaterThan(0);
      expect(r.bottom).toBeLessThanOrEqual(l.bottom + 0.5);
      last.click(); fixture.detectChanges();
      qa('mark')[0].click(); fixture.detectChanges();
      expect(into).not.toHaveBeenCalled();
    }));

    // The essay scroller's focus ring (3px, drawn inside it: outline-offset -3px) and the outlines of passages must never cover a letter:
    // every line keeps at least 4px between its first / last character and the scroller's visible edges, and the scroller never scrolls
    // sideways. (With no inset the ring hid the stem of the first letter of every line on phones: "mpact", "echnology".)
    const ESSAY = 'Social media has changed the way young people talk. Many students spend hours every day on their phones, and the impact of '
      + 'technology on their sleep is noticeable. Some people think that social media helps students learn, because they can share notes.\n\n'
      + 'In my opinion, technology is neither good nor bad. In conclusion, social media and technology are part of modern life.';
    const withSources = (count: number) => report({ text: ESSAY, totalWords: 70, highlights: count ? [{ start: 52, end: 190, sourceId: 's1',
      alsoIn: Array.from({ length: count - 1 }, (_, i) => `s${i + 2}`) }] : [],
      sources: Array.from({ length: count }, (_, i) => src({ sourceId: `s${i + 1}`, number: i + 1, percent: 20 - i, spans: [{ start: 52, end: 190 }] })) });
    /** Left / right edge of the first and last character of every line of the essay text (glyph boxes; whitespace and badges skipped). */
    const lineEdges = (root: Element) => {
      const lines: { y: number; left: number; right: number; first: string; last: string }[] = [];
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (n.parentElement?.closest('.similarity-mark__numbers, .sr-only')) continue;   // badges: measured by the SimilarityText tests
        const t = n.textContent || '';
        for (let i = 0; i < t.length; i++) {
          if (/\s/.test(t[i])) continue;
          range.setStart(n, i); range.setEnd(n, i + 1);
          const r = range.getBoundingClientRect();
          if (!r.width) continue;
          const y = (r.top + r.bottom) / 2;
          let line = lines.find(l => Math.abs(l.y - y) < 6);
          if (!line) { line = { y, left: r.left, right: r.right, first: t[i], last: t[i] }; lines.push(line); }
          if (r.left < line.left) { line.left = r.left; line.first = t[i]; }
          if (r.right > line.right) { line.right = r.right; line.last = t[i]; }
        }
      }
      return lines;
    };
    for (const width of [320, 360, 390]) {
      for (const count of [0, 3, 12]) {
        it(`a ${width}px panel, ${count} source(s): every line of the essay keeps 4px inside the text scroller on both sides, no sideways scroll`, fakeAsync(() => {
          attach(width);
          load(withSources(count));
          const box = q('[data-sim-scroller="text"]')!;
          box.style.height = '3000px';   // every line visible, so every line is measured
          expect(qa('[data-sim-scroller="text"] mark[tabindex="0"] .similarity-badge').length).toBe(count);   // the passage's first piece
          const b = box.getBoundingClientRect();
          const visLeft = b.left + box.clientLeft, visRight = visLeft + box.clientWidth;
          const lines = lineEdges(q('[data-sim-scroller="text"] .similarity-text')!);
          expect(lines.length).toBeGreaterThan(5);
          expect(lines.filter(l => l.left < visLeft + 4).map(l => `${l.first} at ${(l.left - visLeft).toFixed(1)}px`)).withContext('left edge').toEqual([]);
          expect(lines.filter(l => l.right > visRight - 4).map(l => `${l.last} at ${(visRight - l.right).toFixed(1)}px`)).withContext('right edge').toEqual([]);
          expect(box.scrollWidth).withContext('sideways overflow').toBeLessThanOrEqual(box.clientWidth);
          box.scrollLeft = 50;
          expect(box.scrollLeft).withContext('sideways scroll').toBe(0);
        }));
      }
    }

    // Top and bottom: at the start and at the end of the essay, the first / last line (its letters, highlight box with its underline and
    // badges) keeps 4px clear of the scroller's edge, so the focus ring (3px inside) covers none of it.
    for (const width of [320, 390]) {
      it(`a ${width}px panel: the first line at the top and the last line at the end of the essay stay 4px clear of the text scroller's edges`, fakeAsync(() => {
        attach(width);
        load(report({ text: ESSAY, totalWords: 70, highlights: [{ start: 0, end: ESSAY.length, sourceId: 's1' }],
          sources: [src({ sourceId: 's1', number: 1, spans: [{ start: 0, end: ESSAY.length }] })] }));
        const box = q('[data-sim-scroller="text"]')!;
        box.style.height = '200px';
        expect(box.scrollHeight).toBeGreaterThan(box.clientHeight);   // it scrolls
        const boxes = () => {
          const out: DOMRect[] = qa('[data-sim-scroller="text"] mark, [data-sim-scroller="text"] .similarity-badge').flatMap(e => Array.from(e.getClientRects()));
          const range = document.createRange();
          const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
          for (let n = walker.nextNode(); n; n = walker.nextNode()) { range.selectNodeContents(n); out.push(...Array.from(range.getClientRects())); }
          return out.filter(r => r.width && r.height);
        };
        const vis = () => { const b = box.getBoundingClientRect(); return { top: b.top + box.clientTop, bottom: b.top + box.clientTop + box.clientHeight }; };
        box.scrollTop = 0;
        let v = vis();
        const top = Math.min(...boxes().filter(r => r.bottom > v.top && r.top < v.bottom).map(r => r.top)) - v.top;
        box.scrollTop = box.scrollHeight;
        v = vis();
        const bottom = v.bottom - Math.max(...boxes().filter(r => r.bottom > v.top && r.top < v.bottom).map(r => r.bottom));
        expect(top).withContext('first line from the top edge').toBeGreaterThanOrEqual(4);
        expect(bottom).withContext('last line from the bottom edge').toBeGreaterThanOrEqual(4);
      }));
    }

    // The source list has the same focus ring (3px inside): no letter of either tab may sit under it (the "no matching text" message, and the
    // percentage at the end of each row of All sources, were 2px from the edge).
    for (const width of [320, 360, 390]) {
      for (const [name, data] of [['no sources', () => report({ highlights: [], sources: [] })], ['sources', () => report()]] as const) {
        it(`a ${width}px panel, ${name}: every line of the source list (overview and All sources) keeps 4px inside its scroller on both sides`, fakeAsync(() => {
          attach(width);
          load(data());
          const box = q('[data-sim-scroller="sources"]')!;
          box.style.height = '3000px';
          const check = (tab: string) => {
            const b = box.getBoundingClientRect();
            const visLeft = b.left + box.clientLeft, visRight = visLeft + box.clientWidth;
            const lines = lineEdges(box);
            if (name === 'sources' || tab === 'overview') expect(lines.length).withContext(tab).toBeGreaterThan(0);
            expect(lines.filter(l => l.left < visLeft + 4).map(l => `${l.first} at ${(l.left - visLeft).toFixed(1)}px`)).withContext(`${tab}: left edge`).toEqual([]);
            expect(lines.filter(l => l.right > visRight - 4).map(l => `${l.last} at ${(visRight - l.right).toFixed(1)}px`)).withContext(`${tab}: right edge`).toEqual([]);
            expect(box.scrollWidth).withContext(`${tab}: sideways overflow`).toBeLessThanOrEqual(box.clientWidth);
          };
          check('overview');
          button('All sources')!.click(); fixture.detectChanges();
          check('All sources');
        }));
      }
    }
  });

  describe('source type, the link between the list and the essay, Previous / Next, sort', () => {
    const rowText = (i: number) => qa('ol.sources li')[i].querySelector('.source__text')!.textContent!.replace(/\s+/g, ' ').trim();
    const counter = () => q('.match-nav__count')!.textContent!.trim();
    const nav = (label: string) => qa('.match-nav button').find(b => b.textContent!.includes(label)) as HTMLButtonElement;
    const current = () => qa('mark.similarity-mark--current').map(m => m.getAttribute('data-match'));
    const many = () => report({ highlights: Array.from({ length: 20 }, (_, i) => ({ start: i, end: i + 1, sourceId: `s${i + 1}` })),
      text: 'abcdefghijklmnopqrstuvwxyz', totalWords: 1,
      sources: Array.from({ length: 20 }, (_, i) => src({ sourceId: `s${i + 1}`, number: i + 1, percent: 40 - i, words: 1, spans: [{ start: i, end: i + 1 }] })) });
    afterEach(() => (fixture.nativeElement as HTMLElement).remove());

    it('each source shows its type under its name; same student is not said twice; a removed essay has none; never a teacher', fakeAsync(() => {
      load(report({ sources: [
        src({ sourceId: 's1', number: 1, origin: 'web' }),
        src({ sourceId: 's2', number: 2, kind: 'repository', origin: 'repository', label: 'Published or institutional source' }),
        src({ sourceId: 's3', number: 3, kind: 'internal', origin: 'own_class', label: 'Another submission in Rubrilo' }),
        src({ sourceId: 's4', number: 4, kind: 'internal', origin: 'other_class', label: 'Another submission in Rubrilo' }),
        src({ sourceId: 's5', number: 5, kind: 'internal', origin: 'same_student', label: 'Same student, another assignment' }),
        src({ sourceId: 's6', number: 6, kind: 'internal', origin: 'removed', label: 'A submission that was removed' })] }));
      button('Show all (6)')!.click(); fixture.detectChanges();
      expect([0, 1, 2, 3, 4, 5].map(rowText)).toEqual(['Internet source Web', 'Published or institutional source Academic or repository',
        'Another submission in Rubrilo Rubrilo essay', 'Another submission in Rubrilo Another class', 'Same student, another assignment',
        'A submission that was removed']);
      expect(qa('ol.sources .source__type').length).toBe(4);
      button('All sources')!.click(); fixture.detectChanges();
      expect(qa('.all .source__type').map(x => x.textContent!.trim())).toEqual(['Web', 'Academic or repository', 'Rubrilo essay', 'Another class']);
    }));

    it('clicking a source scrolls the essay to its first highlight and pulses it; a source with no highlight of its own goes to the one with its words', fakeAsync(() => {
      const into = spyOn(Element.prototype, 'scrollIntoView');
      document.body.appendChild(fixture.nativeElement);
      load(report({ sources: [...report().sources, src({ sourceId: 's5', number: 3, percent: 20, words: 2, sameAs: 1, spans: [{ start: 0, end: 10 }] })] }));
      qa('ol.sources button.source')[1].click(); fixture.detectChanges();
      expect(current()).toEqual(['1']);
      expect(q('mark[data-match="1"]')!.classList).toContain('similarity-mark--pulse');
      qa('ol.sources button.source')[2].click(); fixture.detectChanges();
      expect(current()).toEqual(['0']);
      expect(counter()).toBe('1 of 2');
      tick(2000);
      expect(q('mark.similarity-mark--pulse')).toBeNull();
      expect(into).not.toHaveBeenCalled();
    }));

    it('clicking a highlight selects its source, shows it (past the top 5 too) and scrolls the list to it', fakeAsync(() => {
      document.body.appendChild(fixture.nativeElement);
      load(many());
      expect(qa('ol.sources li').length).toBe(5);
      (q('mark[data-match="19"]') as HTMLElement).click(); fixture.detectChanges();
      expect(qa('ol.sources li').length).toBe(20);
      const row = q('li[data-source="s20"]')!;
      expect(row.querySelector('button.source')!.getAttribute('aria-expanded')).toBe('true');
      const list = q('[data-sim-scroller="sources"]')!.getBoundingClientRect();
      const r = row.getBoundingClientRect();
      expect(r.top).toBeGreaterThanOrEqual(list.top - 0.5);
      expect(r.top).toBeLessThan(list.bottom);
      expect(counter()).toBe('20 of 20');
      expect(live()).toBe('Source 20 selected: Internet source, 21%.');
    }));

    it('Previous / Next step through the highlights in essay order with a counter, announced; they stay focusable at the ends', fakeAsync(() => {
      load(report());
      expect(counter()).toBe('2 matches');
      expect(nav('Previous').getAttribute('aria-disabled')).toBe('true');
      nav('Next').click(); fixture.detectChanges();
      expect(counter()).toBe('1 of 2');
      expect(current()).toEqual(['0']);
      expect(live()).toBe('Match 1 of 2: source 1, Internet source.');
      expect(fixture.componentInstance.selectedSourceId).toBe('s1');
      nav('Next').click(); fixture.detectChanges();
      expect(counter()).toBe('2 of 2');
      expect(live()).toBe('Match 2 of 2: source 2, Another submission in Rubrilo.');
      expect(nav('Next').getAttribute('aria-disabled')).toBe('true');
      expect(nav('Next').disabled).toBeFalse();
      nav('Next').click(); fixture.detectChanges();
      expect(counter()).toBe('2 of 2');
      nav('Previous').click(); fixture.detectChanges();
      expect(counter()).toBe('1 of 2');
      expect(q('.match-nav')!.getAttribute('role')).toBe('group');
      expect(q('.match-nav')!.getAttribute('aria-label')).toBe('Matches in the essay');
      tick(2000);
    }));

    it('with the highlights hidden, Previous and Next do nothing', fakeAsync(() => {
      load(report());
      tool('highlights').click(); fixture.detectChanges();
      expect(nav('Next').getAttribute('aria-disabled')).toBe('true');
      nav('Next').click(); fixture.detectChanges();
      expect(counter()).toBe('2 matches');
    }));

    it('sort: by percentage (default) or by order in the essay, in both tabs, announced; "Show first 5" in essay order', fakeAsync(() => {
      const r = report({ highlights: [{ start: 0, end: 10, sourceId: 's2' }, { start: 11, end: 16, sourceId: 's1' }] });
      load(r);
      expect(q('#sim-sort')).toBeNull();
      tool('sort').click(); fixture.detectChanges();
      expect(tool('sort').getAttribute('aria-expanded')).toBe('true');
      const sort = q<HTMLSelectElement>('#sim-sort')!;
      expect(sort.value).toBe('percent');
      expect(q('label[for="sim-sort"]')!.textContent!.trim()).toBe('Sort sources by');
      expect(qa('ol.sources .source__number').map(x => x.textContent!.trim())).toEqual(['1', '2']);
      sort.value = 'essay'; sort.dispatchEvent(new Event('change')); fixture.detectChanges();
      expect(qa('ol.sources .source__number').map(x => x.textContent!.trim())).toEqual(['2', '1']);
      expect(live()).toBe('Sources sorted by order in the essay.');
      button('All sources')!.click(); fixture.detectChanges();
      expect(qa('.all__row .source__number').map(x => x.textContent!.trim())).toEqual(['2', '1', '–', '–']);
      tool('sort').click(); fixture.detectChanges();
      const sortAgain = q<HTMLSelectElement>('#sim-sort')!;
      expect(sortAgain.value).toBe('essay');
      sortAgain.value = 'percent'; sortAgain.dispatchEvent(new Event('change')); fixture.detectChanges();
      expect(live()).toBe('Sources sorted by percentage.');
      fixture.destroy(); fixture = TestBed.createComponent(SimilarityReportPanel);
      load(many());
      tool('sort').click(); fixture.detectChanges();
      const sort2 = q<HTMLSelectElement>('#sim-sort')!;
      sort2.value = 'essay'; sort2.dispatchEvent(new Event('change')); fixture.detectChanges();
      button('Show all (20)')!.click(); fixture.detectChanges();
      expect(button('Show first 5')).toBeDefined();
      button('Show first 5')!.click(); fixture.detectChanges();
      expect(live()).toBe('Showing the first 5 of 20 sources.');
    }));
  });

  describe('"Show percentage to the student" and the transcribed-essay note', () => {
    const toggle = () => q<HTMLInputElement>('#sim-student-visible');
    const click = () => { toggle()!.click(); fixture.detectChanges(); };
    const NOTE = 'This essay was transcribed from a photo or file. Reading errors in the transcript can hide some internet matches.';

    it('a labelled switch beside the overall percentage, on when the server says so, saying what the student sees', fakeAsync(() => {
      load(report({ studentVisible: true }));
      expect(toggle()!.checked).toBeTrue();
      expect(toggle()!.type).toBe('checkbox');
      expect(toggle()!.getAttribute('role')).toBe('switch');
      expect(q('label[for="sim-student-visible"]')!.textContent!.trim()).toBe('Show percentage to the student');
      expect(toggle()!.getAttribute('aria-describedby')).toBe('sim-student-visible-hint');
      expect(q('#sim-student-visible-hint')!.textContent!.trim()).toBe('The student sees only the overall percentage, never the sources or the matched text.');
      expect(q('.layout__overview')!.contains(toggle())).toBeTrue();
    }));
    it('off for a report without the setting (checked before this option existed)', fakeAsync(() => {
      load(report());
      expect(toggle()!.checked).toBeFalse();
    }));
    it('switching saves at once with the revision and a request id, shows the saved state and announces it; disabled while saving', fakeAsync(() => {
      load(report({ studentVisible: true }));
      click();
      expect(toggle()!.disabled).toBeTrue();
      const off = http.expectOne(`${API}/student-visibility`);
      expect(off.request.body).toEqual({ show: false, revision: 4, requestId: jasmine.stringMatching(/^sim_/) });
      off.flush({ success: true, data: report({ studentVisible: false, revision: 5 }) });
      flushMicrotasks(); fixture.detectChanges();
      expect(toggle()!.checked).toBeFalse();
      expect(toggle()!.disabled).toBeFalse();
      expect(live()).toBe('The percentage is now hidden from the student.');
      click();
      const on = http.expectOne(`${API}/student-visibility`);
      expect(on.request.body).toEqual({ show: true, revision: 5, requestId: jasmine.stringMatching(/^sim_/) });
      on.flush({ success: true, data: report({ studentVisible: true, revision: 6 }) });
      flushMicrotasks(); fixture.detectChanges();
      expect(toggle()!.checked).toBeTrue();
      expect(live()).toBe('The student now sees the overall percentage.');
    }));
    it('a failed save puts the switch back and says so', fakeAsync(() => {
      load(report({ studentVisible: true }));
      click();
      http.expectOne(`${API}/student-visibility`).flush({ success: false }, { status: 500, statusText: 'Server Error' });
      flushMicrotasks(); fixture.detectChanges();
      expect(toggle()!.checked).toBeTrue();
      expect(text()).toContain('Something went wrong. Please try again.');
    }));
    it('a stale revision reloads the report with its current setting and says so', fakeAsync(() => {
      load(report({ studentVisible: true }));
      click();
      http.expectOne(`${API}/student-visibility`).flush({ success: false, code: 'SIMILARITY_REVISION_CONFLICT', data: report({ studentVisible: false, revision: 9 }) },
        { status: 409, statusText: 'Conflict' });
      flushMicrotasks(); fixture.detectChanges();
      expect(toggle()!.checked).toBeFalse();
      expect(live()).toBe('This report changed and has been reloaded.');
    }));
    it('no switch before any check', fakeAsync(() => {
      load(PANEL);
      expect(toggle()).toBeNull();
    }));
    it('a transcribed essay whose internet check ran: the note about reading errors', fakeAsync(() => {
      load(report({ textOrigin: 'ocr' }));
      expect(text()).toContain(NOTE);
    }));
    it('no note for a confirmed exact transcript, or when the internet check did not run', fakeAsync(() => {
      load(report({ textOrigin: 'exact' }));
      expect(text()).not.toContain(NOTE);
      fixture.componentInstance.submissionId = 'sub2';
      fixture.detectChanges();
      http.expectOne(`${API.replace('sub1', 'sub2')}`).flush({ success: true, data: report({ textOrigin: 'ocr', external: { state: 'not_permitted', reason: null } }) });
      flushMicrotasks(); fixture.detectChanges();
      expect(text()).not.toContain(NOTE);
    }));
  });

  describe('settings (teacher only, saved with the report)', () => {
    const open = () => { tool('settings').click(); fixture.detectChanges(); };
    const minWords = () => q<HTMLSelectElement>('#sim-min-words')!;
    const choose = (n: number) => { minWords().value = String(n); minWords().dispatchEvent(new Event('change')); fixture.detectChanges(); };
    const withMin = (n: number, over: Partial<SimilarityReport> = {}) => report({ settings: { excludeQuotes: true, minMatchWords: 8, viewMinMatchWords: n }, ...over });

    it('a Settings button opens a small panel: quotes (read-only) and "Exclude matches shorter than N words" from the check\'s minimum to 50', fakeAsync(() => {
      load(withMin(8));
      const toggle = tool('settings');
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
      expect(q('#sim-settings')).toBeNull();
      open();
      expect(toggle.getAttribute('aria-expanded')).toBe('true');
      expect(toggle.getAttribute('aria-controls')).toBe('sim-settings');
      const panel = q('#sim-settings')!;
      expect(panel.textContent).toContain('Quotes excluded');
      expect(panel.textContent).toContain('Set when the check runs.');
      expect(panel.querySelector('input')).toBeNull();   // quotes cannot be switched here
      expect(q('label[for="sim-min-words"]')!.textContent!.trim()).toBe('Exclude matches shorter than');
      const options = Array.from(minWords().options).map(o => Number(o.value));
      expect(options[0]).toBe(8);
      expect(options[options.length - 1]).toBe(50);
      expect(options.length).toBe(43);
      expect(minWords().value).toBe('8');
    }));
    it('choosing N saves it at once; the new percentage is shown and announced', fakeAsync(() => {
      load(withMin(8));
      open();
      choose(12);
      const req = http.expectOne(`${API}/sources/settings`);
      expect(req.request.body).toEqual({ minMatchWords: 12, revision: 4, requestId: jasmine.stringMatching(/^sim_/) });
      req.flush({ success: true, data: withMin(12, { revision: 5, overallPercent: 20, matchedWords: 2 }) });
      flushMicrotasks(); fixture.detectChanges();
      expect(live()).toBe('Matches shorter than 12 words are not counted now. Similarity is now 20%.');
      expect(text()).toContain('20% of the essay matches other text');
      expect(minWords().value).toBe('12');
    }));
    it('choices made while a save runs are not lost: the latest one is saved next, with the new revision', fakeAsync(() => {
      load(withMin(8));
      open();
      choose(12);
      const first = http.expectOne(`${API}/sources/settings`);
      choose(15); choose(20);
      http.expectNone(`${API}/sources/settings`);
      first.flush({ success: true, data: withMin(12, { revision: 5 }) });
      flushMicrotasks(); fixture.detectChanges();
      const second = http.expectOne(`${API}/sources/settings`);
      expect(second.request.body).toEqual({ minMatchWords: 20, revision: 5, requestId: jasmine.stringMatching(/^sim_/) });
      second.flush({ success: true, data: withMin(20, { revision: 6 }) });
      flushMicrotasks(); fixture.detectChanges();
      expect(minWords().value).toBe('20');
    }));
    it('a choice that changes nothing sends nothing; a stale revision reloads the report and says so', fakeAsync(() => {
      load(withMin(10));
      open();
      choose(10);
      http.expectNone(`${API}/sources/settings`);
      choose(14);
      http.expectOne(`${API}/sources/settings`).flush({ success: false, code: 'SIMILARITY_REVISION_CONFLICT', data: withMin(16, { revision: 9 }) },
        { status: 409, statusText: 'Conflict' });
      flushMicrotasks(); fixture.detectChanges();
      expect(live()).toBe('This report changed and has been reloaded.');
      expect(minWords().value).toBe('16');
    }));
    it('on a phone-width panel the settings panel stays inside the layout (never past its left or right edge)', fakeAsync(() => {
      const host = fixture.nativeElement as HTMLElement;
      host.style.cssText = 'display: block; width: 300px;';
      document.body.appendChild(host);
      load(withMin(8));
      open();
      const column = q('.layout')!.getBoundingClientRect();
      const panel = q('#sim-settings')!.getBoundingClientRect();
      expect(panel.left).toBeGreaterThanOrEqual(column.left - 0.5);
      expect(panel.right).toBeLessThanOrEqual(column.right + 0.5);
      host.remove();
    }));
    it('Escape closes the panel and puts focus back on Settings; quotes included and an older report (no teacher minimum) read right', fakeAsync(() => {
      document.body.appendChild(fixture.nativeElement);
      load(report({ settings: { excludeQuotes: false, minMatchWords: 10 } }));
      open();
      expect(q('#sim-settings')!.textContent).toContain('Quotes included');
      expect(minWords().value).toBe('10');
      expect(Number(minWords().options[0].value)).toBe(10);
      q('#sim-settings')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      fixture.detectChanges();
      expect(q('#sim-settings')).toBeNull();
      expect(document.activeElement).toBe(tool('settings'));
      (fixture.nativeElement as HTMLElement).remove();
    }));
  });

  describe('the tools beside the essay (icon toolbar), the popovers, the wheel and undo', () => {
    const excludedTwo = (over: Partial<SimilarityReport> = {}) => report({ revision: 6, overallPercent: 0, matchedWords: 0,
      sources: report().sources.map(s => ['s1', 's2'].includes(s.sourceId) ? { ...s, excluded: true, number: null, percent: null } : s), ...over });
    const tick2 = () => {
      button('All sources')!.click(); fixture.detectChanges();
      const boxes = qa('.all__row input[type=checkbox]') as HTMLInputElement[];
      boxes[0].click(); boxes[1].click(); fixture.detectChanges();
    };
    afterEach(() => (fixture.nativeElement as HTMLElement).remove());

    it('four groups (View, Filter, Exclude, Report) of icon buttons, each with a label, a description and a tooltip; never the disabled attribute', fakeAsync(() => {
      load(report());
      expect(qa('.toolbar [role="group"]').map(g => g.getAttribute('aria-label'))).toEqual(['View', 'Filter', 'Exclude', 'Report']);
      const tools = qa('.toolbar button.tool');
      expect(tools.map(b => b.id)).toEqual(['sim-tool-highlights', 'sim-tool-sort', 'sim-tool-settings', 'sim-tool-exclude', 'sim-tool-restore', 'sim-tool-pdf', 'sim-tool-check']);
      expect(tools.map(b => b.getAttribute('aria-label'))).toEqual(['Show highlights', 'Sort', 'Settings', 'Exclude selected', 'Restore all', 'Download PDF', 'Check again']);
      for (const b of tools) {
        const described = b.getAttribute('aria-describedby')!;
        expect(described).toBe(b.id.replace('sim-tool-', 'sim-tipdesc-'));
        expect(q(`#${described}`)!.textContent!.trim().length).toBeGreaterThan(10);
        expect(b.querySelector('[role="tooltip"]')).not.toBeNull();
        expect(b.querySelector('i.bx')!.getAttribute('aria-hidden')).toBe('true');
        expect(b.hasAttribute('disabled')).toBeFalse();
      }
      expect(tipText('exclude')).toContain('Exclude selected sources from the percentage.');
      // the big text buttons moved into the toolbar: none left in the footer or under the list
      expect(qa('footer.actions button').map(b => b.textContent!.trim())).toEqual([]);
      expect(text()).not.toContain('Exclude selected (');
    }));

    it('icon buttons are at least 40 px square', fakeAsync(() => {
      attach(1000);
      load(report());
      expect(qa('.toolbar button.tool').length).toBe(7);
      for (const b of qa('.toolbar button.tool')) {
        const r = b.getBoundingClientRect();
        expect(r.width).toBeGreaterThanOrEqual(40);
        expect(r.height).toBeGreaterThanOrEqual(40);
      }
    }));

    it('Exclude selected: off with the reason until sources are ticked, then a counted badge; the status line says how many, with Clear', fakeAsync(() => {
      load(report());
      expect(tool('exclude').getAttribute('aria-disabled')).toBe('true');
      expect(tipText('exclude')).toContain('Select one or more sources first');
      tool('exclude').click();
      http.expectNone(() => true);
      button('All sources')!.click(); fixture.detectChanges();
      const footer = () => q('.overview__actions')!;
      expect(q('.overview__actions [role="status"]')!.textContent!.trim()).toBe('No sources selected');
      expect(footer().textContent).toContain('Tick sources to exclude them from the percentage');
      expect(tool('exclude').querySelector('.tool__badge')).toBeNull();
      const boxes = qa('.all__row input[type=checkbox]') as HTMLInputElement[];
      boxes[0].click(); boxes[1].click(); fixture.detectChanges();
      expect(tool('exclude').getAttribute('aria-disabled')).toBe('false');
      expect(tool('exclude').getAttribute('aria-label')).toBe('Exclude selected (2)');
      expect(tool('exclude').querySelector('.tool__badge')!.textContent!.trim()).toBe('2');
      expect(q('.overview__actions [role="status"]')!.textContent!.trim()).toBe('2 selected');
      expect(footer().textContent).not.toContain('Tick sources to exclude them');
      button('Clear')!.click(); fixture.detectChanges();
      expect(q('.overview__actions [role="status"]')!.textContent!.trim()).toBe('No sources selected');
      expect(tool('exclude').getAttribute('aria-disabled')).toBe('true');
      expect(boxes[0].checked).toBeFalse();
    }));

    it('Restore all: off ("Nothing is excluded") until a source is excluded; its badge counts the excluded sources', fakeAsync(() => {
      load(report());
      expect(tool('restore').getAttribute('aria-disabled')).toBe('true');
      expect(tipText('restore')).toContain('Nothing is excluded');
      tool('restore').click();
      http.expectNone(`${API}/sources/restore-all`);
      fixture.destroy(); fixture = TestBed.createComponent(SimilarityReportPanel);
      load(excludedTwo());
      expect(tool('restore').getAttribute('aria-disabled')).toBe('false');
      expect(tool('restore').getAttribute('aria-label')).toBe('Restore all (2)');
      expect(tool('restore').querySelector('.tool__badge')!.textContent!.trim()).toBe('2');
      // the per-source Restore stays in the list and in the details
      button('All sources')!.click(); fixture.detectChanges();
      expect(qa('.all__excluded button').length).toBe(2);
    }));

    it('Download PDF and Check again work from the toolbar; off with the reason when they cannot run', fakeAsync(() => {
      load(report({ state: 'submitted', external: { state: 'submitted', reason: null } }));
      expect(tool('pdf').getAttribute('aria-disabled')).toBe('true');
      expect(tipText('pdf')).toContain('when the internet check has finished');
      tool('pdf').click();
      http.expectNone(`${API}/pdf`);
      fixture.destroy(); fixture = TestBed.createComponent(SimilarityReportPanel);
      load(report());
      tool('pdf').click();
      const pdf = http.expectOne(`${API}/pdf`);
      spyOn(URL, 'createObjectURL').and.returnValue('blob:x');
      spyOn(HTMLAnchorElement.prototype, 'click');
      pdf.flush(new Blob(['%PDF']));
      flushMicrotasks(); fixture.detectChanges(); tick(1000);
      tool('check').click();
      http.expectOne(`${API}/checks`).flush({ success: true, data: { ...report(), state: 'queued' } });
      flushMicrotasks(); fixture.detectChanges();
      fixture.destroy(); tick(4000);
    }));

    it('undo after excluding: restores exactly those sources through the same endpoint (each with the revision the last returned); no confirm dialog', fakeAsync(() => {
      const confirmSpy = spyOn(window, 'confirm');
      load(report());
      tick2();
      tool('exclude').click();
      http.expectOne(`${API}/sources/s1`).flush({ success: true, data: report({ revision: 5 }) });
      flushMicrotasks();
      http.expectOne(`${API}/sources/s2`).flush({ success: true, data: excludedTwo() });
      flushMicrotasks(); fixture.detectChanges();
      expect(live()).toBe('Excluded 2 sources. Similarity is now 0%. You can undo this.');
      expect(q('.undo')!.textContent).toContain('Excluded 2 sources.');
      button('Undo')!.click();
      const u1 = http.expectOne(`${API}/sources/s1`);
      expect(u1.request.body).toEqual({ excluded: false, revision: 6, requestId: jasmine.stringMatching(/^sim_/) });
      u1.flush({ success: true, data: report({ revision: 7, sources: excludedTwo().sources.map(s => s.sourceId === 's1' ? report().sources[0] : s) }) });
      flushMicrotasks();
      const u2 = http.expectOne(`${API}/sources/s2`);
      expect(u2.request.body).toEqual({ excluded: false, revision: 7, requestId: jasmine.stringMatching(/^sim_/) });
      u2.flush({ success: true, data: report({ revision: 8 }) });
      flushMicrotasks(); fixture.detectChanges();
      expect(live()).toBe('Undone: restored 2 sources. Similarity is now 30%.');
      expect(q('.undo')).toBeNull();
      expect(confirmSpy).not.toHaveBeenCalled();
    }));

    it('undo after Restore all: excludes again exactly the sources that were excluded', fakeAsync(() => {
      load(excludedTwo());
      tool('restore').click();
      http.expectOne(`${API}/sources/restore-all`).flush({ success: true, data: report({ revision: 7 }) });
      flushMicrotasks(); fixture.detectChanges();
      expect(live()).toBe('Restored 2 sources. Similarity is now 30%. You can undo this.');
      expect(q('.undo')!.textContent).toContain('Restored 2 sources.');
      button('Undo')!.click();
      const u1 = http.expectOne(`${API}/sources/s1`);
      expect(u1.request.body).toEqual({ excluded: true, revision: 7, requestId: jasmine.stringMatching(/^sim_/) });
      u1.flush({ success: true, data: report({ revision: 8 }) });
      flushMicrotasks();
      const u2 = http.expectOne(`${API}/sources/s2`);
      expect(u2.request.body).toEqual({ excluded: true, revision: 8, requestId: jasmine.stringMatching(/^sim_/) });
      u2.flush({ success: true, data: excludedTwo({ revision: 9 }) });
      flushMicrotasks(); fixture.detectChanges();
      expect(live()).toBe('Undone: excluded 2 sources again. Similarity is now 0%.');
      expect(q('.undo')).toBeNull();
    }));

    it('the undo message goes away with the next change', fakeAsync(() => {
      load(report());
      qa('ol.sources button.source')[0].click(); fixture.detectChanges();
      button('Exclude this source')!.click();
      http.expectOne(`${API}/sources/s1`).flush({ success: true, data: report({ revision: 5 }) });
      flushMicrotasks(); fixture.detectChanges();
      expect(q('.undo')).not.toBeNull();
      // the next change (the shortest match counted): the report stays on screen, the undo offer goes
      tool('settings').click(); fixture.detectChanges();
      const min = q<HTMLSelectElement>('#sim-min-words')!;
      min.value = '12'; min.dispatchEvent(new Event('change')); fixture.detectChanges();
      http.expectOne(`${API}/sources/settings`).flush({ success: true, data: report({ revision: 6, settings: { excludeQuotes: true, minMatchWords: 8, viewMinMatchWords: 12 } }) });
      flushMicrotasks(); fixture.detectChanges();
      expect(text()).toContain('of the essay matches other text');
      expect(q('.undo')).toBeNull();
    }));

    it('Settings closes on a click or tap outside it (the page or elsewhere in the panel), never on a click inside it', fakeAsync(() => {
      attach();
      load(report());
      tool('settings').click(); fixture.detectChanges();
      press(q('#sim-settings h3')!);
      press(q('#sim-min-words')!, 'touch');
      expect(q('#sim-settings')).not.toBeNull();
      press(document.body);
      expect(q('#sim-settings')).toBeNull();
      expect(tool('settings').getAttribute('aria-expanded')).toBe('false');
      tool('settings').click(); fixture.detectChanges();
      press(q('[data-sim-scroller="text"]')!, 'touch');
      expect(q('#sim-settings')).toBeNull();
    }));

    it('Escape closes Settings or Sort from the popover or from its button and puts focus back on that button', fakeAsync(() => {
      attach();
      load(report());
      tool('settings').focus(); tool('settings').click(); fixture.detectChanges();
      escape(tool('settings'));
      expect(q('#sim-settings')).toBeNull();
      expect(document.activeElement).toBe(tool('settings'));
      tool('sort').click(); fixture.detectChanges();
      q<HTMLSelectElement>('#sim-sort')!.focus();
      escape(q('#sim-sort')!);
      expect(q('#sim-sort-panel')).toBeNull();
      expect(document.activeElement).toBe(tool('sort'));
    }));

    it('opening Sort closes Settings and the other way round; opening a source or another tab closes them', fakeAsync(() => {
      load(report());
      tool('settings').click(); fixture.detectChanges();
      tool('sort').click(); fixture.detectChanges();
      expect(q('#sim-settings')).toBeNull();
      expect(q('#sim-sort-panel')).not.toBeNull();
      tool('settings').click(); fixture.detectChanges();
      expect(q('#sim-sort-panel')).toBeNull();
      expect(q('#sim-settings')).not.toBeNull();
      qa('ol.sources button.source')[0].click(); fixture.detectChanges();
      expect(q('#sim-settings')).toBeNull();
      tool('sort').click(); fixture.detectChanges();
      button('All sources')!.click(); fixture.detectChanges();
      expect(q('#sim-sort-panel')).toBeNull();
      // another tool used from the keyboard (no pointer press anywhere) also closes it
      tool('settings').click(); fixture.detectChanges();
      tool('highlights').click(); fixture.detectChanges();
      expect(q('#sim-settings')).toBeNull();
    }));

    it('a tooltip shows on keyboard focus and on hover, hides on Escape (focus stays), and a tap shows it for a moment', fakeAsync(() => {
      attach(1000);
      load(report());
      const shown = (id: string) => getComputedStyle(q(`#sim-tool-${id} [role="tooltip"]`)!).visibility === 'visible';
      expect(shown('exclude')).toBeFalse();
      tool('exclude').focus(); fixture.detectChanges();
      expect(shown('exclude')).toBeTrue();
      escape(tool('exclude'));
      expect(shown('exclude')).toBeFalse();
      expect(document.activeElement).toBe(tool('exclude'));
      tool('restore').dispatchEvent(new MouseEvent('mouseenter')); fixture.detectChanges();
      expect(shown('restore')).toBeTrue();
      tool('restore').dispatchEvent(new MouseEvent('mouseleave')); fixture.detectChanges();
      expect(shown('restore')).toBeFalse();
      press(tool('pdf'), 'touch');
      expect(shown('pdf')).toBeTrue();
      tick(3000); fixture.detectChanges();
      expect(shown('pdf')).toBeFalse();
    }));

    it('every tooltip stays inside the panel: beside the toolbar on a wide panel, under the icon row on a narrow one', fakeAsync(() => {
      for (const width of [1000, 300]) {
        attach(width);
        load(report());
        const panel = q('.panel')!.getBoundingClientRect();
        expect(qa('.toolbar button.tool').length).toBe(7);
        for (const b of qa('.toolbar button.tool')) {
          b.dispatchEvent(new MouseEvent('mouseenter')); fixture.detectChanges();
          const r = b.querySelector('[role="tooltip"]')!.getBoundingClientRect();
          expect(r.width).toBeGreaterThan(0);
          expect(r.left).toBeGreaterThanOrEqual(panel.left - 0.5);
          expect(r.right).toBeLessThanOrEqual(panel.right + 0.5);
          b.dispatchEvent(new MouseEvent('mouseleave')); fixture.detectChanges();
        }
        fixture.destroy(); (fixture.nativeElement as HTMLElement).remove(); fixture = TestBed.createComponent(SimilarityReportPanel);
      }
    }));

    it('wide panel: essay text | toolbar | sources (text at least 320 px, toolbar about 56 px, sources 380 to 440 px)', fakeAsync(() => {
      attach(1000);
      load(report());
      const t = q('.layout__text')!.getBoundingClientRect(), b = q('.toolbar')!.getBoundingClientRect(), o = q('.layout__overview')!.getBoundingClientRect();
      expect(t.right).toBeLessThanOrEqual(b.left + 0.5);
      expect(b.right).toBeLessThanOrEqual(o.left + 0.5);
      expect(t.width).toBeGreaterThanOrEqual(320);
      expect(b.width).toBeGreaterThanOrEqual(48); expect(b.width).toBeLessThanOrEqual(64);
      expect(o.width).toBeGreaterThanOrEqual(380); expect(o.width).toBeLessThanOrEqual(440);
      expect(q('.toolbar')!.getAttribute('aria-orientation')).toBeNull();
      expect(q('.overview__top .overall')).not.toBeNull();   // the percentage stays at the top of the sources panel
    }));

    it('narrow panel: one row of icons above the panels, wrapping without overflow', fakeAsync(() => {
      attach(300);
      load(report());
      const b = q('.toolbar')!, o = q('.layout__overview')!, t = q('.layout__text')!;
      expect(b.getBoundingClientRect().bottom).toBeLessThanOrEqual(o.getBoundingClientRect().top + 0.5);
      expect(o.getBoundingClientRect().bottom).toBeLessThanOrEqual(t.getBoundingClientRect().top + 0.5);
      expect(b.scrollWidth).toBeLessThanOrEqual(b.clientWidth);
      const box = b.getBoundingClientRect();
      for (const x of qa('.toolbar button.tool')) { const r = x.getBoundingClientRect(); expect(r.left).toBeGreaterThanOrEqual(box.left - 0.5); expect(r.right).toBeLessThanOrEqual(box.right + 0.5); }
      const host = fixture.nativeElement as HTMLElement;
      expect(host.scrollWidth).toBeLessThanOrEqual(host.clientWidth);
    }));

  });

  describe('own percentages with many overlapping sources (20 near-identical copies)', () => {
    const many = () => report({ overallPercent: 92, matchedWords: 9, totalWords: 10, highlights: [{ start: 0, end: 10, sourceId: 's1' }],
      sources: Array.from({ length: 20 }, (_, i) => src({ sourceId: `s${i + 1}`, number: i + 1, kind: 'internal', label: 'Another submission in Rubrilo',
        percent: i === 0 ? 92 : 90, words: 9, sameAs: i === 0 ? null : 1, alsoIn: i === 0 ? Array.from({ length: 19 }, (_, k) => k + 2) : [1],
        spans: [{ start: 0, end: 10 }] })) });
    const rows = () => qa('ol.sources li');

    it('shows each source\'s own percentage (never 0% for a source with words), "same text as source 1", and the overlap note', fakeAsync(() => {
      load(many());
      expect(text()).toContain('Overall counts each word once; sources can overlap.');
      expect(rows()[0].textContent).toContain('92%');
      expect(rows()[1].textContent).toContain('90%');
      expect(rows()[1].textContent).toContain('same text as source 1');
      expect(rows()[0].textContent).not.toContain('same text as');
      expect(rows().some(r => /(^|\D)0%/.test(r.textContent || ''))).toBeFalse();
    }));

    it('top 5 by own percentage, then "Show all (20)" / "Show top 5", announced for screen readers', fakeAsync(() => {
      load(many());
      expect(rows().length).toBe(5);
      expect(rows().map(r => r.querySelector('.source__number')!.textContent!.trim())).toEqual(['1', '2', '3', '4', '5']);
      const more = button('Show all (20)')!;
      expect(more.getAttribute('aria-expanded')).toBe('false');
      more.click(); fixture.detectChanges();
      expect(rows().length).toBe(20);
      expect(live()).toBe('Showing all 20 sources.');
      expect(button('Show top 5')!.getAttribute('aria-expanded')).toBe('true');
      button('Show top 5')!.click(); fixture.detectChanges();
      expect(rows().length).toBe(5);
      expect(live()).toBe('Showing the top 5 of 20 sources.');
    }));

    it('five sources or fewer: no Show all control', fakeAsync(() => {
      load(report());
      expect(button('Show all')).toBeUndefined();
    }));

    it('the popup says which other sources share the passage; a source shown after Show all can be excluded', fakeAsync(() => {
      load(many());
      qa('ol.sources button.source')[0].click(); fixture.detectChanges();
      expect(q('.detail')!.textContent).toContain('Also in sources 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20');
      button('Show all (20)')!.click(); fixture.detectChanges();
      qa('ol.sources button.source')[19].click(); fixture.detectChanges();   // the source rows (an open source's details hold buttons too)
      expect(q('.detail')!.textContent).toContain('Also in source 1');
      expect(q('.detail')!.textContent).toContain('same text as source 1');
      button('Exclude this source')!.click();
      const patch = http.expectOne(`${API}/sources/s20`);
      expect(patch.request.body).toEqual({ excluded: true, revision: 4, requestId: jasmine.stringMatching(/^sim_/) });
      patch.flush({ success: true, data: many() });
      flushMicrotasks(); fixture.detectChanges();
    }));

    it('All sources: Exclude selected works for every source, including those past the top 5', fakeAsync(() => {
      load(many());
      button('All sources')!.click(); fixture.detectChanges();
      const boxes = qa('.all__row input[type=checkbox]') as HTMLInputElement[];
      expect(boxes.length).toBe(20);
      boxes[19].click(); fixture.detectChanges();
      tool('exclude').click();
      const patch = http.expectOne(`${API}/sources/s20`);
      patch.flush({ success: true, data: many() });
      flushMicrotasks(); fixture.detectChanges();
      expect(live()).toContain('Excluded 1 source.');
    }));
  });
});

describe('SimilarityText', () => {
  let fixture: ComponentFixture<SimilarityText>;
  beforeEach(() => { TestBed.configureTestingModule({ imports: [SimilarityText] }); fixture = TestBed.createComponent(SimilarityText); });
  function render(text: string, highlights: SimilarityHighlight[], sources: SimilaritySource[]) {
    fixture.componentRef.setInput('text', text);
    fixture.componentRef.setInput('highlights', highlights);
    fixture.componentRef.setInput('sources', sources);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('each highlight shows its number as text, is a keyboard button with a label, and selects its source', () => {
    const el = render('one two three', [{ start: 4, end: 7, sourceId: 's1' }], [src({})]);
    const mark = el.querySelector('mark')!;
    expect(mark.textContent).toBe('1two');
    expect(mark.firstElementChild!.classList).toContain('similarity-mark__numbers');
    expect(mark.querySelectorAll('.similarity-badge').length).toBe(1);
    expect(mark.firstElementChild!.getAttribute('aria-hidden')).toBe('true');
    expect(mark.getAttribute('tabindex')).toBe('0');
    expect(mark.getAttribute('role')).toBe('button');
    expect(mark.getAttribute('aria-label')).toBe('Source 1, Internet source, 20%');
    const seen: string[] = [];
    fixture.componentInstance.selectSource.subscribe((id: string) => seen.push(id));
    mark.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    mark.click();
    expect(seen).toEqual(['s1', 's1']);
    expect(el.textContent).toBe('one 1two three');
  });
  it('text stays text (no HTML), a highlight of a source without a number is not marked, page breaks are dropped', () => {
    const el = render('<b>x</b> y\fz', [{ start: 0, end: 8, sourceId: 's9' }], [src({ sourceId: 's9', number: null })]);
    expect(el.querySelector('b')).toBeNull();
    expect(el.querySelector('mark')).toBeNull();
    expect(el.textContent).toBe('<b>x</b> yz');
  });
  it('line breaks inside a paragraph flow as spaces; paragraph breaks stay; highlights keep their words', () => {
    const el = render('one two\nthree four\n\nfive', [{ start: 4, end: 13, sourceId: 's1' }], [src({})]);
    expect(el.textContent).toBe('one 1two three four\n\nfive');
    expect(el.querySelector('mark')!.textContent).toBe('1two three');
  });
  it('positions after a page break still land on the right words', () => {
    const el = render('ab\fcd ef', [{ start: 3, end: 5, sourceId: 's1' }], [src({})]);
    expect(el.querySelector('mark')!.textContent).toBe('1cd');
  });
  it('numbers the matches in essay order (data-match 0, 1, ...); the current one is marked; a click or Enter reports its index', () => {
    const el = render('aa bb cc dd ee', [{ start: 9, end: 11, sourceId: 's2' }, { start: 0, end: 2, sourceId: 's1' }],
      [src({}), src({ sourceId: 's2', number: 2 })]);
    const marks = Array.from(el.querySelectorAll('mark'));
    expect(marks.map(m => m.getAttribute('data-match'))).toEqual(['0', '1']);
    expect(marks.map(m => m.textContent)).toEqual(['1aa', '2dd']);
    const picked: number[] = [];
    fixture.componentInstance.selectMatch.subscribe((i: number) => picked.push(i));
    marks[1].click();
    marks[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(picked).toEqual([1, 0]);
    fixture.componentRef.setInput('currentMatch', 1);
    fixture.detectChanges();
    expect(marks[1].classList).toContain('similarity-mark--current');
    expect(marks[0].classList).not.toContain('similarity-mark--current');
  });
  it('buildSegments: the match list in essay order with the server offsets (for Previous / Next and jumping to a source)', () => {
    const segs = buildSegments('ab\fcd ef gh', [{ start: 9, end: 11, sourceId: 's1' }, { start: 3, end: 5, sourceId: 's1' }], [src({})]);
    const matches = segs.filter(x => x.match !== null);
    expect(matches.map(x => [x.match, x.text, x.start, x.end])).toEqual([[0, 'cd', 3, 5], [1, 'gh', 9, 11]]);
    expect(segs.map(x => x.text).join('')).toBe('abcd ef gh');
  });
  it('overlap: the owner\'s badge first, in its colour; then every other numbered source with the same words, by number, each in its colour', () => {
    const sources = [src({}), src({ sourceId: 's2', number: 2, label: 'B' }), src({ sourceId: 's3', number: 3, label: 'C' }), src({ sourceId: 's9', number: null })];
    const el = render('one two three', [{ start: 4, end: 7, sourceId: 's1', alsoIn: ['s3', 's9', 'nope', 's2', 's1'] }], sources);
    const mark = el.querySelector('mark')!;
    const badges = Array.from(mark.querySelectorAll<HTMLElement>('.similarity-badge'));
    expect(badges.map(b => b.textContent)).toEqual(['1', '2', '3']);
    expect(badges.map(b => b.style.background)).toEqual([colorFor(1), colorFor(2), colorFor(3)].map(hex => toRgb(hex)));
    expect(mark.style.background).toBe(toRgb(colorFor(1)));
    expect(mark.getAttribute('aria-label')).toBe('Source 1, Internet source, 20%. Also in sources 2 and 3');
    expect(mark.querySelector('.similarity-mark__numbers')!.getAttribute('aria-hidden')).toBe('true');
    expect(mark.textContent).toBe('123two');
    render('one two three', [{ start: 4, end: 7, sourceId: 's1', alsoIn: ['s2'] }], sources);
    expect(el.querySelector('mark')!.getAttribute('aria-label')).toBe('Source 1, Internet source, 20%. Also in source 2');
  });
  it('a source selected or hovered in the panel marks the passages it shares (related), not only those it owns', () => {
    const sources = [src({}), src({ sourceId: 's2', number: 2 })];
    const el = render('aa bb cc', [{ start: 0, end: 2, sourceId: 's1', alsoIn: ['s2'] }, { start: 6, end: 8, sourceId: 's2' }], sources);
    fixture.componentRef.setInput('selectedSourceId', 's2');
    fixture.detectChanges();
    const marks = Array.from(el.querySelectorAll('mark'));
    expect(marks.map(m => [m.classList.contains('similarity-mark--selected'), m.classList.contains('similarity-mark--related')])).toEqual([[false, true], [true, false]]);
    const seen: string[][] = [];
    fixture.componentInstance.hoverSources.subscribe((ids: string[]) => seen.push(ids));
    marks[0].dispatchEvent(new MouseEvent('mouseenter'));
    marks[0].dispatchEvent(new MouseEvent('mouseleave'));
    marks[1].dispatchEvent(new FocusEvent('focus'));
    expect(seen).toEqual([['s1', 's2'], [], ['s2']]);
  });
  it('the palette: ten distinct colours, dark text on each at least 7:1; from source 11 colours repeat with a dashed, then dotted, underline', () => {
    expect(SIMILARITY_COLORS.length).toBe(10);
    expect(new Set(SIMILARITY_COLORS).size).toBe(10);
    for (const c of SIMILARITY_COLORS) expect(contrast(c, '#17233d')).toBeGreaterThanOrEqual(7);
    expect(colorFor(11)).toBe(colorFor(1));
    expect([1, 10, 11, 20, 21, 35].map(underlineFor)).toEqual(['solid', 'solid', 'dashed', 'dashed', 'dotted', 'dotted']);
    const sources = Array.from({ length: 12 }, (_, i) => src({ sourceId: `x${i + 1}`, number: i + 1 }));
    const text = Array.from({ length: 12 }, (_, i) => `w${i + 1}`).join(' ');
    let at = 0;
    const highlights = text.split(' ').map((w, i) => { const h = { start: at, end: at + w.length, sourceId: `x${i + 1}` }; at += w.length + 1; return h; });
    const marks = Array.from(render(text, highlights, sources).querySelectorAll<HTMLElement>('mark'));
    expect(marks.map(m => m.querySelector('.similarity-badge')!.textContent)).toEqual(sources.map(s => String(s.number)));
    expect([marks[0].style.borderBottomStyle, marks[10].style.borderBottomStyle]).toEqual(['solid', 'dashed']);
    expect(marks[10].style.background).toBe(marks[0].style.background);
  });
  it('a long passage: each sentence and paragraph starts with its badges; one match, one tab stop, the words unchanged', () => {
    const text = 'Alpha one. Beta two?\n\nGamma three. Tail';
    const el = render(text, [{ start: 0, end: 34, sourceId: 's1', alsoIn: ['s2'] }, { start: 35, end: 39, sourceId: 's2' }],
      [src({}), src({ sourceId: 's2', number: 2 })]);
    const marks = Array.from(el.querySelectorAll<HTMLElement>('mark'));
    expect(marks.map(m => m.lastChild!.textContent)).toEqual(['Alpha one.', 'Beta two?', 'Gamma three.', 'Tail']);
    expect(marks.map(m => Array.from(m.querySelectorAll('.similarity-badge')).map(b => b.textContent).join(','))).toEqual(['1,2', '1,2', '1,2', '2']);
    expect(marks.map(m => m.getAttribute('data-match'))).toEqual(['0', '0', '0', '1']);
    expect(marks.map(m => m.getAttribute('tabindex'))).toEqual(['0', '-1', '-1', '0']);
    expect(Array.from(el.querySelectorAll('.similarity-mark__numbers')).every(x => x.getAttribute('aria-hidden') === 'true')).toBe(true);
    const words = Array.from(el.querySelector('.similarity-text')!.childNodes).filter(n => n.nodeType !== Node.COMMENT_NODE).map(n => n.nodeName === 'MARK' ? n.lastChild!.textContent : n.textContent).join('');
    expect(words).toBe(text);
    fixture.componentRef.setInput('currentMatch', 0);
    fixture.detectChanges();
    expect(marks.map(m => m.classList.contains('similarity-mark--current'))).toEqual([true, true, true, false]);
  });
  it('passagePieces: sentence ends (with closing quotes) and line breaks; spaces left out; never empty', () => {
    const t = 'One. "Two!" Three\n\nFour e.g. five';
    expect(passagePieces(t, 0, t.length).map(([a, b]) => t.slice(a, b))).toEqual(['One.', '"Two!"', 'Three', 'Four e.g.', 'five']);
    expect(passagePieces('a. b', 0, 2)).toEqual([[0, 2]]);
    expect(passagePieces('   ', 0, 3)).toEqual([[0, 3]]);
    expect(passagePieces('x 3.5 y', 0, 7)).toEqual([[0, 7]]);
  });
  it('the badge is inline before the words (it takes its own space: it never covers the text)', () => {
    document.body.appendChild(fixture.nativeElement);
    const el = render('one two three', [{ start: 4, end: 7, sourceId: 's1' }], [src({})]);
    const sup = el.querySelector('mark .similarity-mark__numbers') as HTMLElement;
    expect(getComputedStyle(sup).position).toBe('static');
    const range = document.createRange(); range.selectNodeContents(el.querySelector('mark')!.lastChild!);
    expect(sup.getBoundingClientRect().right).toBeLessThanOrEqual(range.getBoundingClientRect().left + 0.5);
    (fixture.nativeElement as HTMLElement).remove();
  });
  describe('phone widths: a passage with 1, 3 or 12 sources', () => {
    const essay = 'The children walked to the old market by the river every Saturday morning. They bought bread, apples and cheese, ' +
      'then sat on the wall to watch the boats. Later they walked home along the long road past the mill.';
    const passage = { start: essay.indexOf('They bought'), end: essay.indexOf('Later') - 1 };
    // the essay column of a 320-390px phone is narrower than the screen (panel padding): at 160 and 240 a 12-badge group is wider than a line
    for (const count of [1, 3, 12]) {
      for (const width of [160, 240, 320, 360, 390]) {
        it(`${count} source(s) in a ${width}px column: badges inside the text, whole, readable, covering nothing, a short group never split, a long one runs into its words; the label names every number`, () => {
          const host = document.createElement('div');
          host.style.cssText = `width:${width}px;padding:0;margin:0`;
          host.appendChild(fixture.nativeElement);
          document.body.appendChild(host);
          const sources = Array.from({ length: count }, (_, i) => src({ sourceId: `s${i + 1}`, number: i + 1 }));
          const el = render(essay, [{ ...passage, sourceId: 's1', alsoIn: sources.slice(1).map(s => s.sourceId) }], sources);
          const text = el.querySelector('.similarity-text')!;
          const seen = layout(text);
          const badges = seen.filter(x => x.badge);
          const hit = (a: DOMRect, b: DOMRect) => a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5;
          expect(text.scrollWidth).toBeLessThanOrEqual(text.clientWidth);
          expect(seen.filter(x => x.rect.left < text.getBoundingClientRect().left - 0.5 || x.rect.right > text.getBoundingClientRect().right + 0.5).map(x => x.name))
            .withContext('past the text').toEqual([]);
          expect(badges.map(b => b.name)).toEqual(sources.map(s => `badge ${s.number}`));
          expect(badges.filter((b, i) => badges.some((o, j) => j > i && hit(b.rect, o.rect))).map(b => b.name)).withContext('badges on badges').toEqual([]);
          expect(badges.filter(b => seen.some(w => !w.badge && hit(b.rect, w.rect))).map(b => b.name)).withContext('badges on words').toEqual([]);
          expect(Array.from(el.querySelectorAll('.similarity-badge')).every(b => b.getClientRects().length === 1 && parseFloat(getComputedStyle(b).fontSize) >= 10)).toBe(true);
          // a short group: never split, never a line of badges only; a long one: only the lines it takes up
          const groupWidth = badges.reduce((sum, b) => sum + b.rect.width + 2, 0);
          const pitch = parseFloat(getComputedStyle(text).lineHeight);
          const lineOf = (r: DOMRect) => Math.floor(((r.top + r.bottom) / 2 - text.getBoundingClientRect().top) / pitch);
          const byLine = new Map<number, boolean[]>();
          for (const x of seen) byLine.set(lineOf(x.rect), [...(byLine.get(lineOf(x.rect)) || []), x.badge]);
          const badgeOnly = [...byLine.entries()].filter(([, kinds]) => kinds.every(Boolean)).map(([line]) => line);
          expect(Array.from(el.querySelectorAll('.similarity-mark__numbers')).every(g => g.classList.contains('similarity-mark__numbers--many') === count >= 4)).toBe(true);
          if (count <= 3) {
            // up to 3 badges the group is never split (as before): all on one line, never a line of badges only
            expect(new Set(badges.map(b => lineOf(b.rect))).size).withContext('a short group split across lines').toBe(1);
            expect(badgeOnly).withContext('lines of badges only').toEqual([]);
          } else {
            // a longer group runs into its words; when it (nearly) fills a line it can take that line on its own: never more lines of badges
            // only than the group takes up
            expect(badgeOnly.length).withContext(`lines of badges only (group ${Math.round(groupWidth)}px)`).toBeLessThanOrEqual(Math.ceil(groupWidth / width));
          }
          for (const m of Array.from(el.querySelectorAll<HTMLElement>('mark'))) {
            const label = m.getAttribute('aria-label')!;
            expect(sources.every(s => new RegExp(`(source|sources|,| and) ${s.number}\\b`, 'i').test(label))).withContext(label).toBe(true);
          }
          expect(Array.from(el.querySelectorAll('mark')).map(m => m.getAttribute('tabindex'))[0]).toBe('0');
          host.remove();
        });
      }
    }
  });
});

/** Every badge (by number) and every word (by its text) of a block, with its box: what a reader sees, without the spaces a line end hides. */
function layout(el: Element): { name: string; badge: boolean; rect: DOMRect }[] {
  const out: { name: string; badge: boolean; rect: DOMRect }[] = [];
  const walk = (node: Node) => {
    if (node instanceof HTMLElement && node.classList.contains('similarity-badge')) { out.push({ name: `badge ${node.textContent}`, badge: true, rect: node.getBoundingClientRect() }); return; }
    if (node.nodeType === Node.TEXT_NODE) {
      for (const m of node.textContent!.matchAll(/\S+/g)) {
        const r = document.createRange(); r.setStart(node, m.index!); r.setEnd(node, m.index! + m[0].length);
        for (const rect of Array.from(r.getClientRects())) out.push({ name: m[0], badge: false, rect });
      }
      return;
    }
    node.childNodes.forEach(walk);
  };
  walk(el);
  return out;
}

function toRgb(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
}
function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const n = parseInt(hex.slice(1), 16);
    const [r, g, bl] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(v => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
