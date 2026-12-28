import type { WritingCorrectionIssue } from '../api/writing-corrections-api.service';
import { ASSESSMENT_CATEGORY_LABELS, ASSESSMENT_CATEGORY_ORDER } from '../constants/assessment-categories';

export type RubricFeedbackItem = {
  category: string;
  score: number;
  maxScore: number;
  description: string;
  selectedLevel?: string;
  /** The score is on the teacher's own rubric scale: written "4/5", not "4.0/5". */
  rubricScale?: boolean;
};

export type PersistedRubricScores = Partial<
  Record<
    'CONTENT' | 'ORGANIZATION' | 'GRAMMAR' | 'VOCABULARY' | 'MECHANICS' | 'PRESENTATION',
    { score?: number; maxScore?: number; comment?: string }
  >
>;

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function safeCount(value: any): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function computeIssueCounts(issues: WritingCorrectionIssue[]) {
  const stats = {
    spelling: 0,
    grammar: 0,
    typography: 0,
    style: 0,
    other: 0,
    total: 0
  };

  for (const issue of Array.isArray(issues) ? issues : []) {
    const key = (issue && typeof (issue as any).groupKey === 'string' ? String((issue as any).groupKey) : 'other').toLowerCase();
    if (key in stats) {
      (stats as any)[key] += 1;
    } else {
      stats.other += 1;
    }
    stats.total += 1;
  }

  return stats;
}

function scoreFromPenalty(penalty: number): number {
  // Map issue penalty into a 0-5 rubric score. Penalty 0 => 5, penalty 50+ => ~0.
  const normalized = 5 - penalty / 10;
  return clamp(round1(normalized), 0, 5);
}

function buildSummaryForCategory(label: string, count: number, total: number, advice: string): string {
  if (total <= 0) {
    return `${label}: No issues detected by LanguageTool.`;
  }

  const pct = clamp(Math.round((count / total) * 100), 0, 100);
  if (count <= 0) {
    return `${label}: Strong performance. LanguageTool did not flag issues in this area.`;
  }

  return `${label}: ${count} issue${count === 1 ? '' : 's'} (${pct}%). ${advice}`;
}

/**
 * @deprecated Use buildWritingAssessment from writingAssessment.service.js for canonical weighted scoring.
 * This function is kept for backward compatibility only.
 */
export function buildDynamicRubricFeedback(params: {
  issues: WritingCorrectionIssue[];
  overallScore100?: number;
  gradeLetter?: string;
  language?: string;
}): RubricFeedbackItem[] {
  const issues = Array.isArray(params.issues) ? params.issues : [];
  const stats = computeIssueCounts(issues);

  const overallScore100 = Number(params.overallScore100);
  const overall = Number.isFinite(overallScore100) ? clamp(overallScore100, 0, 100) : null;

  // Weighted penalties based on issue types.
  const grammarPenalty = safeCount(stats.grammar) * 1.6;
  const mechanicsPenalty = safeCount(stats.spelling) * 1.2 + safeCount(stats.typography) * 0.8;
  const organizationPenalty = safeCount(stats.style) * 0.6 + safeCount(stats.typography) * 0.4;
  const contentPenalty = safeCount(stats.other) * 0.9;

  const grammarScore = scoreFromPenalty(grammarPenalty + mechanicsPenalty * 0.4);
  const structureScore = scoreFromPenalty(organizationPenalty);
  const contentScore = scoreFromPenalty(contentPenalty);

  const overallScore5 = overall != null ? clamp(round1(overall / 20), 0, 5) : round1(clamp((grammarScore + structureScore + contentScore) / 3, 0, 5));

  const total = stats.total;

  const grammarDesc = buildSummaryForCategory(
    'Grammar & Mechanics',
    stats.grammar + stats.spelling + stats.typography,
    total,
    'Focus on sentence structure, agreement/tense, spelling, and punctuation consistency.'
  );

  const structureDesc = buildSummaryForCategory(
    'Structure & Organization',
    stats.style + stats.typography,
    total,
    'Improve paragraph flow, clarity, and formatting/consistency to strengthen readability.'
  );

  const contentDesc = buildSummaryForCategory(
    'Content Relevance',
    stats.other,
    total,
    'Check relevance to the prompt, clarity of ideas, and support your points with specific details.'
  );

  const grade = (params.gradeLetter || '').trim();
  const overallSuffix = overall != null
    ? `Overall score: ${round1(overall)}/100${grade ? ` (Grade ${grade})` : ''}.`
    : `Overall score estimated from LanguageTool correction statistics${grade ? ` (Grade ${grade})` : ''}.`;

  return [
    { category: 'Grammar & Mechanics', score: grammarScore, maxScore: 5, description: grammarDesc },
    { category: 'Structure & Organization', score: structureScore, maxScore: 5, description: structureDesc },
    { category: 'Content Relevance', score: contentScore, maxScore: 5, description: contentDesc },
    { category: 'Overall Rubric Score', score: overallScore5, maxScore: 5, description: overallSuffix }
  ];
}

