import { Component, inject } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FormBuilder } from '@angular/forms';
import { AiGradingAccessService } from '../../../services/ai-grading-access.service';
import { AI_GRADING_SETTINGS_INTRO, AiGradingSettings, aiGradingGroup } from './ai-grading-settings';

@Component({
  standalone: true,
  imports: [AiGradingSettings],
  template: '<app-ai-grading-settings [group]="group" idPrefix="test-ai" />'
})
class Host {
  readonly group = aiGradingGroup(inject(FormBuilder));
}

describe('AiGradingSettings', () => {
  let fixture: ComponentFixture<Host>;
  let access: jasmine.Spy;
  const dom = () => fixture.nativeElement as HTMLElement;
  const settings = () => fixture.debugElement.children[0].componentInstance as AiGradingSettings;

  async function create(result: Promise<boolean>) {
    access = jasmine.createSpy('canCustomize').and.returnValue(result);
    await TestBed.configureTestingModule({ imports: [Host], providers: [{ provide: AiGradingAccessService, useValue: { canCustomize: access } }] })
      .compileComponents();
    fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  it('shows the profile tab cards and checks: three strictness cards, grammar, coherence, fact checking coming soon, PRO badge', async () => {
    await create(Promise.resolve(true));
    expect(dom().querySelector('legend')!.textContent).toContain('AI Grading');
    expect(dom().textContent).toContain('PRO');
    const cards = Array.from(dom().querySelectorAll<HTMLInputElement>('input.focus-card-input[type="radio"]'));
    expect(cards.map(c => c.dataset['strictness'])).toEqual(['friendly', 'balanced', 'strict']);
    expect(dom().textContent).toContain('Check Grammar & Spelling');
    expect(dom().textContent).toContain('Check Coherence & Logic');
    expect(dom().textContent).toContain('Fact Checking (Beta)');
    expect(dom().textContent).toContain('Coming soon');
    const fact = dom().querySelector<HTMLInputElement>('input[data-check="factChecking"]')!;
    expect(fact.disabled).toBeTrue();
    expect(fact.checked).toBeFalse();
    expect(Object.keys(fixture.componentInstance.group.getRawValue())).toEqual(['strictness', 'grammarSpelling', 'coherenceLogic']);
  });

  it('says that a change can be applied to marks already given by re-evaluating, not that they always stay', async () => {
    await create(Promise.resolve(true));
    const intro = dom().querySelector('[data-ai-grading-intro]')!;
    expect(intro.textContent!.replace(/\s+/g, ' ').trim()).toBe(AI_GRADING_SETTINGS_INTRO);
    expect(AI_GRADING_SETTINGS_INTRO).toBe('These settings apply to this assignment only. New grading uses them. After you change them, '
      + 'you can choose to re-evaluate submissions already graded; until then their marks stay as they are.');
    expect(dom().textContent).not.toContain('A change applies to new grading');
  });

  it('defaults: Balanced selected, grammar and coherence on', async () => {
    await create(Promise.resolve(true));
    expect(dom().querySelector<HTMLInputElement>('input[data-strictness="balanced"]')!.checked).toBeTrue();
    expect(dom().querySelector<HTMLInputElement>('input[data-check="grammarSpelling"]')!.checked).toBeTrue();
    expect(dom().querySelector<HTMLInputElement>('input[data-check="coherenceLogic"]')!.checked).toBeTrue();
  });

  it('Pro: the controls are enabled and a click changes the form', async () => {
    await create(Promise.resolve(true));
    expect(settings().access()).toBe('allowed');
    dom().querySelector<HTMLInputElement>('input[data-strictness="strict"]')!.click();
    dom().querySelector<HTMLInputElement>('input[data-check="grammarSpelling"]')!.click();
    expect(fixture.componentInstance.group.getRawValue()).toEqual({ strictness: 'strict', grammarSpelling: false, coherenceLogic: true });
  });

  it('not Pro: the assignment settings are shown but locked, with a message read by screen readers', async () => {
    await create(Promise.resolve(false));
    fixture.componentInstance.group.patchValue({ strictness: 'friendly' });
    fixture.detectChanges();
    expect(settings().access()).toBe('locked');
    expect(fixture.componentInstance.group.disabled).toBeTrue();
    expect(dom().querySelector<HTMLInputElement>('input[data-strictness="friendly"]')!.checked).toBeTrue();
    expect(dom().querySelector<HTMLInputElement>('input[data-strictness="strict"]')!.disabled).toBeTrue();
    const status = dom().querySelector('[data-ai-grading-status]')!;
    expect(status.getAttribute('aria-live')).toBe('polite');
    expect(status.textContent).toContain('needs the Pro plan');
  });

  it('plan check failed: the controls stay usable and the server decides on save', async () => {
    await create(Promise.reject(new Error('offline')));
    expect(settings().access()).toBe('unknown');
    expect(fixture.componentInstance.group.enabled).toBeTrue();
    expect(dom().querySelector('[data-ai-grading-status]')!.textContent).toContain("Couldn't check your plan");
  });

  it('locked while the plan is being read', async () => {
    let resolve!: (value: boolean) => void;
    await create(new Promise(r => { resolve = r; }));
    expect(settings().access()).toBe('loading');
    expect(fixture.componentInstance.group.disabled).toBeTrue();
    expect(dom().querySelector('[data-ai-grading-status]')!.textContent).toContain('Checking your plan');
    resolve(true);
    await fixture.whenStable();
    expect(fixture.componentInstance.group.enabled).toBeTrue();
  });
});
