import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';

import { DetailMyClassesPages } from './detail-my-classes-pages';
import { GuestSubmissionFeature } from '../../../../services/guest-submission-feature.service';
import { AudioConfigService } from '../../../../services/audio-config.service';
import { SpeakingAssignmentsFacade } from '../../../../services/speaking-assignments.facade';
import { authenticatedUserProviders, httpTestingProviders, referenceFilesOffProviders, routedComponentProviders } from '../../../../../testing/standalone-test-providers';

// Speaking (audio + speech-to-text) on the class page: small @if branches only. With the feature off, the page is exactly as before.
describe('DetailMyClassesPages speaking branches', () => {
  let fixture: ComponentFixture<DetailMyClassesPages>;
  let component: DetailMyClassesPages;
  let enabled: ReturnType<typeof signal<boolean>>;

  beforeEach(async () => {
    enabled = signal(false);
    await TestBed.configureTestingModule({
      imports: [DetailMyClassesPages],
      providers: [{ provide: GuestSubmissionFeature, useValue: { enabled: () => false, state: () => 'disabled', load: () => Promise.resolve(false), settled: () => Promise.resolve('disabled') } },
        { provide: AudioConfigService, useValue: { enabled, maxMinutes: signal(7), load: () => Promise.resolve() } },
        ...routedComponentProviders(), ...httpTestingProviders, ...referenceFilesOffProviders, ...authenticatedUserProviders('teacher')]
    }).compileComponents();
    fixture = TestBed.createComponent(DetailMyClassesPages);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  const item = (id: string, resourceType?: 'essay' | 'speaking') =>
    ({ id, title: `Assignment ${id}`, dueDate: 'Tomorrow', submitted: 0, total: 0, status: 'pending' as const, resourceType, instructions: `Task ${id}` });
  const host = () => fixture.nativeElement as HTMLElement;
  const cards = () => Array.from(host().querySelectorAll<HTMLElement>('.teacher-assignment-card'));
  const buttons = (card: HTMLElement) => Array.from(card.querySelectorAll('button')).map(b => b.textContent!.replace(/\s+/g, ' ').trim());

  for (const desktop of [true, false]) {
    it(`feature off: the create button and the essay card are unchanged (desktop=${desktop})`, () => {
      spyOn(component.device, 'isDesktop').and.returnValue(desktop);
      spyOn(component.device, 'isMobile').and.returnValue(!desktop);
      component.assignments = [item('e1', 'essay')];
      fixture.detectChanges();
      if (desktop) expect(host().textContent).toContain('Create Writing Assignment');
      else expect(host().textContent).toContain('+ Assignment');
      expect(host().querySelector('app-assignment-type-choice')).toBeNull();
    });

    it(`a speaking card: navy "Speaking" pill, description, View Submissions, Edit, Duplicate, Rubric, Upload work, Delete; no Report or QR; only its own upload button (desktop=${desktop})`, () => {
      spyOn(component.device, 'isDesktop').and.returnValue(desktop);
      spyOn(component.device, 'isMobile').and.returnValue(!desktop);
      component.assignments = [item('s1', 'speaking'), item('e1', 'essay')];
      fixture.detectChanges();
      const [speaking, essay] = cards();
      const pill = speaking.querySelector('[data-speaking-pill]') as HTMLElement;
      expect(pill.textContent!.trim()).toBe('Speaking');
      expect(pill.className).toContain('bg-[#203864]');
      expect(pill.className).toContain('text-white');
      expect(speaking.textContent).toContain('Task s1');
      const labels = buttons(speaking).join(' | ');
      for (const expected of ['View Submissions', 'Edit', 'Duplicate', 'Rubric', 'Delete']) expect(labels).toContain(expected);
      for (const absent of ['Report', 'QR Code']) expect(labels).not.toContain(absent);
      // One upload button, the speaking one (it uploads a recording, never an essay), with the same label as the essay card's.
      const uploads = Array.from(speaking.querySelectorAll<HTMLButtonElement>('.assignment-utility--upload'));
      expect(uploads.length).toBe(1);
      expect(uploads[0].hasAttribute('data-speaking-upload')).toBeTrue();
      expect(uploads[0].textContent!.replace(/\s+/g, ' ').trim()).toBe('Upload work');
      expect(uploads[0].getAttribute('aria-label')).toBe("Upload a student's recording for Assignment s1");
      // The essay card keeps every action it had.
      const essayLabels = buttons(essay).join(' | ');
      for (const expected of ['View Submissions', 'Report', 'QR Code', 'Edit', 'Duplicate', 'Rubric', 'Upload work', 'Delete']) expect(essayLabels).toContain(expected);
      expect(essay.querySelector('[data-speaking-pill]')).toBeNull();
      const essayUpload = essay.querySelector<HTMLButtonElement>('.assignment-utility--upload')!;
      expect(essayUpload.hasAttribute('data-speaking-upload')).toBeFalse();
      expect(essayUpload.textContent!.replace(/\s+/g, ' ').trim()).toBe('Upload work');
      expect(essayUpload.getAttribute('aria-label')).toBe('Upload student work for Assignment e1');
    });
  }

  // The "Writing" pill: the Speaking pill's markup in brand teal, on essay (writing) cards only; the visible label is the only text.
  for (const desktop of [true, false]) {
    it(`an essay card shows a teal "Writing" pill where a speaking card shows "Speaking"; worksheets and flashcards get neither (desktop=${desktop})`, () => {
      spyOn(component.device, 'isDesktop').and.returnValue(desktop);
      spyOn(component.device, 'isMobile').and.returnValue(!desktop);
      component.assignments = [item('e1', 'essay'), item('l1'), item('s1', 'speaking'),
        { ...item('w1'), resourceType: 'worksheet' as never }, { ...item('f1'), resourceType: 'flashcard' as never }];
      fixture.detectChanges();
      const [essay, legacy, speaking, worksheet, flashcard] = cards();
      for (const card of [essay, legacy]) {
        const pill = card.querySelector('[data-writing-pill]') as HTMLElement;
        expect(pill.textContent).toBe('Writing');
        expect(pill.className).toContain('bg-[#008081]');
        expect(pill.className).toContain('text-white');
        expect(pill.getAttribute('aria-label')).toBeNull();
        expect(pill.children.length).toBe(0);
        expect(card.querySelector('[data-speaking-pill]')).toBeNull();
      }
      const writingPill = essay.querySelector('[data-writing-pill]') as HTMLElement;
      const speakingPill = speaking.querySelector('[data-speaking-pill]') as HTMLElement;
      // The same component and layout: the same classes apart from the colour, right after the title.
      const shape = (el: HTMLElement) => el.className.split(/\s+/).filter(c => c && !c.startsWith('bg-')).sort();
      expect(shape(writingPill)).toEqual(shape(speakingPill));
      expect(writingPill.previousElementSibling?.textContent?.trim()).toBe('Assignment e1');
      expect(speaking.querySelector('[data-writing-pill]')).toBeNull();
      for (const card of [worksheet, flashcard]) {
        expect(card.querySelector('[data-writing-pill]')).toBeNull();
        expect(card.querySelector('[data-speaking-pill]')).toBeNull();
      }
    });

    it(`writing and speaking cards show their AI grading strictness ("AI: Balanced"); worksheets and flashcards do not (desktop=${desktop})`, () => {
      spyOn(component.device, 'isDesktop').and.returnValue(desktop);
      spyOn(component.device, 'isMobile').and.returnValue(!desktop);
      const checks = { grammarSpelling: true, coherenceLogic: true, factChecking: false };
      const map = (a: object) => (component as unknown as { mapAssignment(a: object): never }).mapAssignment({ deadline: '2099-08-11', ...a });
      component.assignments = [
        map({ _id: 'e1', title: 'Essay', resourceType: 'essay', aiGrading: { strictness: 'strict', checks } }),
        map({ _id: 'l1', title: 'Legacy essay' }),
        map({ _id: 's1', title: 'Speaking', resourceType: 'speaking', aiGrading: { strictness: 'friendly', checks } }),
        map({ _id: 'w1', title: 'Worksheet', resourceType: 'worksheet' }),
        map({ _id: 'f1', title: 'Cards', resourceType: 'flashcard' })
      ];
      fixture.detectChanges();
      const labels = cards().map(card => card.querySelector('[data-ai-grading-label]')?.textContent?.trim() ?? null);
      expect(labels).toEqual(['AI: Strict', 'AI: Balanced', 'AI: Friendly', null, null]);
    });
  }

  it('feature on: "Create Assignment" opens the choice; Writing shows the existing form, Speaking the speaking form', () => {
    spyOn(component.device, 'isDesktop').and.returnValue(true);
    enabled.set(true);
    fixture.detectChanges();
    const create = Array.from(host().querySelectorAll('button')).find(b => b.textContent!.trim() === 'Create Assignment')!;
    expect(create.className).toContain('btn-primary');
    create.click();
    fixture.detectChanges();
    expect(host().querySelector('app-assignment-type-choice')).not.toBeNull();
    expect(host().textContent).toContain('Create Assignment');
    const facade = TestBed.inject(SpeakingAssignmentsFacade);
    facade.choose('speaking');
    fixture.detectChanges();
    expect(host().querySelector('app-speaking-assignment-form')).not.toBeNull();
    expect(host().textContent).toContain('Create Speaking Assignment');
    facade.choose('writing');
    fixture.detectChanges();
    expect(host().querySelector('app-speaking-assignment-form')).toBeNull();
    const writing = host().querySelector('app-assignment-form') as HTMLElement;
    expect(writing.classList.contains('hidden')).toBeFalse();
  });

  it('Rubric on a speaking card goes to the copy-on-edit rubric flow, not the essay rubric editor', () => {
    spyOn(component.device, 'isDesktop').and.returnValue(true);
    const facade = TestBed.inject(SpeakingAssignmentsFacade);
    const open = spyOn(facade, 'openRubric').and.resolveTo();
    const essayRubric = spyOn(component, 'onOpenRubric');
    component.assignments = [item('s1', 'speaking')];
    (component as unknown as { assignmentsById: Record<string, unknown> }).assignmentsById = { s1: { _id: 's1', title: 'Assignment s1', resourceType: 'speaking' } };
    fixture.detectChanges();
    const rubric = Array.from(cards()[0].querySelectorAll('button')).find(b => b.textContent!.includes('Rubric'))!;
    rubric.click();
    expect(open).toHaveBeenCalledOnceWith(jasmine.objectContaining({ _id: 's1' }));
    expect(essayRubric).not.toHaveBeenCalled();
  });
});
