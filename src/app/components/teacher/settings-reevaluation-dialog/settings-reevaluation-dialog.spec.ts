import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { SettingsReevaluationDialog } from './settings-reevaluation-dialog';
import { ESSAY_HIDDEN_SCORE_WARNING, settingsReevaluationCopy, settingsReevaluationResultText, shortfallText } from './settings-reevaluation-text';
import { AssignmentApiService, type SettingsReevaluationSummary } from '../../../api/assignment-api.service';
import { AlertService } from '../../../services/alert.service';

const summary = (extra: Partial<SettingsReevaluationSummary> = {}): SettingsReevaluationSummary => ({
  assignmentId: 'a1', kind: 'essay', settingsVersion: 'v1', outdatedCount: 4, eligibleCount: 2, reviewedCount: 1, overriddenCount: 1, notReadyCount: 0,
  creditsNeeded: 2, creditsNeededWithReviewed: 3, availableCredits: 10, outdatedSubmissionIds: ['s1', 's2', 's3'], needsRetrySubmissionIds: [], ...extra
});
const started = { assignmentId: 'a1', kind: 'essay' as const, queuedCount: 2, submissionIds: ['s1', 's2'], skippedReviewedCount: 1, skippedOverrideCount: 1,
  skippedNotReadyCount: 0, refusedCount: 0, replay: false };

describe('settings re-evaluation text', () => {
  it('after a save: the approved question, the counts and the credits', () => {
    const copy = settingsReevaluationCopy(summary(), { afterSave: true, includeReviewed: false });
    expect(copy.heading).toBe('Re-evaluate with the new AI settings?');
    expect(copy.intro).toBe('You changed the AI settings. 4 submissions were evaluated with the old settings. Re-evaluate them now?');
    expect(copy.credits).toBe('This uses up to 2 Assessment Credits, 1 per submission. You have 10.');
    expect(copy.details).toContain('1 already reviewed or with your own criterion scores is skipped unless you include it.');
    expect(copy.details).toContain('1 with a score you changed by hand is always skipped.');
    expect(copy.details).toContain('Your comments to students are not changed.');
    expect(copy.offerInclude).toBeTrue();
  });

  it('including the reviewed ones counts their credits', () => {
    expect(settingsReevaluationCopy(summary(), { afterSave: true, includeReviewed: true }).credits)
      .toBe('This uses up to 3 Assessment Credits, 1 per submission. You have 10.');
  });

  it('one submission reads in the singular; from the submissions view it does not say "You changed"', () => {
    const copy = settingsReevaluationCopy(summary({ outdatedCount: 1, eligibleCount: 1, reviewedCount: 0, overriddenCount: 0, creditsNeeded: 1, creditsNeededWithReviewed: 1 }),
      { afterSave: false, includeReviewed: false });
    expect(copy.intro).toBe('1 submission was evaluated with older AI settings. Re-evaluate them now?');
    expect(copy.credits).toBe('This uses up to 1 Assessment Credit, 1 per submission. You have 10.');
    expect(copy.offerInclude).toBeFalse();
  });

  it('essays: the hidden-score warning and the error-marks line; speaking: neither', () => {
    const essay = settingsReevaluationCopy(summary(), { afterSave: true, includeReviewed: false });
    expect(essay.warning).toBe('While each essay is re-analysed, the student does not see a score. If a re-analysis fails, its score stays hidden until you retry.');
    expect(essay.details).toContain('Their error marks may change.');
    expect(essay.details.some(line => line.includes('Needs review'))).toBeTrue();
    const speaking = settingsReevaluationCopy(summary({ kind: 'speaking' }), { afterSave: true, includeReviewed: false });
    expect(speaking.warning).toBeNull();
    expect(speaking.details).toContain('Their scores may change.');
    expect(speaking.details.some(line => line.includes('Needs review'))).toBeFalse();
  });

  it('not ready ones are named; an unknown balance is said', () => {
    const copy = settingsReevaluationCopy(summary({ notReadyCount: 2, availableCredits: null }), { afterSave: true, includeReviewed: false });
    expect(copy.details).toContain('2 are not ready and will be skipped.');
    expect(copy.credits).toBe("This uses up to 2 Assessment Credits, 1 per submission. Your balance couldn't be checked.");
  });

  it('shortfall: "You need N credits and have B." only when too few', () => {
    expect(shortfallText(summary({ availableCredits: 1 }), false)).toBe('You need 2 credits and have 1.');
    expect(shortfallText(summary({ availableCredits: 2 }), false)).toBeNull();
    expect(shortfallText(summary({ availableCredits: 2 }), true)).toBe('You need 3 credits and have 2.');
    expect(shortfallText(summary({ availableCredits: null }), false)).toBeNull();
  });

  it('result toast names what was queued and skipped', () => {
    expect(settingsReevaluationResultText(started)).toBe('2 submissions queued for re-evaluation, 1 reviewed skipped, 1 skipped (score changed by hand).');
    expect(settingsReevaluationResultText({ ...started, queuedCount: 1, skippedReviewedCount: 0, skippedOverrideCount: 0, skippedNotReadyCount: 2, refusedCount: 1 }))
      .toBe('1 submission queued for re-evaluation, 2 not ready, 1 could not be started.');
  });
});

