import { SimpleChange } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { RubricDesignerModal } from './rubric-designer-modal';

const validRubric = {
  title: 'Writing Rubric', totalPoints: 100,
  levels: [
    { title: 'Excellent', maxPoints: 100 },
    { title: 'Good', maxPoints: 80 },
    { title: 'Satisfactory', maxPoints: 60 }
  ],
  criteria: [
    { title: 'Content', weight: 40, cells: ['a', 'b', 'c'] },
    { title: 'Organization', weight: 35, cells: ['a', 'b', 'c'] },
    { title: 'Language', weight: 25, cells: ['a', 'b', 'c'] }
  ]
};

describe('RubricDesignerModal', () => {
  it('renders a responsive multiline prompt and submits its multiline value unchanged', async () => {
    await TestBed.configureTestingModule({ imports: [RubricDesignerModal] }).compileComponents();
    const fixture = TestBed.createComponent(RubricDesignerModal);
    fixture.componentRef.setInput('open', true);
    fixture.detectChanges();

    const textarea = fixture.nativeElement.querySelector('textarea[aria-label="Rubric generation prompt"]') as HTMLTextAreaElement;
    expect(textarea).toBeTruthy();
    expect(textarea.rows).toBe(3);
    expect(textarea.closest('.rubric-editor__body')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('.rubric-matrix-scroll')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('.rubric-editor__footer')).toBeTruthy();

    const prompt = 'Assess the central argument.\nCheck supporting evidence.\nReward clear organization.';
    const emitted: string[] = [];
    fixture.componentInstance.generateAi.subscribe((value) => emitted.push(value));
    textarea.value = prompt;
    textarea.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    fixture.componentInstance.onGenerateRubricAi();

    expect(fixture.componentInstance.rubricPromptControl.value).toBe(prompt);
    expect(emitted).toEqual([prompt]);
  });

  it('shows an actionable validation error instead of silently ignoring an empty AI prompt', async () => {
    await TestBed.configureTestingModule({ imports: [RubricDesignerModal] }).compileComponents();
    const fixture = TestBed.createComponent(RubricDesignerModal);
    fixture.componentRef.setInput('open', true);
    fixture.detectChanges();
    const generated: string[] = [];
    fixture.componentInstance.generateAi.subscribe(value => generated.push(value));

    fixture.componentInstance.onGenerateRubricAi();
    fixture.detectChanges();

    expect(generated).toEqual([]);
    expect(fixture.nativeElement.querySelector('[role="alert"]').textContent)
      .toContain('Describe the rubric you want to generate.');
  });

  describe('Import file', () => {
    async function choose(name: string) {
      await TestBed.configureTestingModule({ imports: [RubricDesignerModal] }).compileComponents();
      const fixture = TestBed.createComponent(RubricDesignerModal);
      fixture.componentRef.setInput('rubricDesigner', validRubric); fixture.componentRef.setInput('open', true); fixture.detectChanges();
      const chosen: File[] = [], root = fixture.nativeElement as HTMLElement;
      fixture.componentInstance.attachFile.subscribe(file => { chosen.push(file); fixture.componentRef.setInput('isAttaching', true); });
      const input = root.querySelector('input[type="file"]') as HTMLInputElement, files = new DataTransfer();
      files.items.add(new File(['x'], name)); input.files = files.files;
      input.dispatchEvent(new Event('change')); fixture.detectChanges();
      const button = (text: string) => [...root.querySelectorAll('button')].find(b => b.textContent?.trim() === text)!;
      const state = () => ({ status: root.querySelector('[role="status"]')!.textContent!.trim(), file: input.disabled, apply: button('Apply Changes').disabled,
        existing: button('Use Existing').disabled, library: button('Save to Library').disabled, body: (root.querySelector('.rubric-editor__body') as HTMLElement).inert, cancel: button('Cancel').disabled });
      return { fixture, chosen, input, state };
    }
    const READY = { status: '', file: false, apply: false, existing: false, library: false, body: false, cancel: false };

    it('accepts PDF, Word and Excel files', async () => {
      const { input } = await choose('rubric.pdf');
      for (const type of ['.pdf', '.docx', '.xlsx']) expect(input.accept.split(',')).toContain(type);
    });

    it('shows that a PDF is being read and pauses the editor, but not Cancel, until the answer', async () => {
      const { fixture, chosen, state } = await choose('Rubric.PDF');
      expect(chosen.map(file => file.name)).toEqual(['Rubric.PDF']);
      expect(state()).toEqual({ status: 'Reading your PDF. This can take a minute or two.', file: true, apply: true, existing: true, library: true, body: true, cancel: false });
      fixture.componentRef.setInput('isAttaching', false); fixture.detectChanges();
      expect(state()).toEqual(READY);
    });

    it('a Word file does not pause the editor, as before', async () => {
      expect((await choose('rubric.docx')).state()).toEqual(READY);
    });
  });

  it('emits the current unsaved editor snapshot for Save to Library', () => {
    const component = new RubricDesignerModal();
    component.rubricDesigner = validRubric;
    component.ngOnInit();
    component.rubricCriteriaRows[0].cells[0] = 'Current editor text';
    const emitted: any[] = [];
    component.saveToLibrary.subscribe(value => emitted.push(value));

    component.onSaveToLibrary();

    expect(emitted[0].criteria[0].cells[0]).toBe('Current editor text');
    expect(emitted[0]).not.toBe(validRubric);
  });

  it('clears the prompt only after a valid generated rubric is applied', () => {
    const component = new RubricDesignerModal();
    component.rubricPromptControl.setValue('Generate a rubric');
    const emitted: string[] = [];
    component.generateAi.subscribe((value) => emitted.push(value));
    component.onGenerateRubricAi();
    expect(emitted).toEqual(['Generate a rubric']);
    expect(component.rubricPromptControl.value).toBe('Generate a rubric');

    component.rubricDesigner = validRubric;
    component.ngOnChanges({ rubricDesigner: new SimpleChange(null, validRubric, false) });
    expect(component.rubricPromptControl.value).toBe('');
  });

  it('retains the prompt after failure and blocks save until weights total 100', () => {
    const component = new RubricDesignerModal();
    component.rubricPromptControl.setValue('Retry me');
    component.onGenerateRubricAi();
    component.ngOnChanges({ isGenerating: new SimpleChange(true, false, false) });
    expect(component.rubricPromptControl.value).toBe('Retry me');

    component.rubricDesigner = { ...validRubric, criteria: validRubric.criteria.map((row, index) => ({ ...row, weight: row.weight + (index === 0 ? 1 : 0) })) };
    component.ngOnChanges({ rubricDesigner: new SimpleChange(null, component.rubricDesigner, false) });
    const saves: unknown[] = [];
    component.save.subscribe((value) => saves.push(value));
    component.onSaveRubric();
    expect(component.totalCriterionWeight).toBe(101);
    expect(saves).toEqual([]);
  });

  describe('what the teacher typed', () => {
    async function openEditor() {
      await TestBed.configureTestingModule({ imports: [RubricDesignerModal] }).compileComponents();
      const fixture = TestBed.createComponent(RubricDesignerModal);
      fixture.componentRef.setInput('rubricDesigner', validRubric);
      fixture.componentRef.setInput('open', true);
      fixture.detectChanges();
      fixture.componentInstance.rubricCriteriaRows[0].title = 'Typed';
      fixture.componentInstance.rubricLevels[0].maxPoints = 90;
      return fixture;
    }

    for (const [name, value] of [['isSaving', true], ['isGenerating', true], ['isAttaching', true], ['showTools', false], ['defaultTitle', 'Another title']] as const) {
      it(`stays when only ${name} changes`, async () => {
        const fixture = await openEditor();
        fixture.componentRef.setInput(name, value); fixture.detectChanges();
        expect(fixture.componentInstance.rubricCriteriaRows[0].title).toBe('Typed');
        expect(fixture.componentInstance.rubricLevels[0].maxPoints).toBe(90);
      });
    }

    it('is replaced by a new rubric (import, AI, library)', async () => {
      const fixture = await openEditor();
      fixture.componentRef.setInput('rubricDesigner', { ...validRubric, criteria: validRubric.criteria.map(row => ({ ...row, title: `New ${row.title}` })) });
      fixture.detectChanges();
      expect(fixture.componentInstance.rubricCriteriaRows[0].title).toBe('New Content');
    });

    it('is discarded by closing: reopening starts from the rubric it was given', async () => {
      const fixture = await openEditor();
      fixture.componentRef.setInput('open', false); fixture.detectChanges();
      fixture.componentRef.setInput('open', true); fixture.detectChanges();
      expect(fixture.componentInstance.rubricCriteriaRows[0].title).toBe('Content');
      expect(fixture.componentInstance.rubricLevels[0].maxPoints).toBe(100);
    });
  });
});
