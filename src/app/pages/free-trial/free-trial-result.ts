import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TokenizedTranscript } from '../../components/submission-details/tokenized-transcript/tokenized-transcript';
import { categoryTone } from '../../constants/category-palette';
import type { TrialResult } from './free-trial-api';
import { trialMarks } from './free-trial-marks';

/**
 * A finished free try: the marked words, and cards for what is locked. The server never sends the score, the feedback or the rest of the
 * text, so the grey bars are plain shapes with no data behind them. Nothing here may say that an account or a purchase unlocks THIS
 * result: it does not.
 */
@Component({
  selector: 'app-free-trial-result',
  imports: [NgTemplateOutlet, RouterLink, TokenizedTranscript],
  templateUrl: './free-trial-result.html',
  styleUrl: './free-trial.css',
})
export class FreeTrialResult {
  readonly result = input.required<TrialResult>();
  readonly marks = computed(() => trialMarks(this.result()));
  /** The categories that are really marked, each once, with their colours. */
  readonly legend = computed(() => {
    const tones = this.result().corrections.map(item => categoryTone(item.category)).filter(tone => tone !== null);
    return [...new Set(tones)].map(tone => ({ ...tone, name: tone.key[0] + tone.key.slice(1).toLowerCase() }));
  });
  readonly lockedCards = [
    { id: 'score', title: 'Score', text: 'The score is not part of the free try.' },
    { id: 'feedback', title: 'Detailed feedback', text: 'The detailed feedback is not part of the free try.' },
  ];
}
