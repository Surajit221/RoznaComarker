import { ComponentFixture, TestBed, fakeAsync, flushMicrotasks, tick } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { Subject, of, throwError } from 'rxjs';
import { ReferenceFilesField } from './reference-files-field';
import { ReferenceFilesApiService, type ReferenceFileView, type ReferenceRubricDraft, type ReferenceUploadEvent } from '../../../api/reference-files-api.service';
import { AlertService } from '../../../services/alert.service';
import { UnsavedWorkRegistry } from '../../../core/app-update/unsaved-work';
import { RubricDesignerModal } from '../rubric-designer-modal/rubric-designer-modal';
import type { RubricDesigner } from '../../../models/submission-feedback.model';

const ON = { enabled: true, maxFiles: 5, maxFileBytes: 10 * 1024 * 1024 };
const view = (patch: Partial<ReferenceFileView> = {}): ReferenceFileView => ({
  id: 'f1', scope: 'assignment', classId: 'c1', assignmentId: 'a1', name: 'Unit plan.docx', kind: 'docx', sizeBytes: 2048, status: 'ready',
  failureCode: null, failureMessage: null, pages: null, slides: null, textTrimmed: false, markedAsRubric: false, rubricSuggestion: null,
  rubricAppliedAt: null, createdAt: '2026-11-12T00:00:00Z', updatedAt: '2026-11-12T00:00:00Z', ...patch });
const DESIGNER: RubricDesigner = { title: 'Essay rubric', totalPoints: 100, levels: [{ title: 'Low', maxPoints: 1 }, { title: 'High', maxPoints: 2 }],
  criteria: [{ title: 'Thesis', weight: 100, cells: ['Weak', 'Strong'] }] };
const file = (name: string, size = 1000) => { const f = new File(['x'], name); Object.defineProperty(f, 'size', { value: size }); return f; };
/** Lets pending promises run without waiting for timers (the 2 s polling would keep whenStable busy). */
const settle = async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); };
const httpError = (status: number, body: object) => new HttpErrorResponse({ status, error: body });

