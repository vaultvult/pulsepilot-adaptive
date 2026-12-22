// Pure logic: no DOM, no SDK. Easy to unit-test later.
// All values are heuristics for visual response only — NOT medical.

export const TARGET_BREATHING_RATE = 6; // breaths per minute (calm pace)
export const BASE_PACER_PERIOD_SEC = 10; // 10s per breath at target

export function smoothPacerPeriod(prev, breathingRate) {
  if (breathingRate == null || breathingRate <= 0) return prev;
  const ratio = breathingRate / TARGET_BREATHING_RATE;
  const clamped = Math.min(Math.max(ratio, 0.7), 1.6);
  const target = BASE_PACER_PERIOD_SEC * clamped;
  return prev * 0.85 + target * 0.15;
}

// Returns 0..1 where 1 = higher arousal (visual palette only)
export function arousalFromSignals(pulseRate, hrvRmssd) {
  let arousal = 0.5;
  if (pulseRate != null) {
    arousal = clamp((pulseRate - 55) / 40, 0, 1);
  }
  if (hrvRmssd != null) {
    const hrvFactor = clamp(hrvRmssd / 80, 0, 1);
    arousal = arousal * 0.7 + (1 - hrvFactor) * 0.3;
  }
  return clamp(arousal, 0, 1);
}

export function breathingPhase(prevPhase, pacerPeriodSec, dtSec) {
  const next = prevPhase + (dtSec / pacerPeriodSec);
  return next % 1;
}

export function orbRadius(phase) {
  const base = 80;
  const amp = 120;
  const breath = 0.5 - 0.5 * Math.cos(phase * Math.PI * 2);
  return base + amp * breath;
}

export function hueFromArousal(arousal) {
  // cool (calm) -> warm (aroused)
  return 200 - arousal * 120;
}

function clamp(v, lo, hi) {
  return Math.min(Math.max(v, lo), hi);
}
