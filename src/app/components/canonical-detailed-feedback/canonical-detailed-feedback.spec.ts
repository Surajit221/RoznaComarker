import { ComponentFixture, TestBed } from '@angular/core/testing';
import { CanonicalDetailedFeedbackComponent } from './canonical-detailed-feedback';
import type { DetailedFeedbackDisplayModel } from '../../utils/detailed-feedback-display.util';

const model = (overrides: Partial<DetailedFeedbackDisplayModel> = {}): DetailedFeedbackDisplayModel => ({
  status: 'completed', message: null, retryLabel: 'Retry analysis', sourceHash: 'h', evaluationVersion: 'v', legacyAreas: [], legacyStrengths: [], legacyActionSteps: [],
  areasForImprovement: [{ id: 'a', category: 'GRAMMAR', title: 'Grammar', issueCount: 2, score: 20, maxScore: 25,
    explanation: 'Agreement is repeated.', dominantSymbols: ['AGR'], examples: [{ correctionId: 'c', symbol: 'AGR', symbolLabel: 'Agreement', quotedText: '<students learns>', message: 'Agreement', suggestedText: 'students learn' }] }],
  strengths: [{ id: 's', category: 'PRESENTATION', title: 'Presentation', score: 5, maxScore: 5, explanation: 'Readable.', evidence: ['OCR evidence'], provisional: true }],
  actionSteps: [{ id: 'x', priority: 1, category: 'GRAMMAR', action: 'Review agreement.', reason: 'Two issues.', relatedSymbols: ['AGR'], relatedCorrectionIds: ['c'] }],
  ...overrides
});

describe('CanonicalDetailedFeedbackComponent', () => {
  let fixture: ComponentFixture<CanonicalDetailedFeedbackComponent>;
  beforeEach(async () => { await TestBed.configureTestingModule({ imports: [CanonicalDetailedFeedbackComponent] }).compileComponents(); fixture = TestBed.createComponent(CanonicalDetailedFeedbackComponent); });

  it('renders rich evidence, badges, strengths and action steps safely', () => {
    fixture.componentInstance.model = model(); fixture.detectChanges(); const content = fixture.nativeElement.textContent;
    expect(content).toContain('Detailed Feedback & Suggestions'); expect(content).toContain('2 issues'); expect(content).toContain('20/25');
    expect(content).toContain('<students learns>'); expect(content).toContain('students learn'); expect(content).toContain('Agreement');
    expect(content).toContain('Evidence-based Strengths'); expect(content).toContain('Prioritized Action Steps');
    expect(fixture.nativeElement.querySelector('script')).toBeNull();
    expect(fixture.nativeElement.querySelector('[innerHTML]')).toBeNull();
  });

  it('"Hide error suggestions": an example without a suggestion keeps its quote and message, with no "Suggested:" line', () => {
    // detailed-feedback-display.util turns an absent suggestedText into ''.
    const area = { ...model().areasForImprovement[0], examples: [{ ...model().areasForImprovement[0].examples[0], suggestedText: '' }] };
    fixture.componentRef.setInput('model', model({ areasForImprovement: [area] })); fixture.detectChanges();
    const panel = fixture.nativeElement.querySelector('.evidence-panel') as HTMLElement;
    expect(panel.textContent).toContain('<students learns>');
    expect(panel.textContent).toContain('Agreement');
    expect(panel.querySelector('.suggestion')).toBeNull();
    expect(panel.textContent).not.toContain('Suggested');
  });

  it('with the teacher\'s criteria shown on the page, the cards have no built-in category score; everything else stays', () => {
    fixture.componentRef.setInput('model', model()); fixture.componentRef.setInput('categoryScoresVisible', false); fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.score-badge')).toBeNull();
    expect(fixture.nativeElement.textContent).not.toMatch(/20\/25|5\/5/);
    expect(fixture.nativeElement.textContent).toContain('2 issues');
    expect(fixture.nativeElement.textContent).toContain('Readable.');
  });

  it('a card with no score (a teacher-added category) has no score badge, and no "0/0"; its issue count stays', () => {
    const area = { ...model().areasForImprovement[0], id: 'v', category: 'VOCABULARY', title: 'Vocabulary', issueCount: 1, score: 0, maxScore: 0 };
    fixture.componentRef.setInput('model', model({ areasForImprovement: [area], strengths: [] })); fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.score-badge')).toBeNull();
    expect(fixture.nativeElement.textContent).not.toContain('0/0');
    expect(fixture.nativeElement.textContent).toContain('1 issue');
    expect(fixture.nativeElement.textContent).toContain('Vocabulary');
  });

  it('never renders a heading-only blank completed section', () => {
    fixture.componentInstance.model = model({ status: 'empty', message: 'No major improvement areas were identified.', areasForImprovement: [], actionSteps: [] });
    fixture.detectChanges(); expect(fixture.nativeElement.textContent).toContain('No major improvement areas were identified.');
  });
  it('renders unavailable counts alongside rubric guidance without claiming zero issues',()=>{
    const area={...model().areasForImprovement[0],issueCount:null,explanation:'',examples:[],dominantSymbols:[],evidenceKind:'holistic' as const};
    fixture.componentRef.setInput('model',model({message:'Rubric guidance only.',areasForImprovement:[area]}));
    fixture.detectChanges();const content=fixture.nativeElement.textContent;
    expect(content).toContain('Issues unavailable');expect(content).toContain('Rubric guidance only.');
    expect(content).not.toContain('0 issues');expect(content).not.toContain('null distinct issues');
  });

  it('hides all area and strength scores while keeping evidence, explanations and revision guidance', () => {
    fixture.componentRef.setInput('model', model());
    fixture.componentRef.setInput('marksVisible', false);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.score-badge')).toBeNull();
    const content = fixture.nativeElement.textContent;
    for (const text of ['Agreement is repeated.', '<students learns>', 'students learn', 'Readable.', 'OCR evidence', 'Review agreement.', '2 issues']) {
      expect(content).toContain(text);
    }
    expect(content).not.toContain('20/25'); expect(content).not.toContain('5/5');
  });

  it('renders explicit processing and blocked states while preserving manual Retry', () => {
    fixture.componentInstance.model = model({ status: 'processing', message: 'Preparing detailed feedback…', areasForImprovement: [], strengths: [], actionSteps: [] });
    fixture.detectChanges(); expect(fixture.nativeElement.textContent).toContain('Preparing detailed feedback');
    fixture.componentRef.setInput('model', model({ status: 'blocked', message: 'Detailed feedback is unavailable because the writing analysis did not complete.', areasForImprovement: [], strengths: [], actionSteps: [] }));
    fixture.componentRef.setInput('manualRetryAllowed', true); fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Detailed feedback is unavailable');
    expect(fixture.nativeElement.querySelector('button')?.textContent).toContain('Retry analysis');
  });

  it('renders the evaluation-only retry label supplied by canonical state', () => {
    fixture.componentInstance.model = model({ status: 'failed',
      message: 'Correction analysis completed, but scoring and detailed feedback could not be generated.',
      retryLabel: 'Retry scoring', areasForImprovement: [], strengths: [], actionSteps: [] });
    fixture.componentInstance.manualRetryAllowed = true;
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Correction analysis completed');
    expect(fixture.nativeElement.querySelector('button')?.textContent).toContain('Retry scoring');
  });

  it('renders exactly one heading and only the loading state while pending', () => {
    fixture.componentInstance.model = model({ status: 'processing', message: 'Preparing detailed feedback…',
      areasForImprovement: [], strengths: [], actionSteps: [] });
    fixture.detectChanges(); const content = fixture.nativeElement.textContent;
    expect(fixture.nativeElement.querySelectorAll('#canonical-feedback-title').length).toBe(1);
    expect(content).toContain('Preparing detailed feedback');
    expect(content).not.toContain('Areas for Improvement'); expect(content).not.toContain('Action Steps');
    expect(content).not.toContain('unavailable'); expect(fixture.nativeElement.querySelector('.feedback-card')).toBeNull();
  });

  it('renders completed persisted cards without loading or unavailable states', () => {
    fixture.componentInstance.model = model(); fixture.detectChanges(); const content = fixture.nativeElement.textContent;
    expect(fixture.nativeElement.querySelectorAll('.feedback-card').length).toBeGreaterThan(0);
    expect(content).toContain('students learn'); expect(content).not.toContain('Preparing detailed feedback');
    expect(content).not.toContain('unavailable');
  });
});

