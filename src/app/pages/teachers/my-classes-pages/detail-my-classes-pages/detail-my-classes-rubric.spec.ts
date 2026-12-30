import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpTestingController, type TestRequest } from '@angular/common/http/testing';

import { DetailMyClassesPages } from './detail-my-classes-pages';
import { RubricDesignerModal } from '../../../../components/teacher/rubric-designer-modal/rubric-designer-modal';
import { AssignmentForm } from './assignment-form/assignment-form';
import { RubricLibraryStateService } from '../../../../services/rubric-library-state.service';
import type { SavedRubric } from '../../../../api/rubric-api.service';
import { GuestSubmissionFeature } from '../../../../services/guest-submission-feature.service';
import { AlertService } from '../../../../services/alert.service';
import type { BackendAssignment } from '../../../../api/assignment-api.service';
import { authenticatedUserProviders, httpTestingProviders, referenceFilesOffProviders, routedComponentProviders } from '../../../../../testing/standalone-test-providers';

// The class page's rubric editor: the teacher's work survives every failed action, an imported rubric keeps its
// weights, and a rubric chosen in the library opens for the next assignment.
// Real templates and HTTP requests (mocked answers), made-up data.
describe('DetailMyClassesPages rubric editor', () => {
  let fixture: ComponentFixture<DetailMyClassesPages>, page: DetailMyClassesPages, http: HttpTestingController;

  const TITLES = ['Content', 'Structure', 'Grammar'];
  const levels = (text: string) => [{ title: 'High', score: 2, description: `${text} high` }, { title: 'Low', score: 1, description: `${text} low` }];
  const saved = (): BackendAssignment => ({ _id: 'a1', title: 'Essay', resourceType: 'essay', rubrics: { totalPoints: 100,
    criteria: TITLES.map((name, i) => ({ id: `id-${i}`, name, weight: [50, 30, 20][i], levels: levels(name) })) } }) as unknown as BackendAssignment;
  const settle = async () => { for (let i = 0; i < 15; i += 1) await Promise.resolve(); fixture.changeDetectorRef.markForCheck(); fixture.detectChanges(); };
  const request = (method: string, end: string): TestRequest => http.expectOne(req => req.method === method && req.url.endsWith(end));
  const tooMany = (sent: TestRequest) => sent.flush({ success: false, message: 'Too many requests.' }, { status: 429, statusText: 'Too Many Requests' });
  const editor = () => fixture.debugElement.queryAll(el => el.componentInstance instanceof RubricDesignerModal)
    .map(el => el.componentInstance as RubricDesignerModal).find(modal => modal.open) as RubricDesignerModal;
  const rows = () => editor().rubricCriteriaRows.map(row => [row.title, row.weight]);

  async function create(desktop = true) {
    await TestBed.configureTestingModule({ imports: [DetailMyClassesPages],
      providers: [{ provide: GuestSubmissionFeature, useValue: { enabled: () => false, state: () => 'disabled', load: () => Promise.resolve(false), settled: () => Promise.resolve('disabled') } },
        ...routedComponentProviders(), ...httpTestingProviders, ...referenceFilesOffProviders, ...authenticatedUserProviders('teacher')] }).compileComponents();
    fixture = TestBed.createComponent(DetailMyClassesPages); page = fixture.componentInstance;
    http = TestBed.inject(HttpTestingController);
    spyOn(page.device, 'isDesktop').and.returnValue(desktop);
    spyOn(page.device, 'isMobile').and.returnValue(!desktop);
    spyOn(page.device, 'isTablet').and.returnValue(false);
    const alert = TestBed.inject(AlertService);
    spyOn(alert, 'showToast'); spyOn(alert, 'showError'); spyOn(alert, 'showWarning');
    fixture.detectChanges();
  }
  async function open(assignment: object = { _id: 'a1', title: 'Essay', resourceType: 'essay' }) {
    page.onOpenRubric('a1');
    request('GET', '/assignments/teacher/a1').flush({ success: true, data: assignment });
    await settle();
    expect(page.showRubricDialog).toBeTrue();
  }
  /** What a teacher types into an empty editor. */
  function type() {
    editor().rubricLevels = [{ title: 'High', maxPoints: 2 }, { title: 'Low', maxPoints: 1 }];
    editor().rubricCriteriaRows = TITLES.map((title, i) => ({ title, weight: [50, 30, 20][i], cells: ['Good', 'Weak'] }));
  }
  const TYPED = [['Content', 50], ['Structure', 30], ['Grammar', 20]];

  for (const desktop of [true, false]) {
    it(`(${desktop ? 'desktop' : 'phone/tablet'}) a save refused with 429 keeps the typed rubric, and saving again sends it`, async () => {
      await create(desktop); await open(); type();
      editor().onSaveRubric(); await settle();
      expect(rows()).toEqual(TYPED);                     // while it is being saved
      tooMany(request('PATCH', '/assignments/a1')); await settle();
      expect(page.errorModal.title).toBe('Save rubric failed');
      expect(rows()).toEqual(TYPED);
      editor().onSaveRubric(); await settle();
      const again = request('PATCH', '/assignments/a1');
      expect(again.request.body.rubrics.criteria.map((row: { name: string; weight: number }) => [row.name, row.weight])).toEqual(TYPED);
      again.flush({ success: true, data: saved() }); await settle();
      expect(page.showRubricDialog).toBeFalse();
    });
  }

  it('changes to a saved rubric also survive a failed save', async () => {
    await create(); await open(saved());
    editor().rubricCriteriaRows[0].cells[0] = 'Changed by the teacher';
    editor().onSaveRubric(); await settle();
    request('PATCH', '/assignments/a1').flush({ success: false, message: 'No' }, { status: 500, statusText: 'Error' }); await settle();
    expect(editor().rubricCriteriaRows[0].cells[0]).toBe('Changed by the teacher');
  });

  it('a failed Save to Library keeps the typed rubric', async () => {
    await create(); await open(); type();
    editor().onSaveToLibrary(); await settle();
    const saving = page.saveCurrentRubricToLibrary(); await settle();
    tooMany(request('POST', '/rubrics')); await saving; await settle();
    expect(rows()).toEqual(TYPED);
  });

  it('a failed Import file keeps the typed rubric', async () => {
    await create(); await open(); type();
    const importing = page.onAssignmentRubricAttachFile(new File(['x'], 'rubric.docx')); await settle();
    request('POST', '/rubrics/parse-template').flush({ success: false, message: 'No points' }, { status: 422, statusText: 'Error' });
    await importing; await settle();
    // An alert, not the page's own error box: that one opens behind the rubric editor.
    expect(TestBed.inject(AlertService).showError).toHaveBeenCalledWith('Attach rubric failed', 'No points');
    expect(page.errorModal.open).toBeFalse();
    expect(rows()).toEqual(TYPED);
  });

  it('a failed Generate with AI keeps the typed rubric', async () => {
    await create(); await open(); type();
    const generating = page.onAssignmentRubricGenerateAi('An essay rubric'); await settle();
    tooMany(request('POST', '/assignments/a1/generate-rubric-prompt')); await generating; await settle();
    expect(page.errorModal.title).toBe('Generate Rubric failed');
    expect(rows()).toEqual(TYPED);
  });

  it('closing without saving discards: the next opening shows the saved rubric', async () => {
    await create(); await open(saved());
    editor().rubricCriteriaRows[0].title = 'Not saved';
    editor().closeDialog(); await settle();
    await open(saved());
    expect(rows()).toEqual(TYPED);
  });

  describe('Import file', () => {
    async function importRubric(weights: (number | undefined)[]) {
      const importing = page.onAssignmentRubricAttachFile(new File(['x'], 'rubric.xlsx')); await settle();
      request('POST', '/rubrics/parse-template').flush({ success: true, rubric: { title: 'Imported', totalPoints: 100,
        levels: [{ name: 'High', score: 2 }, { name: 'Low', score: 1 }],
        criteria: TITLES.map((title, i) => ({ title, ...(weights[i] === undefined ? {} : { weight: weights[i] }), descriptions: ['Good', 'Weak'] })) } });
      await importing; await settle();
    }

    const PDF = new File(['x'], 'rubric.pdf');
    const answer = { success: true, rubric: { title: 'Imported', totalPoints: 100, levels: [{ name: '5', score: 5 }, { name: '4', score: 4 }],
      criteria: TITLES.map((title, i) => ({ title, weight: [34, 33, 33][i], descriptions: ['Good', 'Weak'] })) } };

    it('a PDF fills the editor and saves nothing', async () => {
      await create(); await open();
      const importing = page.onAssignmentRubricAttachFile(PDF); await settle();
      request('POST', '/rubrics/parse-template').flush(answer); await importing; await settle();
      expect(rows()).toEqual([['Content', 34], ['Structure', 33], ['Grammar', 33]]);
      expect(editor().rubricLevels.map(level => level.maxPoints)).toEqual([5, 4]);
      expect(TestBed.inject(AlertService).showToast).toHaveBeenCalledWith(
        'Rubric imported, not saved yet. All criteria have equal weights. Review it before you save it.', 'success');
      http.expectNone(req => req.method === 'PATCH');
    });

    it('a PDF answer that arrives after closing never fills the editor of another opening', async () => {
      await create(); await open();
      const importing = page.onAssignmentRubricAttachFile(PDF); await settle();
      const late = request('POST', '/rubrics/parse-template');
      editor().closeDialog(); await settle(); await open(saved());
      late.flush(answer); await importing; await settle();
      expect(rows()).toEqual(TYPED);
      expect(page.isRubricAttaching).toBeFalse();
    });

    it('keeps the weights from the server, so the rubric can be attached and is saved with them', async () => {
      await create(); await open(); await importRubric([34, 33, 33]);
      expect(rows()).toEqual([['Content', 34], ['Structure', 33], ['Grammar', 33]]);
      expect(editor().isCriterionWeightTotalValid).toBeTrue();
      editor().onSaveRubric(); await settle();
      const put = request('PATCH', '/assignments/a1');
      expect(put.request.body.rubrics.criteria.map((row: { weight: number }) => row.weight)).toEqual([34, 33, 33]);
      expect(put.request.body.rubrics.totalPoints).toBe(100);
    });

    it('replaces a bigger rubric completely: nothing of it is left in the editor or in what is saved', async () => {
      await create(); await open({ _id: 'a1', title: 'Essay', resourceType: 'essay', rubrics: { totalPoints: 100,
        criteria: Array.from({ length: 6 }, (_, i) => ({ id: `old-${i}`, name: `OLD criterion ${i}`, weight: [35, 25, 15, 10, 10, 5][i],
        levels: Array.from({ length: 5 }, (_l, j) => ({ title: `OLD level ${j}`, score: 50 - j * 10, description: `OLD text ${i}.${j}` })) })) } });
      expect(rows().length).toBe(6);
      await importRubric([34, 33, 33]);
      expect(rows()).toEqual([['Content', 34], ['Structure', 33], ['Grammar', 33]]);
      expect(editor().rubricLevels).toEqual([{ title: 'High', maxPoints: 2 }, { title: 'Low', maxPoints: 1 }]);
      expect(JSON.stringify([editor().rubricDesignerTitle, editor().rubricCriteriaRows])).not.toMatch(/OLD|old-/);
      editor().onSaveRubric(); await settle();
      expect(JSON.stringify(request('PATCH', '/assignments/a1').request.body)).not.toMatch(/OLD|old-/);
    });

    it('never fills in a weight the server did not send: it stays blank and cannot be attached', async () => {
      await create(); await open(); await importRubric([50, undefined, 50]);
      expect(rows()).toEqual([['Content', 50], ['Structure', null], ['Grammar', 50]]);
      expect(editor().isCriterionWeightTotalValid).toBeFalse();
    });

    it('a save refused with 429 keeps the imported rubric and the changes made to it', async () => {
      await create(); await open(); await importRubric([34, 33, 33]);
      editor().rubricCriteriaRows[0].title = 'Ideas';
      editor().onSaveRubric(); await settle();
      tooMany(request('PATCH', '/assignments/a1')); await settle();
      expect(rows()).toEqual([['Ideas', 34], ['Structure', 33], ['Grammar', 33]]);
    });
  });

  it('each criterion keeps its id when it is renamed and moved', async () => {
    await create(); await open(saved());
    editor().rubricCriteriaRows[0].title = 'Ideas';
    editor().rubricCriteriaRows.reverse();
    editor().onSaveRubric(); await settle();
    const body = request('PATCH', '/assignments/a1').request.body;
    expect(body.rubrics.criteria.map((row: { id: string; name: string }) => [row.id, row.name])).toEqual([['id-2', 'Grammar'], ['id-1', 'Structure'], ['id-0', 'Ideas']]);
    expect(body.rubric.criteria.map((row: { id: string }) => row.id)).toEqual(['id-2', 'id-1', 'id-0']);
  });

  it('a rubric stored in the older format keeps its ids too', async () => {
    await create();
    await open({ _id: 'a1', title: 'Essay', resourceType: 'essay', rubric: JSON.stringify({ title: 'Old', totalPoints: 100,
      levels: [{ title: 'High', maxPoints: 2 }, { title: 'Low', maxPoints: 1 }],
      criteria: TITLES.map((title, i) => ({ id: `old-${i}`, title, weight: [50, 30, 20][i], cells: ['Good', 'Weak'] })) }) });
    editor().onSaveRubric(); await settle();
    expect(request('PATCH', '/assignments/a1').request.body.rubrics.criteria.map((row: { id: string }) => row.id)).toEqual(['old-0', 'old-1', 'old-2']);
  });

  describe('after an assignment is created', () => {
    const CHOSEN = (): SavedRubric => ({ _id: 'lib-1', name: 'My rubric', rubricData: { totalPoints: 100,
      criteria: TITLES.map((name, i) => ({ id: `lib-${i}`, name, weight: [40, 40, 20][i], levels: levels(name) })) } }) as SavedRubric;
    const LIBRARY = [['Content', 40], ['Structure', 40], ['Grammar', 20]];
    const library = () => TestBed.inject(RubricLibraryStateService);
    const created = (value: object = {}) => ({ _id: 'a1', title: 'Essay', resourceType: 'essay', ...value }) as unknown as BackendAssignment;
    const loadRequests = () => http.match(req => req.url.endsWith('/assignments/teacher/a1')).length;
    let before: string | null;

    beforeEach(async () => {
      before = localStorage.getItem('backend_jwt');
      // A made-up, unsigned sign-in token: the chosen rubric belongs to this teacher.
      localStorage.setItem('backend_jwt', ['{}', JSON.stringify({ sub: 'teacher-1', exp: Math.floor(Date.now() / 1000) + 3600 }), 'x'].map(part => btoa(part)).join('.'));
      await create();
    });
    afterEach(() => { if (before === null) localStorage.removeItem('backend_jwt'); else localStorage.setItem('backend_jwt', before); });

    it('a rubric chosen with "Use" in the library opens for review and is saved only when the teacher applies it', async () => {
      library().useForNextAssignment(CHOSEN());
      await page.onAssignmentCreated(created()); await settle();
      expect(loadRequests()).toBe(0);                    // nothing to wait for, so a 429 cannot lose the choice
      expect(page.selectedRubricAssignmentId).toBe('a1');
      expect(editor().rubricDesignerTitle).toBe('My rubric');
      expect(rows()).toEqual(LIBRARY);
      // Only one popup shows at a time: a toast here would close the form's warning (such as "some files were not added").
      expect(TestBed.inject(AlertService).showToast).not.toHaveBeenCalled();
      http.expectNone(req => req.method === 'PATCH');
      editor().onSaveRubric(); await settle();
      const sent = request('PATCH', '/assignments/a1');
      expect(sent.request.body.rubrics.criteria.map((row: { name: string; weight: number }) => [row.name, row.weight])).toEqual(LIBRARY);
      tooMany(sent); await settle();
      expect(rows()).toEqual(LIBRARY);                   // and a refused save keeps it
      expect(library().chosenForAssignment()).toBeNull();
    });

    it('changing the copy never changes the library rubric', async () => {
      const chosen = CHOSEN();
      library().useForNextAssignment(chosen);
      await page.onAssignmentCreated(created()); await settle();
      editor().rubricCriteriaRows[0].cells[0] = 'Changed';
      page.selectedRubricDesigner!.criteria[0].cells[0] = 'Changed';
      expect(chosen.rubricData.criteria[0].levels[0].description).toBe('Content high');
    });

    it('the choice is used for one assignment only', async () => {
      library().useForNextAssignment(CHOSEN());
      await page.onAssignmentCreated(created()); await settle();
      editor().closeDialog(); await settle();
      const next = page.onAssignmentCreated(created()); await settle();
      request('GET', '/assignments/teacher/a1').flush({ success: true, data: created() }); await next; await settle();
      expect(rows()).toEqual([['', null]]);
    });

    it('it waits when the new assignment does not take it: speaking, or a rubric already applied from a file', async () => {
      library().useForNextAssignment(CHOSEN());
      await page.onAssignmentCreated(created({ resourceType: 'speaking' }));
      await page.onAssignmentCreated(created({ rubrics: saved().rubrics })); await settle();
      expect(page.showRubricDialog).toBeFalse();
      expect(library().chosenForAssignment()?._id).toBe('lib-1');
    });

    it('"Not now" about an uploaded file opens no editor and sends nothing', async () => {
      await page.onAssignmentCreated(created(), true); await settle();
      expect(page.showRubricDialog).toBeFalse();
      expect(loadRequests()).toBe(0);
    });

    it('without a choice, the empty editor opens as before', async () => {
      const done = page.onAssignmentCreated(created()); await settle();
      request('GET', '/assignments/teacher/a1').flush({ success: true, data: created() }); await done; await settle();
      expect(page.showRubricDialog).toBeTrue();
      expect(rows()).toEqual([['', null]]);
    });
  });

  for (const desktop of [true, false]) {
    it(`(${desktop ? 'desktop' : 'phone/tablet'}) the form tells the page when the teacher answered "Not now"`, async () => {
      await create(desktop);
      if (desktop) page.showDialog = true; else page.openSheetAssignment = true;
      await settle();
      const form = fixture.debugElement.query(el => el.componentInstance instanceof AssignmentForm).componentInstance as AssignmentForm;
      const handler = spyOn(page, 'onAssignmentCreated').and.resolveTo();
      for (const postponed of [true, false]) {
        form.rubricPostponed = postponed;
        form.created.emit(saved());
        expect(handler.calls.mostRecent().args[1]).toBe(postponed);
      }
    });
  }
});
