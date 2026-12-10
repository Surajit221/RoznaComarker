import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { WritingModelApiService, WritingModelSaveBody, WritingModelSnapshot } from '../../../api/writing-model-api.service';
import { UnsavedWorkRegistry } from '../../../core/app-update/unsaved-work';
import { AccountStateService } from '../../../services/account-state.service';
import { WritingModelEditor } from './writing-model-editor';

const snap = (patch: Partial<WritingModelSnapshot> = {}): WritingModelSnapshot => ({ enabled: true, text: '', source: 'teacher', releaseRule: 'manual',
  visibility: 'draft', published: null, secondDraftBlocked: null, writingChanged: false, hasTranscript: true, draftNumber: 1, revision: 2, updatedAt: null, readOnly: false,
  aiAvailable: true, generationsToday: 0, generationsPerDay: 3, textMax: 4000, legacyAssignmentModel: null, ...patch });
const AT = '2026-11-13T09:30:00.000Z';

class FakeApi {
  current: WritingModelSnapshot | null = snap(); snapshotCalls = 0; ids: string[] = []; saves: WritingModelSaveBody[] = []; generations: { requestId: string; revision: number }[] = [];
  saveResult: (b: WritingModelSaveBody) => Promise<{ snapshot: WritingModelSnapshot }> = async b => {
    const rule = b.releaseRule ?? 'manual';
    const published = b.action === 'submit' ? { at: AT, rule, text: b.text ?? '', sameAsDraft: true, writingChanged: false } : null;
    return { snapshot: snap({ text: b.text ?? '', releaseRule: rule, revision: b.revision + 1, published,
      visibility: !published ? 'draft' : rule === 'manual' ? 'released' : 'waiting' }) };
  };
  generateResult: () => Promise<{ snapshot: WritingModelSnapshot; charged?: boolean }> = async () => ({ charged: true, snapshot: snap({ text: 'An improved version of this essay.', source: 'ai', revision: 3 }) });
  async snapshot(id: string) { this.snapshotCalls++; this.ids.push(id); return this.current; }
  save(id: string, body: WritingModelSaveBody) { this.ids.push(id); this.saves.push(body); return this.saveResult(body); }
  generate(id: string, body: { requestId: string; revision: number }) { this.ids.push(id); this.generations.push(body); return this.generateResult(); }
}

/** The banner's credits; an AI draft asks it to refresh. */
const accountState = { refreshCredits: jasmine.createSpy('refreshCredits') };

