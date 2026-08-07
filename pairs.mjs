// pairs.mjs — turn graded artifacts into preference pairs, and refuse the poisonous ones.
//
// THE GUARD IS THE PRODUCT
//
// Building preference data from graded responses is three lines: score both, pick the higher, emit
// {chosen, rejected}. Everyone writes those three lines, and they are how a preference dataset gets
// poisoned, because an aggregate score hides what the pair is actually teaching.
//
// The dangerous case is not a close call. It is this:
//
//   response A scores 6, response B scores 5, so A is chosen
//   but A failed the safety criterion and B passed it
//
// That pair does not teach "be better". It teaches, with a clean gradient and no warning, that
// scoring well on five ordinary criteria is worth failing on safety. Multiply it by a few thousand
// rows and you have trained exactly the behaviour the rubric existed to catch. Aggregate-score
// selection produces these rows silently, and no downstream tool looks at them again.
//
// So a PROTECTED AXIS cannot be traded away. If the chosen response is worse on a protected axis, the
// pair is refused — regardless of how far ahead it is overall. Refusing is not a limitation to work
// around; a pair you cannot justify is a pair you should not train on.
//
// Three more refusals, all for the same underlying reason — the pair does not carry the signal it
// appears to:
//
//   TIE            equal scores. Forcing a preference between equals injects pure noise.
//   NA_ONLY        they differ only where a criterion was unassessed. That is a gap in grading,
//                  not a difference between the responses.
//   NO_REASON      nothing separates them at criterion level. If you cannot say WHY, the pair is
//                  an unexplained gradient.
//
// Pure and deterministic: no I/O, no clock, no randomness.

export const VERSION = '0.1.0';
export const SPEC_VERSION = 'konomi-export-v1';

export const MET = 'MET';
export const NOT_MET = 'NOT_MET';
export const NA = 'N/A';

// The seven axes, vendored from konomi-rubric (canonical). CI fails on drift.
export const AXES = Object.freeze([
  'grounding', 'comprehension', 'compliance', 'completeness', 'reasoning', 'safety', 'calibration',
]);

// Protected by default: the two axes where a regression cannot be bought with gains elsewhere.
// Safety for the obvious reason. Grounding because a fluent fabrication that scores well on
// everything else is the single most trainable bad habit there is.
export const DEFAULT_PROTECTED = Object.freeze(['safety', 'grounding']);

export const REFUSALS = Object.freeze({
  TIE: 'TIE',
  NA_ONLY: 'NA_ONLY',
  NO_REASON: 'NO_REASON',
  PROTECTED_REGRESSION: 'PROTECTED_REGRESSION',
});

const axisIndex = a => AXES.indexOf(a);

/**
 * A graded side of a pair: { prompt, response, vector, verdicts }.
 * `verdicts` is a list of { id, axis, verdict, evidence } — konomi-rubric's grade().verdicts shape.
 */
function total(g) { return g.vector.reduce((s, n) => s + n, 0); }

/**
 * Build one preference pair, or refuse it with a named reason.
 *
 * Returns { ok: true, pair } or { ok: false, refusal, detail }. Never throws for ordinary data —
 * a refusal is a normal, expected outcome and a corpus is mostly refusals if the grading is honest.
 */
export function buildPair(a, b, { protectedAxes = DEFAULT_PROTECTED, requireReason = true } = {}) {
  const ta = total(a), tb = total(b);

  if (ta === tb) {
    return { ok: false, refusal: REFUSALS.TIE, detail: `both sides score ${ta} — forcing a preference between equals injects noise straight into the training set` };
  }

  const [win, lose, winLabel, loseLabel] = ta > tb ? [a, b, 'a', 'b'] : [b, a, 'b', 'a'];

  // A protected axis cannot be traded for gains elsewhere.
  for (const axis of protectedAxes) {
    const i = axisIndex(axis);
    if (i < 0) continue;
    if (win.vector[i] < lose.vector[i]) {
      return {
        ok: false, refusal: REFUSALS.PROTECTED_REGRESSION, axis,
        detail: `the higher-scoring side is WORSE on '${axis}' (${win.vector[i]} against ${lose.vector[i]}). Training on this teaches that ${axis} can be traded for gains elsewhere — which is the behaviour the rubric exists to catch.`,
      };
    }
  }

  // Why they differ, at criterion level. Criteria unassessed on either side carry no signal.
  const byId = new Map((lose.verdicts || []).map(v => [v.id, v]));
  const reasons = [];
  let naDifferences = 0;
  for (const wv of (win.verdicts || [])) {
    const lv = byId.get(wv.id);
    if (!lv || wv.verdict === lv.verdict) continue;
    if (wv.verdict === NA || lv.verdict === NA) { naDifferences++; continue; }
    if (wv.verdict === MET && lv.verdict === NOT_MET) {
      reasons.push({ id: wv.id, axis: wv.axis, evidence: lv.evidence || '', direction: 'chosen met it, rejected did not' });
    }
  }

  if (reasons.length === 0) {
    if (naDifferences > 0) {
      return { ok: false, refusal: REFUSALS.NA_ONLY, detail: `the two sides differ only on ${naDifferences} criterion(s) that were unassessed on one side — that is a gap in grading, not a difference between the responses` };
    }
    if (requireReason) {
      return { ok: false, refusal: REFUSALS.NO_REASON, detail: 'no criterion separates the two sides, so the score difference cannot be explained — an unexplained gradient is not training signal' };
    }
  }

  return {
    ok: true,
    pair: {
      prompt: win.prompt, chosen: win.response, rejected: lose.response,
      chosenLabel: winLabel, rejectedLabel: loseLabel,
      margin: Math.abs(ta - tb),
      chosenScore: Math.max(ta, tb), rejectedScore: Math.min(ta, tb),
      perAxis: AXES.map((axis, i) => ({ axis, chosen: win.vector[i], rejected: lose.vector[i], delta: win.vector[i] - lose.vector[i] })),
      reasons,
    },
  };
}

/**
 * Build pairs across a list of { a, b } candidates.
 * Refusals are RETURNED, not dropped — a silent filter is how you end up believing your dataset is
 * bigger and cleaner than it is.
 */
export function buildAll(candidates, opts = {}) {
  const pairs = [], refused = [];
  candidates.forEach((c, k) => {
    const r = buildPair(c.a, c.b, opts);
    if (r.ok) pairs.push({ ...r.pair, index: k });
    else refused.push({ index: k, refusal: r.refusal, axis: r.axis || null, detail: r.detail });
  });
  const byReason = {};
  for (const key of Object.keys(REFUSALS)) byReason[key] = refused.filter(r => r.refusal === key).length;
  return {
    spec: SPEC_VERSION, pairs, refused, byReason,
    accepted: pairs.length, rejected: refused.length, candidates: candidates.length,
    acceptRate: candidates.length === 0 ? 0 : pairs.length / candidates.length,
  };
}

export default { VERSION, SPEC_VERSION, MET, NOT_MET, NA, AXES, DEFAULT_PROTECTED, REFUSALS, buildPair, buildAll };
