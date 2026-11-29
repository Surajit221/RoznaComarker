import { ChangeDetectionStrategy, Component, OnChanges, SimpleChanges, inject, input, signal } from '@angular/core';
import { SimilarityPercentApiService } from '../../../api/similarity-percent-api.service';

/**
 * The overall similarity percentage of the student's (or guest's) own essay, only when the teacher shows it: otherwise nothing is rendered
 * (feature off, hidden, never checked, not completed, or any error). The percentage and one neutral sentence; no source, passage or count.
 */
@Component({
  selector: 'app-similarity-percent-card',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (percent() !== null) {
      <section class="sim-card" aria-label="Similarity" data-similarity-percent>
        <p class="sim-card__text"><strong class="sim-card__value">Similarity: {{ percent() }}%.</strong> The share of your writing that matches other texts. Your teacher reviews it.</p>
      </section>
    }`,
  styles: [`
    :host { display: block; }
    .sim-card { margin: 1.5rem 0; padding: 1rem 1.5rem; border: 1px solid #cfe3e3; border-radius: 1rem; background: #fff; color: #172b2b; }
    .sim-card__text { margin: 0; line-height: 1.6; }
    .sim-card__value { font-weight: 700; }
    @media (max-width: 480px) { .sim-card { padding: 1rem; } }
  `],
})
export class SimilarityPercentCard implements OnChanges {
  readonly submissionId = input<string | null>(null);
  /** Changes when the submission does (a new draft). */
  readonly refreshKey = input<string | number | null>(null);
  private readonly api = inject(SimilarityPercentApiService);
  readonly percent = signal<number | null>(null);
  private version = 0;

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['submissionId'] || changes['refreshKey']) void this.load();
  }
  private async load(): Promise<void> {
    const version = ++this.version, id = this.submissionId();
    this.percent.set(null);
    if (!id) return;
    try {
      const result = await this.api.forSubmission(id);
      const value = result?.shown === true ? result.percent : undefined;
      if (version === this.version) this.percent.set(typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 100 ? value : null);
    } catch { /* not shown: the result page works without it */ }
  }
}
