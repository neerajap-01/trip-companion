/**
 * Altitude check-in scoring, following the 2018 Lake Louise Acute Mountain Sickness score
 * (Roach et al., High Alt Med Biol 2018): four symptoms rated 0–3; AMS = headache ≥ 1 and total ≥ 3
 * after a recent gain in altitude. This is guidance for friends looking out for each other, not a diagnosis.
 */
export interface Symptoms {
  headache: number;
  /** Nausea, vomiting, poor appetite. */
  gi: number;
  fatigue: number;
  dizzy: number;
}

/** Signs of the dangerous forms of altitude illness (HACE / HAPE). Any one means descend now. */
export const RED_FLAGS = ['ataxia', 'confusion', 'breathless_rest', 'wet_cough', 'blue_lips', 'cannot_walk'] as const;
export type RedFlag = (typeof RED_FLAGS)[number];

export type AmsLevel = 'ok' | 'watch' | 'mild' | 'moderate' | 'severe' | 'emergency';

export interface AmsResult {
  score: number;
  level: AmsLevel;
}

const clamp = (n: unknown) => Math.min(3, Math.max(0, Math.round(typeof n === 'number' && Number.isFinite(n) ? n : 0)));

export function assessAms(symptoms: Partial<Symptoms>, flags: readonly string[] = []): AmsResult {
  const headache = clamp(symptoms.headache);
  const score = headache + clamp(symptoms.gi) + clamp(symptoms.fatigue) + clamp(symptoms.dizzy);
  if (flags.some((f) => (RED_FLAGS as readonly string[]).includes(f))) return { score, level: 'emergency' };
  if (headache >= 1 && score >= 3) {
    return { score, level: score >= 10 ? 'severe' : score >= 6 ? 'moderate' : 'mild' };
  }
  return { score, level: score > 0 ? 'watch' : 'ok' };
}

export const AMS_ORDER: AmsLevel[] = ['ok', 'watch', 'mild', 'moderate', 'severe', 'emergency'];
export const worstLevel = (levels: AmsLevel[]): AmsLevel =>
  levels.reduce<AmsLevel>((worst, l) => (AMS_ORDER.indexOf(l) > AMS_ORDER.indexOf(worst) ? l : worst), 'ok');

/**
 * Standard ascent advice above 3,000 m: raise sleeping altitude by no more than ~500 m per night.
 * Returns how far a planned night exceeds that, or 0.
 */
export const ASCENT_GUIDE_FROM_M = 3000;
export const ASCENT_GUIDE_GAIN_M = 500;
export function excessSleepingGain(previousNightM: number, tonightM: number): number {
  if (tonightM <= ASCENT_GUIDE_FROM_M) return 0;
  return Math.max(0, tonightM - Math.max(previousNightM, ASCENT_GUIDE_FROM_M - ASCENT_GUIDE_GAIN_M) - ASCENT_GUIDE_GAIN_M);
}
