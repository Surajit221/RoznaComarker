import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpTestingController } from '@angular/common/http/testing';
import { SimilarityPercentApiService, type SimilarityPercent } from '../../../api/similarity-percent-api.service';
import { GUEST_STUDENT_PROVIDERS, GuestStudentAccess } from '../../../services/guest-student-access.service';
import { httpTestingProviders } from '../../../../testing/standalone-test-providers';
import { SimilarityPercentCard } from './similarity-percent-card';

describe('SimilarityPercentCard (student and guest result page)', () => {
  let fixture: ComponentFixture<SimilarityPercentCard>;
  const dom = () => fixture.nativeElement as HTMLElement;
  const empty = () => dom().innerHTML.replace(/<!--.*?-->/g, '').trim();
  async function render(answer: SimilarityPercent | null | Error, calls: string[] = []) {
    const api = { forSubmission: (id: string) => { calls.push(id); return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer); } };
    await TestBed.configureTestingModule({ imports: [SimilarityPercentCard], providers: [{ provide: SimilarityPercentApiService, useValue: api }] }).compileComponents();
    fixture = TestBed.createComponent(SimilarityPercentCard);
    fixture.componentRef.setInput('submissionId', 's1');
    fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges();
  }

  for (const [name, answer] of [['feature off or not this student (404)', null], ['hidden by the teacher or never checked', { shown: false }],
    ['an error', new Error('offline')], ['a malformed answer', { shown: true, percent: 'x' }], ['a negative percent', { shown: true, percent: -3 }]] as const) {
    it(`${name}: nothing is rendered`, async () => {
      await render(answer as SimilarityPercent | null | Error);
      expect(dom().querySelector('[data-similarity-percent]')).toBeNull();
      expect(empty()).toBe('');
    });
  }
  it('shown: the percentage and the neutral sentence only, as text (no source, no colour-only signal)', async () => {
    await render({ shown: true, percent: 12 });
    const card = dom().querySelector('[data-similarity-percent]')!;
    expect(card.tagName).toBe('SECTION');
    expect(card.getAttribute('aria-label')).toBe('Similarity');
    expect(card.textContent!.replace(/\s+/g, ' ').trim()).toBe('Similarity: 12%. The share of your writing that matches other texts. Your teacher reviews it.');
    expect(card.querySelectorAll('a, button, mark').length).toBe(0);
  });
  it('0% is shown as 0%', async () => {
    await render({ shown: true, percent: 0 });
    expect(dom().textContent).toContain('Similarity: 0%.');
  });
  it('loads again when the submission changes (a new draft)', async () => {
    const calls: string[] = [];
    await render({ shown: true, percent: 5 }, calls);
    fixture.componentRef.setInput('refreshKey', 2);
    fixture.detectChanges(); await fixture.whenStable();
    expect(calls).toEqual(['s1', 's1']);
  });
});

describe('SimilarityPercentApiService', () => {
  let http: HttpTestingController;
  beforeEach(() => TestBed.configureTestingModule({ providers: [...httpTestingProviders] }));
  afterEach(() => http.verify());
  it("the student's own submission; a 404 is null (feature off or not theirs)", async () => {
    const api = TestBed.inject(SimilarityPercentApiService);
    http = TestBed.inject(HttpTestingController);
    const shown = api.forSubmission('s 1');
    const req = http.expectOne('http://localhost:5000/api/submissions/s%201/similarity');
    expect(req.request.method).toBe('GET');
    req.flush({ success: true, data: { shown: true, percent: 7 } });
    expect(await shown).toEqual({ shown: true, percent: 7 });
    const missing = api.forSubmission('s2');
    http.expectOne('http://localhost:5000/api/submissions/s2/similarity').flush({ success: false }, { status: 404, statusText: 'Not Found' });
    expect(await missing).toBeNull();
  });
  it('guests: the same answer through the guest link (the guest providers), with the guest token header', async () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [...httpTestingProviders, ...GUEST_STUDENT_PROVIDERS] });
    const access = TestBed.inject(GuestStudentAccess);
    access.submissionId = 'g1'; access.token = 'T'.repeat(43);
    const api = TestBed.inject(SimilarityPercentApiService);
    http = TestBed.inject(HttpTestingController);
    const shown = api.forSubmission('ignored');
    const req = http.expectOne('http://localhost:5000/api/guest/submissions/g1/similarity');
    expect(req.request.headers.get('X-Guest-Token')).toBe('T'.repeat(43));
    req.flush({ success: true, data: { shown: false } });
    expect(await shown).toEqual({ shown: false });
    const missing = api.forSubmission('ignored');
    http.expectOne('http://localhost:5000/api/guest/submissions/g1/similarity').flush({ success: false }, { status: 404, statusText: 'Not Found' });
    expect(await missing).toBeNull();
  });
});