export function rubricScoresToFeedbackItems(rubricScores: PersistedRubricScores | null | undefined): RubricFeedbackItem[] {
  if (!rubricScores || typeof rubricScores !== 'object') return [];
  const rs: any = rubricScores;

  // Category defaults for weighted writing assessment
  const categoryDefaults: Record<string, number> = {
    GRAMMAR: 25,
    VOCABULARY: 20,
    ORGANIZATION: 20,
    CONTENT: 20,
    MECHANICS: 10,
    PRESENTATION: 5
  };

  // Defensive validation: use backend maxScore when valid, otherwise use category default
  const getSafeScore = (key: string): number | null => {
    const score = Number(rs?.[key]?.score);
    if (!Number.isFinite(score)) return null;
    return Math.max(0, score);
  };

  const getSafeMaxScore = (key: string): number => {
    const backendMax = Number(rs?.[key]?.maxScore);
    if (Number.isFinite(backendMax) && backendMax > 0) return backendMax;
    return categoryDefaults[key] || 5;
  };

  const clampToMax = (score: number, max: number): number => {
    return Math.min(Math.max(score, 0), max);
  };

  const requiredKeys: readonly string[] = ASSESSMENT_CATEGORY_ORDER;
  const scores = Object.fromEntries(requiredKeys.map((key) => [key, getSafeScore(key)]));
  // Canonical fixed-category results are all-or-nothing. Rendering a partially
  // persisted record would turn missing values into convincing 0.0 scores.
  if (requiredKeys.some((key) => scores[key] === null)) return [];

  // The shared display order and labels (constants/assessment-categories.ts).
  return ASSESSMENT_CATEGORY_ORDER.map((key) => ({
    category: ASSESSMENT_CATEGORY_LABELS[key],
    score: clampToMax(scores[key]!, getSafeMaxScore(key)),
    maxScore: getSafeMaxScore(key),
    description: typeof rs?.[key]?.comment === 'string' ? rs[key].comment : ''
  }));
}

export interface CustomRubricFeedbackItem extends RubricFeedbackItem {
  criterionId: string;
  title: string;
  normalizedWeight: number;
  selectedLevel: string;
  configuredLevelPercentage: number;
  weightedPoints: number;
  comment: string;
}

/** True when the server sent every criterion's score on the teacher's own rubric scale. */
export function hasRubricPoints(value: unknown): boolean {
  const criteria = (value as { criteria?: ({ rubricScore?: unknown; rubricMaxScore?: unknown } | null)[] } | null | undefined)?.criteria;
  return Array.isArray(criteria) && criteria.length > 0 && criteria.every(criterion =>
    Number.isFinite(criterion?.rubricScore) && Number.isFinite(criterion?.rubricMaxScore) && Number(criterion?.rubricMaxScore) > 0);
}

export function customRubricScoresToFeedbackItems(value: unknown): CustomRubricFeedbackItem[] {
  const criteria = Array.isArray((value as any)?.criteria) ? (value as any).criteria : [];
  // The teacher's own scale (4 of 5), for every criterion or for none. Older results the server could not convert keep the weighted points.
  const onScale = hasRubricPoints(value);
  return criteria.map((criterion: any) => {
    const normalizedWeight = Number(criterion?.normalizedWeight ?? criterion?.weight);
    const configuredLevelPercentage = Number(criterion?.configuredLevelPercentage ?? criterion?.percentage);
    const weightedPoints = Number(criterion?.weightedPoints);
    return {
      criterionId: String(criterion?.criterionId || ''),
      title: String(criterion?.title || ''),
      category: String(criterion?.title || ''),
      normalizedWeight,
      selectedLevel: String(criterion?.selectedLevel ?? criterion?.levelTitle ?? ''),
      configuredLevelPercentage,
      weightedPoints,
      comment: typeof criterion?.comment === 'string' ? criterion.comment : '',
      score: onScale ? criterion.rubricScore : weightedPoints,
      maxScore: onScale ? criterion.rubricMaxScore : normalizedWeight,
      ...(onScale ? { rubricScale: true } : {}),
      description: typeof criterion?.comment === 'string' ? criterion.comment : ''
    };
  }).filter((criterion: CustomRubricFeedbackItem) =>
    Boolean(criterion.criterionId && criterion.title && criterion.selectedLevel)
    && [criterion.normalizedWeight, criterion.configuredLevelPercentage, criterion.weightedPoints].every(Number.isFinite));
}
