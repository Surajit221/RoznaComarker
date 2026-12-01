import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpTestingController, type TestRequest } from '@angular/common/http/testing';

import { DetailMyClassesPages } from './detail-my-classes-pages';
import { RubricDesignerModal } from '../../../../components/teacher/rubric-designer-modal/rubric-designer-modal';
import { GuestSubmissionFeature } from '../../../../services/guest-submission-feature.service';
import { AlertService } from '../../../../services/alert.service';
import type { BackendAssignment } from '../../../../api/assignment-api.service';
import { authenticatedUserProviders, httpTestingProviders, referenceFilesOffProviders, routedComponentProviders } from '../../../../../testing/standalone-test-providers';

// The class page's rubric editor: the teacher's work survives every failed action, and an imported rubric keeps its weights.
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
    expect(page.errorModal.title).toBe('Attach rubric failed');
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

    it('keeps the weights from the server, so the rubric can be attached and is saved with them', async () => {
      await create(); await open(); await importRubric([34, 33, 33]);
      expect(rows()).toEqual([['Content', 34], ['Structure', 33], ['Grammar', 33]]);
      expect(editor().isCriterionWeightTotalValid).toBeTrue();
      editor().onSaveRubric(); await settle();
      const put = request('PATCH', '/assignments/a1');
      expect(put.request.body.rubrics.criteria.map((row: { weight: number }) => row.weight)).toEqual([34, 33, 33]);
      expect(put.request.body.rubrics.totalPoints).toBe(100);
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
});
