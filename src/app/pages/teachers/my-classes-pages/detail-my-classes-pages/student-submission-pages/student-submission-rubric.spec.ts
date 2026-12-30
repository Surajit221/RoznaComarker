import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';

import { StudentSubmissionPages } from './student-submission-pages';
import { AlertService } from '../../../../../services/alert.service';
import type { AssignmentApiService, BackendAssignment } from '../../../../../api/assignment-api.service';
import { RubricApiService } from '../../../../../api/rubric-api.service';
import type { RubricDesigner } from '../../../../../models/submission-feedback.model';
import { TeacherEvaluationApiService } from '../../../../../api/teacher-evaluation-api.service';
import { authenticatedUserProviders, httpTestingProviders, routedComponentProviders } from '../../../../../../testing/standalone-test-providers';

// The essay page's rubric: a request that fails (such as a 429) never replaces the saved rubric with an older or empty one. Made-up data.
describe('StudentSubmissionPages assignment rubric', () => {
  /** The parts of the page these tests use, including its private ones. */
  interface Page {
    currentSubmission: unknown; currentFeedback: unknown; assignmentId: string | null;
    hasAssignmentRubric: boolean; showDialog: boolean; isRubricSaving: boolean;
    rubricDesignerForModal: RubricDesigner | null;
    assignmentApi: AssignmentApiService;
    loadAssignmentRubricPresence(submission: unknown): Promise<void>;
    refreshRetriedAnalysis(id: string): Promise<unknown>;
    onEditRubric(): Promise<void>;
    onRubricDesignerSave(designer: RubricDesigner): Promise<void>;
    onRubricDesignerAttachFile(file: File): Promise<void>;
    saveRubricAndRegenerate(): Promise<void>;
  }
  let page: Page, alert: AlertService, load: jasmine.Spy, error: jasmine.Spy, toast: jasmine.Spy, warning: jasmine.Spy;

  const tooMany = () => new HttpErrorResponse({ status: 429, error: { message: 'Too many requests.' } });
  const NAMES = ['Ideas', 'Structure', 'Style'];
  const assignment = (names = NAMES) => ({ _id: 'a1', title: 'Essay', rubrics: { totalPoints: 100,
    criteria: names.map((name, i) => ({ id: `id-${i}`, name, weight: [50, 30, 20][i],
      levels: [{ title: 'High', score: 2, description: 'Good' }, { title: 'Low', score: 1, description: 'Weak' }] })) } }) as unknown as BackendAssignment;
  const designer = (names = NAMES): RubricDesigner => ({ title: 'Essay', totalPoints: 100, levels: [{ title: 'High', maxPoints: 2 }, { title: 'Low', maxPoints: 1 }],
    criteria: names.map((title, i) => ({ id: `id-${i}`, title, weight: [50, 30, 20][i], cells: ['Good', 'Weak'] })) });
  const shown = () => page.rubricDesignerForModal?.criteria.map(row => row.title);
  const OLD = ['Old one', 'Old two', 'Old three'];

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [StudentSubmissionPages],
      providers: [...routedComponentProviders({ classId: 'class-1', assignmentId: 'a1', submissionId: 's1' }), ...httpTestingProviders, ...authenticatedUserProviders('teacher'),
        { provide: TeacherEvaluationApiService, useValue: { snapshot: async () => null } }] }).compileComponents();
    page = TestBed.createComponent(StudentSubmissionPages).componentInstance as unknown as Page;
    alert = TestBed.inject(AlertService);
    error = spyOn(alert, 'showError'); toast = spyOn(alert, 'showToast'); warning = spyOn(alert, 'showWarning');
    load = spyOn(page.assignmentApi, 'getAssignmentByIdForTeacher');
    page.currentSubmission = { _id: 's1', assignment: 'a1' };
    // An older copy of the rubric, saved with the student's result.
    page.currentFeedback = { submissionId: 's1', rubricDesigner: designer(OLD) };
  });

  // These names are also the keys of the built-in categories; they used to be replaced by labels such as "Grammar & Mechanics".
  describe('the teacher\'s criterion names are never replaced', () => {
    const TEACHER = ['TASK RESPONSE', 'CONTENT', 'ORGANIZATION', 'GRAMMAR', 'VOCABULARY', 'MECHANICS', 'Grammar'];
    let update: jasmine.Spy;
    const sent = () => (update.calls.mostRecent().args[1] as { rubrics: { criteria: { name: string }[] } }).rubrics.criteria.map(row => row.name);
    beforeEach(() => {
      page.hasAssignmentRubric = true;
      load.and.resolveTo(assignment(TEACHER));
      update = spyOn(page.assignmentApi, 'updateAssignmentRubrics').and.resolveTo(assignment(TEACHER));
      spyOn(page, 'refreshRetriedAnalysis').and.resolveTo();
    });

    it('when the editor opens', async () => {
      await page.onEditRubric();
      expect(shown()).toEqual(TEACHER);
    });

    it('when nothing is changed and the rubric is saved, and after the save', async () => {
      await page.onEditRubric();
      await page.onRubricDesignerSave(page.rubricDesignerForModal!);
      expect(sent()).toEqual(TEACHER);
      expect(shown()).toEqual(TEACHER);
      await page.saveRubricAndRegenerate();
      expect(sent()).toEqual(TEACHER);
    });

    it('when a file is imported; nothing is saved by the import', async () => {
      spyOn(TestBed.inject(RubricApiService), 'parseRubricTemplate').and.resolveTo({ title: 'Rubric', totalPoints: 100, levels: [{ name: '5', score: 5 }, { name: '4', score: 4 }],
        criteria: TEACHER.map(title => ({ title, weight: 14, descriptions: ['a', 'b'] })) });
      await page.onRubricDesignerAttachFile(new File(['x'], 'Writing Marking Criteria.docx'));
      expect(shown()).toEqual(TEACHER);
      expect(update).not.toHaveBeenCalled();
    });

    it('in an older rubric kept with the student\'s result', async () => {
      load.and.resolveTo({ _id: 'a1', title: 'Essay' } as BackendAssignment);
      page.currentFeedback = { submissionId: 's1', rubricDesigner: designer(['CONTENT', 'GRAMMAR', 'MECHANICS']) };
      await page.onEditRubric();
      expect(shown()).toEqual(['CONTENT', 'GRAMMAR', 'MECHANICS']);
    });
  });

  describe('Import file with a PDF', () => {
    const PDF = new File(['x'], 'Rubric.PDF');
    const parsed = (weight = 25) => ({ title: 'Marking criteria', totalPoints: 100, levels: [5, 4].map(score => ({ name: String(score), score })),
      criteria: ['TASK RESPONSE', 'ORGANIZATION', 'GRAMMAR', 'VOCABULARY'].map(title => ({ title, weight, descriptions: ['a', 'b'] })) });
    const importing = () => (page as unknown as { isRubricUploading: boolean }).isRubricUploading;
    let parse: jasmine.Spy, update: jasmine.Spy;
    beforeEach(async () => {
      page.hasAssignmentRubric = true; load.and.resolveTo(assignment());
      update = spyOn(page.assignmentApi, 'updateAssignmentRubrics').and.resolveTo(assignment());
      parse = spyOn(TestBed.inject(RubricApiService), 'parseRubricTemplate').and.resolveTo(parsed());
      await page.onEditRubric();
    });

    it('fills the editor, saves nothing and says so', async () => {
      await page.onRubricDesignerAttachFile(PDF);
      expect(shown()).toEqual(['TASK RESPONSE', 'ORGANIZATION', 'GRAMMAR', 'VOCABULARY']);
      expect(page.rubricDesignerForModal?.levels).toEqual([{ title: '5', maxPoints: 5 }, { title: '4', maxPoints: 4 }]);
      expect(update).not.toHaveBeenCalled();
      expect(toast.calls.mostRecent().args).toEqual(['Rubric imported, not saved yet. All criteria have equal weights. Review it before you save it.', 'success']);
    });

    it('replaces a bigger rubric completely: nothing of it is left in the editor or in what is saved', async () => {
      load.and.resolveTo({ _id: 'a1', title: 'Essay', rubrics: { totalPoints: 100,
        criteria: Array.from({ length: 6 }, (_, i) => ({ id: `old-${i}`, name: `OLD criterion ${i}`, weight: [35, 25, 15, 10, 10, 5][i],
        levels: Array.from({ length: 5 }, (_l, j) => ({ title: `OLD level ${j}`, score: 50 - j * 10, description: `OLD text ${i}.${j}` })) })) } } as unknown as BackendAssignment);
      spyOn(page, 'refreshRetriedAnalysis').and.resolveTo();
      await page.onEditRubric();
      expect(JSON.stringify(page.rubricDesignerForModal)).toContain('OLD criterion 5');
      await page.onRubricDesignerAttachFile(PDF);
      expect(shown()).toEqual(['TASK RESPONSE', 'ORGANIZATION', 'GRAMMAR', 'VOCABULARY']);
      expect(JSON.stringify(page.rubricDesignerForModal)).not.toMatch(/OLD|old-/);
      await page.onRubricDesignerSave(page.rubricDesignerForModal!);
      expect(update).toHaveBeenCalled();
      expect(JSON.stringify(update.calls.mostRecent().args[1])).not.toMatch(/OLD|old-/);
    });

    it('a refused PDF shows the reason and keeps the rubric', async () => {
      parse.and.rejectWith(new HttpErrorResponse({ status: 422, error: { message: 'This PDF looks like a scan.' } }));
      await page.onRubricDesignerAttachFile(PDF);
      expect(error).toHaveBeenCalledOnceWith('Attach rubric failed', 'This PDF looks like a scan.');
      expect(shown()).toEqual(NAMES);
      expect(importing()).toBeFalse();
    });

    for (const [name, leave] of [['Cancel', () => (page as unknown as { closeRubricDesignerDialog(): void }).closeRubricDesignerDialog()],
      ['moving to another student', () => { page.currentSubmission = { _id: 's2', assignment: 'a1' }; }]] as const) {
      it(`an answer or error that arrives after ${name} is ignored`, async () => {
        for (const fails of [false, true]) {
          page.currentSubmission = { _id: 's1', assignment: 'a1' };
          let settle!: () => void;
          parse.and.returnValue(new Promise((resolve, reject) => { settle = () => (fails ? reject(new Error('late')) : resolve(parsed())); }));
          const pending = page.onRubricDesignerAttachFile(PDF);
          expect(importing()).toBeTrue();
          leave(); settle(); await pending;
          expect(shown()).toEqual(NAMES);
          expect(error).not.toHaveBeenCalled();
          expect(importing()).toBeFalse();
        }
      });
    }

    it('other types are refused before anything is sent', async () => {
      await page.onRubricDesignerAttachFile(new File(['x'], 'rubric.txt'));
      expect(warning).toHaveBeenCalledOnceWith('Unsupported file', 'Please choose a PDF, DOCX or XLSX rubric file.');
      expect(parse).not.toHaveBeenCalled();
    });
  });

  describe('opening View / Edit Rubric', () => {
    beforeEach(() => { page.hasAssignmentRubric = true; });

    it('shows the saved rubric', async () => {
      load.and.resolveTo(assignment());
      await page.onEditRubric();
      expect(page.showDialog).toBeTrue();
      expect(shown()).toEqual(NAMES);
      expect(error).not.toHaveBeenCalled();
    });

    it('a 429 shows the error and closes the editor: no empty or older rubric that could be saved over the real one', async () => {
      load.and.rejectWith(tooMany());
      await page.onEditRubric();
      expect(error).toHaveBeenCalledOnceWith('Failed to load assignment rubric', 'Too many requests.');
      expect(page.showDialog).toBeFalse();
      expect(shown()).toBeUndefined();
      load.and.resolveTo(assignment());
      await page.onEditRubric();
      expect(page.showDialog).toBeTrue();
      expect(shown()).toEqual(NAMES);
    });

    it('an assignment without its own rubric still falls back to the copy in the result, as before', async () => {
      load.and.resolveTo({ _id: 'a1', title: 'Essay' } as BackendAssignment);
      await page.onEditRubric();
      expect(page.showDialog).toBeTrue();
      expect(shown()).toEqual(OLD);
    });
  });

  describe('saving', () => {
    let save: jasmine.Spy, refresh: jasmine.Spy;
    const CHANGED = ['Thesis', 'Structure', 'Style'];
    beforeEach(() => {
      page.showDialog = true;
      save = spyOn(page.assignmentApi, 'updateAssignmentRubrics').and.resolveTo(assignment(CHANGED));
      refresh = spyOn(page, 'refreshRetriedAnalysis').and.resolveTo({});
      load.and.resolveTo(assignment(CHANGED));
    });

    it('when only the reload fails, the rubric is saved and kept, and no error is shown', async () => {
      load.and.rejectWith(tooMany());
      await page.onRubricDesignerSave(designer(CHANGED));
      expect(save).toHaveBeenCalledTimes(1);
      expect(shown()).toEqual(CHANGED);
      expect(page.hasAssignmentRubric).toBeTrue();
      expect(error).not.toHaveBeenCalled();
      expect(toast).toHaveBeenCalledOnceWith('Rubric saved', 'success');
      expect(page.showDialog).toBeFalse();
    });

    it('when only the results fail to refresh, it says the rubric was saved (not "Save rubric failed")', async () => {
      refresh.and.rejectWith(tooMany());
      await page.onRubricDesignerSave(designer(CHANGED));
      expect(error).not.toHaveBeenCalled();
      expect(warning).toHaveBeenCalledOnceWith('Rubric saved', "The results on this page couldn't be refreshed. Reload the page to see the latest.");
      expect(toast).not.toHaveBeenCalled();
      expect(page.showDialog).toBeFalse();
    });

    it('moving to another submission meanwhile is not reported as a failed refresh', async () => {
      refresh.and.callFake(async () => { page.currentSubmission = { _id: 's2', assignment: 'a1' }; throw { status: 409 }; });
      await page.onRubricDesignerSave(designer(CHANGED));
      expect(warning).not.toHaveBeenCalled();
      expect(error).not.toHaveBeenCalled();
      expect(toast).toHaveBeenCalledOnceWith('Rubric saved', 'success');
    });

    it('a save that really fails says so, keeps the editor open and reloads nothing', async () => {
      save.and.rejectWith(tooMany());
      await page.onRubricDesignerSave(designer(CHANGED));
      expect(error).toHaveBeenCalledOnceWith('Save rubric failed', 'Too many requests.');
      expect(page.showDialog).toBeTrue();
      expect(load).not.toHaveBeenCalled();
      expect(toast).not.toHaveBeenCalled();
      expect(page.isRubricSaving).toBeFalse();
    });

    it('the criteria keep their ids from loading to saving, in both stored formats', async () => {
      page.hasAssignmentRubric = true;
      load.and.resolveTo(assignment());
      await page.onEditRubric();
      expect(page.rubricDesignerForModal?.criteria.map(row => row.id)).toEqual(['id-0', 'id-1', 'id-2']);
      load.and.resolveTo({ _id: 'a1', title: 'Essay', rubric: JSON.stringify(designer()) } as unknown as BackendAssignment);
      await page.onEditRubric();
      expect(page.rubricDesignerForModal?.criteria.map(row => row.id)).toEqual(['id-0', 'id-1', 'id-2']);
      await page.onRubricDesignerSave(page.rubricDesignerForModal!);
      const sent = save.calls.mostRecent().args[1] as { rubrics: { criteria: { id: string }[] } };
      expect(sent.rubrics.criteria.map(row => row.id)).toEqual(['id-0', 'id-1', 'id-2']);
    });
  });

  describe('checking whether the assignment has a rubric', () => {
    const submission = { _id: 's1', assignment: 'a1' };

    it('a successful check is not repeated', async () => {
      load.and.resolveTo(assignment());
      await page.loadAssignmentRubricPresence(submission);
      await page.loadAssignmentRubricPresence(submission);
      expect(load).toHaveBeenCalledTimes(1);
      expect(page.hasAssignmentRubric).toBeTrue();
    });

    it('a failed check runs again with the next submission', async () => {
      load.and.rejectWith(tooMany());
      await page.loadAssignmentRubricPresence(submission);
      expect(page.hasAssignmentRubric).toBeFalse();
      load.and.resolveTo(assignment());
      await page.loadAssignmentRubricPresence({ _id: 's2', assignment: 'a1' });
      expect(load).toHaveBeenCalledTimes(2);
      expect(page.hasAssignmentRubric).toBeTrue();
    });

    it('after a failed check, the button checks again and opens the saved rubric, not an empty editor', async () => {
      load.and.rejectWith(tooMany());
      await page.loadAssignmentRubricPresence(submission);
      load.and.resolveTo(assignment());
      await page.onEditRubric();
      expect(page.hasAssignmentRubric).toBeTrue();
      expect(page.showDialog).toBeTrue();
      expect(shown()).toEqual(NAMES);
    });

    it('when that check fails too, it shows an error and opens nothing', async () => {
      load.and.rejectWith(tooMany());
      await page.loadAssignmentRubricPresence(submission);
      await page.onEditRubric();
      expect(error).toHaveBeenCalledOnceWith('Failed to load assignment rubric', "We couldn't check this assignment's rubric. Please try again.");
      expect(page.showDialog).toBeFalse();
    });

    it('opens nothing when the teacher moved to another submission during that check', async () => {
      load.and.rejectWith(tooMany());
      await page.loadAssignmentRubricPresence(submission);
      load.and.callFake(async () => { page.currentSubmission = { _id: 's2', assignment: 'a1' }; return assignment(); });
      await page.onEditRubric();
      expect(page.showDialog).toBeFalse();
      expect(error).not.toHaveBeenCalled();
    });

    it('after a check that found no rubric, Create Rubric opens an empty editor without another request', async () => {
      load.and.resolveTo({ _id: 'a1', title: 'Essay' } as BackendAssignment);
      await page.loadAssignmentRubricPresence(submission);
      await page.onEditRubric();
      expect(load).toHaveBeenCalledTimes(1);
      expect(page.showDialog).toBeTrue();
      expect(page.rubricDesignerForModal).toBeNull();
    });

    it('a failed check is forgotten for a submission without an assignment', async () => {
      load.and.rejectWith(tooMany());
      await page.loadAssignmentRubricPresence(submission);
      page.currentSubmission = { _id: 's3' }; page.assignmentId = null;
      await page.loadAssignmentRubricPresence({ _id: 's3' });
      await page.onEditRubric();
      expect(error).not.toHaveBeenCalled();
      expect(page.showDialog).toBeTrue();
    });

    it('a failed check still uses the rubric sent with the submission', async () => {
      load.and.rejectWith(tooMany());
      await page.loadAssignmentRubricPresence({ _id: 's1', assignment: assignment() });
      expect(page.hasAssignmentRubric).toBeTrue();
    });
  });
});