describe('SettingsReevaluationDialog', () => {
  let fixture: ComponentFixture<SettingsReevaluationDialog>, component: SettingsReevaluationDialog;
  let api: jasmine.SpyObj<AssignmentApiService>, alert: jasmine.SpyObj<AlertService>;
  const dom = () => fixture.nativeElement as HTMLElement;
  const $ = <T extends HTMLElement>(selector: string) => dom().querySelector<T>(selector);
  const dialogEl = () => $<HTMLDialogElement>('dialog')!;

  beforeEach(async () => {
    api = jasmine.createSpyObj('AssignmentApiService', ['getSettingsReevaluationSummary', 'startSettingsReevaluation']);
    alert = jasmine.createSpyObj('AlertService', ['showToast', 'showError']);
    await TestBed.configureTestingModule({ imports: [SettingsReevaluationDialog], providers: [
      { provide: AssignmentApiService, useValue: api }, { provide: AlertService, useValue: alert }] }).compileComponents();
    fixture = TestBed.createComponent(SettingsReevaluationDialog); component = fixture.componentInstance;
    fixture.detectChanges();
  });
  afterEach(() => { if (dialogEl().open) dialogEl().close(); document.documentElement.style.overflow = ''; });
  const render = async () => { fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges(); };

  it('offer: opens a modal dialog with the counts when submissions were graded with the old settings', async () => {
    api.getSettingsReevaluationSummary.and.resolveTo(summary());
    expect(await component.offer('a1')).toBeTrue();
    await render();
    expect(api.getSettingsReevaluationSummary).toHaveBeenCalledWith('a1');
    expect(dialogEl().open).toBeTrue();
    expect($('[data-intro]')!.textContent).toContain('You changed the AI settings. 4 submissions were evaluated with the old settings.');
    expect($('[data-hidden-score-warning]')!.textContent).toContain(ESSAY_HIDDEN_SCORE_WARNING);
    expect($('[data-credits]')!.textContent).toContain('You have 10.');
  });

  it('offer: nothing to re-evaluate (0, or only hand-overridden) opens nothing; a failed count opens nothing', async () => {
    api.getSettingsReevaluationSummary.and.resolveTo(summary({ outdatedCount: 1, eligibleCount: 0, reviewedCount: 0, overriddenCount: 1 }));
    expect(await component.offer('a1')).toBeFalse();
    api.getSettingsReevaluationSummary.and.resolveTo(summary({ outdatedCount: 0, eligibleCount: 0, reviewedCount: 0, overriddenCount: 0 }));
    expect(await component.offer('a1')).toBeFalse();
    api.getSettingsReevaluationSummary.and.rejectWith(new HttpErrorResponse({ status: 500 }));
    expect(await component.offer('a1')).toBeFalse();
    await render();
    expect(dialogEl().open).toBeFalse();
  });

  it('aria: labelled by the heading, described by the question and the essay warning; focus starts on "Not now"', async () => {
    component.show(summary(), { afterSave: true });
    await render();
    await new Promise(r => setTimeout(r));
    const d = dialogEl();
    expect(d.getAttribute('aria-modal')).toBe('true');
    expect(document.getElementById(d.getAttribute('aria-labelledby')!)!.textContent).toContain('Re-evaluate with the new AI settings?');
    const described = d.getAttribute('aria-describedby')!.split(' ').map(id => document.getElementById(id)!.textContent);
    expect(described[0]).toContain('Re-evaluate them now?');
    expect(described[1]).toContain('the student does not see a score');
    expect(document.activeElement).toBe($('[data-not-now]'));
  });

  it('speaking: no hidden-score warning', async () => {
    component.show(summary({ kind: 'speaking' }));
    await render();
    expect($('[data-hidden-score-warning]')).toBeNull();
    expect(dialogEl().getAttribute('aria-describedby')!.split(' ').length).toBe(1);
  });

  it('"Include already reviewed submissions" starts unticked; ticking it sends includeReviewed and counts its credits', async () => {
    api.startSettingsReevaluation.and.resolveTo(started);
    component.show(summary());
    await render();
    const box = $<HTMLInputElement>('[data-include-reviewed]')!;
    expect(box.checked).toBeFalse();
    expect(box.closest('label')!.textContent).toContain('Include already reviewed submissions');
    box.click(); await render();
    expect($('[data-credits]')!.textContent).toContain('up to 3 Assessment Credits');
    $<HTMLButtonElement>('[data-reevaluate-all]')!.click(); await render();
    expect(api.startSettingsReevaluation).toHaveBeenCalledWith('a1', jasmine.objectContaining({ settingsVersion: 'v1', includeReviewed: true }));
  });

  it('zero eligible: only not-ready ones (or only hand-overridden) opens nothing', async () => {
    api.getSettingsReevaluationSummary.and.resolveTo(summary({ outdatedCount: 2, eligibleCount: 0, reviewedCount: 0, overriddenCount: 0, notReadyCount: 2,
      creditsNeeded: 0, creditsNeededWithReviewed: 0, outdatedSubmissionIds: [] }));
    expect(await component.offer('a1')).toBeFalse();
    await render();
    expect(dialogEl().open).toBeFalse();
    expect(api.startSettingsReevaluation).not.toHaveBeenCalled();
  });

  it('zero eligible but some already reviewed: it opens, and "Re-evaluate all" stays off until they are included', async () => {
    api.startSettingsReevaluation.and.resolveTo({ ...started, queuedCount: 1, submissionIds: ['s3'], skippedReviewedCount: 0 });
    api.getSettingsReevaluationSummary.and.resolveTo(summary({ outdatedCount: 1, eligibleCount: 0, reviewedCount: 1, overriddenCount: 0,
      creditsNeeded: 0, creditsNeededWithReviewed: 1, outdatedSubmissionIds: ['s3'] }));
    expect(await component.offer('a1')).toBeTrue();
    await render();
    expect($<HTMLButtonElement>('[data-reevaluate-all]')!.disabled).toBeTrue();
    $<HTMLInputElement>('[data-include-reviewed]')!.click(); await render();
    expect($<HTMLButtonElement>('[data-reevaluate-all]')!.disabled).toBeFalse();
    $<HTMLButtonElement>('[data-reevaluate-all]')!.click(); await render();
    expect(api.startSettingsReevaluation).toHaveBeenCalledOnceWith('a1', jasmine.objectContaining({ includeReviewed: true }));
  });

  it('guests and students together: one count, one run with every id, credits for all', async () => {
    api.startSettingsReevaluation.and.resolveTo({ ...started, queuedCount: 3, submissionIds: ['s1', 'g1', 'g2'], skippedReviewedCount: 0, skippedOverrideCount: 0 });
    api.getSettingsReevaluationSummary.and.resolveTo(summary({ outdatedCount: 3, eligibleCount: 3, reviewedCount: 0, overriddenCount: 0,
      creditsNeeded: 3, creditsNeededWithReviewed: 3, outdatedSubmissionIds: ['s1', 'g1', 'g2'] }));
    expect(await component.offer('a1')).toBeTrue();
    await render();
    expect($('[data-intro]')!.textContent).toContain('3 submissions were evaluated with the old settings.');
    expect($('[data-credits]')!.textContent).toContain('up to 3 Assessment Credits');
    $<HTMLButtonElement>('[data-reevaluate-all]')!.click(); await render();
    expect(alert.showToast).toHaveBeenCalledWith(jasmine.stringContaining('3 submissions queued for re-evaluation'), 'success');
  });

  it('each opening starts unticked: a tick left from the last time is not carried over', async () => {
    component.show(summary());
    await render();
    $<HTMLInputElement>('[data-include-reviewed]')!.click(); await render();
    $<HTMLButtonElement>('[data-not-now]')!.click(); await render();
    component.show(summary());
    await render();
    expect($<HTMLInputElement>('[data-include-reviewed]')!.checked).toBeFalse();
    expect($('[data-credits]')!.textContent).toContain('up to 2 Assessment Credits');
  });

  it('"Re-evaluate all": one request id, the settings version shown, the toast, the event, then it closes', async () => {
    api.startSettingsReevaluation.and.resolveTo(started);
    const emitted = jasmine.createSpy('started');
    component.started.subscribe(emitted);
    component.show(summary());
    await render();
    $<HTMLButtonElement>('[data-reevaluate-all]')!.click(); await render();
    const body = api.startSettingsReevaluation.calls.mostRecent().args[1];
    expect(body.requestId).toMatch(/^[A-Za-z0-9]{8,32}$/);
    expect(body).toEqual(jasmine.objectContaining({ settingsVersion: 'v1', includeReviewed: false }));
    expect(alert.showToast).toHaveBeenCalledWith('2 submissions queued for re-evaluation, 1 reviewed skipped, 1 skipped (score changed by hand).', 'success');
    expect(emitted).toHaveBeenCalledWith(started);
    expect(dialogEl().open).toBeFalse();
  });

  it('"Not now", Escape and the backdrop close it and send nothing', async () => {
    for (const close of [() => $<HTMLButtonElement>('[data-not-now]')!.click(),
      () => dialogEl().dispatchEvent(new Event('cancel', { cancelable: true })),
      () => dialogEl().dispatchEvent(new MouseEvent('click', { bubbles: true }))]) {
      component.show(summary());
      await render();
      close(); await render();
      expect(dialogEl().open).toBeFalse();
    }
    expect(api.startSettingsReevaluation).not.toHaveBeenCalled();
  });

  it('too few credits: the shortfall is said and "Re-evaluate all" is disabled; nothing is sent', async () => {
    component.show(summary({ availableCredits: 1 }));
    await render();
    expect($('[data-shortfall]')!.textContent).toContain('You need 2 credits and have 1.');
    expect($('[data-shortfall]')!.getAttribute('role')).toBe('alert');
    const button = $<HTMLButtonElement>('[data-reevaluate-all]')!;
    expect(button.disabled).toBeTrue();
    await component.confirm();
    expect(api.startSettingsReevaluation).not.toHaveBeenCalled();
  });

  it('nothing re-evaluable by default: disabled until reviewed ones are included', async () => {
    component.show(summary({ eligibleCount: 0, creditsNeeded: 0 }));
    await render();
    expect($<HTMLButtonElement>('[data-reevaluate-all]')!.disabled).toBeTrue();
    $<HTMLInputElement>('[data-include-reviewed]')!.click(); await render();
    expect($<HTMLButtonElement>('[data-reevaluate-all]')!.disabled).toBeFalse();
  });

  it('an unknown balance: "Re-evaluate all" is disabled', async () => {
    component.show(summary({ availableCredits: null }));
    await render();
    expect($<HTMLButtonElement>('[data-reevaluate-all]')!.disabled).toBeTrue();
  });

  it('the server refuses for credits: its message stays in the dialog, which stays open', async () => {
    api.startSettingsReevaluation.and.rejectWith(new HttpErrorResponse({ status: 403,
      error: { success: false, code: 'INSUFFICIENT_ASSESSMENT_CREDITS', message: 'You need 2 credits and have 0.' } }));
    component.show(summary());
    await render();
    $<HTMLButtonElement>('[data-reevaluate-all]')!.click(); await render();
    expect($('[data-error]')!.textContent).toContain('You need 2 credits and have 0.');
    expect(dialogEl().open).toBeTrue();
    expect(alert.showToast).not.toHaveBeenCalled();
  });

  it('the settings changed again: says so, shows the new counts, and the next try is a new request', async () => {
    api.startSettingsReevaluation.and.rejectWith(new HttpErrorResponse({ status: 409, error: { success: false, code: 'SETTINGS_CHANGED', message: 'x' } }));
    api.getSettingsReevaluationSummary.and.resolveTo(summary({ settingsVersion: 'v2', outdatedCount: 7 }));
    component.show(summary(), { afterSave: true });
    await render();
    $<HTMLButtonElement>('[data-reevaluate-all]')!.click(); await render();
    expect($('[data-error]')!.textContent).toContain('The AI settings changed again.');
    expect($('[data-intro]')!.textContent).toContain('7 submissions');
    const firstId = api.startSettingsReevaluation.calls.mostRecent().args[1].requestId;
    api.startSettingsReevaluation.and.resolveTo(started);
    $<HTMLButtonElement>('[data-reevaluate-all]')!.click(); await render();
    const second = api.startSettingsReevaluation.calls.mostRecent().args[1];
    expect(second.settingsVersion).toBe('v2');
    expect(second.requestId).not.toBe(firstId);
  });

  it('any other failure: a plain message, nothing else changes', async () => {
    api.startSettingsReevaluation.and.rejectWith(new HttpErrorResponse({ status: 500 }));
    component.show(summary());
    await render();
    $<HTMLButtonElement>('[data-reevaluate-all]')!.click(); await render();
    expect($('[data-error]')!.textContent).toContain("The re-evaluation couldn't be started. Please try again.");
  });

  it('Tab stays inside the dialog (checkbox and buttons)', async () => {
    component.show(summary());
    await render();
    const last = $<HTMLButtonElement>('[data-reevaluate-all]')!, first = $<HTMLInputElement>('[data-include-reviewed]')!;
    last.focus();
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    last.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBeTrue();
    expect(document.activeElement).toBe(first);
    const back = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true });
    first.dispatchEvent(back);
    expect(document.activeElement).toBe(last);
  });
});
