import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpTestingController } from '@angular/common/http/testing';
import { HttpResponse } from '@angular/common/http';
import { By } from '@angular/platform-browser';
import { WritingModelApiService } from '../../../../../api/writing-model-api.service';
import { SimilarityPercentApiService } from '../../../../../api/similarity-percent-api.service';

import { MySubmissionPage } from './my-submission-page';
import { CorrectionOverlay } from '../../../../../components/correction-overlay/correction-overlay';
import { SubmissionPageReview } from '../../../../../components/submission-page-review/submission-page-review';
import { authenticatedUserProviders, httpTestingProviders, routedComponentProviders, verifyHttpRequestsAfterEach } from '../../../../../../testing/standalone-test-providers';
import { normalizeCanonicalResult } from '../../../../../utils/canonical-result-state.util';
import { CanonicalSubmissionResultCoordinator } from '../../../../../services/canonical-submission-result-coordinator.service';
import { buildAnnotationVisuals } from '../../../../../components/correction-overlay/annotation-geometry';

describe('MySubmissionPage', () => {
  afterEach(verifyHttpRequestsAfterEach);
  let component: MySubmissionPage;
  let fixture: ComponentFixture<MySubmissionPage>;

  function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((resolvePromise, rejectPromise) => {
      resolve = resolvePromise;
      reject = rejectPromise;
    });
    return { promise, resolve, reject };
  }

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [MySubmissionPage], providers: [
        ...routedComponentProviders({ classId: 'class-1', assignmentId: 'assignment-1', submissionId: 'submission-1' }),
        ...httpTestingProviders, ...authenticatedUserProviders('student'),
        { provide: WritingModelApiService, useValue: { forSubmission: async () => ({ available: false }) } },
        { provide: SimilarityPercentApiService, useValue: { forSubmission: async () => ({ shown: false }) } }
      ]
    })
    .compileComponents();

    fixture = TestBed.createComponent(MySubmissionPage);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
  it('loads a manually released model on draft 1 and after recreating the student results view', async () => {
    const api = spyOn(TestBed.inject(WritingModelApiService), 'forSubmission').and.resolveTo({ available: true, text: 'Released model.' });
    component.submission = { _id: 'submission-1', draftNumber: 1 } as NonNullable<typeof component.submission>;
    fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[data-writing-model-card]')?.textContent).toContain('Released model.');
    expect(fixture.nativeElement.querySelector('app-draft-comparison')).toBeNull();
    expect(api).toHaveBeenCalledOnceWith('submission-1');
    fixture.destroy();
    fixture = TestBed.createComponent(MySubmissionPage); component = fixture.componentInstance;
    component.submission = { _id: 'submission-1', draftNumber: 1 } as NonNullable<typeof component.submission>;
    fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[data-writing-model-card]')?.textContent).toContain('Released model.');
    expect(api.calls.count()).toBe(2);
  });
  // These names are also the keys of the built-in categories; they used to be shown as labels such as "Grammar & Mechanics".
  describe('View Rubric shows the teacher\'s criterion names exactly', () => {
    const NAMES = ['TASK RESPONSE', 'CONTENT', 'ORGANIZATION', 'GRAMMAR', 'VOCABULARY', 'MECHANICS', 'Grammar'];
    function openRubric(assignment: unknown, rubricDesigner: unknown): string {
      component.submission = { _id: 'submission-1', draftNumber: 1 } as NonNullable<typeof component.submission>;
      component.assignment = assignment as typeof component.assignment;
      component.feedback = { submissionId: 'submission-1', rubricDesigner } as unknown as typeof component.feedback;
      component.hasAssignmentRubric = true;
      component.openRubricDialog();
      fixture.detectChanges();
      expect(component.rubricDesigner?.criteria.map(row => row.title)).toEqual(NAMES);
      return document.body.textContent || '';
    }
    it('from the rubric copy kept with the result', () => {
      const text = openRubric({ _id: 'assignment-1', title: 'Essay' }, { title: 'Essay', levels: [{ title: 'High', maxPoints: 2 }],
        criteria: NAMES.map(title => ({ title, cells: ['Good'] })) });
      expect(text).toContain('MECHANICS');
      expect(text).not.toContain('Overall Rubric Score');
      expect(text).not.toContain('Grammar & Mechanics');
    });
    it('from the assignment rubric', () => {
      openRubric({ _id: 'assignment-1', title: 'Essay', rubrics: { criteria: NAMES.map(name => ({ name, levels: [{ title: 'High', score: 2, description: 'Good' }] })) } }, null);
    });
  });
  describe('Assignment block', () => {
    const brief = () => fixture.nativeElement.querySelector('[data-assignment-brief]') as HTMLElement;
    function show(instructions: unknown, title = 'Weekend essay') {
      component.submission = { _id: 'submission-1', draftNumber: 1, assignment: { _id: 'assignment-1', title } } as unknown as NonNullable<typeof component.submission>;
      component.assignment = { _id: 'assignment-1', title, instructions } as unknown as typeof component.assignment;
      component.classTitle = 'Writing 7B';
      fixture.detectChanges();
    }
    it('shows the title, the class and the description, as plain text with its line breaks', () => {
      show('Write about your weekend.\nUse the past tense <b>and</b> 150 words.');
      expect(brief().querySelector('h2')!.textContent).toBe('Assignment');
      expect(brief().textContent).toContain('Weekend essay');
      expect(brief().textContent).toContain('Class: Writing 7B');
      const text = brief().querySelector('[data-assignment-description]') as HTMLElement;
      expect(text.textContent).toBe('Write about your weekend.\nUse the past tense <b>and</b> 150 words.');
      expect(text.querySelector('b')).toBeNull();
      expect(['pre-line', 'pre-wrap']).toContain(getComputedStyle(text).whiteSpace);   // line breaks kept, long lines wrap
    });
    it('no description (missing, empty or spaces): no Description heading and no empty text', () => {
      for (const value of [undefined, '', '  \n ']) {
        show(value);
        expect(brief().querySelector('[data-assignment-description]')).toBeNull();
        expect(brief().textContent).not.toContain('Description');
      }
    });
    it('guest page (the submission carries the assignment as an id): the title comes from the loaded assignment', () => {
      component.submission = { _id: 'submission-1', draftNumber: 1, assignment: 'assignment-1' } as unknown as NonNullable<typeof component.submission>;
      component.assignment = { _id: 'assignment-1', title: 'Guest Essay', instructions: 'Describe your town.' } as unknown as typeof component.assignment;
      fixture.detectChanges();
      expect(brief().querySelector('.assignment-brief__title')!.textContent).toBe('Guest Essay');
    });
    it('long text wraps inside the block (no horizontal overflow)', () => {
      show('word'.repeat(600));
      const text = brief().querySelector('[data-assignment-description]') as HTMLElement;
      expect(getComputedStyle(text).overflowWrap).toBe('anywhere');
      expect(brief().scrollWidth).toBeLessThanOrEqual(brief().clientWidth + 1);
    });
  });
  it('similarity: the overall percentage when the teacher shows it, nothing when hidden, and never in the teacher preview', async () => {
    const api = spyOn(TestBed.inject(SimilarityPercentApiService), 'forSubmission').and.resolveTo({ shown: true, percent: 12 });
    component.submission = { _id: 'submission-1', draftNumber: 1 } as NonNullable<typeof component.submission>;
    fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges();
    expect(api).toHaveBeenCalledOnceWith('submission-1');
    expect(fixture.nativeElement.querySelector('[data-similarity-percent]')?.textContent?.replace(/\s+/g, ' ').trim())
      .toBe('Similarity: 12%. The share of your writing that matches other texts. Your teacher reviews it.');
    api.and.resolveTo({ shown: false });
    component.submission = { _id: 'submission-2', draftNumber: 1 } as NonNullable<typeof component.submission>;
    fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[data-similarity-percent]')).toBeNull();
    (component as unknown as { preview: boolean }).preview = true;
    api.and.resolveTo({ shown: true, percent: 12 });
    fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('app-similarity-percent-card')).toBeNull();
  });
  it('asks the API on draft 1 but renders no unreleased text', async () => {
    const api = spyOn(TestBed.inject(WritingModelApiService), 'forSubmission').and.resolveTo({ available: false });
    component.submission = { _id: 'submission-1', draftNumber: 1 } as NonNullable<typeof component.submission>;
    fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges();
    expect(api).toHaveBeenCalledOnceWith('submission-1');
    expect(fixture.nativeElement.querySelector('[data-writing-model-card]')).toBeNull();
  });
  it('the By line shows the teacher\'s name, never an email', () => {
    const author = (assignment: unknown) => { (component as unknown as { submission: unknown }).submission = { assignment, student: { displayName: 'Student', email: 's@example.com' } }; return component.submissionAuthor; };
    expect(author({ teacherDisplayName: 'Ms Rahman' })).toBe('Ms Rahman');
    expect(author({ teacher: { email: 't@example.com' } })).toBe('Your teacher');
    expect(author({ teacherDisplayName: 't@example.com' })).toBe('Your teacher');
    expect(author('assignment-id')).toBe('Your teacher');   // a guest's presentation has the id only
  });
  it('does not start polling for a fresh persisted result',()=>{
    const start=spyOn(TestBed.inject(CanonicalSubmissionResultCoordinator),'start');
    component.submission={_id:'submission-1',ocrStatus:'completed'} as NonNullable<typeof component.submission>;
    component.canonicalResultState=normalizeCanonicalResult({terminal:true,processingActive:false,automaticPollingAllowed:false,
      correctionStatus:'completed',semanticStatus:'completed',evaluationStatus:'completed',detailedFeedbackStatus:'completed'});
    (component as unknown as {syncOcrPolling():void}).syncOcrPolling();
    expect(start).not.toHaveBeenCalled();
  });
  it('resumes the server stage on refresh and skips progress for a stored completed result',()=>{
    component.canonicalResultState=normalizeCanonicalResult({processingActive:true,terminal:false,
      processingProgress:{status:'processing',stage:'evaluation',percent:80,message:'Calculating the score and rubric',active:true,failed:false,completed:false}});
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('app-analysis-progress [role="progressbar"]').getAttribute('aria-valuenow')).toBe('80');
    component.canonicalResultState=normalizeCanonicalResult({processingActive:false,terminal:true,semanticStatus:'completed',evaluationStatus:'completed',
      detailedFeedbackStatus:'completed',processingProgress:{status:'completed',stage:'completed',percent:100,message:'Result ready',active:false,failed:false,completed:true}});
    fixture.detectChanges();expect(fixture.nativeElement.querySelector('app-analysis-progress section')).toBeNull();
  });
  it('shows provisional exact source and suppresses final assessment when source review is required', () => {
    component.submission = { _id:'submission-1',sourceFidelity:{mode:'astra_verified',status:'OCR_UNCERTAIN',
      assessmentAllowed:false,transcriptExact:'  sence\nSocial  ',pages:[]} } as unknown as NonNullable<typeof component.submission>;
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.source-text').textContent).toBe('  sence\nSocial  ');
    expect(fixture.nativeElement.textContent).toContain('Source review required');
    expect(fixture.nativeElement.querySelector('.submission-review-page')).toBeNull();
  });
  it('retains the API render target instead of drawing the broader evidence span', async () => {
    component.submission = { _id: 'submission-1' } as NonNullable<typeof component.submission>;
    const internals = component as unknown as { ensureWritingCorrectionsLegendLoaded(): Promise<void>;
      getOcrPayload(id: string, reason: string): Promise<unknown>; loadOcrCorrections(id: string): Promise<unknown> };
    spyOn(internals, 'ensureWritingCorrectionsLegendLoaded').and.resolveTo();
    const words = [{ id: 'w1', text: 'time', bbox: { x: 10, y: 40, w: 10, h: 5 } },
      { id: 'w2', text: 'time', bbox: { x: 70, y: 40, w: 10, h: 5 } }];
    const correction = { id: 'c1', fileId: 'file-a', page: 1, symbol: 'SP', category: 'MECHANICS',
      wordIds: ['w1', 'w2'], evidenceWordIds: ['w1', 'w2'], message: 'Frozen message', suggestedText: 'Frozen suggestion',
      bboxList: [words[0].bbox], visualTarget: { version: 1 as const, wordIds: ['w2'], anchors: [] },
      renderTarget: { version: 1 as const, source: 'visualTarget' as const, wordIds: ['w2'], anchors: [], boxes: [words[1].bbox] } };
    const payload = { success: true, data: { ocrStatus: 'completed', correctionStatus: 'completed',
      ocr: [{ fileId: 'file-a', pageNumber: 1, words }], corrections: [correction], score: 72 } };
    const before = JSON.stringify(payload);
    spyOn(internals, 'getOcrPayload').and.resolveTo(payload);
    await internals.loadOcrCorrections('submission-1');
    expect(component.annotations).toHaveSize(1);
    const mapped = component.annotations[0];
    expect(mapped.renderTarget).toBe(correction.renderTarget);
    expect(mapped.visualTarget).toBe(correction.visualTarget);
    expect(mapped.evidenceWordIds).toBe(correction.evidenceWordIds);
    expect(mapped.wordIds).toEqual(correction.wordIds);
    const [visual] = buildAnnotationVisuals(component.annotations, words, 1, 600, 800);
    expect(visual.segments).toHaveSize(1);
    expect(visual.segments[0].left).toBeGreaterThan(69);
    expect(JSON.stringify(payload)).toBe(before);
  });
  it('renders the shared raster review for PDF uploads and retains original PDF access', () => {
    spyOnProperty(component, 'isPdfUpload', 'get').and.returnValue(true);
    component.isUploadedFile = true;
    const imageUrl = '/files/submissions/00000000-0000-0000-0000-000000000001.jpg';
    component.transcriptPageViews = [{ key: 'pdf:1', fileId: 'pdf', pageNumber: 1, displayNumber: 1,
      imageUrl, words: [], annotations: [], text: 'Page one', status: 'ready' }];
    fixture.detectChanges();
    expect(fixture.debugElement.query(By.directive(SubmissionPageReview))).toBeTruthy();
    expect(fixture.nativeElement.textContent).toContain('Open Original PDF');
    TestBed.inject(HttpTestingController).expectOne(req => req.url.endsWith(imageUrl)).flush(new Blob(['page']));
  });

  it('resets student sections independently for a new submission', () => {
    (component as any).resetSectionStates();
    expect(component.scoreState).toBe('loading');
    expect(component.transcriptState).toBe('loading');
    expect(component.correctionsState).toBe('loading');
    expect(component.feedbackState).toBe('loading');
    expect(component.aiFeedbackState).toBe('loading');
  });

  it('preserves valid loaded zero corrections', () => {
    component.correctionsState = 'loaded';
    component.feedback = { correctionStatistics: { content: 0, grammar: 0, organization: 0, vocabulary: 0, mechanics: 0 } } as any;
    expect(component.contentIssuesCount).toBe(0);
    expect(component.grammarIssuesCount).toBe(0);
  });

  it('allows feedback to remain loading after transcript content is ready', () => {
    component.transcriptState = 'loaded';
    component.feedbackState = 'loading';
    expect(component.transcriptState).toBe('loaded');
    expect(component.feedbackState).toBe('loading');
  });

  it('shares one OCR network request and invalidates it only when source identity changes', async () => {
    const http = TestBed.inject(HttpTestingController);
    component.submission = { _id: 'submission-1', correctionSourceHash: 'source-1' } as any;
    const first = (component as any).getOcrPayload('submission-1', 'initial');
    const shared = (component as any).getOcrPayload('submission-1', 'tab');
    const request = http.expectOne((candidate) => candidate.url.endsWith('/submissions/submission-1/ocr-corrections'));
    expect(request.request.urlWithParams).not.toContain('fileId=');
    request.flush({ success: true, data: { processing: false, ocrStatus: 'completed', ocr: [], corrections: [] } });
    await Promise.all([first, shared]);
    await (component as any).getOcrPayload('submission-1', 'tab');
    http.expectNone((candidate) => candidate.url.includes('/ocr-corrections'));

    (component.submission as any).correctionSourceHash = 'source-2';
    const changed = (component as any).getOcrPayload('submission-1', 'initial');
    http.expectOne((candidate) => candidate.url.endsWith('/submissions/submission-1/ocr-corrections'))
      .flush({ success: true, data: { processing: false, ocrStatus: 'completed', ocr: [], corrections: [] } });
    await changed;
  });

  it('does not permanently cache a processing OCR response and applies the later completed state', async () => {
    const http = TestBed.inject(HttpTestingController);
    component.submission = { _id: 'submission-1', ocrStatus: 'processing' } as any;
    const first = (component as any).getOcrPayload('submission-1', 'initial');
    http.expectOne((request) => request.url.includes('/ocr-corrections')).flush({
      success: true, data: { processing: true, ocrStatus: 'processing', ocr: [], corrections: [] }
    });
    await first;

    const second = (component as any).getOcrPayload('submission-1', 'completion');
    http.expectOne((request) => request.url.includes('/ocr-corrections')).flush({
      success: true, data: { processing: false, ocrStatus: 'completed', correctionSourceHash: 'source-2',
        ocr: [{ fileId: 'file-1', pageNumber: 1, text: 'Completed transcript', words: [] }], corrections: [] }
    });
    const completed = await second;
    (component as any).applyOcrPayloadState('submission-1', completed.data);
    expect(component.ocrStatus).toBe('completed');
    expect(component.isOcrPending).toBeFalse();
  });

  it('reconciles completed multi-page OCR state and renders both transcript pages ready', async () => {
    const http = TestBed.inject(HttpTestingController);
    component.submission = { _id: 'submission-1', ocrStatus: 'processing', correctionStatus: 'processing' } as any;
    component.submissionFileIds = ['file-1', 'file-2'];
    spyOn<any>(component, 'ensureWritingCorrectionsLegendLoaded').and.resolveTo();
    const corrections = (component as any).loadOcrCorrections('submission-1');
    const transcript = (component as any).loadCompleteTranscript('submission-1');
    const request = http.expectOne((candidate) => candidate.url.includes('/ocr-corrections'));
    request.flush({ success: true, data: { processing: false, ocrStatus: 'completed', correctionStatus: 'completed',
      semanticStatus: 'completed', correctionSourceHash: 'source-complete',
      statistics: { content: 6, grammar: 37, organization: 2, vocabulary: 5, mechanics: 4, total: 54 },
      corrections: [], ocr: [
        { fileId: 'file-1', pageNumber: 1, text: 'Submitted Page 1', words: [] },
        { fileId: 'file-2', pageNumber: 1, text: 'Submitted Page 2', words: [] }
      ] } });
    await Promise.all([corrections, transcript]);

    expect(component.ocrStatus).toBe('completed');
    expect(component.isOcrPending).toBeFalse();
    expect(component.submission?.correctionStatus).toBe('completed');
    expect(component.transcriptPageViews.map((page) => page.status)).toEqual(['ready', 'ready']);
    expect(component.transcriptPageViews.map((page) => page.text)).toEqual(['Submitted Page 1', 'Submitted Page 2']);
    expect((component.submission as any).correctionSourceHash).toBe('source-complete');
    expect(component.submission?.correctionStatistics?.grammar).toBe(37);
    component.transcriptState = 'loaded';
    component.isUploadedFile = false;
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Submitted Page 1');
    expect(fixture.nativeElement.textContent).toContain('Submitted Page 2');
    expect(fixture.nativeElement.textContent).not.toContain('OCR is processing your file...');
    expect(fixture.nativeElement.textContent).not.toContain("Preparing this page's transcript...");
  });

  it('does not let an old OCR response mutate a newly selected submission', async () => {
    const http = TestBed.inject(HttpTestingController);
    component.submission = { _id: 'old-submission', ocrStatus: 'processing' } as any;
    component.submissionFileIds = ['old-file'];
    const loading = (component as any).loadCompleteTranscript('old-submission');
    const request = http.expectOne((candidate) => candidate.url.includes('/old-submission/ocr-corrections'));
    component.submission = { _id: 'new-submission', ocrStatus: 'processing' } as any;
    request.flush({ success: true, data: { processing: false, ocrStatus: 'completed',
      ocr: [{ fileId: 'old-file', pageNumber: 1, text: 'Old transcript', words: [] }], corrections: [] } });
    await loading;
    expect(component.submission!._id).toBe('new-submission');
    expect(component.submission!.ocrStatus).toBe('processing');
    expect(component.transcriptPageViews).toEqual([]);
  });

  it('keeps intermediate polling scoped to feedback until completion', async () => {
    component.submission = { _id: 'submission-1', ocrStatus: 'completed' } as any;
    const submissionRefresh = spyOn((component as any).submissionApi, 'getMySubmissionByAssignmentId');
    const ocr = spyOn<any>(component, 'loadOcrCorrections');
    const transcript = spyOn<any>(component, 'loadCompleteTranscript');
    const writing = spyOn<any>(component, 'refreshWritingCorrections');
    spyOn((component as any).feedbackApi, 'getSubmissionFeedback').and.resolveTo({
      submissionId: 'submission-1', evaluationStatus: 'processing', detailedFeedbackStatus: 'processing',
      processingActive: true, automaticPollingAllowed: true, terminal: false
    });

    const snapshot = await (component as any).refreshCanonicalResult('submission-1', 1);

    expect(snapshot.canonical.evaluationStatus).toBe('processing');
    expect(submissionRefresh).not.toHaveBeenCalled();
    expect(ocr).not.toHaveBeenCalled();
    expect(transcript).not.toHaveBeenCalled();
    expect(writing).not.toHaveBeenCalled();
  });

  for (const evaluationStatus of ['completed', 'failed']) {
  it(`performs one two-page OCR reconciliation when ${evaluationStatus} feedback overtakes stale OCR state`, async () => {
    const http = TestBed.inject(HttpTestingController);
    component.assignmentId = 'assignment-1';
    component.submission = { _id: 'submission-1', ocrStatus: 'processing' } as any;
    component.submissionFileIds = ['file-1', 'file-2'];
    spyOn<any>(component, 'ensureWritingCorrectionsLegendLoaded').and.resolveTo();
    spyOn<any>(component, 'refreshSubmissionPreviewUrls').and.resolveTo();
    spyOn((component as any).submissionApi, 'getMySubmissionByAssignmentId').and.resolveTo({
      _id: 'submission-1', assignment: 'assignment-1', ocrStatus: 'completed', correctionSourceHash: 'source-final',
      files: [{ _id: 'file-1', url: '/files/submissions/file-1.jpg' },
        { _id: 'file-2', url: '/files/submissions/file-2.jpg' }]
    } as any);
    spyOn<any>(component, 'refreshWritingCorrections').and.resolveTo();
    spyOn((component as any).feedbackApi, 'getSubmissionFeedback').and.resolveTo({
      submissionId: 'submission-1', overallScore: evaluationStatus === 'completed' ? 67 : null,
      evaluationStatus, ocrStatus: 'completed', correctionStatus: 'completed', semanticStatus: 'completed',
      detailedFeedbackStatus: evaluationStatus === 'completed' ? 'completed' : 'stale',
      processingActive: false, automaticPollingAllowed: false, terminal: true
    });
    const completed = (component as any).refreshCanonicalResult('submission-1', 1);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    http.expectOne((candidate) => candidate.url.includes('/ocr-corrections')).flush({ success: true, data: {
      processing: false, ocrStatus: 'completed', correctionStatus: 'completed', correctionSourceHash: 'source-final',
      statistics: { content: 6, grammar: 37, organization: 2, vocabulary: 5, mechanics: 4, total: 54 },
      corrections: [], ocr: [{ fileId: 'file-1', pageNumber: 1, text: 'Final transcript page one', words: [] },
        { fileId: 'file-2', pageNumber: 1, text: 'Final transcript page two', words: [] }]
    } });
    await completed;
    await (component as any).refreshCanonicalResult('submission-1', 2);
    http.expectNone((candidate) => candidate.url.includes('/ocr-corrections'));
    expect(component.feedback?.overallScore).toBe(evaluationStatus === 'completed' ? 67 : null);
    expect(component.ocrStatus).toBe('completed');
    expect(component.transcriptPageViews.map(page => page.status)).toEqual(['ready', 'ready']);
    expect((component as any).submissionApi.getMySubmissionByAssignmentId).toHaveBeenCalledTimes(1);
    expect(component.isOcrPending).toBeFalse();
    expect((component as any).isOcrPolling).toBeFalse();
    component.isUploadedFile = false;
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Final transcript page one');
    expect(fixture.nativeElement.textContent).toContain('Final transcript page two');
    expect(fixture.nativeElement.textContent).not.toContain('OCR is processing your file');
    expect(fixture.nativeElement.textContent).not.toContain('saved feedback is out of date');
    if (evaluationStatus === 'failed') expect(fixture.nativeElement.textContent).toContain('Score unavailable');
  });
  }

  it('keeps activeAnnotations reference stable until its source or selected file changes', () => {
    component.submissionFileIds = ['file-1', 'file-2'];
    component.activeFileIndex = 0;
    component.annotations = [
      { _id: 'a1', fileId: 'file-1', symbol: 'AGR' },
      { _id: 'a2', fileId: 'file-2', symbol: 'P' }
    ] as any;

    const first = component.activeAnnotations;
    expect(component.activeAnnotations).toBe(first);
    component.feedbackState = 'loading';
    fixture.detectChanges();
    expect(component.activeAnnotations).toBe(first);

    component.activeFileIndex = 1;
    const secondFile = component.activeAnnotations;
    expect(secondFile).not.toBe(first);
    expect(secondFile.map((annotation) => annotation._id)).toEqual(['a2']);

    component.annotations = [...component.annotations];
    expect(component.activeAnnotations).not.toBe(secondFile);
  });

  it('does not start polling when reopening a completed unchanged submission', () => {
    component.submission = { _id: 'submission-1', ocrStatus: 'completed' } as any;
    component.canonicalResultState = normalizeCanonicalResult({
      evaluationStatus: 'completed', detailedFeedbackStatus: 'completed', evaluationCurrent: true,
      processingActive: false, automaticPollingAllowed: false, terminal: true
    });
    const start = spyOn((component as any).resultCoordinator, 'start');

    (component as any).syncOcrPolling();

    expect(start).not.toHaveBeenCalled();
    expect(component.isOcrPolling).toBeFalse();
  });

  it('renders completed feedback while the initial OCR request is still slow', async () => {
    const http = TestBed.inject(HttpTestingController);
    component.submission = { _id: 'submission-1', correctionSourceHash: 'source-1' } as any;
    (component as any).loadSeq = 7;
    const slowOcr = (component as any).getOcrPayload('submission-1', 'initial');
    const request = http.expectOne((candidate) => candidate.url.includes('/ocr-corrections'));
    spyOn((component as any).feedbackApi, 'getSubmissionFeedback').and.resolveTo({
      submissionId: 'submission-1', overallScore: 93, evaluationStatus: 'completed',
      detailedFeedbackStatus: 'completed', evaluationCurrent: true,
      processingActive: false, automaticPollingAllowed: false, terminal: true
    });

    await (component as any).loadAndApplyFeedback('submission-1', 7, 'initial');

    expect(component.feedback?.overallScore).toBe(93);
    expect(component.scoreState).toBe('loaded');
    request.flush({ success: true, data: { ocr: [], corrections: [] } });
    await slowOcr;
  });

  it('component destruction stops polling and clears request caches', () => {
    const stop = spyOn((component as any).resultCoordinator, 'stop');
    (component as any).ocrPayloadCache.set('submission-1:source-1', {});
    component.isOcrPolling = true;

    component.ngOnDestroy();

    expect(stop).toHaveBeenCalled();
    expect(component.isOcrPolling).toBeFalse();
    expect((component as any).ocrPayloadCache.size).toBe(0);
  });

  it('keeps one canonical result tree and state across viewport changes', () => {
    component.canonicalResultState = normalizeCanonicalResult({
      submissionId: 'submission-1', correctionStatus: 'completed', semanticStatus: 'completed',
      evaluationStatus: 'completed', detailedFeedbackStatus: 'completed', statisticsCompleteness: 'canonical',
      correctionStatistics: { content: 0, grammar: 4, organization: 0, vocabulary: 0, mechanics: 2 },
      overallScore: 36.5, grade: 'F', processingActive: false, automaticPollingAllowed: false, terminal: true
    });
    component.scoreState = 'loaded';
    component.statisticsState = 'loaded';
    component.correctionsState = 'loaded';
    component.isUploadedFile = false;
    component.teacherComment = 'Canonical teacher comment';
    component.hasAssignmentRubric = true;
    component.feedbackForm.patchValue({ message: component.teacherComment });

    const snapshot = () => ({
      state: component.canonicalResultState,
      score: component.overallScoreText,
      grade: component.gradeLabel,
      counts: [component.contentIssuesDisplay, component.grammarIssuesDisplay,
        component.organizationIssuesDisplay, component.vocabularyIssuesDisplay, component.mechanicsIssuesDisplay],
      comment: component.feedbackForm.value.message
    });
    fixture.detectChanges();
    const desktop = snapshot();
    window.dispatchEvent(new Event('resize'));
    fixture.detectChanges();
    const mobile = snapshot();

    expect(mobile).toEqual(desktop);
    expect(mobile.counts).toEqual([0, 4, 0, 0, 2]);
    expect(fixture.nativeElement.textContent).toContain('Download Feedback PDF');
    expect(fixture.nativeElement.textContent).toContain('View Rubric');
    expect(fixture.nativeElement.textContent).toContain('Teacher Comments');
    expect(fixture.nativeElement.querySelector('app-adaptive-writing-studio')).toBeTruthy();
    expect(fixture.nativeElement.querySelectorAll('.submission-review-page').length).toBe(1);
    expect(fixture.nativeElement.textContent).toContain('Correction Statistics');
    expect(fixture.nativeElement.textContent).toContain('Correction Legend');
  });

  it('shows evaluation-specific wording without exposing a student retry action', async () => {
    component.submission = { _id: 'submission-1' } as any;
    component.canonicalResultState = normalizeCanonicalResult({ correctionStatus: 'completed', semanticStatus: 'completed',
      correctionSourceHash: 'fresh-hash', statisticsCompleteness: 'canonical',
      correctionStatistics: { content: 0, grammar: 5, organization: 0, vocabulary: 0, mechanics: 3 },
      evaluationStatus: 'failed', detailedFeedbackStatus: 'blocked', manualRetryAllowed: true, terminal: true });
    component.scoreState = 'error'; component.feedbackState = 'error'; component.aiFeedbackState = 'error';
    component.isUploadedFile = false;
    for (const width of [1440, 390]) {
      window.dispatchEvent(new Event(width > 1024 ? 'resize' : 'orientationchange')); fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Scoring and detailed feedback could not be completed. Your transcription and corrections are still available.');
      expect(fixture.nativeElement.textContent).not.toContain('Retry scoring');
    }
    expect((component as any).retryCanonicalAnalysis).toBeUndefined();
  });

  it('passes only the selected page annotations to the shared correction overlay', () => {
    component.submissionFileUrls = ['image-1.jpg'];
    component.submissionFileIds = ['file-1'];
    component.annotations = [{ _id: 'student-a-1', fileId: 'file-1' }] as any;
    fixture.detectChanges();

    const overlay = fixture.debugElement.query(By.directive(CorrectionOverlay))
      .componentInstance as CorrectionOverlay;
    expect((overlay.annotations || []).map((annotation) => annotation._id)).toEqual(['student-a-1']);
  });

  it('keeps shared thumbnails after the uploaded image and before AI feedback', () => {
    component.submissionFileUrls = ['image-1.jpg', 'image-2.jpg'];
    component.submissionPreviewUrls = ['blob:image-1', 'blob:image-2'];
    fixture.detectChanges();

    const overlay = fixture.nativeElement.querySelector('app-correction-overlay') as HTMLElement;
    const thumbnails = fixture.nativeElement.querySelector('.submission-thumbs') as HTMLElement;
    const aiFeedback = fixture.nativeElement.querySelector('#ai-feedback-section') as HTMLElement;

    expect(overlay.compareDocumentPosition(thumbnails) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(thumbnails.compareDocumentPosition(aiFeedback) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(thumbnails.querySelectorAll('.submission-thumb').length).toBe(2);
    expect([...thumbnails.querySelectorAll('img')].every((image) => image.getAttribute('loading') === 'lazy')).toBeTrue();
  });

  it('changes only student viewer state and preserves feedback/adaptive state on image selection', async () => {
    const savedFeedback = { submissionId: 'submission-1', overallScore: 91 } as any;
    const savedAdaptive = [{ skill: 'grammar', score: 91 }] as any;
    component.submission = { _id: 'submission-1' } as any;
    component.submissionFileUrls = ['image-1.jpg', 'image-2.jpg'];
    component.feedback = savedFeedback;
    component.adaptiveSkillScores = savedAdaptive;
    spyOn<any>(component, 'setUploadedFileUrl').and.resolveTo();
    const loadCorrections = spyOn<any>(component, 'loadOcrCorrections').and.resolveTo(true);
    const refreshCorrections = spyOn<any>(component, 'refreshWritingCorrections').and.resolveTo();
    const loadFeedback = spyOn((component as any).feedbackApi, 'getSubmissionFeedback');

    component.onSelectSubmissionImage(0);
    expect((component as any).setUploadedFileUrl).not.toHaveBeenCalled();

    component.onSelectSubmissionImage(1);
    await Promise.resolve();
    await Promise.resolve();

    expect(component.activeFileIndex).toBe(1);
    expect(component.feedback).toBe(savedFeedback);
    expect(component.adaptiveSkillScores).toBe(savedAdaptive);
    expect(loadCorrections).not.toHaveBeenCalled();
    expect(refreshCorrections).not.toHaveBeenCalled();
    expect(loadFeedback).not.toHaveBeenCalled();

    component.onSelectSubmissionImage(0);
    await Promise.resolve();
    expect(component.activeFileIndex).toBe(0);
    expect(loadCorrections).not.toHaveBeenCalled();
    expect(refreshCorrections).not.toHaveBeenCalled();
    expect(loadFeedback).not.toHaveBeenCalled();
  });

  it('never exposes a protected raw image URL while the authenticated blob fetch is pending', async () => {
    const request = deferred<string>();
    spyOn<any>(component, 'fetchAsObjectUrl').and.returnValue(request.promise);

    const pending = (component as any).setUploadedFileUrl('/files/submissions/test.jpg');
    fixture.detectChanges();
    const overlay = fixture.debugElement.query(By.directive(CorrectionOverlay)).componentInstance as CorrectionOverlay;

    expect(component.uploadedFileUrl).toBeNull();
    expect(component.imageMediaState).toBe('fetching');
    expect(overlay.imageUrl).toBeNull();
    expect(overlay.mediaState).toBe('fetching');
    expect(fixture.nativeElement.querySelector('app-correction-overlay img')).toBeNull();

    request.resolve('blob:authenticated-image');
    await pending;
    fixture.detectChanges();
    expect(component.uploadedFileUrl).toBe('blob:authenticated-image');
    expect(overlay.imageUrl).toBe('blob:authenticated-image');
  });

  it('shows a genuine authenticated-fetch failure without falling back to the protected URL', async () => {
    spyOn<any>(component, 'fetchAsObjectUrl').and.rejectWith(new Error('unauthorized'));

    await (component as any).setUploadedFileUrl('/files/submissions/test.jpg');
    fixture.detectChanges();
    const overlay = fixture.debugElement.query(By.directive(CorrectionOverlay)).componentInstance as CorrectionOverlay;

    expect(component.uploadedFileUrl).toBeNull();
    expect(component.imageMediaState).toBe('error');
    expect(overlay.imageUrl).toBeNull();
    expect(overlay.mediaState).toBe('error');
    expect(fixture.nativeElement.querySelector('app-correction-overlay img')).toBeNull();
  });

  it('ignores and revokes a stale image response when a newer file wins the race', async () => {
    const first = deferred<string>();
    const second = deferred<string>();
    const revoke = spyOn(URL, 'revokeObjectURL');
    spyOn<any>(component, 'fetchAsObjectUrl').and.returnValues(first.promise, second.promise);

    const firstLoad = (component as any).setUploadedFileUrl('/files/submissions/a.jpg');
    const secondLoad = (component as any).setUploadedFileUrl('/files/submissions/b.jpg');
    second.resolve('blob:b');
    await secondLoad;
    first.resolve('blob:a');
    await firstLoad;

    expect(component.uploadedFileUrl).toBe('blob:b');
    expect(revoke).toHaveBeenCalledWith('blob:a');
  });

  it('loads many private thumbnails independently and reuses an unchanged preview signature', async () => {
    const http = TestBed.inject(HttpTestingController);
    const create = spyOn(URL, 'createObjectURL').and.callFake((source) =>
      `blob:${source instanceof Blob ? source.size : 0}`);
    const urls = Array.from({ length: 6 }, (_, index) => `/files/submissions/${index}.jpg`);
    const pending = (component as any).refreshSubmissionPreviewUrls(urls);
    for (let index = 0; index < urls.length; index += 1) {
      const request = http.expectOne((candidate) => candidate.url.endsWith(urls[index]));
      if (index === 2) request.error(new ProgressEvent('network-error'));
      else request.event(new HttpResponse({ status: 200, body: new Blob([String(index)]) }));
    }
    await pending;
    expect(component.submissionPreviewUrls).toHaveSize(6);
    expect(component.submissionPreviewUrls[2]).toBe('');
    expect(component.submissionPreviewUrls.filter(Boolean)).toHaveSize(5);
    expect(create).toHaveBeenCalledTimes(5);

    await (component as any).refreshSubmissionPreviewUrls([...urls]);
    http.expectNone(() => true);
    expect(create).toHaveBeenCalledTimes(5);

    await (component as any).setUploadedFileUrl(urls[0]);
    http.expectNone(() => true);
    expect(create).toHaveBeenCalledTimes(6);

    const retry = (component as any).setUploadedFileUrl(urls[0], true);
    http.expectOne((candidate) => candidate.url.endsWith(urls[0]))
      .event(new HttpResponse({ status: 200, body: new Blob(['retry']) }));
    await retry;
    expect(create).toHaveBeenCalledTimes(7);
  });

  it('revokes active and thumbnail object URLs on destroy', () => {
    const revoke = spyOn(URL, 'revokeObjectURL');
    (component as any).objectUrls = ['blob:active'];
    (component as any).previewObjectUrls = ['blob:thumb-1', 'blob:thumb-2'];
    component.ngOnDestroy();
    expect(revoke.calls.allArgs().map(([url]) => url)).toEqual(jasmine.arrayWithExactContents([
      'blob:active', 'blob:thumb-1', 'blob:thumb-2'
    ]));
  });

  it('invalidates Draft 1 derived state when the same submission id receives Draft 2 files', () => {
    spyOn<any>(component, 'refreshSubmissionPreviewUrls').and.resolveTo();
    const draft1 = { _id: 'same-submission', ocrJobId: 'job-1', submittedAt: '2026-08-10T00:00:00Z',
      files: [{ _id: 'old-1', url: '/uploads/submissions/old-1.png' }, { _id: 'old-2', url: '/uploads/submissions/old-2.png' }] } as any;
    const draft2 = { _id: 'same-submission', ocrJobId: 'job-2', submittedAt: '2026-08-11T00:00:00Z',
      files: [{ _id: 'new-1', url: '/uploads/submissions/new-1.png' }] } as any;
    (component as any).applyCanonicalDraft(draft1, false);
    component.activeFileIndex = 1;
    component.annotations = [{ _id: 'old-correction', fileId: 'old-2' }] as any;
    (component as any).canonicalWritingCorrections = [{ id: 'old-correction', fileId: 'old-2' }];
    component.transcriptPageViews = [{ key: 'old-2:1' }] as any;

    expect((component as any).applyCanonicalDraft(draft2, true)).toBeTrue();
    expect(component.submissionFileIds).toEqual(['new-1']);
    expect(component.activeFileIndex).toBe(0);
    expect(component.activeFileId).toBe('new-1');
    expect(component.annotations).toEqual([]);
    expect((component as any).canonicalWritingCorrections).toEqual([]);
    expect(component.transcriptPageViews).toEqual([]);
    expect((component as any).hasLoadedOcrCorrections).toBeFalse();
  });

  it('does not expose fake fixed-category zeros while evaluation is pending', () => {
    component.canonicalResultState = normalizeCanonicalResult({
      evaluationStatus: 'pending', detailedFeedbackStatus: 'pending',
      processingActive: true, automaticPollingAllowed: true, terminal: false
    });
    component.feedback = { submissionId: 'submission-1', rubricScores: null } as any;
    component.aiFeedbackState = 'processing';
    fixture.detectChanges();

    expect(component.feedbacks).toEqual([]);
    expect(fixture.nativeElement.textContent).not.toContain('0.0 /');
  });

  it('shows a nontechnical stale-result message and never exposes an evaluation action', () => {
    component.feedback = {
      submissionId: 'submission-1',
      previousEvaluation: { overallScore: 72 }
    } as any;
    component.canonicalResultState = normalizeCanonicalResult({
      correctionStatus: 'completed',
      semanticStatus: 'completed',
      evaluationStatus: 'stale',
      detailedFeedbackStatus: 'stale',
      manualRetryAllowed: true
    });
    component.scoreState = 'loaded';
    component.isUploadedFile = false;
    window.dispatchEvent(new Event('orientationchange'));
    fixture.detectChanges();

    expect(component.evaluationStatusPresentation.state).toBe('stale');
    expect(component.evaluationStatusPresentation.showPreviousScore).toBeTrue();
    expect(fixture.nativeElement.textContent).toContain('Feedback is being updated by your teacher');
    expect(fixture.nativeElement.textContent).toContain('Previous score: 72 / 100 (outdated)');
    expect(fixture.nativeElement.textContent).not.toContain('Re-evaluate with current rubric');
    expect(fixture.nativeElement.querySelector(
      'button[aria-label="Re-evaluate with current rubric"]'
    )).toBeNull();
  });

  it('shows student update progress without fake zero scores or retry controls', () => {
    component.feedback = {
      submissionId: 'submission-1',
      previousEvaluation: { overallScore: 72 },
      rubricScores: null
    } as any;
    component.canonicalResultState = normalizeCanonicalResult({
      correctionStatus: 'completed',
      semanticStatus: 'completed',
      evaluationStatus: 'processing',
      detailedFeedbackStatus: 'processing',
      processingActive: true,
      automaticPollingAllowed: true
    });
    component.scoreState = 'loaded';
    component.aiFeedbackState = 'processing';
    component.isUploadedFile = false;
    for (const width of [1440, 390]) {
      window.dispatchEvent(new Event(width > 1024 ? 'resize' : 'orientationchange'));
      fixture.detectChanges();

      expect(component.evaluationStatusPresentation.showPreviousScore).toBeTrue();
      expect(fixture.nativeElement.textContent).not.toContain('Your teacher is updating this evaluation.');
      expect(fixture.nativeElement.textContent).toContain('The updated score and feedback will appear when the evaluation is ready.');
      expect(fixture.nativeElement.textContent).toContain('Previous score: 72 / 100 (outdated)');
      expect(fixture.nativeElement.textContent).not.toContain('0.0 /');
      expect(fixture.nativeElement.querySelector('button[aria-label*="evaluation"]')).toBeNull();
    }
  });

  it('shows criterion scores on the teacher\'s own scale ("4 / 5"), with no weighted points and no built-in category score', () => {
    component.hasAssignmentRubric = true;
    component.canonicalResultState = normalizeCanonicalResult({
      evaluationStatus: 'completed', detailedFeedbackStatus: 'completed',
      overallScore: 81, processingActive: false, automaticPollingAllowed: false, terminal: true
    });
    const criterion = (id: string, title: string, weight: number, percentage: number, rubricScore: number, rubricMaxScore: number) => ({ criterionId: id, title,
      normalizedWeight: weight, selectedLevel: 'Good', configuredLevelPercentage: percentage, weightedPoints: weight * percentage / 100, comment: '', evidenceIds: [], rubricScore, rubricMaxScore });
    component.feedback = {
      submissionId: 'submission-1',
      scoringAudit: { overallMethod: 'custom_rubric_weighted_total' },
      customRubricScores: { overallScore: 81, criteria: [criterion('a', 'Ideas', 25, 80, 4, 5), criterion('b', 'Language', 35, 85, 85, 100), criterion('c', 'Layout', 40, 75, 7.5, 10)] }
    } as unknown as typeof component.feedback;
    component.aiFeedbackState = 'loaded';
    fixture.detectChanges();

    const badges = [...fixture.nativeElement.querySelectorAll('.score-badge')].map((badge: HTMLElement) => badge.textContent!.replace(/\s+/g, ''));
    expect(badges.filter(text => ['4/5', '85/100', '7.5/10'].includes(text)).length).toBeGreaterThanOrEqual(3);
    expect(fixture.nativeElement.textContent).not.toMatch(/20\.0|29\.8|30\.0 \/ 40|4\.0 \//);
    expect(component.showsRubricScale).toBeTrue();
  });

  it('renders custom-rubric criteria through the original fixed-category row layout', () => {
    component.hasAssignmentRubric = true;
    component.canonicalResultState = normalizeCanonicalResult({
      evaluationStatus: 'completed', detailedFeedbackStatus: 'completed',
      overallScore: 60, processingActive: false, automaticPollingAllowed: false, terminal: true
    });
    component.feedback = {
      submissionId: 'submission-1',
      scoringAudit: { overallMethod: 'custom_rubric_weighted_total' },
      customRubricScores: { overallScore: 60, criteria: [{
        criterionId: 'criterion-1', title: 'Content Accuracy', normalizedWeight: 30,
        selectedLevel: 'Satisfactory', configuredLevelPercentage: 60,
        weightedPoints: 18, comment: 'Meets the criterion at a satisfactory level.', evidenceIds: []
      }] }
    } as any;
    component.aiFeedbackState = 'loaded';
    fixture.detectChanges();

    expect(component.isCustomRubricResult).toBeTrue();
    expect(component.feedbacks).toEqual([
      jasmine.objectContaining({
        category: 'Content Accuracy',
        score: 18,
        maxScore: 30,
        description: 'Meets the criterion at a satisfactory level.',
        selectedLevel: 'Satisfactory'
      })
    ]);
    expect(fixture.nativeElement.textContent).toContain('This overall score is calculated from the assignment’s custom rubric.');
    expect(fixture.nativeElement.textContent).toContain('Content Accuracy');
    expect(fixture.nativeElement.textContent).toContain('Selected level: Satisfactory');
    expect(fixture.nativeElement.textContent).toContain('18.0 / 30');
    expect(fixture.nativeElement.textContent).not.toContain('Normalized weight:');
    expect(fixture.nativeElement.querySelector('.score-badge')).toBeTruthy();
  });

  it('keeps no-rubric completed results on the existing fixed six-category path', () => {
    component.canonicalResultState = normalizeCanonicalResult({
      evaluationStatus: 'completed', detailedFeedbackStatus: 'completed',
      overallScore: 75, processingActive: false, automaticPollingAllowed: false, terminal: true
    });
    component.feedback = {
      submissionId: 'submission-1',
      scoringAudit: { overallMethod: 'fixed_six_category_sum' },
      rubricScores: {
        CONTENT: { score: 15, maxScore: 20, comment: '' },
        ORGANIZATION: { score: 15, maxScore: 20, comment: '' },
        GRAMMAR: { score: 20, maxScore: 25, comment: '' },
        VOCABULARY: { score: 15, maxScore: 20, comment: '' },
        MECHANICS: { score: 7, maxScore: 10, comment: '' },
        PRESENTATION: { score: 3, maxScore: 5, comment: '' }
      }
    } as any;
    component.aiFeedbackState = 'loaded';
    fixture.detectChanges();

    expect(component.isCustomRubricResult).toBeFalse();
    expect(component.feedbacks.length).toBe(6);
    expect(fixture.nativeElement.textContent).not.toContain('View Rubric');
    expect(fixture.nativeElement.textContent).not.toContain('custom rubric');
  });

  it('hides evaluation marks at every viewport while preserving feedback and teacher comments', () => {
    component.assignment = { _id: 'assignment-1', showMarksToStudent: false } as any;
    component.canonicalResultState = normalizeCanonicalResult({
      submissionId: 'submission-1', correctionStatus: 'completed', semanticStatus: 'completed',
      evaluationStatus: 'completed', detailedFeedbackStatus: 'completed', evaluationSource: 'ai',
      overallScore: 81.5, processingActive: false, automaticPollingAllowed: false, terminal: true
    });
    component.feedback = {
      submissionId: 'submission-1',
      marksVisible: false,
      teacherComments: 'Your structure is improving.',
      rubricScores: {
        CONTENT: { score: 16, maxScore: 20, comment: 'Your evidence supports the main idea.' },
        ORGANIZATION: { score: 15, maxScore: 20, comment: 'Your structure is improving.' },
        GRAMMAR: { score: 21.5, maxScore: 25, comment: 'Review sentence agreement.' },
        VOCABULARY: { score: 16, maxScore: 20, comment: 'Word choices are generally precise.' },
        MECHANICS: { score: 8, maxScore: 10, comment: 'Review comma placement.' },
        PRESENTATION: { score: 5, maxScore: 5, comment: 'Handwriting is clear and readable.' }
      }
    } as any;
    component.teacherComment = 'Your structure is improving.';
    const releasedFeedback = JSON.parse(JSON.stringify(component.feedback));
    const redactedCategories = component.feedback!.rubricScores as Record<string, { score?: number; maxScore?: number; comment?: string }>;
    for (const category of Object.values(redactedCategories)) {
      delete category.score;
      delete category.maxScore;
    }
    component.submission = { _id: 'submission-1', ocrStatus: 'completed', correctionStatus: 'completed' } as NonNullable<MySubmissionPage['submission']>;
    component.feedbackForm.patchValue({ message: component.teacherComment });
    component.isUploadedFile = false;
    component.scoreState = 'loaded';
    component.feedbackState = 'loaded';
    component.aiFeedbackState = 'loaded';

    for (const width of [1440, 1280, 1024, 768, 430, 412, 390, 375, 360, 320]) {
      window.dispatchEvent(new Event(width > 768 ? 'resize' : 'orientationchange'));
      fixture.detectChanges();

      const evaluation = fixture.nativeElement.querySelector('#ai-feedback-section') as HTMLElement;
      const banner = evaluation.querySelector('.evaluation-marks-hidden-banner') as HTMLElement;

      expect(component.marksVisible).withContext(`marks visibility at ${width}px`).toBeFalse();
      expect(banner).withContext(`hidden-marks banner at ${width}px`).toBeTruthy();
      expect(banner.textContent).toContain('Marks hidden by teacher');
      expect(banner.textContent).toContain(
        'Your teacher has hidden the grading scores for this assignment. You can still review the available feedback and comments.'
      );
      expect(evaluation.textContent).toContain('Grammar');
      expect(evaluation.textContent).toContain('Review sentence agreement.');
      expect(evaluation.textContent).toContain('Presentation & Handwriting');
      expect(evaluation.textContent).toContain('Handwriting is clear and readable.');
      expect(evaluation.textContent).toContain('Teacher Comments');
      expect(evaluation.querySelector('.score-badge')).toBeNull();
      expect(evaluation.textContent).not.toContain('21.5 / 25');
      expect(evaluation.textContent).not.toContain('5.0 / 5');
      expect((evaluation.querySelector('textarea[formControlName="message"]') as HTMLTextAreaElement).value)
        .toBe('Your structure is improving.');
    }

    expect(fixture.nativeElement.textContent).toContain('Download Feedback PDF');
    expect(component.feedbackPdfReady).toBeTrue();

    // The same persisted evaluation is immediately revealed when the teacher turns marks back on.
    component.feedback = { ...releasedFeedback, marksVisible: true };
    (component.assignment as any).showMarksToStudent = true;
    for (const width of [1440, 390]) {
      window.dispatchEvent(new Event(width > 1024 ? 'resize' : 'orientationchange'));
      fixture.detectChanges();
      const evaluation = fixture.nativeElement.querySelector('#ai-feedback-section') as HTMLElement;

      expect(component.marksVisible).toBeTrue();
      expect(evaluation.querySelector('.evaluation-marks-hidden-banner')).toBeNull();
      expect(evaluation.querySelector('.score-badge')).toBeTruthy();
      expect(evaluation.textContent).toContain('21.5 / 25');
      expect(evaluation.textContent).toContain('5.0 / 5');
    }
  });

  it('"Hide error suggestions from students": a note says so, from the assignment, the feedback or the corrections response; none otherwise', () => {
    component.submission = { _id: 'submission-1', ocrStatus: 'completed', correctionStatus: 'completed' } as NonNullable<MySubmissionPage['submission']>;
    component.isUploadedFile = false;
    component.scoreState = 'loaded';
    component.assignment = { _id: 'assignment-1' } as never;
    fixture.detectChanges();
    const note = () => fixture.nativeElement.querySelector('[data-suggestions-hidden]') as HTMLElement | null;
    expect(component.suggestionsHidden).toBeFalse();
    expect(note()).toBeNull();
    for (const turnOn of [
      () => { component.assignment = { _id: 'assignment-1', hideSuggestionsFromStudents: true } as never; },
      () => { component.feedback = { submissionId: 'submission-1', suggestionsHidden: true } as never; },
      () => { component.serverSuggestionsHidden = true; }
    ]) {
      component.assignment = { _id: 'assignment-1' } as never; component.feedback = null; component.serverSuggestionsHidden = false;
      turnOn();
      fixture.detectChanges();
      expect(component.suggestionsHidden).toBeTrue();
      expect(note()!.getAttribute('role')).toBe('note');
      expect(note()!.textContent).toContain('Suggested corrections hidden by your teacher');
      expect(note()!.textContent).toContain('You can still see the marked errors and what to improve.');
      expect(note()!.textContent).toContain('Your score and feedback are not affected.');
    }
    // Above both views: the uploaded file (marks drawn on the image) as well as the transcribed text.
    component.isUploadedFile = true;
    fixture.detectChanges();
    expect(note()).not.toBeNull();
  });

  it('shows rubric details only when a meaningful assignment rubric exists', () => {
    component.aiFeedbackState = 'loaded';
    component.hasAssignmentRubric = false;
    component.openRubricDialog();
    expect(component.showRubricDialog).toBeFalse();
    for (const width of [1440, 390]) {
      window.dispatchEvent(new Event(width > 1024 ? 'resize' : 'orientationchange'));
      fixture.detectChanges();
      expect(fixture.nativeElement.textContent).not.toContain('View Rubric');
    }

    component.hasAssignmentRubric = true;
    for (const width of [1440, 390]) {
      window.dispatchEvent(new Event(width > 1024 ? 'resize' : 'orientationchange'));
      fixture.detectChanges();
      expect(fixture.nativeElement.textContent).toContain('View Rubric');
    }
  });
});