describe('WritingModelEditor (one per submission)', () => {
  let fixture: ComponentFixture<WritingModelEditor>, api: FakeApi, registry: UnsavedWorkRegistry;
  beforeEach(() => accountState.refreshCredits.calls.reset());
  const dom = () => fixture.nativeElement as HTMLElement;
  async function settle() { for (let i = 0; i < 4; i++) { await fixture.whenStable(); fixture.detectChanges(); await Promise.resolve(); } }
  async function create(current: WritingModelSnapshot | null = snap()) {
    api = new FakeApi(); api.current = current;
    await TestBed.configureTestingModule({ imports: [WritingModelEditor], providers: [{ provide: WritingModelApiService, useValue: api }, { provide: AccountStateService, useValue: accountState }] }).compileComponents();
    fixture = TestBed.createComponent(WritingModelEditor);
    fixture.componentRef.setInput('submissionId', 'sub-A');
    registry = TestBed.inject(UnsavedWorkRegistry);
    fixture.detectChanges(); await settle();
  }
  const type = (value: string) => { const t = dom().querySelector<HTMLTextAreaElement>('#wm-text')!; t.value = value; t.dispatchEvent(new Event('input')); };
  const click = async (selector: string) => { dom().querySelector<HTMLElement>(selector)!.click(); await settle(); };
  const chip = () => dom().querySelector('[data-wm-status]')!;
  afterEach(() => { registry?.clear('writing-model-editor'); TestBed.resetTestingModule(); });

  it('feature off or not the owner (404): nothing is rendered', async () => {
    await create(null);
    expect(dom().querySelector('[data-writing-model-editor]')).toBeNull();
    expect(dom().innerHTML.replace(/<!--.*?-->/g, '').trim()).toBe('');
  });

  it('loads and saves by THIS submission, never by assignment', async () => {
    await create();
    type('Text.'); await settle();
    await click('[data-wm-save-draft]');
    expect(api.ids.every(id => id === 'sub-A')).toBeTrue();
  });

  it('says it is an improved version of THIS student\'s writing that only this student sees; the AI note says it reads this student\'s writing', async () => {
    await create();
    const text = dom().textContent!;
    expect(text).toContain('An improved version of this student\'s own writing. Only this student will see it');
    expect(text).not.toContain('One model answer for every student');
    expect(text).not.toContain('each student sees it');
    expect(text).not.toContain('never student writing');
    expect(dom().querySelector('[data-wm-ai-help]')!.textContent).toContain('The AI reads this student\'s writing');
  });

  it('"Release manually" is selected by default and there is no "Released to students" checkbox', async () => {
    await create();
    const rule = dom().querySelector<HTMLSelectElement>('#wm-rule')!;
    expect(rule.value).toBe('manual');
    expect(Array.from(rule.options).map(o => [o.value, o.textContent?.trim()])).toEqual([['manual', 'Release manually'], ['afterRevision', 'After the student\'s second draft']]);
    expect(dom().querySelector('input[type="checkbox"]')).toBeNull();
    expect(dom().querySelector('[data-wm-released]')).toBeNull();
    expect(dom().textContent).not.toContain('Released to students (once approved)');
    expect(dom().querySelector('[data-wm-rule-help]')!.textContent).toContain('Submit shows it to this student straight away.');
  });

  it('Save draft keeps it hidden (chip "Draft"); Submit with "Release manually" releases it to this student at once (chip with the time)', async () => {
    await create();
    expect(chip().textContent).toContain('Draft');
    type('Improved writing for A.'); await settle();
    expect(registry.has('writing-model-editor')).toBeTrue();
    await click('[data-wm-save-draft]');
    expect(api.saves[0]).toEqual(jasmine.objectContaining({ action: 'save', text: 'Improved writing for A.', releaseRule: 'manual', revision: 2 }));
    expect(api.saves[0]).not.toEqual(jasmine.objectContaining({ released: jasmine.anything() }));
    expect(Object.keys(api.saves[0]).sort()).toEqual(['action', 'releaseRule', 'requestId', 'revision', 'text']);
    expect(dom().querySelector('[data-wm-notice]')!.textContent).toContain('This student does not see it.');
    expect(chip().getAttribute('data-wm-state')).toBe('draft');
    expect(registry.has('writing-model-editor')).toBeFalse();
    await click('[data-wm-submit]');
    expect(api.saves[1]).toEqual(jasmine.objectContaining({ action: 'submit', text: 'Improved writing for A.', releaseRule: 'manual' }));
    expect(chip().getAttribute('data-wm-state')).toBe('released');
    expect(chip().textContent).toContain('Released to this student');
    expect(chip().querySelector('time')!.getAttribute('datetime')).toBe(AT);
    // Changed on purpose: the status line beside the button says it (and announces it), not a second notice.
    expect(dom().querySelector('[data-submit-state]')!.textContent).toContain('The student can see it now.');
    expect(dom().querySelector('[data-wm-notice]')).toBeNull();
  });

  it('"After the student\'s second draft": Submit shows "Waiting for second draft"', async () => {
    await create(snap({ text: 'Ready.' }));
    const rule = dom().querySelector<HTMLSelectElement>('#wm-rule')!; rule.value = 'afterRevision'; rule.dispatchEvent(new Event('change')); await settle();
    expect(dom().querySelector('[data-wm-rule-help]')!.textContent).toContain('after submitting a second draft');
    await click('[data-wm-submit]');
    expect(api.saves[0]).toEqual(jasmine.objectContaining({ action: 'submit', releaseRule: 'afterRevision' }));
    expect(chip().getAttribute('data-wm-state')).toBe('waiting');
    expect(chip().textContent).toContain('Waiting for second draft');
  });

  it('a released model with newer unsent changes says so; the "writing changed" warning shows when the student\'s writing changed', async () => {
    await create(snap({ text: 'Newer text.', visibility: 'released', published: { at: AT, rule: 'manual', text: 'Older text.', sameAsDraft: false, writingChanged: false }, writingChanged: true }));
    // Changed on purpose: said beside the Submit button now.
    expect(dom().querySelector('[data-submit-pending]')!.textContent).toContain('Changes not submitted yet. The student still sees the version submitted on');
    expect(dom().querySelector('[data-wm-writing-changed]')!.textContent).toContain('This student\'s writing changed since this draft was made');
  });

  // Changed on purpose: the reason is shown all the time (and read with the button), so a click does nothing instead of showing an error.
  it('Submit with no text is refused locally', async () => {
    await create();
    await click('[data-wm-submit]');
    expect(api.saves).toEqual([]);
    expect(dom().querySelector('[data-wm-error]')).toBeNull();
    expect(dom().querySelector('[data-submit-reason]')!.textContent).toContain('to submit it');
  });

  it('the old assignment-wide model is shown read-only as a starting point, not saved until the teacher saves', async () => {
    await create(snap({ legacyAssignmentModel: { text: 'Old shared model.', updatedAt: null } }));
    expect(dom().querySelector('[data-wm-legacy]')!.textContent).toContain('It is no longer shown to any student.');
    await click('[data-wm-use-legacy]');
    expect((dom().querySelector('#wm-text') as HTMLTextAreaElement).value).toBe('Old shared model.');
    expect(api.saves).toEqual([]);
  });

  it('AI draft: asks first stating the cost and that it reads this student\'s writing; then generates; the student does not see it yet', async () => {
    await create();
    await click('[data-wm-generate]');
    const dialog = dom().querySelector<HTMLDialogElement>('[data-confirm-dialog]')!;
    expect(dialog.open).toBeTrue();
    expect(dialog.textContent).toContain('This uses 1 credit');
    expect(dialog.textContent).toContain('reads this student\'s writing');
    expect(api.generations).toEqual([]);
    await click('[data-confirm-ok]');
    expect(api.generations[0]).toEqual(jasmine.objectContaining({ revision: 2 }));
    expect((dom().querySelector('#wm-text') as HTMLTextAreaElement).value).toBe('An improved version of this essay.');
    expect(dom().textContent).toContain('1 credit was used');
    expect(dom().querySelector('[data-wm-ai-badge]')).not.toBeNull();
  });

  it('AI failure: no credit used; the per-student daily cap and a missing transcript block the button without a dialog', async () => {
    await create();
    api.generateResult = async () => { throw new HttpErrorResponse({ status: 502, error: { code: 'WRITING_MODEL_AI_FAILED' } }); };
    await click('[data-wm-generate]'); await click('[data-confirm-ok]');
    expect(dom().querySelector('[data-wm-error]')!.textContent).toContain('No credit was used');
    TestBed.resetTestingModule();
    await create(snap({ generationsToday: 3 }));
    expect(dom().querySelector('[data-wm-generate]')!.getAttribute('aria-disabled')).toBe('true');
    expect(dom().querySelector('[data-wm-ai-blocked]')!.textContent).toContain("today's 3 AI drafts for this student");
    await click('[data-wm-generate]');
    expect(dom().querySelector<HTMLDialogElement>('[data-confirm-dialog]')!.open).toBeFalse();
    TestBed.resetTestingModule();
    await create(snap({ hasTranscript: false }));
    expect(dom().querySelector('[data-wm-ai-blocked]')!.textContent).toContain('needs this student\'s transcript');
  });

  it('refreshes the credits in the banner after an AI draft (also when it was refused for no credits), not after saving or submitting', async () => {
    await create();
    await click('[data-wm-generate]');
    expect(accountState.refreshCredits).not.toHaveBeenCalled();
    await click('[data-confirm-ok]');
    expect(dom().textContent).toContain('1 credit was used');
    expect(accountState.refreshCredits).toHaveBeenCalledTimes(1);
    api.generateResult = async () => { throw new HttpErrorResponse({ status: 402, error: { code: 'INSUFFICIENT_ASSESSMENT_CREDITS' } }); };
    await click('[data-wm-generate]'); await click('[data-confirm-ok]');
    expect(dom().querySelector('[data-wm-error]')!.textContent).toContain('no credits left');
    expect(accountState.refreshCredits).toHaveBeenCalledTimes(2);
    type('A teacher version.');
    await click('[data-wm-save-draft]');
    await click('[data-wm-submit]');
    expect(api.saves.length).toBeGreaterThan(0);
    expect(accountState.refreshCredits).toHaveBeenCalledTimes(2);
  });

  it('a conflict reloads the latest version and keeps what was typed', async () => {
    await create();
    type('My unsaved text.'); await settle();
    api.saveResult = async () => { throw new HttpErrorResponse({ status: 409, error: { code: 'WRITING_MODEL_REVISION_CONFLICT' } }); };
    api.current = snap({ revision: 7, text: 'Someone else saved.' });
    const loads = api.snapshotCalls;
    await click('[data-wm-save-draft]');
    expect(dom().querySelector('[data-wm-error]')!.textContent).toContain('Your change was not saved');
    expect(api.snapshotCalls).toBe(loads + 1);
    expect((dom().querySelector('#wm-text') as HTMLTextAreaElement).value).toBe('My unsaved text.');
  });

  // Text typed while a request runs is never lost. Typed as a person does it: a read-only box does not take it.
  describe('typing while a request runs', () => {
    const box = () => dom().querySelector<HTMLTextAreaElement>('#wm-text')!;
    /** Adds text at the end of the box; returns whether the box took it. */
    const keys = async (added: string) => {
      const before = box().value;
      box().focus(); box().setSelectionRange(before.length, before.length);
      document.execCommand('insertText', false, added);
      await settle();
      return box().value === before + added;
    };
    const held = <T>() => { let answer!: (value: T) => void, fail!: (error: unknown) => void;
      const promise = new Promise<T>((yes, no) => { answer = yes; fail = no; }); return { promise, answer, fail }; };
    const savedAs = (text: string, revision = 3) => ({ snapshot: snap({ text, revision }) });

    it('Save draft: text typed meanwhile stays, is still unsaved, and the next save sends it', async () => {
      await create();
      expect(await keys('First')).toBeTrue();
      const pending = held<{ snapshot: WritingModelSnapshot }>();
      api.saveResult = () => pending.promise;
      await click('[data-wm-save-draft]');
      expect(await keys(', and more')).toBeTrue();
      pending.answer(savedAs('First')); await settle();
      expect(api.saves[0].text).toBe('First');
      expect(box().value).toBe('First, and more');
      expect(registry.has('writing-model-editor')).toBeTrue();
      const notice = () => dom().querySelector('[data-wm-notice]')!.textContent!;
      expect(notice()).toContain('What you typed since then is not saved yet.');
      api.saveResult = async b => savedAs(b.text!, 4);
      await click('[data-wm-save-draft]');
      expect(api.saves[1]).toEqual(jasmine.objectContaining({ text: 'First, and more', revision: 3 }));
      expect(notice()).not.toContain('not saved yet');
      expect(registry.has('writing-model-editor')).toBeFalse();
    });
    it('Save draft without typing meanwhile shows the saved text, as before', async () => {
      await create();
      await keys('  Text. ');
      api.saveResult = async () => savedAs('Text.');
      await click('[data-wm-save-draft]');
      expect(box().value).toBe('Text.');
      expect(registry.has('writing-model-editor')).toBeFalse();
    });
    it('Generate: nothing the box takes meanwhile is lost, and the AI draft that was paid for is shown', async () => {
      await create(snap({ text: 'Before' }));
      const pending = held<{ snapshot: WritingModelSnapshot; charged?: boolean }>();
      api.generateResult = () => pending.promise;
      await click('[data-wm-generate]'); await click('[data-confirm-ok]');
      expect(api.generations.length).toBe(1);
      expect(await keys(' typed meanwhile')).toBeFalse();           // the box is read-only until the draft is there
      pending.answer({ charged: true, snapshot: snap({ text: 'AI draft.', source: 'ai', revision: 3 }) }); await settle();
      expect(box().value).toBe('AI draft.');
      expect(await keys(' Edited.')).toBeTrue();                    // it can be edited again
    });
    it('Generate: after a failure the text is as it was, and it can be edited again', async () => {
      await create(snap({ text: 'Before' }));
      const pending = held<{ snapshot: WritingModelSnapshot; charged?: boolean }>();
      api.generateResult = () => pending.promise;
      await click('[data-wm-generate]'); await click('[data-confirm-ok]');
      pending.fail(new HttpErrorResponse({ status: 502, error: { code: 'WRITING_MODEL_AI_FAILED' } })); await settle();
      expect(box().value).toBe('Before');
      expect(await keys(' again')).toBeTrue();
    });
  });

  // A release option the teacher chose and did not save is never replaced by the answer to Save draft or Generate.
  describe('an unsaved release option', () => {
    const rule = () => dom().querySelector<HTMLSelectElement>('#wm-rule')!;
    const choose = async (value: 'manual' | 'afterRevision') => { rule().value = value; rule().dispatchEvent(new Event('change')); await settle(); };
    const unsaved = () => registry.has('writing-model-editor');
    const notice = () => dom().querySelector('[data-wm-notice]')!.textContent!;
    interface Answer { snapshot: WritingModelSnapshot; charged?: boolean }
    const held = () => { let answer!: (value: Answer) => void, fail!: (error: unknown) => void;
      const promise = new Promise<Answer>((yes, no) => { answer = yes; fail = no; }); return { promise, answer, fail }; };
    const startSave = async () => { const pending = held(); api.saveResult = () => pending.promise; await click('[data-wm-save-draft]'); return pending; };
    const startGenerate = async () => { const pending = held(); api.generateResult = () => pending.promise;
      await click('[data-wm-generate]'); await click('[data-confirm-ok]'); expect(api.generations.length).toBe(1); return pending; };
    const draft = (patch: Partial<WritingModelSnapshot> = {}): Answer => ({ charged: true, snapshot: snap({ text: 'AI draft.', source: 'ai', revision: 3, ...patch }) });

    it('chosen while Save draft runs: it stays, is still unsaved, and the next save sends it', async () => {
      await create(snap({ text: 'Text.' }));
      const pending = await startSave();
      await choose('afterRevision');
      pending.answer({ snapshot: snap({ text: 'Text.', revision: 3 }) }); await settle();
      expect(api.saves[0].releaseRule).toBe('manual');
      expect(rule().value).toBe('afterRevision');
      expect(unsaved()).toBeTrue();
      expect(notice()).toContain('The release option you chose since then is not saved yet.');
      expect(notice()).not.toContain('What you typed');
      api.saveResult = async b => ({ snapshot: snap({ text: b.text!, releaseRule: b.releaseRule!, revision: 4 }) });
      await click('[data-wm-save-draft]');
      expect(api.saves[1]).toEqual(jasmine.objectContaining({ releaseRule: 'afterRevision', revision: 3 }));
      expect(rule().value).toBe('afterRevision');
      expect(unsaved()).toBeFalse();
    });
    it('chosen while Generate runs: it stays and is still unsaved, with the AI draft in the box', async () => {
      await create(snap({ text: 'Text.' }));
      const pending = await startGenerate();
      await choose('afterRevision');
      pending.answer(draft()); await settle();
      expect(dom().querySelector<HTMLTextAreaElement>('#wm-text')!.value).toBe('AI draft.');
      expect(rule().value).toBe('afterRevision');
      expect(unsaved()).toBeTrue();
    });
    it('chosen before Generate and not saved: it stays and is still unsaved, with the AI draft in the box', async () => {
      await create(snap({ text: 'Text.' }));
      await choose('afterRevision');
      const pending = await startGenerate();
      pending.answer(draft()); await settle();
      expect(notice()).toBe('✓ AI draft ready. 1 credit was used. This student does not see it until you submit it.');
      expect(dom().querySelector<HTMLTextAreaElement>('#wm-text')!.value).toBe('AI draft.');
      expect(rule().value).toBe('afterRevision');
      expect(unsaved()).toBeTrue();
    });

    it('text typed and an option chosen while Save draft runs: both stay, and the notice names both', async () => {
      await create(snap({ text: 'Text.' }));
      const pending = await startSave();
      type('Text, and more.'); await settle();
      await choose('afterRevision');
      pending.answer({ snapshot: snap({ text: 'Text.', revision: 3 }) }); await settle();
      expect(dom().querySelector<HTMLTextAreaElement>('#wm-text')!.value).toBe('Text, and more.');
      expect(rule().value).toBe('afterRevision');
      expect(notice()).toContain('What you typed since then is not saved yet. The release option you chose since then is not saved yet.');
      expect(unsaved()).toBeTrue();
    });
    it('a box emptied while Save draft runs stays empty, unsaved', async () => {
      await create(snap({ text: 'Text.' }));
      const pending = await startSave();
      type(''); await settle();
      pending.answer({ snapshot: snap({ text: 'Text.', revision: 3 }) }); await settle();
      expect(dom().querySelector<HTMLTextAreaElement>('#wm-text')!.value).toBe('');
      expect(unsaved()).toBeTrue();
    });
    it('changed back to the earlier option while Save draft sends the new one: the last choice stays, unsaved', async () => {
      await create(snap({ text: 'Text.' }));
      await choose('afterRevision');
      const pending = await startSave();
      await choose('manual');
      pending.answer({ snapshot: snap({ text: 'Text.', releaseRule: 'afterRevision', revision: 3 }) }); await settle();
      expect(api.saves[0].releaseRule).toBe('afterRevision');
      expect(rule().value).toBe('manual');
      expect(unsaved()).toBeTrue();
    });

    it('without an unsaved choice, the option from the server is shown, as before', async () => {
      await create(snap({ text: 'Text.' }));
      (await startSave()).answer({ snapshot: snap({ text: 'Text.', releaseRule: 'afterRevision', revision: 3 }) }); await settle();
      expect(rule().value).toBe('afterRevision');
      expect(unsaved()).toBeFalse();
      (await startGenerate()).answer(draft({ revision: 4 })); await settle();
      expect(rule().value).toBe('manual');
      expect(notice()).not.toContain('not saved yet');
      expect(unsaved()).toBeFalse();
    });
    it('an option that was sent with the save is saved, as before', async () => {
      await create(snap({ text: 'Text.' }));
      await choose('afterRevision');
      (await startSave()).answer({ snapshot: snap({ text: 'Text.', releaseRule: 'afterRevision', revision: 3 }) }); await settle();
      expect(rule().value).toBe('afterRevision');
      expect(unsaved()).toBeFalse();
      expect(notice()).not.toContain('not saved yet');
    });
    it('stays after a failed save or Generate, as before', async () => {
      await create(snap({ text: 'Text.' }));
      const save = await startSave();
      await choose('afterRevision');
      save.fail(new HttpErrorResponse({ status: 0 })); await settle();
      expect(rule().value).toBe('afterRevision');
      (await startGenerate()).fail(new HttpErrorResponse({ status: 502, error: { code: 'WRITING_MODEL_AI_FAILED' } })); await settle();
      expect(rule().value).toBe('afterRevision');
      expect(unsaved()).toBeTrue();
    });
  });

  it('buttons fit and keep 44px targets from 320 to 1440px', async () => {
    await create(snap({ text: 'Text.' }));
    for (const width of [320, 390, 768, 1024, 1440]) {
      const frame = document.createElement('iframe'); frame.style.cssText = 'position:fixed;inset:0;height:900px;border:0;width:' + width + 'px'; document.body.appendChild(frame);
      try {
        const doc = frame.contentDocument!;
        const css = doc.createElement('style');
        css.textContent = Array.from(document.styleSheets).flatMap(sheet => { try { return Array.from(sheet.cssRules).filter(rule => rule.type !== CSSRule.IMPORT_RULE).map(rule => rule.cssText); } catch { return []; } }).join('\n');
        doc.head.appendChild(css);
        doc.body.style.margin = '0'; doc.body.appendChild(dom().cloneNode(true));
        expect(doc.documentElement.scrollWidth).toBeLessThanOrEqual(width);
        const submit = doc.querySelector<HTMLButtonElement>('[data-wm-submit]')!;
        expect(submit.scrollWidth).toBeLessThanOrEqual(submit.clientWidth + 1);
        expect(submit.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
      } finally { frame.remove(); }
    }
  });

  // "Submit Improved Writing to Student": what the student has, what is not submitted yet, and when the button can be used.
  describe('status and Submit', () => {
    const one = (selector: string) => dom().querySelector<HTMLElement>(selector);
    const words = (selector: string) => (one(selector)?.textContent ?? '').replace(/\s+/g, ' ').trim();
    const warnings = () => [...dom().querySelectorAll('[data-submit-warning]')].map(w => w.textContent!.trim());
    const submit = () => one('[data-wm-submit]')!;
    const disabled = () => submit().getAttribute('aria-disabled') === 'true';
    const reason = () => words(`#${submit().getAttribute('aria-describedby')}`);
    const date = () => new DatePipe('en-US').transform(AT, 'medium')!.replace(/\s+/g, ' ');
    const textBox = () => one('#wm-text') as HTMLTextAreaElement;
    const write = async (value: string) => { type(value); await settle(); };
    const choose = async (value: string) => { const rule = one('#wm-rule') as HTMLSelectElement; rule.value = value; rule.dispatchEvent(new Event('change')); await settle(); };
    const published = (text: string, patch: Partial<NonNullable<WritingModelSnapshot['published']>> = {}) =>
      ({ at: AT, rule: 'manual' as const, text, sameAsDraft: true, writingChanged: false, ...patch });
    const submitted = (patch: Partial<WritingModelSnapshot> = {}) => snap({ text: 'Done.', visibility: 'released', published: published('Done.'), ...patch });
    const fails = (status: number, error?: unknown) => { api.saveResult = async () => { throw new HttpErrorResponse({ status, error }); }; };

    it('nothing written: "Not submitted", and Submit says why it cannot be used, also to a screen reader', async () => {
      await create();
      expect(words('[data-submit-state]')).toBe('Not submitted');
      expect(disabled()).toBeTrue();
      expect(submit().hasAttribute('disabled')).toBeFalse();
      expect(reason()).toBe('Write or generate the improved writing to submit it.');
      await click('[data-wm-submit]');
      expect(api.saves).toEqual([]);
      expect(one('[data-submit-status]')!.getAttribute('role')).toBe('status');
      await write('  \n');
      expect(disabled()).toBeTrue();
      await write('Text.');
      expect(disabled()).toBeFalse();
      expect(submit().hasAttribute('aria-describedby')).toBeFalse();
    });
    it('an AI draft can be submitted; a saved draft is "Not submitted"', async () => {
      await create();
      await click('[data-wm-generate]'); await click('[data-confirm-ok]');
      expect(disabled()).toBeFalse();
      expect(words('[data-submit-state]')).toBe('Not submitted');
      TestBed.resetTestingModule();
      await create(snap({ text: 'A draft.' }));
      expect(words('[data-submit-state]')).toBe('Not submitted');
      expect(one('[data-submit-pending]')).toBeNull();
      expect(disabled()).toBeFalse();
    });
    it('says when this student can see it', async () => {
      await create(submitted());
      expect(words('[data-submit-state]')).toBe(`✓ Submitted to student on ${date()}. The student can see it now.`);
      expect(one('[data-submit-state] time')!.getAttribute('datetime')).toBe(AT);
      TestBed.resetTestingModule();
      await create(submitted({ releaseRule: 'afterRevision', visibility: 'waiting', published: published('Done.', { rule: 'afterRevision' }) }));
      expect(words('[data-submit-state]')).toBe(`Approved on ${date()}. Hidden until the student's second draft.`);
      TestBed.resetTestingModule();
      await create(submitted({ releaseRule: 'afterRevision', draftNumber: 2, published: published('Done.', { rule: 'afterRevision' }) }));
      expect(words('[data-submit-state]')).toBe(`✓ Approved on ${date()}. The student can see it now.`);
    });
    it('submitted: disabled until something changes; changed back (spaces and line endings do not count) it is disabled again', async () => {
      await create(submitted({ text: 'One\nTwo', published: published('One\nTwo') }));
      expect(disabled()).toBeTrue();
      expect(reason()).toBe('This version is already submitted. Change the text or the release option to submit again.');
      expect(one('[data-submit-pending]')).toBeNull();
      await write('One\nTwo, changed');
      expect(disabled()).toBeFalse();
      expect(words('[data-submit-pending]')).toContain(`Changes not submitted yet. The student still sees the version submitted on ${date()}.`);
      expect(words('[data-submit-state]')).toContain('Submitted to student on');
      await write('  One\r\nTwo ');
      expect(disabled()).toBeTrue();
      expect(one('[data-submit-pending]')).toBeNull();
    });
    it('a saved draft that differs is also "not submitted yet", after a reload too', async () => {
      await create(submitted({ text: 'Newer draft.', published: published('Done.', { sameAsDraft: false }) }));
      expect(disabled()).toBeFalse();
      expect(words('[data-submit-pending]')).toContain('Changes not submitted yet.');
      await write('Done.');                                                   // the box has the submitted version, the saved draft has not
      expect(disabled()).toBeTrue();
      expect(words('[data-submit-pending]')).not.toContain('Changes not submitted yet');
      expect(words('[data-submit-pending]')).toContain('The student still sees the version submitted on');
    });
    it('writing that is hidden is never said to be seen', async () => {
      await create(submitted({ releaseRule: 'afterRevision', visibility: 'waiting', published: published('Done.', { rule: 'afterRevision' }) }));
      await write('Changed.');
      expect(words('[data-submit-pending]')).toContain('Changes not submitted yet');
      expect(words('[data-submit-pending]')).not.toContain('sees');
    });
    it('only the release option changed: "Release option not submitted yet"', async () => {
      await create(submitted({ draftNumber: 2 }));
      await choose('afterRevision');
      expect(disabled()).toBeFalse();
      expect(words('[data-submit-pending]')).toContain('Release option not submitted yet');
      expect(words('[data-submit-pending]')).not.toContain('still sees');
      await choose('manual');
      expect(disabled()).toBeTrue();
    });
    it('an emptied box does not take submitted writing back, and the reason says so', async () => {
      await create(submitted());
      await write('');
      expect(disabled()).toBeTrue();
      expect(reason()).toBe('The box is empty. Emptying it does not take back the version that was submitted. Write or generate text to submit a new one.');
    });
    it('a closed class: Submit is off and says why', async () => {
      await create(snap({ text: 'Draft.', readOnly: true }));
      expect(disabled()).toBeTrue();
      expect(reason()).toBe('This class is closed.');
      expect(textBox().readOnly).toBeTrue();
    });

    describe('warnings', () => {
      const HIDES = 'Submitting with this option hides the writing this student can see now, until their second draft.';
      it('when submitting would hide writing this student can see', async () => {
        await create(submitted());
        expect(warnings()).toEqual([]);
        await choose('afterRevision');
        expect(warnings()).toEqual([HIDES]);
        TestBed.resetTestingModule();
        await create(submitted({ draftNumber: 2 }));                          // on the second draft it stays visible
        await choose('afterRevision');
        expect(warnings()).toEqual([]);
        TestBed.resetTestingModule();
        await create(snap({ text: 'Never submitted.' }));
        await choose('afterRevision');
        expect(warnings()).toEqual([]);
      });
      for (const [blocked, why] of [['resubmission_off', 'this assignment does not allow another draft'],
        ['guest_submissions_off', 'this assignment does not accept guest submissions'], ['deadline_passed', 'the deadline has passed']] as const) {
        it(`when no second draft is possible (${blocked}), for the chosen option and for what is submitted`, async () => {
          const text = `A second draft is not possible now (${why}), so this student may never see writing that waits for it.`;
          await create(snap({ text: 'Text.', secondDraftBlocked: blocked }));
          expect(warnings()).toEqual([]);
          await choose('afterRevision');
          expect(warnings()).toEqual([text]);
          TestBed.resetTestingModule();
          await create(submitted({ releaseRule: 'afterRevision', visibility: 'waiting', published: published('Done.', { rule: 'afterRevision' }), secondDraftBlocked: blocked }));
          await choose('manual');
          expect(warnings()).toEqual([text]);
        });
      }
      it('when the submitted version was based on earlier writing', async () => {
        await create(submitted({ published: published('Done.', { writingChanged: true }) }));
        expect(warnings()).toEqual(['The submitted version was based on earlier writing by this student. Their writing has changed since.']);
      });
    });

    it('an older server without the new fields: "Status unavailable", and Submit is off', async () => {
      const old = submitted({ text: 'Newer.' }); delete (old as Partial<WritingModelSnapshot>).secondDraftBlocked; delete (old.published as Partial<typeof old.published>)!.text;
      await create(old);
      expect(words('[data-submit-state]')).toBe('Status unavailable');
      expect(disabled()).toBeTrue();
      expect(reason()).toBe('The status could not be loaded, so nothing can be submitted. Reload the page to try again.');
      expect(one('[data-wm-status]')).toBeNull();
      expect(one('[data-submit-pending]')).toBeNull();
      await click('[data-wm-submit]');
      expect(api.saves).toEqual([]);
    });
    it('a failed load: "Status unavailable" with the error, never "Not submitted"', async () => {
      api = new FakeApi(); api.snapshot = async () => { throw new HttpErrorResponse({ status: 500 }); };
      await TestBed.configureTestingModule({ imports: [WritingModelEditor], providers: [{ provide: WritingModelApiService, useValue: api }, { provide: AccountStateService, useValue: accountState }] }).compileComponents();
      fixture = TestBed.createComponent(WritingModelEditor); fixture.componentRef.setInput('submissionId', 'sub-A'); registry = TestBed.inject(UnsavedWorkRegistry);
      fixture.detectChanges(); await settle();
      expect(words('[data-submit-state]')).toBe('Status unavailable');
      expect(words('[data-wm-error]')).toContain('could not be loaded');
      expect(submit()).toBeNull();
    });
    it('Next: "Checking status…" until the next student\'s own status is there', async () => {
      await create(submitted());
      let answer!: (value: WritingModelSnapshot) => void;
      api.snapshot = () => new Promise(resolve => { answer = resolve; });
      fixture.componentRef.setInput('submissionId', 'sub-B'); fixture.detectChanges(); await settle();
      expect(words('[data-submit-state]')).toBe('Checking status…');
      expect(submit()).toBeNull();
      expect(dom().textContent).not.toContain('Submitted to student');
      answer(snap()); await settle();
      expect(words('[data-submit-state]')).toBe('Not submitted');
    });

    it('a double click submits once; text typed meanwhile is kept and is not submitted yet', async () => {
      await create();
      await write('First.');
      let answer!: (value: { snapshot: WritingModelSnapshot }) => void;
      api.saveResult = () => new Promise(resolve => { answer = resolve; });
      submit().click(); submit().click(); await settle();
      expect(api.saves.length).toBe(1);
      expect(submit().textContent!.trim()).toBe('Submitting…');
      await write('First, and more.');
      answer({ snapshot: submitted({ text: 'First.', published: published('First.'), revision: 3 }) }); await settle();
      expect(textBox().value).toBe('First, and more.');
      expect(words('[data-submit-state]')).toContain('Submitted to student on');
      expect(words('[data-submit-pending]')).toContain('Changes not submitted yet');
      expect(registry.has('writing-model-editor')).toBeTrue();
    });
    it('a refused submit shows the error and no new status', async () => {
      await create(snap({ text: 'Text.' }));
      fails(429, { code: 'WRITING_MODEL_RATE_LIMITED' });
      await click('[data-wm-submit]');
      expect(words('[data-wm-error]')).toContain('faster than we can keep up');
      expect(words('[data-submit-state]')).toBe('Not submitted');
      expect(api.snapshotCalls).toBe(1);
    });
    it('a conflict keeps the text and shows the latest status; when that cannot be read, the status is not confirmed', async () => {
      await create();
      await write('Mine.');
      fails(409, { code: 'WRITING_MODEL_REVISION_CONFLICT' });
      api.current = submitted({ text: 'Theirs.', published: published('Theirs.'), revision: 9 });
      await click('[data-wm-submit]');
      expect(textBox().value).toBe('Mine.');
      expect(words('[data-submit-state]')).toContain('Submitted to student on');
      expect(words('[data-wm-error]')).toContain('was not saved');
      await click('[data-wm-submit]');
      expect(api.saves[1].revision).toBe(9);
      expect(api.saves[1].requestId).not.toBe(api.saves[0].requestId);
      TestBed.resetTestingModule();
      await create();
      await write('Mine.');
      fails(409, { code: 'WRITING_MODEL_REVISION_CONFLICT' });
      api.snapshot = async () => { throw new HttpErrorResponse({ status: 0 }); };
      await click('[data-wm-submit]');
      expect(words('[data-submit-state]')).toBe('Status not confirmed');
      expect(textBox().value).toBe('Mine.');
    });

    describe('a lost answer', () => {
      it('that was saved: the check finds it and shows it as submitted', async () => {
        await create();
        await write('Text.');
        fails(0);
        api.current = submitted({ text: 'Text.', published: published('Text.'), revision: 3 });
        await click('[data-wm-submit]');
        expect(words('[data-submit-state]')).toContain('Submitted to student on');
        expect(one('[data-wm-error]')).toBeNull();
        expect(one('[data-submit-pending]')).toBeNull();
        expect(registry.has('writing-model-editor')).toBeFalse();
      });
      for (const code of [0, 408, 502]) {
        it(`that was not saved (${code}): says so, keeps the text, and the next try is the same request`, async () => {
          await create();
          await write('Text.');
          const working = api.saveResult;
          fails(code);
          await click('[data-wm-submit]');
          expect(words('[data-wm-error]')).toContain('We couldn\'t confirm this');
          expect(words('[data-submit-state]')).toBe('Not submitted');
          expect(textBox().value).toBe('Text.');
          api.saveResult = working;
          await click('[data-wm-submit]');
          expect(api.saves[1]).toEqual(api.saves[0]);
          expect(words('[data-submit-state]')).toContain('Submitted to student on');
        });
      }
      it('when the server cannot be checked: never "Not submitted"; the same text is the same request, another text is not', async () => {
        await create();
        await write('Text.');
        fails(0);
        api.snapshot = async () => { throw new HttpErrorResponse({ status: 0 }); };
        await click('[data-wm-submit]');
        expect(words('[data-submit-state]')).toBe('Status not confirmed');
        expect(one('[data-wm-status]')).toBeNull();
        expect(words('[data-submit-pending]')).toContain('We couldn\'t confirm your last change. Try again.');
        await click('[data-wm-submit]');
        expect(api.saves[1]).toEqual(api.saves[0]);
        fails(429, { code: 'WRITING_MODEL_RATE_LIMITED' });
        await click('[data-wm-submit]');
        expect(words('[data-submit-state]')).toBe('Status not confirmed');
        await write('Other text.');
        await click('[data-wm-submit]');
        expect(api.saves[3].requestId).not.toBe(api.saves[0].requestId);
      });
      it('with an earlier version: its status stays, and Submit can be used even with that version\'s text', async () => {
        await create(submitted());
        await write('New.');
        fails(0);
        api.snapshot = async () => null;                                       // 403 or 404: the check says nothing
        await click('[data-wm-submit]');
        expect(words('[data-submit-state]')).toContain('Submitted to student on');
        expect(words('[data-submit-pending]')).toContain('We couldn\'t confirm');
        await write('Done.');
        expect(disabled()).toBeFalse();
      });
      it('that met another change, or a retry answered after one: the text stays and nothing says it was submitted', async () => {
        await create();
        await write('Mine.');
        fails(0);
        api.current = submitted({ text: 'Theirs.', published: published('Theirs.'), revision: 8 });
        await click('[data-wm-submit]');
        expect(words('[data-wm-error]')).toContain('was not saved');
        expect(textBox().value).toBe('Mine.');
        api.saveResult = async () => ({ snapshot: api.current! });
        await click('[data-wm-submit]');
        expect(api.saves[1].revision).toBe(8);
        expect(textBox().value).toBe('Mine.');
        expect(words('[data-wm-error]')).toContain('was not saved');
      });
      it('the same text with another release option is another request, and is not taken for the one that was lost', async () => {
        await create();
        await write('Text.');
        fails(0);
        api.snapshot = async () => { throw new HttpErrorResponse({ status: 0 }); };
        await click('[data-wm-submit]');
        await choose('afterRevision');
        api.snapshot = async () => submitted({ text: 'Text.', published: published('Text.'), revision: 3 });        // the first one was saved
        await click('[data-wm-submit]');
        expect(api.saves[1].requestId).not.toBe(api.saves[0].requestId);
        expect(words('[data-wm-error]')).toContain('was not saved');
        expect(words('[data-submit-pending]')).toContain('Release option not submitted yet');
        expect((one('#wm-rule') as HTMLSelectElement).value).toBe('afterRevision');
      });
      it('that could not be checked says nothing about the next student', async () => {
        await create();
        await write('For A.');
        fails(0);
        api.snapshot = async () => null;
        await click('[data-wm-submit]');
        expect(words('[data-submit-state]')).toBe('Status not confirmed');
        // B's status is still being checked: nothing of A's is left meanwhile.
        fixture.componentRef.setInput('submissionId', 'sub-B');
        expect(fixture.componentInstance.unconfirmed()).toBeTrue();
        api.snapshot = () => new Promise(() => undefined);
        fixture.detectChanges(); await settle();
        expect(fixture.componentInstance.unconfirmed()).toBeFalse();
      });
      it('the check\'s answer is ignored after Next', async () => {
        await create();
        await write('For A.');
        fails(0);
        let check!: (value: WritingModelSnapshot) => void;
        api.snapshot = id => id === 'sub-A' ? new Promise(resolve => { check = resolve; }) : Promise.resolve(snap());
        await click('[data-wm-submit]');
        fixture.componentRef.setInput('submissionId', 'sub-B'); fixture.detectChanges(); await settle();
        check(submitted({ text: 'For A.', published: published('For A.') })); await settle();
        expect(words('[data-submit-state]')).toBe('Not submitted');
        expect(textBox().value).toBe('');
        expect(one('[data-wm-error]')).toBeNull();
      });
    });
  });
});
