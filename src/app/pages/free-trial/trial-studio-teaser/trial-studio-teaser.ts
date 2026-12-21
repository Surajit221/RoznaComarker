import { ChangeDetectionStrategy, Component } from '@angular/core';

/**
 * A fixed copy of the empty Adaptive Writing Studio (components/student/adaptive-writing-studio), with its own CSS, for the free result.
 * It is a copy and not the studio itself: the studio asks the server for practice and brings Angular's rxjs-interop into the first load of
 * every page. It shows "–" where the studio shows a number. It is only ever shown inside a LockedBlock.
 */
@Component({
  selector: 'app-trial-studio-teaser',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: '../../../components/student/adaptive-writing-studio/adaptive-writing-studio.css',
  template: `
    <section class="studio" aria-labelledby="trial-studio-title">
      <header class="studio__header">
        <div class="studio__intro"><h2 id="trial-studio-title">Adaptive Writing Studio</h2><div class="studio__subtitle-row"><p>Personalized practice based on your writing results.</p><span class="safety-badge">Practice only — does not affect your grade</span></div></div>
        <div class="studio__actions"><div class="progress"><div class="progress__label"><span>Practice progress</span><strong>–</strong></div><div class="progress__track"><span></span></div></div><button type="button" class="generate-button" disabled>Generate Adaptive Practice</button></div>
      </header>
      <div class="analysis-heading"><h3>Writing Skill Analysis</h3><p>Skill scores show the five writing categories used for practice. Practice progress is tracked separately.</p></div>
      <div class="skills">
        @for (label of skills; track label) {
          <article class="skill-card skill-card--not-assessed"><h3>{{ label }}</h3><span class="skill-card__label">Skill score</span><p class="skill-card__score">–</p><p class="skill-card__status"><span></span>Not assessed</p></article>
        }
      </div>
    </section>`,
})
export class TrialStudioTeaser {
  /** The real page's five skill cards (my-submission-page.ts buildAdaptiveSkillScores), in its order. */
  readonly skills = ['Task Achievement', 'Coherence & Flow', 'Lexical Resource', 'Grammar', 'Mechanics'] as const;
}