describe('CanonicalDetailedFeedbackComponent while the result is still being prepared', () => {
  it('waits with a neutral message, and after the maximum wait offers Reload, which asks again', async () => {
    const { BehaviorSubject } = await import('rxjs');
    const { CanonicalSubmissionResultCoordinator } = await import('../../services/canonical-submission-result-coordinator.service');
    const pollingState$ = new BehaviorSubject({ submissionId: 's', attempt: 3, running: true, timedOut: false, lastHttpStatus: 200 });
    const coordinator = { pollingState$, retry: jasmine.createSpy('retry') };
    await TestBed.configureTestingModule({ imports: [CanonicalDetailedFeedbackComponent], providers: [{ provide: CanonicalSubmissionResultCoordinator, useValue: coordinator }] }).compileComponents();
    const fixture = TestBed.createComponent(CanonicalDetailedFeedbackComponent);
    fixture.componentInstance.model = model({ status: 'processing', message: 'Preparing detailed feedback…', areasForImprovement: [], strengths: [], actionSteps: [] });
    fixture.detectChanges();
    const element: HTMLElement = fixture.nativeElement;
    expect(element.textContent).toContain('Preparing detailed feedback…');
    expect(element.textContent).not.toContain('out of date');
    expect(element.querySelector('[data-feedback-reload]')).toBeNull();
    pollingState$.next({ submissionId: 's', attempt: 40, running: false, timedOut: true, lastHttpStatus: 200 });
    fixture.detectChanges();
    const reload = element.querySelector<HTMLButtonElement>('[data-feedback-reload]')!;
    expect(reload.textContent).toContain('Reload');
    reload.click();
    expect(coordinator.retry).toHaveBeenCalledTimes(1);
  });
});
