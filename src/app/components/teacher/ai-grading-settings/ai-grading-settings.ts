import { CommonModule } from '@angular/common';
import { Component, Input, type OnInit, inject, signal } from '@angular/core';
import { FormBuilder, type FormGroup, ReactiveFormsModule } from '@angular/forms';
import { AiGradingAccessService } from '../../../services/ai-grading-access.service';
import { DEFAULT_AI_GRADING_FORM } from '../../../utils/ai-grading';

/** 'loading' until the plan is known; 'unknown' when it could not be read (the server still refuses a change it does not allow). */
export type AiGradingAccess = 'loading' | 'allowed' | 'locked' | 'unknown';

export const AI_GRADING_SETTINGS_INTRO = 'These settings apply to this assignment only. New grading uses them. After you change them, you can choose to re-evaluate submissions already graded; until then their marks stay as they are.';

/**
 * "AI Grading" section of the writing and speaking assignment forms: correction strictness and detailed checks, for this assignment only.
 * The hosting form owns the group (built with aiGradingGroup) and sends it with aiGradingPayload. Changing the settings needs the Pro plan:
 * without it the controls show the assignment's settings but are locked. Fact checking is shown as coming soon and is never sent as on.
 */
@Component({
  selector: 'app-ai-grading-settings',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule],
  templateUrl: './ai-grading-settings.html',
  styleUrl: './ai-grading-settings.css'
})
export class AiGradingSettings implements OnInit {
  @Input({ required: true }) group!: FormGroup;
  /** Prefix for element ids: a page can hold more than one form. */
  @Input() idPrefix = 'ai-grading';
  readonly intro = AI_GRADING_SETTINGS_INTRO;

  private readonly accessService = inject(AiGradingAccessService);
  readonly access = signal<AiGradingAccess>('loading');

  readonly strictnessOptions = [
    { value: 'friendly', label: 'Friendly', description: 'Encouraging tone. Ignores minor errors.', icon: 'bxs-smile', iconClass: 'text-[#FFC300]' },
    { value: 'balanced', label: 'Balanced', description: 'Standard grading. Fixes grammar & flow.', icon: 'bxs-user-check', iconClass: 'text-[#008081]' },
    { value: 'strict', label: 'Strict', description: 'Rigorous academic standard. Zero tolerance.', icon: 'bxs-analyse', iconClass: 'text-[#EE4E4E]' }
  ] as const;

  ngOnInit(): void {
    // Locked while the plan is read, so nothing is changed and then taken back.
    this.group.disable({ emitEvent: false });
    this.accessService.canCustomize().then(
      canCustomize => this.setAccess(canCustomize ? 'allowed' : 'locked'),
      () => this.setAccess('unknown')
    );
  }

  private setAccess(access: AiGradingAccess): void {
    this.access.set(access);
    if (access === 'locked') this.group.disable({ emitEvent: false });
    else this.group.enable({ emitEvent: false });
  }
}

/** The form group the section edits, with the default settings. */
export function aiGradingGroup(fb: FormBuilder): FormGroup {
  return fb.nonNullable.group({
    strictness: [DEFAULT_AI_GRADING_FORM.strictness as string],
    grammarSpelling: [DEFAULT_AI_GRADING_FORM.grammarSpelling],
    coherenceLogic: [DEFAULT_AI_GRADING_FORM.coherenceLogic]
  });
}
