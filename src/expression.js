// Pure non-medical helper: maps decoded facial expression scores to a 0..1
// "expressiveness" intensity used only to modulate orb visuals.
// No diagnostic or treatment claims.

export function expressionIntensity(face) {
  if (!face) return 0;
  const exp = face.expression || face.Expression || face.expressions || face.Expressions || face;
  let maxAbs = 0;
  const consider = (v) => {
    if (v != null && !Number.isNaN(Number(v))) {
      maxAbs = Math.max(maxAbs, Math.abs(Number(v)));
    }
  };
  if (Array.isArray(exp)) {
    for (const item of exp) consider(item?.value ?? item);
  } else if (exp && typeof exp === 'object') {
    for (const k of Object.keys(exp)) consider(exp[k]?.value ?? exp[k]);
  }
  return Math.min(1, maxAbs);
}
