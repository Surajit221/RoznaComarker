import { GuestSubmissionFeature, type GuestFeatureState } from '../../../../../services/guest-submission-feature.service';
import { CommonModule } from '@angular/common';
import { Component, EventEmitter, inject, Input, type OnDestroy, Output, SimpleChanges, ViewChild } from '@angular/core';
import {
  AbstractControl,
  FormBuilder,
  FormGroup,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import { DeviceService } from '../../../../../services/device.service';
import { AlertService } from '../../../../../services/alert.service';
import { AssignmentApiService, type BackendAssignment } from '../../../../../api/assignment-api.service';
import { RubricDesignerModal } from '../../../../../components/teacher/rubric-designer-modal/rubric-designer-modal';
import type { RubricDesigner } from '../../../../../models/submission-feedback.model';
import { FormsModule } from '@angular/forms';
import { RubricLibrarySelector } from '../../../../../components/teacher/rubric-library-selector/rubric-library-selector';
import { ModalDialog } from '../../../../../shared/modal-dialog/modal-dialog';
import { RubricApiService, type SavedRubric } from '../../../../../api/rubric-api.service';
import { RubricLibraryStateService } from '../../../../../services/rubric-library-state.service';
import { designerToRubricData, rubricDataToDesigner } from '../../../../../utils/rubric-library.util';
import { getAssignmentCapabilities } from '../../../../../utils/assignment-capabilities';
import { DraftLimitFeature } from '../../../../../services/draft-limit-feature.service';
import { RUBRIC_DRAFT_TIMEOUT_MESSAGE, ReferenceFilesField, type ReferenceUploadSummary } from '../../../../../components/teacher/reference-files-field/reference-files-field';
import { UnsavedWorkRegistry } from '../../../../../core/app-update/unsaved-work';
import { Subscription } from 'rxjs';
import { AiGradingSettings, aiGradingGroup } from '../../../../../components/teacher/ai-grading-settings/ai-grading-settings';
import { aiGradingErrorMessage, aiGradingFormValue, aiGradingPayload } from '../../../../../utils/ai-grading';

/** Notes for one popup, in order, skipping empty ones. */
const joinNotes = (...notes: string[]) => notes.filter(Boolean).join(' ');

let nextFormId = 0;

@Component({
  selector: 'app-assignment-form',
  imports: [CommonModule, ReactiveFormsModule, FormsModule, RubricDesignerModal, RubricLibrarySelector, ModalDialog, ReferenceFilesField, AiGradingSettings],
  templateUrl: './assignment-form.html',
  styleUrl: './assignment-form.css',
})
export class AssignmentForm implements OnDestroy {
  guestFeature = inject(GuestSubmissionFeature);
  @ViewChild(RubricDesignerModal) rubricEditor?: RubricDesignerModal;
  /** Reference files for AI marking (writing assignments; shown only when the backend has the feature on). */
  @ViewChild(ReferenceFilesField) referenceFiles?: ReferenceFilesField;
  /** A rubric from a reference file was applied on the server while this form was open. */
  private rubricAppliedFromFile = false;
  /** That rubric, until the next save starts: used when the assignment can't be read back. */
  private appliedRubric: RubricDesigner | null = null;
  /** The form shows a rubric from a file that could not be read back: "Update" leaves the server's one alone unless the teacher changes it. */
  private rubricNotReadBack = false;
  /** An uploaded file gave no rubric and the teacher chose "Not now" (read by the page when the assignment is created). */
  rubricPostponed = false;
  /** Saving or files uploading: the dialog around this form ignores backdrop clicks (bound by the hosting page). */
  busy(): boolean { return this.isSubmitting || Boolean(this.referenceFiles?.busy()); }
  /** "Saving…" while the save waits on a slow rubric draft from a reference file (the field shows why, with Skip). */
  submitLabel(): string {
    if (this.isSubmitting && this.referenceFiles?.rubricWait()) return 'Saving…';
    return this.assignment?._id ? 'Update' : 'Submit';
  }
  classForm: FormGroup;
  @Input() classId: string | null = null;
  @Input() assignment: BackendAssignment | null = null;
  @Output() created = new EventEmitter<BackendAssignment>();
  @Output() updated = new EventEmitter<BackendAssignment>();
  @Output() closed = new EventEmitter<void>();
  /** After an edit that saved changed AI settings (the page then offers to re-evaluate submissions graded with the old ones). */
  @Output() aiGradingSaved = new EventEmitter<string>();
  device = inject(DeviceService);
  /** "Maximum drafts" is offered only when the backend has the draft limit on (fails closed). */
  draftLimit = inject(DraftLimitFeature);
  private assignmentApi = inject(AssignmentApiService);
  private alert = inject(AlertService);
  private rubricApi = inject(RubricApiService);
  private rubricLibraryState = inject(RubricLibraryStateService);
  private unsaved = inject(UnsavedWorkRegistry);
  /** The page has two of these forms (modal and bottom sheet), so each registers under its own key. */
  private readonly unsavedKey = `assignment-form-${++nextFormId}`;
  /** Element ids of the AI Grading section (the page holds two of these forms). */
  readonly aiGradingIdPrefix = `${this.unsavedKey}-ai`;
  /** The form's values and the rubric when the form opened (or the rubric last loaded from the server); changes are differences from them. */
  private formBaseline = '';
  private rubricBaseline = '';
  private formChanges?: Subscription;

  isSubmitting = false;
  isRubricDialogOpen = false;
  rubricDesignerForModal: RubricDesigner | null = null;
  isRubricSaving = false;
  isRubricImporting = false;
  /** Counts imports; closing the editor counts too, so an answer that arrives after it is ignored. */
  private rubricImportRun = 0;
  isRubricGenerating = false;
  isRubricSelectorOpen = false;
  isSaveToLibraryOpen = false;
  isSavingToLibrary = false;
  libraryName = '';
  libraryDescription = '';
  private libraryRubricDraft: RubricDesigner | null = null;
  get capabilities() { return getAssignmentCapabilities(this.assignment); }
  get isResourceAssignment(): boolean { return !this.capabilities.writingControls; }

  constructor(private fb: FormBuilder) {
    this.classForm = this.createForm();
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['assignment']) {
      this.applyAssignmentToForm();
    }
  }

  ngOnInit(): void {
    void this.guestFeature.load();
    // The draft limit config may arrive after the form opened: filling in its default is not a change the teacher made.
    void this.draftLimit.load().then(() => {
      const clean = !this.hasFormChanges();
      this.applyMaxDrafts();
      if (clean) this.formBaseline = this.formSnapshot();
      this.syncUnsaved();
    });
    this.applyAssignmentToForm();
    this.formChanges ??= this.classForm.valueChanges.subscribe(() => this.syncUnsaved());
  }

  ngOnDestroy(): void {
    this.formChanges?.unsubscribe();
    this.unsaved.clear(this.unsavedKey);
  }

  /**
   * Unsaved input: a field or the rubric differs from what the form opened with (changing it back counts as clean), or a reference file
   * is chosen but not uploaded yet. The hosting page asks before discarding it.
   */
  hasUnsavedChanges(): boolean {
    return this.hasFormChanges() || this.rubricSnapshot() !== this.rubricBaseline || Boolean(this.referenceFiles?.hasStaged());
  }

  /** The page decided to close without saving: the form is reset and nothing stays registered. */
  discardChanges(): void { this.onReset(); }

  private hasFormChanges(): boolean { return this.formSnapshot() !== this.formBaseline; }
  private formSnapshot(): string {
    const value = this.classForm.getRawValue();
    // maxDrafts only counts while it is shown (it is never sent otherwise).
    return JSON.stringify({ ...value, maxDrafts: this.showMaxDrafts ? value.maxDrafts : null });
  }
  private rubricSnapshot(): string { return JSON.stringify(this.rubricDesignerForModal ?? null); }
  private syncUnsaved(): void {
    // Reference files register on their own (reference-files-field); this entry covers the fields and the rubric.
    if (this.hasFormChanges() || this.rubricSnapshot() !== this.rubricBaseline) {
      this.unsaved.register(this.unsavedKey, 'You have unsaved changes to this assignment. Leave and discard them?');
    } else this.unsaved.clear(this.unsavedKey);
  }

  /** Shown (and validated) only with the draft limit on and "Allow another draft" checked; otherwise ignored and never sent. */
  get showMaxDrafts(): boolean {
    return this.draftLimit.config().enabled && this.capabilities.allowResubmission && this.classForm.get('allowResubmission')?.value === true;
  }
  private applyMaxDrafts(): void {
    const control = this.classForm.get('maxDrafts');
    if (!control) return;
    const { min, max } = this.draftLimit.config();
    if (this.showMaxDrafts) {
      control.setValidators([Validators.required, Validators.min(min), Validators.max(max), Validators.pattern(/^\d+$/)]);
      if (control.value === null || control.value === '') control.setValue(this.assignment?.maxDrafts ?? this.draftLimit.config().default, { emitEvent: false });
    } else {
      control.clearValidators();
    }
    control.updateValueAndValidity({ emitEvent: false });
  }

  private applyAssignmentToForm(): void {
    const a = this.assignment;
    const writingTypeControl = this.classForm.get('writingType');
    const messageControl = this.classForm.get('message');
    if (!getAssignmentCapabilities(a).writingControls) {
      writingTypeControl?.clearValidators();
      messageControl?.setValidators([Validators.maxLength(500)]);
    } else {
      writingTypeControl?.setValidators([Validators.required]);
      messageControl?.setValidators([Validators.required, Validators.minLength(10), Validators.maxLength(500)]);
    }
    writingTypeControl?.updateValueAndValidity({ emitEvent: false });
    messageControl?.updateValueAndValidity({ emitEvent: false });
    if (a) {
      const deadline = a.deadline ? new Date(a.deadline) : null;
      const dateOnly = deadline && !Number.isNaN(deadline.getTime()) ? deadline.toISOString().split('T')[0] : '';

      this.classForm.reset();
      this.classForm.patchValue({
        className: a.title || '',
        writingType: a.writingType || '',
        startDate: dateOnly,
        message: a.instructions || '',
        allowGuestSubmission: a.allowGuestSubmission === true,
        showMarksToStudent: a.showMarksToStudent !== false,
        hideSuggestionsFromStudents: a.hideSuggestionsFromStudents === true,
        allowResubmission: a.allowResubmission === true,
        requireAdaptiveBeforeResubmission:
          a.allowResubmission === true && a.requireAdaptiveBeforeResubmission === true,
        maxDrafts: a.maxDrafts ?? null,
        aiGrading: aiGradingFormValue(a.aiGrading)
      });
      this.applyMaxDrafts();
      
      // Load existing rubric if present
      this.loadRubricFromAssignment(a);
      this.formBaseline = this.formSnapshot();
      this.syncUnsaved();
      return;
    }

    this.classForm.reset();
    const today = new Date().toISOString().split('T')[0];
    this.classForm.get('startDate')?.setValue(today);
    this.classForm.patchValue({
      allowGuestSubmission: false,
      showMarksToStudent: true,
      hideSuggestionsFromStudents: false,
      allowResubmission: false,
      requireAdaptiveBeforeResubmission: false,
      maxDrafts: null,
      aiGrading: aiGradingFormValue(null)
    });
    this.applyMaxDrafts();
    
    // A new assignment must be persisted before any rubric workflow starts.
    this.rubricDesignerForModal = null;
    this.rubricBaseline = this.rubricSnapshot();
    this.formBaseline = this.formSnapshot();
    this.syncUnsaved();
  }

  createForm(): FormGroup {
    return this.fb.group(
      {
        className: ['', [Validators.required, Validators.minLength(3)]],
        writingType: ['', Validators.required],
        startDate: ['', Validators.required],
        message: ['', [Validators.required, Validators.minLength(10), Validators.maxLength(500)]],
        allowGuestSubmission: [false],
        showMarksToStudent: [true],
        hideSuggestionsFromStudents: [false],
        allowResubmission: [false],
        requireAdaptiveBeforeResubmission: [false],
        maxDrafts: [null as number | null],
        aiGrading: aiGradingGroup(this.fb),
      }
    );
  }

  isFieldInvalid(fieldName: string): boolean {
    const field = this.classForm.get(fieldName);
    return !!(field && field.invalid && (field.dirty || field.touched));
  }

  onAllowResubmissionChange(): void {
    if (this.classForm.value.allowResubmission !== true) {
      this.classForm.get('requireAdaptiveBeforeResubmission')?.setValue(false);
    }
    this.applyMaxDrafts();
  }

  onSubmit(): void {
    if (this.isSubmitting) return;
    void this.handleSubmit();
  }

  private async handleSubmit() {
    if (this.isSubmitting) return;

    if (!this.classForm.valid) {
      this.markAllFieldsAsTouched();
      return;
    }

    try {
      this.isSubmitting = true;
      // Never build the request from a pending or failed availability check.
      const guestState = this.isResourceAssignment ? null : await this.guestFeature.settled();

      const title = this.classForm.value.className;
      const instructions = this.classForm.value.message;
      const writingType = this.classForm.value.writingType;
      const deadlineDateOnly = this.classForm.value.startDate;

      const now = new Date();
      const deadlineDate = new Date(`${deadlineDateOnly}T23:59:59.999`);
      if (Number.isNaN(deadlineDate.getTime())) {
        this.alert.showError('Invalid deadline', 'Please select a valid deadline date.');
        return;
      }

      if (deadlineDate.getTime() <= now.getTime()) {
        this.alert.showError(
          'Invalid deadline',
          'Deadline must be in the future. Please pick a later date.'
        );
        return;
      }

      const deadline = deadlineDate.toISOString();

      const payload: any = {
        title,
        deadline,
        instructions,
      };
      if (this.capabilities.showMarksToStudent) payload.showMarksToStudent = this.classForm.value.showMarksToStudent === true;
      if (this.capabilities.hideSuggestionsFromStudents) payload.hideSuggestionsFromStudents = this.classForm.value.hideSuggestionsFromStudents === true;
      if (this.capabilities.allowResubmission) payload.allowResubmission = this.classForm.value.allowResubmission === true;
      if (this.capabilities.requireAdaptiveBeforeResubmission) payload.requireAdaptiveBeforeResubmission =
        this.classForm.value.allowResubmission === true && this.classForm.value.requireAdaptiveBeforeResubmission === true;
      if (this.showMaxDrafts) payload.maxDrafts = Number(this.classForm.value.maxDrafts);
      // Writing only. A new assignment always stores its settings; an edit sends them only when they changed, so an unchanged edit never
      // depends on the plan check.
      if (!this.isResourceAssignment) {
        const aiGrading = aiGradingPayload(this.classForm.getRawValue().aiGrading);
        const opened = aiGradingPayload(aiGradingFormValue(this.assignment?.aiGrading));
        if (!this.assignment?._id || JSON.stringify(aiGrading) !== JSON.stringify(opened)) payload.aiGrading = aiGrading;
      }
      let guestWarning = false;
      if (guestState) {
        payload.writingType = writingType;
        const guest = this.guestDecision(guestState);
        if (guest.block) {
          this.alert.showError('Guest setting not saved',
            "Couldn't confirm whether submission without login is available. Check your connection and try again.");
          return;
        }
        if (guest.send !== undefined) payload.allowGuestSubmission = guest.send;
        guestWarning = guest.warn === true;
      }
      
      // Existing assignments retain their rubric edit support. Creation never
      // sends a draft rubric: the parent opens the persisted-assignment editor.
      const keepServerRubric = this.rubricNotReadBack && this.rubricSnapshot() === this.rubricBaseline;
      if (this.assignment?._id && this.rubricDesignerForModal && !keepServerRubric) {
        payload.rubrics = {
          totalPoints: 100,
          criteria: this.rubricDesignerForModal.criteria.map(c => ({
            ...(c.id ? { id: c.id } : {}),
            name: c.title,
            weight: Number(c.weight) || 0,
            levels: this.rubricDesignerForModal!.levels.map((lvl, i) => ({
              title: lvl.title,
              score: lvl.maxPoints,
              description: c.cells[i] || ''
            }))
          }))
        };
      }

      // From here on, only a rubric applied from a file after this save is newer than its answer.
      this.appliedRubric = null;
      if (this.assignment?._id) {
        let updated = await this.assignmentApi.updateAssignment(this.assignment._id, payload);
        const files = await this.finishReferenceFiles(this.assignment._id);
        if (files.applied) updated = await this.readBackRubric(updated);
        // SweetAlert shows one popup at a time: a warning replaces the success toast (a rubric applied from a file had its own).
        if (guestWarning) this.showGuestOffWarning();
        else if (files.notAdded) this.alert.showWarning('Assignment updated, but some files were not added', joinNotes(files.notAdded, files.rubricNote));
        else if (files.rubricNote) this.alert.showWarning('Assignment updated', files.rubricNote);
        else if (!files.applied) this.alert.showToast('Assignment updated successfully', 'success');
        this.updated.emit(updated);
        if (payload.aiGrading !== undefined) this.aiGradingSaved.emit(this.assignment._id);
        this.closeDialog();
        return;
      }

      const classId = this.classId;
      if (!classId) {
        this.alert.showError('Missing class', 'Unable to create assignment: class id is missing.');
        return;
      }

      payload.classId = classId;
      let created = await this.assignmentApi.createAssignment(payload);

      // Reference files need the new assignment's id: they upload (and, for a rubric file, are reviewed) before the dialog closes.
      // With a rubric applied, the parent receives the assignment with it, so it does not open an empty rubric editor.
      const files = created?._id ? await this.finishReferenceFiles(created._id) : { applied: false, notAdded: '', rubricNote: '' };
      if (files.applied) created = await this.readBackRubric(created);
      if (guestWarning) this.showGuestOffWarning();
      else if (files.notAdded) this.alert.showWarning('Assignment created, but some files were not added', joinNotes(files.notAdded, files.rubricNote));
      else if (files.rubricNote) this.alert.showWarning('Assignment created', files.rubricNote);
      else if (!files.applied) this.alert.showToast('Assignment created successfully', 'success');
      this.created.emit(created);
      this.closeDialog();
    } catch (err: any) {
      const message = aiGradingErrorMessage(err) || err?.error?.message || err?.message || 'Please try again';
      this.alert.showError(this.assignment?._id ? 'Failed to update assignment' : 'Failed to create assignment', message);
    } finally {
      this.isSubmitting = false;
    }
  }

  /**
   * Decides the allowGuestSubmission field from the confirmed availability. Omitting it keeps the stored
   * value on edit and means false on create, so a change the teacher made is never dropped silently.
   */
  private guestDecision(state: GuestFeatureState): { send?: boolean; block?: boolean; warn?: boolean } {
    const wanted = this.classForm.value.allowGuestSubmission === true;
    const stored = this.assignment?.allowGuestSubmission === true;
    if (state === 'enabled') return { send: wanted };
    if (wanted === stored) return {};
    if (!wanted) return { send: false }; // the backend always accepts switching guest access off
    return state === 'disabled' ? { warn: true } : { block: true };
  }

  private showGuestOffWarning(): void {
    this.alert.showWarning('Assignment saved without guest access',
      "Saved without 'submission without login': it's currently turned off.");
  }

  /**
   * After the assignment is saved: uploads the reference files waiting in the form, waits briefly for them to be read (the teacher can
   * continue) and offers the rubric step for a rubric file (the teacher can skip it; it stops after a time limit). Returns whether a rubric
   * was applied, the note for files the server refused, and the note for a rubric draft that ran out of time (one popup at a time).
   * While creating, when none was applied, the field asks what to do with the uploaded files instead of leaving the teacher without a reason.
   */
  private async finishReferenceFiles(assignmentId: string): Promise<{ applied: boolean; notAdded: string; rubricNote: string }> {
    const field = this.referenceFiles;
    if (!field?.hasStaged()) return { applied: this.rubricAppliedFromFile, notAdded: '', rubricNote: '' };
    // Only while creating. With a library rubric waiting, its editor opens next, so there is nothing to ask.
    const ask = !this.assignment?._id && !this.rubricLibraryState.chosenForAssignment();
    let rubricNote = '';
    let uploaded: ReferenceUploadSummary['uploaded'], failed: ReferenceUploadSummary['failed'];
    field.askAboutRubric = ask;
    try {
      ({ uploaded, failed } = await field.uploadStaged(assignmentId));
      if (uploaded.length) {
        await field.waitUntilRead();
        if (await field.runRubricStep() === 'timeout') rubricNote = RUBRIC_DRAFT_TIMEOUT_MESSAGE;
        if (ask && !this.rubricAppliedFromFile) {
          const outcome = await field.offerMissingRubric(uploaded.map(file => file.id));
          if (outcome !== 'none') rubricNote = '';
          this.rubricPostponed = outcome === 'later';
        }
      }
    } finally { field.askAboutRubric = false; }
    const notAdded = failed.length ? `${failed.map(item => `${item.name}: ${item.message}`).join(' ')} You can add files again from Edit assignment.` : '';
    return { applied: this.rubricAppliedFromFile, notAdded, rubricNote };
  }

  /** The assignment with the rubric just applied from a file. If it can't be read back, the applied rubric is used, so it is not asked for again. */
  private async readBackRubric(saved: BackendAssignment): Promise<BackendAssignment> {
    try { return await this.assignmentApi.getAssignmentByIdForTeacher(saved._id); }
    catch { return this.appliedRubric ? { ...saved, rubrics: designerToRubricData(this.appliedRubric) } : saved; }
  }

  /**
   * A rubric from a reference file was saved on the server. The form's own copy is reloaded so "Update" never sends the old rubric back;
   * if that reload fails, the form shows the applied rubric but does not send it unless it is changed (the server keeps the applied one).
   */
  async onReferenceRubricApplied(applied: RubricDesigner | null = null): Promise<void> {
    this.rubricAppliedFromFile = true;
    this.appliedRubric = applied;
    const id = this.assignment?._id;
    if (!id) return;
    try { this.loadRubricFromAssignment(await this.assignmentApi.getAssignmentByIdForTeacher(id)); }
    catch {
      this.rubricDesignerForModal = structuredClone(applied);
      this.rubricBaseline = this.rubricSnapshot();
      this.rubricNotReadBack = true;
    }
    this.syncUnsaved();
  }

  onReset(): void {
    this.classForm.reset();
    this.rubricAppliedFromFile = false;
    this.appliedRubric = null;
    this.rubricPostponed = false;
    this.ngOnInit();
  }

  /** After a save: tells the page and resets the form. */
  closeDialog() {
    this.closed.emit();
    this.onReset();
  }

  /** Cancel: asks the page to close. The page closes at once when nothing changed, otherwise asks first (then calls discardChanges). */
  requestClose(): void { this.closed.emit(); }

  openRubricDesignerDialog() {
    this.isRubricDialogOpen = true;
  }

  openExistingRubricSelector(): void { this.isRubricSelectorOpen = true; }

  async useExistingRubric(saved: SavedRubric): Promise<void> {
    if (this.rubricDesignerForModal) {
      const confirmed = await this.alert.showConfirm(
        'Replace assignment rubric?',
        `This assignment already has a rubric. Replace it with “${saved.name}”? Existing graded work follows the current assignment update rules.`
      );
      if (!confirmed) return;
    }
    const imported = rubricDataToDesigner(saved.rubricData, saved.name);
    this.rubricDesignerForModal = structuredClone(imported);
    this.rubricEditor?.applyRubric(imported);
    this.syncUnsaved();
    this.isRubricSelectorOpen = false;
    this.alert.showToast('Saved rubric copied into assignment', 'success');
  }

  openSaveToLibrary(designer?: RubricDesigner): void {
    const current = designer || this.rubricDesignerForModal;
    if (!current) return;
    this.libraryRubricDraft = structuredClone(current);
    this.libraryName = (this.assignment?.title || this.classForm.value.className || 'Assignment Rubric').trim();
    this.libraryDescription = '';
    this.isSaveToLibraryOpen = true;
  }

  async saveCurrentRubricToLibrary(): Promise<void> {
    const rubricToSave = this.libraryRubricDraft || this.rubricDesignerForModal;
    if (this.isSavingToLibrary || !rubricToSave || !this.libraryName.trim()) return;
    this.isSavingToLibrary = true;
    try {
      const saved = await this.rubricApi.createSavedRubric({
        name: this.libraryName.trim(),
        description: this.libraryDescription.trim() || undefined,
        writingType: this.classForm.value.writingType || this.assignment?.writingType || undefined,
        rubricData: designerToRubricData(rubricToSave)
      });
      this.rubricLibraryState.upsert(saved);
      this.isSaveToLibraryOpen = false;
      this.libraryRubricDraft = null;
      this.alert.showToast('Rubric saved to library', 'success');
    } catch (error: any) {
      this.alert.showError('Unable to save rubric', error?.error?.message || 'Please review the rubric and try again.');
    } finally { this.isSavingToLibrary = false; }
  }

  async onRubricGenerateAi(prompt: string): Promise<void> {
    if (this.isRubricGenerating) return;
    this.isRubricGenerating = true;
    try {
      const context = {
        title: String(this.classForm.value.className || '').trim(),
        writingType: String(this.classForm.value.writingType || '').trim(),
        instructions: String(this.classForm.value.message || '').trim()
      };
      const designer = this.assignment?._id
        ? await this.assignmentApi.generateRubricDesignerFromPrompt(this.assignment._id, prompt)
        : await this.assignmentApi.generateDraftRubricDesignerFromPrompt(prompt, context);
      this.rubricDesignerForModal = structuredClone(designer);
      this.rubricEditor?.applyRubric(designer);
      this.syncUnsaved();
    } catch (error: any) {
      this.alert.showError('Generate Rubric failed', error?.error?.message || error?.message || 'Please try again.');
    } finally { this.isRubricGenerating = false; }
  }

  /** "Import file": fills the rubric editor for the teacher to review. Nothing is saved until the teacher chooses Update. */
  async onRubricFileAttach(file: File): Promise<void> {
    const assignmentId = this.assignment?._id;
    if (!assignmentId) {
      this.alert.showError('Import unavailable', 'Save the assignment before importing a rubric file.');
      return;
    }
    if (this.isRubricImporting) return;
    const run = ++this.rubricImportRun;
    const stale = () => run !== this.rubricImportRun || this.assignment?._id !== assignmentId;       // closed, or the form now shows another assignment
    this.isRubricImporting = true;
    try {
      const parsed = await this.rubricApi.parseRubricTemplate(file);
      if (stale() || !this.assignment) return;
      const weights = parsed.criteria.map(row => Number(row.weight) || 0);
      const imported: RubricDesigner = {
        title: `Rubric: ${this.assignment.title}`, totalPoints: 100,
        levels: parsed.levels.map(level => ({ title: level.name, maxPoints: level.score })),
        criteria: parsed.criteria.map((row, i) => ({ title: row.title, weight: weights[i], cells: row.descriptions }))
      };
      this.rubricDesignerForModal = structuredClone(imported);
      this.rubricEditor?.applyRubric(imported);
      this.syncUnsaved();
      const equal = weights.length > 1 && Math.max(...weights) - Math.min(...weights) <= 1;
      this.alert.showToast(`Rubric imported, not saved yet. ${equal ? 'All criteria have equal weights. ' : ''}Review it, then choose Update to save it.`, 'info');
    } catch (error: any) {
      if (!stale()) this.alert.showError('Unable to import rubric', error?.error?.message || 'Please try again.');
    } finally {
      if (run === this.rubricImportRun) this.isRubricImporting = false;
    }
  }

  closeRubricDesignerDialog() {
    this.rubricImportRun++;
    this.isRubricImporting = false;
    this.isRubricDialogOpen = false;
  }

  private loadRubricFromAssignment(assignment: BackendAssignment) {
    const rubrics = (assignment as any)?.rubrics;
    const rubric = (assignment as any)?.rubric;
    
    if (rubrics) {
      this.rubricDesignerForModal = this.parseRubricDesignerFromRubricsField(rubrics, assignment.title);
    } else if (rubric) {
      this.rubricDesignerForModal = this.parseLegacyRubricDesigner(rubric, assignment.title);
    } else {
      this.rubricDesignerForModal = null;
    }
    // What the server has is not an unsaved change.
    this.rubricBaseline = this.rubricSnapshot();
    this.rubricNotReadBack = false;
  }

  private parseRubricDesignerFromRubricsField(value: any, assignmentTitle: string): RubricDesigner | null {
    const obj = value && typeof value === 'object' ? value : null;
    const criteriaRaw = Array.isArray(obj?.criteria) ? obj.criteria : null;
    if (!criteriaRaw) return null;

    const first = criteriaRaw[0] && typeof criteriaRaw[0] === 'object' ? criteriaRaw[0] : null;
    const levelsRaw = Array.isArray((first as any)?.levels) ? (first as any).levels : [];
    if (!levelsRaw.length) return null;

    const levels = levelsRaw.map((l: any) => ({
      title: typeof l?.title === 'string' ? String(l.title) : '',
      maxPoints: Number(l?.score) || 0
    }));

    const criteria = criteriaRaw.map((c: any) => {
      const rowLevels = Array.isArray(c?.levels) ? c.levels : [];
      return {
        ...(c?.id ? { id: String(c.id) } : {}),
        title: typeof c?.name === 'string' ? String(c.name) : '',
        weight: Number(c?.weight) || 0,
        cells: levels.map((_lvl: any, i: number) => String(rowLevels[i]?.description ?? ''))
      };
    });

    return {
      title: `Rubric: ${assignmentTitle}`,
      totalPoints: Number(obj.totalPoints) || 100,
      levels,
      criteria
    };
  }

  private parseLegacyRubricDesigner(value: any, assignmentTitle: string): RubricDesigner | null {
    if (!value) return null;
    let obj;
    if (typeof value === 'string') {
      try {
        obj = JSON.parse(value);
      } catch {
        return null;
      }
    } else {
      obj = value;
    }
    
    if (!obj || typeof obj !== 'object') return null;

    const levels = Array.isArray(obj.levels) ? obj.levels : null;
    const criteria = Array.isArray(obj.criteria) ? obj.criteria : null;
    if (!levels || !criteria) return null;

    return {
      title: typeof obj.title === 'string' ? obj.title : `Rubric: ${assignmentTitle}`,
      totalPoints: Number(obj.totalPoints) || 100,
      levels: levels.map((l: any) => ({
        title: typeof l?.title === 'string' ? String(l.title) : '',
        maxPoints: Number(l?.maxPoints) || 0
      })),
      criteria: criteria.map((c: any) => ({
        ...(c?.id ? { id: String(c.id) } : {}),
        title: typeof c?.title === 'string' ? String(c.title) : '',
        weight: Number(c?.weight) || 0,
        cells: Array.isArray(c?.cells) ? c.cells.map((x: any) => String(x ?? '')) : []
      }))
    };
  }

  async onRubricDesignerSave(designer: RubricDesigner) {
    if (!designer) return;
    if (this.isRubricSaving) return;

    this.isRubricSaving = true;
    try {
      this.rubricDesignerForModal = designer;
      this.syncUnsaved();
      this.alert.showToast('Rubric added to this form. Choose Update to save it.', 'info');
      this.closeRubricDesignerDialog();
    } catch (err: any) {
      this.alert.showError('Failed to save rubric', err?.error?.message || err?.message || 'Please try again');
    } finally {
      this.isRubricSaving = false;
    }
  }

  private markAllFieldsAsTouched(): void {
    Object.keys(this.classForm.controls).forEach((key) => {
      const control = this.classForm.get(key);
      control?.markAsTouched();
    });
  }
}