describe('ReferenceFilesField', () => {
  let fixture: ComponentFixture<ReferenceFilesField>, component: ReferenceFilesField;
  let api: jasmine.SpyObj<ReferenceFilesApiService>, alert: jasmine.SpyObj<AlertService>, unsaved: UnsavedWorkRegistry;

  async function create(scope: 'class' | 'assignment', targetId: string | null, config = ON) {
    api.config.and.resolveTo(config);
    fixture = TestBed.createComponent(ReferenceFilesField);
    component = fixture.componentInstance;
    fixture.componentRef.setInput('scope', scope);
    fixture.componentRef.setInput('targetId', targetId);
    fixture.detectChanges();
    await settle(); fixture.detectChanges();
  }
  const el = () => fixture.nativeElement as HTMLElement;
  const text = () => el().textContent?.replace(/\s+/g, ' ') ?? '';

  beforeEach(async () => {
    api = jasmine.createSpyObj<ReferenceFilesApiService>('ReferenceFilesApiService', ['config', 'list', 'get', 'upload', 'remove', 'draftRubric', 'applyRubric']);
    alert = jasmine.createSpyObj<AlertService>('AlertService', ['showConfirm', 'showError', 'showToast', 'showWarning']);
    api.list.and.resolveTo({ files: [], classFiles: [], limits: { maxFiles: 5, maxFileBytes: ON.maxFileBytes } });
    await TestBed.configureTestingModule({ imports: [ReferenceFilesField],
      providers: [{ provide: ReferenceFilesApiService, useValue: api }, { provide: AlertService, useValue: alert }] }).compileComponents();
    unsaved = TestBed.inject(UnsavedWorkRegistry);
    try { localStorage.removeItem('rubrilo.referenceRubricDismissed'); } catch { /* none */ }
  });
  afterEach(() => fixture?.destroy());

  describe('feature switch', () => {
    it('renders nothing when the backend has the feature off, and never asks for files', async () => {
      await create('class', 'c1', { enabled: false, maxFiles: 5, maxFileBytes: 1 });
      expect(el().querySelector('[data-reference-files]')).toBeNull();
      expect(api.list).not.toHaveBeenCalled();
    });
    it('hides quietly when the server answers 404 (switched off, or not a writing assignment)', async () => {
      api.list.and.rejectWith(httpError(404, { code: 'NOT_FOUND', message: 'Not found.' }));
      await create('assignment', 'a1');
      expect(el().querySelector('[data-reference-files]')).toBeNull();
      expect(alert.showError).not.toHaveBeenCalled();
    });
    it('shows a load error with Try again for other failures', async () => {
      api.list.and.rejectWith(httpError(0, {}));
      await create('class', 'c1');
      expect(el().querySelector('[data-load-error]')?.textContent).toContain('You appear to be offline.');
      api.list.and.resolveTo({ files: [view({ scope: 'class' })], limits: { maxFiles: 5, maxFileBytes: 1 } });
      (el().querySelector('[data-load-error] button') as HTMLButtonElement).click();
      await settle(); fixture.detectChanges();
      expect(text()).toContain('Unit plan.docx');
    });
  });

  describe('listing', () => {
    it('empty state, help text and the add button', async () => {
      await create('class', 'c1');
      expect(el().querySelector('[data-empty]')?.textContent).toContain('No reference files yet.');
      expect(text()).toContain('They apply to every assignment in this class. Students never see these files.');
      expect(text()).toContain('up to 10 MB each and 5 files');
      expect(component.sizeLabel(2.5 * 1024 * 1024)).toBe('2.5 MB');
      expect(component.sizeLabel(1500)).toBe('1 KB');
      expect(el().querySelector('[data-add]')?.getAttribute('aria-describedby')).toBe(el().querySelector('.reference-files__help')?.id ?? 'x');
    });
    it('shows each file with its status and the teacher-facing reason; class files read-only inside an assignment', async () => {
      api.list.and.resolveTo({ files: [view(), view({ id: 'f2', name: 'Scan.pdf', kind: 'pdf', status: 'failed', failureMessage: 'No readable text found (scanned PDF).' }),
        view({ id: 'f3', name: 'Slides.pptx', kind: 'pptx', status: 'processing' })],
        classFiles: [view({ id: 'c9', scope: 'class', name: 'Course outline.pdf', kind: 'pdf' })], limits: { maxFiles: 5, maxFileBytes: 1 } });
      await create('assignment', 'a1');
      const rows = Array.from(el().querySelectorAll('.reference-files__list [data-file]'));
      expect(rows.map(row => row.querySelector('.reference-files__status')?.textContent?.trim())).toEqual(['Ready', 'Not usable', 'Reading…']);
      expect(rows[1].querySelector('[data-failure]')?.textContent).toBe('No readable text found (scanned PDF).');
      const inherited = el().querySelector('[data-class-files]')!;
      expect(inherited.querySelector('h4')?.textContent).toBe('Applies from your class');
      expect(inherited.textContent).toContain('Course outline.pdf');
      expect(inherited.querySelectorAll('button').length).toBe(0);
      expect(rows[0].querySelector('[data-use-rubric]')).not.toBeNull();      // ready assignment file
      expect(rows[1].querySelector('[data-use-rubric]')).toBeNull();          // failed
    });
    it('class files never offer the rubric actions', async () => {
      api.list.and.resolveTo({ files: [view({ scope: 'class' })], limits: { maxFiles: 5, maxFileBytes: 1 } });
      await create('class', 'c1');
      expect(el().querySelector('[data-use-rubric]')).toBeNull();
    });
    it('polls while a file is being read, until it is ready', fakeAsync(() => {
      api.config.and.resolveTo(ON);
      api.list.and.returnValues(
        Promise.resolve({ files: [view({ status: 'processing', scope: 'class' })], limits: { maxFiles: 5, maxFileBytes: 1 } }),
        Promise.resolve({ files: [view({ status: 'ready', scope: 'class' })], limits: { maxFiles: 5, maxFileBytes: 1 } }));
      fixture = TestBed.createComponent(ReferenceFilesField); component = fixture.componentInstance;
      fixture.componentRef.setInput('scope', 'class'); fixture.componentRef.setInput('targetId', 'c1');
      fixture.detectChanges(); flushMicrotasks();
      expect(api.list).toHaveBeenCalledTimes(1);
      tick(2000); flushMicrotasks(); fixture.detectChanges();
      expect(api.list).toHaveBeenCalledTimes(2);
      expect(component.files()[0].status).toBe('ready');
      tick(10000);
      expect(api.list).toHaveBeenCalledTimes(2);                               // nothing processing: polling stopped
      fixture.destroy();
    }));
  });

  describe('choosing files', () => {
    it('explains refused types (old .ppt, others), size and empty files; accepts PDF, Word and PowerPoint', async () => {
      await create('class', null);
      component.addFiles([file('deck.ppt'), file('notes.txt'), file('big.pdf', ON.maxFileBytes + 1), file('empty.docx', 0), file('a.pdf'), file('b.doc'), file('c.docx'), file('d.pptx')]);
      fixture.detectChanges();
      const error = el().querySelector('[data-choose-error]')?.textContent ?? '';
      expect(error).toContain('deck.ppt: Old PowerPoint files (.ppt) are not supported. Please save as .pptx.');
      expect(error).toContain('notes.txt: Please use PDF, Word (.doc or .docx) or PowerPoint (.pptx).');
      expect(error).toContain('big.pdf: Each file must be 10 MB or smaller.');
      expect(error).toContain('empty.docx: This file is empty.');
      expect(el().querySelector('[data-choose-error]')?.getAttribute('role')).toBe('alert');
      expect(component.staged().map(entry => entry.name)).toEqual(['a.pdf', 'b.doc', 'c.docx', 'd.pptx']);
      expect(el().querySelectorAll('[data-pending="staged"]').length).toBe(4);
    });
    it('stops at five files with a clear message and disables Add files', async () => {
      api.list.and.resolveTo({ files: [view({ scope: 'class' }), view({ id: 'f2', scope: 'class' })], limits: { maxFiles: 5, maxFileBytes: 1 } });
      await create('class', 'c1');
      component.addFiles([file('1.pdf'), file('2.pdf'), file('3.pdf'), file('4.pdf')]);
      fixture.detectChanges();
      expect(component.count()).toBe(5);
      expect(el().querySelector('[data-choose-error]')?.textContent).toContain('You can add up to 5 files to each class. Remove one to add another.');
      expect((el().querySelector('[data-add]') as HTMLButtonElement).disabled).toBeTrue();
      expect(el().querySelector('[data-limit]')).not.toBeNull();
    });
    it('"This file is a rubric" only for assignment files', async () => {
      await create('class', null);
      component.addFiles([file('a.pdf')]); fixture.detectChanges();
      expect(el().querySelector('[data-rubric-tick]')).toBeNull();
      fixture.destroy();
      await create('assignment', null);
      component.addFiles([file('a.pdf')]); fixture.detectChanges();
      const tick = el().querySelector('[data-rubric-tick]') as HTMLInputElement;
      expect(tick.closest('label')?.textContent).toContain('This file is a rubric');
      tick.click(); fixture.detectChanges();
      expect(component.staged()[0].markedAsRubric).toBeTrue();
    });
    it('registers unsaved work while files wait, and clears it when they are removed or uploaded', async () => {
      await create('class', null);
      component.addFiles([file('a.pdf')]);
      expect(unsaved.hasWork()).toBeTrue();
      component.discardPending(component.staged()[0].key);
      expect(unsaved.hasWork()).toBeFalse();
      component.addFiles([file('a.pdf')]);
      fixture.destroy();
      expect(unsaved.hasWork()).toBeFalse();
    });
  });

  describe('uploading', () => {
    it('uploads waiting files after the save, one at a time, with progress, then shows them as being read', async () => {
      await create('assignment', null);
      component.addFiles([file('a.pdf'), file('b.docx')]);
      component.setRubricTick(component.staged()[1].key, true);
      const streams = [new Subject<ReferenceUploadEvent>(), new Subject<ReferenceUploadEvent>()];
      let call = 0;
      api.upload.and.callFake(() => streams[call++]);
      api.list.and.resolveTo({ files: [view({ id: 'u1', name: 'a.pdf', status: 'processing' }), view({ id: 'u2', name: 'b.docx', status: 'processing', markedAsRubric: true })], classFiles: [], limits: { maxFiles: 5, maxFileBytes: 1 } });
      const done = component.uploadStaged('a1');
      streams[0].next({ type: 'progress', loaded: 50, total: 100 }); fixture.detectChanges();
      expect(el().querySelector('progress')?.getAttribute('aria-label')).toBe('Uploading a.pdf');
      expect(text()).toContain('Uploading 50%');
      streams[0].next({ type: 'done', duplicate: false, file: view({ id: 'u1', name: 'a.pdf', status: 'processing' }) });
      await Promise.resolve();
      expect(api.upload.calls.count()).toBe(2);
      expect(api.upload.calls.argsFor(1)).toEqual(['assignment', 'a1', jasmine.objectContaining({ markedAsRubric: true })]);
      streams[1].next({ type: 'done', duplicate: false, file: view({ id: 'u2', name: 'b.docx', status: 'processing' }) });
      const summary = await done;
      expect(summary.uploaded.map(f => f.id)).toEqual(['u1', 'u2']);
      expect(summary.failed).toEqual([]);
      fixture.detectChanges();
      expect(Array.from(el().querySelectorAll('[data-file] .reference-files__status')).map(s => s.textContent?.trim())).toEqual(['Reading…', 'Reading…']);
      expect(unsaved.hasWork()).toBeFalse();
    });
    it('a refused upload stays listed with the server\'s reason and is reported', async () => {
      await create('class', 'c1');
      component.addFiles([file('plan.docx')]);
      api.upload.and.returnValue(throwError(() => httpError(400, { code: 'REFERENCE_FILE_MACRO',
        message: 'Files with macros are not accepted. Please save it as a normal .docx or .pptx file without macros.' })));
      const summary = await component.uploadStaged('c1');
      fixture.detectChanges();
      expect(summary.failed).toEqual([{ name: 'plan.docx', message: 'Files with macros are not accepted. Please save it as a normal .docx or .pptx file without macros.' }]);
      expect(el().querySelector('[data-pending="failed"] [data-failure]')?.textContent).toContain('Files with macros are not accepted.');
      expect(el().querySelector('[data-pending="failed"] .reference-files__status')?.textContent?.trim()).toBe('Not added');
      expect(unsaved.hasWork()).toBeFalse();                                  // nothing left to upload
    });
    it('"Upload now" appears in edit mode only', async () => {
      await create('class', null);
      component.addFiles([file('a.pdf')]); fixture.detectChanges();
      expect(el().querySelector('[data-upload-now]')).toBeNull();
      fixture.destroy();
      await create('class', 'c1');
      component.addFiles([file('a.pdf')]); fixture.detectChanges();
      api.upload.and.returnValue(of({ type: 'done', duplicate: false, file: view({ scope: 'class', status: 'processing' }) } as ReferenceUploadEvent));
      (el().querySelector('[data-upload-now]') as HTMLButtonElement).click();
      await settle();
      expect(api.upload).toHaveBeenCalledOnceWith('class', 'c1', jasmine.objectContaining({ markedAsRubric: false }));
    });
  });

  describe('remove', () => {
    it('asks first, then removes; Cancel keeps the file', async () => {
      api.list.and.resolveTo({ files: [view({ scope: 'class' })], limits: { maxFiles: 5, maxFileBytes: 1 } });
      await create('class', 'c1');
      alert.showConfirm.and.resolveTo(false);
      await component.removeFile(component.files()[0]);
      expect(api.remove).not.toHaveBeenCalled();
      expect(alert.showConfirm).toHaveBeenCalledWith('Remove this file?', '"Unit plan.docx" will no longer be used for marking.', 'Remove', 'Cancel');
      alert.showConfirm.and.resolveTo(true);
      api.remove.and.resolveTo(view({ status: 'removed' }));
      await component.removeFile(component.files()[0]);
      expect(api.remove).toHaveBeenCalledOnceWith('f1');
      expect(component.files()).toEqual([]);
    });
  });

  describe('rubric', () => {
    async function readNow(patch: Partial<ReferenceFileView>) {
      api.list.and.resolveTo({ files: [view({ status: 'processing', ...patch })], classFiles: [], limits: { maxFiles: 5, maxFileBytes: 1 } });
      await create('assignment', 'a1');
      api.list.and.resolveTo({ files: [view({ status: 'ready', ...patch })], classFiles: [], limits: { maxFiles: 5, maxFileBytes: 1 } });
      await component.reload();
      fixture.detectChanges();
    }
    const modal = () => fixture.debugElement.query(sel => sel.componentInstance instanceof RubricDesignerModal)?.componentInstance as RubricDesignerModal;

    it('a file read here that looks like a rubric asks the question; "No" is remembered and nothing is drafted', async () => {
      alert.showConfirm.and.resolveTo(false);
      await readNow({ rubricSuggestion: { looksLikeRubric: true, confidence: 'high' } });
      expect(alert.showConfirm).toHaveBeenCalledWith('This file looks like a rubric. Use it as the main rubric?',
        '"Unit plan.docx" looks like a rubric. If you choose Yes, you can review and edit it before it is used.', 'Yes', 'No');
      expect(api.draftRubric).not.toHaveBeenCalled();
      await component.reload();
      expect(alert.showConfirm).toHaveBeenCalledTimes(1);
    });

    it('a file that was already there when the form opened does not ask on its own', async () => {
      api.list.and.resolveTo({ files: [view({ rubricSuggestion: { looksLikeRubric: true, confidence: 'high' } })], classFiles: [], limits: { maxFiles: 5, maxFileBytes: 1 } });
      await create('assignment', 'a1');
      expect(alert.showConfirm).not.toHaveBeenCalled();
    });

    it('"Yes" drafts the rubric and opens the rubric editor for review only; applying with no rubric yet does not ask to replace', async () => {
      alert.showConfirm.and.resolveTo(true);
      api.draftRubric.and.resolveTo({ rubricDesigner: DESIGNER, notes: ['WEIGHTS_SET_EQUALLY'], hasExistingRubric: false });
      api.applyRubric.and.resolveTo({ applied: true, replaced: false });
      await readNow({ rubricSuggestion: { looksLikeRubric: true, confidence: 'medium' } });
      const applied = jasmine.createSpy('applied');
      component.rubricApplied.subscribe(applied);
      await settle(); fixture.detectChanges();
      expect(api.draftRubric).toHaveBeenCalledOnceWith('f1', jasmine.any(AbortSignal));
      expect(modal().open).toBeTrue();
      expect(modal().showTools).toBeFalse();
      expect(el().ownerDocument.body.textContent).not.toContain('Generate with AI');
      expect(component.announcement()).toContain('The criteria weights were set equally.');
      alert.showConfirm.calls.reset();
      await component.applyReviewed(DESIGNER);
      expect(alert.showConfirm).not.toHaveBeenCalled();
      expect(api.applyRubric).toHaveBeenCalledOnceWith('f1', DESIGNER, false);
      expect(applied).toHaveBeenCalledTimes(1);
      expect(alert.showToast).toHaveBeenCalledWith('Rubric applied', 'success');
      expect(component.review()).toBeNull();
    });

    it('the save flow waits for a review the background refresh already opened (the form must not close under it)', async () => {
      api.draftRubric.and.resolveTo({ rubricDesigner: DESIGNER, notes: [], hasExistingRubric: false });
      await readNow({ markedAsRubric: true });                 // the refresh found it ready and opened the review by itself
      await settle();
      expect(component.review()).not.toBeNull();
      let finished = false;
      const step = component.runRubricStep().then(() => { finished = true; });
      await settle();
      expect(finished).toBeFalse();
      component.closeReview();
      await step;
      expect(finished).toBeTrue();
      expect(api.draftRubric).toHaveBeenCalledTimes(1);
    });

    it('the review editor is rendered at the end of <body> (above any dialog) and removed with the field, leaving <body> in place', async () => {
      api.list.and.resolveTo({ files: [view()], classFiles: [], limits: { maxFiles: 5, maxFileBytes: 1 } });
      await create('assignment', 'a1');
      const host = document.body.lastElementChild as HTMLElement;
      expect(host.classList).toContain('reference-files-review-host');
      expect(el().contains(host)).toBeFalse();
      api.draftRubric.and.resolveTo({ rubricDesigner: DESIGNER, notes: [], hasExistingRubric: false });
      void component.startReview(component.files()[0]);
      await settle(); fixture.detectChanges();
      expect(host.querySelector('.rubric-editor__review-note')).not.toBeNull();
      fixture.destroy();
      expect(document.body).not.toBeNull();
      expect(document.querySelector('.reference-files-review-host')).toBeNull();
    });

    it('ticked "This file is a rubric": straight to review, no question', async () => {
      api.draftRubric.and.resolveTo({ rubricDesigner: DESIGNER, notes: [], hasExistingRubric: false });
      await readNow({ markedAsRubric: true });
      await settle();
      expect(alert.showConfirm).not.toHaveBeenCalled();
      expect(api.draftRubric).toHaveBeenCalledOnceWith('f1', jasmine.any(AbortSignal));
    });

    it('an existing rubric is replaced only after confirming; Cancel keeps the editor open and applies nothing', async () => {
      api.list.and.resolveTo({ files: [view()], classFiles: [], limits: { maxFiles: 5, maxFileBytes: 1 } });
      await create('assignment', 'a1');
      api.draftRubric.and.resolveTo({ rubricDesigner: DESIGNER, notes: [], hasExistingRubric: true });
      void component.startReview(component.files()[0]);
      await settle();
      alert.showConfirm.and.resolveTo(false);
      await component.applyReviewed(DESIGNER);
      expect(alert.showConfirm).toHaveBeenCalledWith('Replace the current rubric?',
        'This assignment already has a rubric. Replace it with the rubric from "Unit plan.docx"?', 'Replace', 'Cancel');
      expect(api.applyRubric).not.toHaveBeenCalled();
      expect(component.review()).not.toBeNull();
      alert.showConfirm.and.resolveTo(true);
      api.applyRubric.and.resolveTo({ applied: true, replaced: true });
      await component.applyReviewed(DESIGNER);
      expect(api.applyRubric).toHaveBeenCalledOnceWith('f1', DESIGNER, true);
      expect(alert.showToast).toHaveBeenCalledWith('Rubric replaced', 'success');
    });

    it('a rubric added meanwhile (409) asks before replacing it', async () => {
      api.list.and.resolveTo({ files: [view()], classFiles: [], limits: { maxFiles: 5, maxFileBytes: 1 } });
      await create('assignment', 'a1');
      api.draftRubric.and.resolveTo({ rubricDesigner: DESIGNER, notes: [], hasExistingRubric: false });
      void component.startReview(component.files()[0]);
      await settle();
      api.applyRubric.and.returnValues(Promise.reject(httpError(409, { code: 'REFERENCE_RUBRIC_EXISTS', message: 'This assignment already has a rubric.' })),
        Promise.resolve({ applied: true, replaced: true }));
      alert.showConfirm.and.resolveTo(true);
      await component.applyReviewed(DESIGNER);
      expect(api.applyRubric.calls.allArgs()).toEqual([['f1', DESIGNER, false], ['f1', DESIGNER, true]]);
    });

    it('a file that cannot become a rubric says so (it stays background material)', async () => {
      api.list.and.resolveTo({ files: [view()], classFiles: [], limits: { maxFiles: 5, maxFileBytes: 1 } });
      await create('assignment', 'a1');
      api.draftRubric.and.rejectWith(httpError(422, { code: 'REFERENCE_RUBRIC_CONVERSION_FAILED',
        message: 'This file could not be turned into a rubric. It is still used as background material for marking.' }));
      await component.startReview(component.files()[0]);
      expect(alert.showError).toHaveBeenCalledWith('This file could not be used as a rubric',
        'This file could not be turned into a rubric. It is still used as background material for marking.');
      expect(component.review()).toBeNull();
    });
  });

  describe('waiting after a save', () => {
    it('resolves when the files are read, or when the teacher continues', async () => {
      api.list.and.resolveTo({ files: [view({ status: 'processing' })], classFiles: [], limits: { maxFiles: 5, maxFileBytes: 1 } });
      await create('assignment', 'a1');
      const waited = component.waitUntilRead(60000);
      fixture.detectChanges();
      expect(el().querySelector('[data-waiting]')?.getAttribute('role')).toBe('status');
      (el().querySelector('[data-waiting] button') as HTMLButtonElement).click();
      await waited;
      expect(component.waiting()).toBeFalse();
      api.list.and.resolveTo({ files: [view({ status: 'ready' })], classFiles: [], limits: { maxFiles: 5, maxFileBytes: 1 } });
      await component.reload();
      await expectAsync(component.waitUntilRead(60000)).toBeResolved();
    });

    it('"Reading your files…" uses the same wording, spinner and button style as the rubric wait', async () => {
      api.list.and.resolveTo({ files: [view({ status: 'processing' })], classFiles: [], limits: { maxFiles: 5, maxFileBytes: 1 } });
      await create('assignment', 'a1');
      void component.waitUntilRead(60000);
      fixture.detectChanges();
      const box = el().querySelector('[data-waiting]')!;
      expect(box.textContent?.replace(/\s+/g, ' ')).toContain('Reading your files… this usually takes a few seconds');
      expect(box.querySelector('.reference-files__spinner')?.getAttribute('aria-hidden')).toBe('true');
      const button = box.querySelector('button')!;
      expect(button.textContent?.trim()).toBe('Continue without waiting');
      expect(button.classList).toContain('reference-files__button');
      component.stopWaiting();
    });
  });

  // The rubric step of a save (assignment form): a slow AI draft can be skipped, gives up after 150 s, and an answer after that is ignored.
  describe('waiting for the rubric draft during a save', () => {
    const MESSAGE = 'Turning your file into a rubric draft… this can take a minute or two';
    const TIMEOUT_MESSAGE = "We couldn't prepare the rubric draft in time. You can try again from Edit.";
    const listOf = (...files: ReferenceFileView[]) => ({ files, classFiles: [], limits: { maxFiles: 5, maxFileBytes: 1 } });
    function deferred<T>() {
      let resolve!: (value: T) => void;
      const promise = new Promise<T>(done => { resolve = done; });
      return { promise, resolve };
    }
    const ANSWER: ReferenceRubricDraft = { rubricDesigner: DESIGNER, notes: [], hasExistingRubric: false };
    const waitBox = () => el().querySelector('[data-rubric-wait]');
    const skip = () => el().querySelector('[data-rubric-skip]') as HTMLButtonElement | null;
    const signalOf = () => api.draftRubric.calls.mostRecent().args[1] as AbortSignal | undefined;

    /** fakeAsync: an assignment file ticked as a rubric has just been read; the background refresh starts drafting it (the answer waits). */
    function fileReadNow(patch: Partial<ReferenceFileView> = { markedAsRubric: true }) {
      api.config.and.resolveTo(ON);
      api.list.and.resolveTo(listOf(view({ status: 'processing', ...patch })));
      fixture = TestBed.createComponent(ReferenceFilesField); component = fixture.componentInstance;
      fixture.componentRef.setInput('scope', 'assignment'); fixture.componentRef.setInput('targetId', 'a1');
      fixture.detectChanges(); flushMicrotasks();
      const answer = deferred<ReferenceRubricDraft>();
      api.draftRubric.and.returnValue(answer.promise);
      api.list.and.resolveTo(listOf(view({ status: 'ready', ...patch })));
      void component.reload(); flushMicrotasks(); fixture.detectChanges();
      return answer;
    }
    function saveStep() {
      const result: { outcome?: unknown } = {};
      void component.runRubricStep().then((outcome: unknown) => { result.outcome = outcome; });
      flushMicrotasks(); fixture.detectChanges();
      return result;
    }

    it('a slow draft shows the message (polite live region), a spinner and Skip, and moves focus to Skip', fakeAsync(() => {
      fileReadNow();
      const step = saveStep();
      expect(waitBox()).toBeNull();                                           // nothing in the first second
      tick(1000); fixture.detectChanges(); flushMicrotasks();
      const box = waitBox()!;
      expect(box).not.toBeNull();
      expect(box.textContent?.replace(/\s+/g, ' ')).toContain(MESSAGE);
      expect(box.getAttribute('aria-live')).toBe('polite');
      expect(box.querySelector('.reference-files__spinner')?.getAttribute('aria-hidden')).toBe('true');
      expect(skip()?.textContent?.trim()).toBe("Skip, I'll do it later");
      expect(skip()?.classList).toContain('reference-files__button');
      expect(document.activeElement).toBe(skip());
      expect(component.rubricWait()).toBeTrue();
      expect(step.outcome).toBeUndefined();
      fixture.destroy();
    }));

    it('a draft that finishes within a second never shows the message, and the review opens as before', fakeAsync(() => {
      const answer = fileReadNow();
      const step = saveStep();
      tick(900); fixture.detectChanges();
      expect(waitBox()).toBeNull();
      answer.resolve(ANSWER); flushMicrotasks(); fixture.detectChanges();
      tick(5000); fixture.detectChanges();
      expect(waitBox()).toBeNull();
      expect(component.review()).not.toBeNull();
      component.closeReview(); flushMicrotasks();
      expect(step.outcome).toBe('done');
      fixture.destroy();
    }));

    it('Skip ends the step as skipped, cancels the request, opens nothing, and keeps "Use as rubric" for later', fakeAsync(() => {
      fileReadNow();
      const step = saveStep();
      tick(1000); fixture.detectChanges(); flushMicrotasks();
      skip()!.click(); flushMicrotasks(); fixture.detectChanges(); flushMicrotasks();
      expect(step.outcome).toBe('skipped');
      expect(signalOf()?.aborted).toBeTrue();
      expect(waitBox()).toBeNull();
      expect(component.review()).toBeNull();
      expect(component.drafting()).toBeNull();
      expect(alert.showError).not.toHaveBeenCalled();
      const use = el().querySelector('[data-use-rubric]') as HTMLButtonElement;
      expect(use.disabled).toBeFalse();
      expect(localStorage.getItem('rubrilo.referenceRubricDismissed') ?? '[]').not.toContain('f1');
      fixture.destroy();
    }));

    it('an answer that arrives after Skip is ignored (no review, no stale state)', fakeAsync(() => {
      const answer = fileReadNow();
      const step = saveStep();
      tick(1000); fixture.detectChanges(); flushMicrotasks();
      skip()!.click(); flushMicrotasks();
      answer.resolve(ANSWER); flushMicrotasks(); fixture.detectChanges(); tick(1000);
      expect(step.outcome).toBe('skipped');
      expect(component.review()).toBeNull();
      expect(component.drafting()).toBeNull();
      expect(component.rubricWait()).toBeFalse();
      fixture.destroy();
    }));

    it('after 150 s the step ends as timed out: request cancelled, no error popup, and a late answer is ignored', fakeAsync(() => {
      const answer = fileReadNow();
      const step = saveStep();
      tick(149_000); fixture.detectChanges(); flushMicrotasks();
      expect(step.outcome).toBeUndefined();
      expect(waitBox()).not.toBeNull();
      tick(1000); flushMicrotasks(); fixture.detectChanges(); flushMicrotasks();
      expect(step.outcome).toBe('timeout');
      expect(signalOf()?.aborted).toBeTrue();
      expect(waitBox()).toBeNull();
      expect(alert.showError).not.toHaveBeenCalled();
      expect(alert.showWarning).not.toHaveBeenCalled();                     // the form reports it, once
      answer.resolve(ANSWER); flushMicrotasks(); fixture.detectChanges();
      expect(component.review()).toBeNull();
      fixture.destroy();
    }));

    it('outside a save ("Use as rubric" in Edit) there is no wait box, and the time limit is reported here', fakeAsync(() => {
      api.config.and.resolveTo(ON);
      api.list.and.resolveTo(listOf(view()));
      fixture = TestBed.createComponent(ReferenceFilesField); component = fixture.componentInstance;
      fixture.componentRef.setInput('scope', 'assignment'); fixture.componentRef.setInput('targetId', 'a1');
      fixture.detectChanges(); flushMicrotasks(); fixture.detectChanges();
      api.draftRubric.and.returnValue(deferred<ReferenceRubricDraft>().promise);
      let ended = false;
      void component.startReview(component.files()[0]).then(() => { ended = true; });
      tick(5000); fixture.detectChanges();
      expect(waitBox()).toBeNull();
      expect(el().querySelector('[data-use-rubric]')?.textContent?.trim()).toBe('Preparing…');
      tick(145_000); flushMicrotasks();
      expect(ended).toBeTrue();
      expect(alert.showWarning).toHaveBeenCalledOnceWith('Rubric draft not ready', TIMEOUT_MESSAGE);
      expect(component.drafting()).toBeNull();
      fixture.destroy();
    }));

    it('when the wait ends, focus goes to the file\'s "Use as rubric" button instead of being lost', fakeAsync(() => {
      fileReadNow();
      saveStep();
      tick(1000); fixture.detectChanges(); flushMicrotasks();
      expect(document.activeElement).toBe(skip());
      tick(149_000); flushMicrotasks(); fixture.detectChanges(); flushMicrotasks(); fixture.detectChanges();
      expect(document.activeElement).toBe(el().querySelector('[data-file="f1"] [data-use-rubric]'));
      fixture.destroy();
    }));

    it('closing the form mid-draft cancels the request quietly', fakeAsync(() => {
      const answer = fileReadNow();
      saveStep();
      tick(1000); fixture.detectChanges(); flushMicrotasks();
      fixture.destroy(); flushMicrotasks();
      expect(signalOf()?.aborted).toBeTrue();
      answer.resolve(ANSWER); flushMicrotasks(); tick(200_000);
      expect(alert.showError).not.toHaveBeenCalled();
      expect(alert.showWarning).not.toHaveBeenCalled();
    }));

    it('with no rubric file the step ends at once and nothing is shown', fakeAsync(() => {
      fileReadNow({ markedAsRubric: false });
      const step = saveStep();
      tick(5000); fixture.detectChanges();
      expect(step.outcome).toBe('done');
      expect(api.draftRubric).not.toHaveBeenCalled();
      expect(waitBox()).toBeNull();
      expect(component.rubricWait()).toBeFalse();
      fixture.destroy();
    }));
  });

  describe('"Your file was uploaded, but no rubric was added"', () => {
    const DRAFT = (): ReferenceRubricDraft => ({ rubricDesigner: DESIGNER, notes: [], hasExistingRubric: false });
    const body = () => document.body;
    const notice = () => body().querySelector<HTMLElement>('[data-missing-rubric]');
    const reviewButton = (id = 'f1') => notice()!.querySelector<HTMLButtonElement>(`[data-missing-file="${id}"] [data-missing-review]`);
    const later = () => notice()!.querySelector<HTMLButtonElement>('[data-missing-later]')!;
    const modal = () => fixture.debugElement.queryAll(sel => sel.componentInstance instanceof RubricDesignerModal)[0].componentInstance as RubricDesignerModal;
    const draw = async () => { await settle(); fixture.detectChanges(); await settle(); TestBed.tick(); };
    let outcome: string | undefined;

    /** These files were just uploaded; the form asks about them after its rubric step. */
    async function ask(files: ReferenceFileView[] = [view()], uploaded = files.map(item => item.id)) {
      outcome = undefined;
      api.list.and.resolveTo({ files, classFiles: [], limits: { maxFiles: 5, maxFileBytes: 1 } });
      await create('assignment', 'a1');
      component.askAboutRubric = true;
      void component.offerMissingRubric(uploaded).then(result => { outcome = result; });
      await draw();
    }

    it('names the file and offers Review file and Not now, as a labelled dialog at the end of <body> with focus on its title', async () => {
      await ask();
      const title = notice()!.querySelector<HTMLElement>('[data-missing-title]')!;
      expect(title.textContent!.trim()).toBe('Your file was uploaded, but no rubric was added');
      const dialog = notice()!.closest<HTMLElement>('[role="dialog"]')!;
      expect(dialog.getAttribute('aria-modal')).toBe('true');
      expect(dialog.getAttribute('aria-labelledby')).toBe(title.id);
      expect(el().contains(dialog)).toBeFalse();
      expect(notice()!.textContent).toContain('Unit plan.docx');
      expect(reviewButton()!.textContent!.trim()).toBe('Review file');
      expect(reviewButton()!.getAttribute('aria-label')).toBe('Review file: Unit plan.docx');
      expect(later().textContent!.trim()).toBe('Not now');
      expect(document.activeElement).toBe(title);
      expect(outcome).toBeUndefined();
      expect(api.draftRubric).not.toHaveBeenCalled();
    });

    it('Not now closes it and leaves the file alone', async () => {
      await ask();
      later().click(); await draw();
      expect(outcome).toBe('later');
      expect(notice()).toBeNull();
      expect(api.draftRubric).not.toHaveBeenCalled();
    });

    it('Review file opens the review editor instead; applying the rubric ends the question', async () => {
      await ask();
      api.draftRubric.and.resolveTo(DRAFT()); api.applyRubric.and.resolveTo({ applied: true, replaced: false });
      const order: string[] = [];
      component.rubricApplied.subscribe(rubric => order.push(`applied:${rubric.title}:${outcome}`));
      reviewButton()!.click(); await draw();
      expect(api.draftRubric).toHaveBeenCalledOnceWith('f1', jasmine.any(AbortSignal));
      expect(modal().open).toBeTrue();
      expect(notice()).toBeNull();
      await component.applyReviewed(DESIGNER); await draw();
      expect(order).toEqual(['applied:Essay rubric:undefined']);      // the form knows about the rubric before the question ends
      expect(outcome).toBe('applied');
      expect(notice()).toBeNull();
    });

    it('closing the review without applying brings the question back, with focus', async () => {
      await ask();
      api.draftRubric.and.resolveTo(DRAFT());
      reviewButton()!.click(); await draw();
      component.closeReview(); await draw();
      expect(outcome).toBeUndefined();
      expect(reviewButton()!.textContent!.trim()).toBe('Review file');
      expect(document.activeElement).toBe(notice()!.querySelector('[data-missing-title]'));
    });

    it('a rubric the server refuses to apply keeps the review editor open with what the teacher typed', async () => {
      await ask();
      api.draftRubric.and.resolveTo(DRAFT()); api.applyRubric.and.rejectWith(httpError(429, { message: 'Too many requests.' }));
      reviewButton()!.click(); await draw();
      modal().rubricCriteriaRows[0].title = 'Typed';
      const applying = component.applyReviewed(DESIGNER); fixture.detectChanges(); await applying; await draw();
      expect(alert.showError).toHaveBeenCalledOnceWith('Rubric not applied', 'Too many requests.');
      expect(modal().open).toBeTrue();
      expect(modal().rubricCriteriaRows[0].title).toBe('Typed');
      expect(outcome).toBeUndefined();
    });

    it('a failed draft (429) is explained there without a popup, and Try again works', async () => {
      await ask();
      api.draftRubric.and.rejectWith(httpError(429, { message: 'Too many requests.' }));
      reviewButton()!.click(); await draw();
      expect(alert.showError).not.toHaveBeenCalled();
      expect(notice()!.querySelector('[data-missing-problem][role="alert"]')!.textContent).toContain('Too many requests.');
      expect(reviewButton()!.textContent!.trim()).toBe('Try again');
      expect(reviewButton()!.getAttribute('aria-label')).toBe('Try again: Unit plan.docx');
      let answer!: (draft: ReferenceRubricDraft) => void;
      api.draftRubric.and.returnValue(new Promise(resolve => { answer = resolve; }));
      reviewButton()!.click(); await draw();
      expect(notice()!.querySelector('[data-missing-problem]')).toBeNull();
      expect(reviewButton()!.textContent!.trim()).toBe('Preparing…');
      expect(reviewButton()!.disabled).toBeFalse();                   // focus stays on it
      expect(reviewButton()!.getAttribute('aria-disabled')).toBe('true');
      expect(notice()!.querySelector('[role="status"]')!.textContent).toContain('Turning your file into a rubric draft');
      reviewButton()!.click(); await draw();
      expect(api.draftRubric).toHaveBeenCalledTimes(2);               // a second click starts nothing
      answer(DRAFT()); await draw();
      expect(modal().open).toBeTrue();
    });

    it('Not now during a draft cancels the request and a late answer opens nothing', async () => {
      await ask();
      let answer!: (draft: ReferenceRubricDraft) => void;
      api.draftRubric.and.returnValue(new Promise(resolve => { answer = resolve; }));
      reviewButton()!.click(); await draw();
      later().click(); await draw();
      expect(outcome).toBe('later');
      expect((api.draftRubric.calls.mostRecent().args[1] as AbortSignal).aborted).toBeTrue();
      answer(DRAFT()); await draw();
      expect(component.review()).toBeNull();
    });

    it('a draft that failed or ran out of time during the save is explained there too, not in a popup', async () => {
      api.draftRubric.and.rejectWith(httpError(422, { message: 'No rubric found in this file.' }));
      api.list.and.resolveTo({ files: [view({ status: 'processing', markedAsRubric: true })], classFiles: [], limits: { maxFiles: 5, maxFileBytes: 1 } });
      await create('assignment', 'a1');
      component.askAboutRubric = true;
      api.list.and.resolveTo({ files: [view({ markedAsRubric: true })], classFiles: [], limits: { maxFiles: 5, maxFileBytes: 1 } });
      await component.reload(); await component.runRubricStep(); await draw();
      expect(alert.showError).not.toHaveBeenCalled();
      void component.offerMissingRubric(['f1']); await draw();
      expect(notice()!.querySelector('[data-missing-problem]')!.textContent).toContain('No rubric found in this file.');
      expect(reviewButton()!.textContent!.trim()).toBe('Try again');
    });

    it('a draft that runs out of time in the question is explained there, without a popup', fakeAsync(() => {
      api.config.and.resolveTo(ON);
      api.list.and.resolveTo({ files: [view()], classFiles: [], limits: { maxFiles: 5, maxFileBytes: 1 } });
      fixture = TestBed.createComponent(ReferenceFilesField); component = fixture.componentInstance;
      fixture.componentRef.setInput('scope', 'assignment'); fixture.componentRef.setInput('targetId', 'a1');
      fixture.detectChanges(); flushMicrotasks();
      component.askAboutRubric = true;
      void component.offerMissingRubric(['f1']); fixture.detectChanges(); flushMicrotasks();
      api.draftRubric.and.returnValue(new Promise(() => { /* never answers */ }));
      reviewButton()!.click(); flushMicrotasks();
      tick(150_000); fixture.detectChanges();
      expect(alert.showWarning).not.toHaveBeenCalled();
      expect(notice()!.querySelector('[data-missing-problem]')!.textContent!.trim()).toBe("We couldn't prepare the rubric draft in time.");
      expect(reviewButton()!.textContent!.trim()).toBe('Try again');
      fixture.destroy();
    }));

    it('outside the question, a failed draft is still reported in a popup', async () => {
      await create('assignment', 'a1');
      api.draftRubric.and.rejectWith(httpError(422, { message: 'No rubric found.' }));
      await component.startReview(view());
      expect(alert.showError).toHaveBeenCalledOnceWith('This file could not be used as a rubric', 'No rubric found.');
    });

    it('a file that cannot be read shows why, without a button; one still being read gets its button when it is ready', async () => {
      await ask([view({ id: 'scan', name: 'Scan.pdf', status: 'failed', failureMessage: 'No readable text found (scanned PDF).' }), view({ id: 'slow', name: 'Slow.docx', status: 'processing' })]);
      expect(notice()!.querySelector('[data-missing-title]')!.textContent!.trim()).toBe('Your files were uploaded, but no rubric was added');
      expect(notice()!.textContent).toContain('No readable text found (scanned PDF).');
      expect(reviewButton('scan')).toBeNull();
      expect(reviewButton('slow')).toBeNull();
      expect(notice()!.querySelector('[data-missing-file="slow"]')!.textContent).toContain('Reading…');
      // Ready now, and marked as a rubric: the question is already open, so nothing opens by itself, now or after Not now.
      api.list.and.resolveTo({ files: [view({ id: 'slow', name: 'Slow.docx', markedAsRubric: true })], classFiles: [], limits: { maxFiles: 5, maxFileBytes: 1 } });
      await component.reload(); await draw();
      expect(reviewButton('slow')!.textContent!.trim()).toBe('Review file');
      expect(api.draftRubric).not.toHaveBeenCalled();
      later().click(); await draw();
      await component.reload(); await draw();
      expect(api.draftRubric).not.toHaveBeenCalled();
    });

    it('another file of this form that becomes ready meanwhile does not open a review behind it', async () => {
      await ask([view(), view({ id: 'other', name: 'Other.docx', status: 'processing', markedAsRubric: true })], ['f1']);
      api.list.and.resolveTo({ files: [view(), view({ id: 'other', name: 'Other.docx', markedAsRubric: true })], classFiles: [], limits: { maxFiles: 5, maxFileBytes: 1 } });
      await component.reload(); await draw();
      expect(api.draftRubric).not.toHaveBeenCalled();
      expect(notice()).not.toBeNull();
    });

    it('when the list cannot be refreshed (429), it says so and Try again reloads it', async () => {
      await ask([view({ status: 'processing' })]);
      api.list.and.rejectWith(httpError(429, { message: 'Too many requests.' }));
      await component.reload(); await draw();
      const failed = notice()!.querySelector<HTMLElement>('[data-missing-load-error]')!;
      expect(failed.getAttribute('role')).toBe('alert');
      expect(failed.textContent).toContain('Too many requests.');
      api.list.and.resolveTo({ files: [view()], classFiles: [], limits: { maxFiles: 5, maxFileBytes: 1 } });
      failed.querySelector('button')!.click(); await draw();
      expect(notice()!.querySelector('[data-missing-load-error]')).toBeNull();
      expect(reviewButton()).not.toBeNull();
    });

    it('lists only the files uploaded with this save, and not one the teacher said is not a rubric', async () => {
      localStorage.setItem('rubrilo.referenceRubricDismissed', JSON.stringify(['no']));
      await ask([view(), view({ id: 'no', name: 'Notes.docx' }), view({ id: 'other', name: 'Earlier.docx' })], ['f1', 'no']);
      expect(notice()!.querySelectorAll('[data-missing-file]').length).toBe(1);
      expect(reviewButton('f1')).not.toBeNull();
    });

    it('does not ask when every file was answered "No", or none of them is listed', async () => {
      localStorage.setItem('rubrilo.referenceRubricDismissed', JSON.stringify(['f1']));
      await ask();
      expect(outcome).toBe('none');
      expect(notice()).toBeNull();
      expect(await component.offerMissingRubric(['unknown'])).toBe('none');
    });

    it('Escape is Not now, Tab stays inside, and neither reaches the dialog behind it', async () => {
      await ask();
      const seen: string[] = [];
      const listen = (event: KeyboardEvent) => seen.push(event.key);
      document.addEventListener('keydown', listen);
      const press = (target: HTMLElement, key: string, shiftKey = false) => {
        const event = new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true });
        target.dispatchEvent(event); return event.defaultPrevented;
      };
      try {
        later().focus();
        expect(press(later(), 'Tab')).toBeTrue();
        expect(document.activeElement).toBe(reviewButton());
        expect(press(reviewButton()!, 'Tab', true)).toBeTrue();
        expect(document.activeElement).toBe(later());
        expect(press(later(), 'Tab', true)).toBeFalse();              // between its own buttons the browser moves focus
        const title = notice()!.querySelector<HTMLElement>('[data-missing-title]')!;
        title.focus();
        expect(press(title, 'Tab', true)).toBeTrue();
        expect(document.activeElement).toBe(later());
        press(later(), 'Escape'); await draw();
        expect(outcome).toBe('later');
        expect(seen).toEqual([]);
      } finally { document.removeEventListener('keydown', listen); }
    });

    it('closing the form ends the question, and removes it', async () => {
      await ask();
      fixture.destroy(); await settle();
      expect(outcome).toBe('later');
      expect(notice()).toBeNull();
    });
  });
});
