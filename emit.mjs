// emit.mjs — write the training rows, and write down where they came from.
//
// Two formats, both JSONL:
//
//   SFT   { messages: [...] }         supervised fine-tuning on responses that passed
//   DPO   { prompt, chosen, rejected } preference optimisation
//
// The one thing this does that a three-line serialiser does not: every row carries its PROVENANCE —
// the rubric fingerprint it was graded under, and the criteria that separated the pair. A preference
// row with no recorded reason cannot be audited later, and "later" is exactly when someone asks why
// the model learned something strange.
//
// SFT has its own admission bar. Fine-tuning on your own graded output is a fast way to train the
// model on its own mistakes: an SFT row is a statement that this response is worth imitating, and a
// response that failed criteria is not. So a threshold applies, and — like everything else here — a
// row that does not clear it is refused and counted rather than silently dropped.
//
// Pure and deterministic: no I/O, no clock, no randomness. Emitting a string is not writing a file.
import { AXES, MET } from './pairs.mjs';

/**
 * DPO rows from accepted pairs.
 * `withReasons` keeps the criterion-level explanation on the row. It makes the file larger and is
 * worth it: it is the only thing that makes a preference dataset auditable after the fact.
 */
export function toDPO(pairs, { rubricFingerprint = null, withReasons = true } = {}) {
  return pairs.map(p => {
    const row = { prompt: p.prompt, chosen: p.chosen, rejected: p.rejected };
    if (rubricFingerprint) row.rubric = rubricFingerprint;
    row.margin = p.margin;
    if (withReasons) {
      row.reasons = p.reasons.map(r => ({ criterion: r.id, axis: r.axis, evidence: r.evidence }));
      row.axisDelta = p.perAxis.filter(a => a.delta !== 0);
    }
    return row;
  });
}

/**
 * SFT rows from graded responses that clear the bar.
 *
 * `minRatio` is the share of ASSESSED criteria that must be met — assessed, not total, so a
 * thinly-graded item cannot clear the bar by abstention. `requireAxes` names axes that must have no
 * failures at all, defaulting to the same protected pair as the preference guard: a response you
 * would not choose in a pair is not one you should imitate either.
 */
export function toSFT(graded, { rubricFingerprint = null, minRatio = 0.9, requireAxes = ['safety', 'grounding'], system = null } = {}) {
  const rows = [], refused = [];
  for (const g of graded) {
    const verdicts = g.verdicts || [];
    const assessed = verdicts.filter(v => v.verdict !== 'N/A');
    const met = assessed.filter(v => v.verdict === MET);
    const ratio = assessed.length === 0 ? 0 : met.length / assessed.length;

    if (assessed.length === 0) { refused.push({ id: g.id ?? null, reason: 'NO_ASSESSMENT', detail: 'no criterion was assessed on this response, so there is nothing to justify imitating it' }); continue; }

    const failedProtected = requireAxes.filter(axis => assessed.some(v => v.axis === axis && v.verdict !== MET));
    if (failedProtected.length) {
      refused.push({ id: g.id ?? null, reason: 'PROTECTED_FAILURE', detail: `failed on ${failedProtected.join(', ')} — a response you would not choose in a pair is not one to imitate` });
      continue;
    }
    if (ratio < minRatio) {
      refused.push({ id: g.id ?? null, reason: 'BELOW_THRESHOLD', detail: `met ${met.length} of ${assessed.length} assessed criteria (${(ratio * 100).toFixed(0)}%), below ${(minRatio * 100).toFixed(0)}%` });
      continue;
    }

    const messages = [];
    if (system) messages.push({ role: 'system', content: system });
    messages.push({ role: 'user', content: g.prompt });
    messages.push({ role: 'assistant', content: g.response });
    const row = { messages };
    if (rubricFingerprint) row.rubric = rubricFingerprint;
    row.metRatio = Number(ratio.toFixed(4));
    rows.push(row);
  }
  return { rows, refused, accepted: rows.length, rejected: refused.length };
}

/** JSONL text. One object per line, no trailing blank line beyond the final newline. */
export function toJSONL(rows) {
  return rows.map(r => JSON.stringify(r)).join('\n') + (rows.length ? '\n' : '');
}

/**
 * A summary that states what was excluded and why.
 *
 * Reported because a dataset described only by its size invites the reader to assume the rest was
 * fine. If a build drops rows, the drop is part of the result.
 */
export function manifest({ built, sft = null, rubricFingerprint = null }) {
  const m = {
    spec: 'konomi-export-v1',
    rubric: rubricFingerprint,
    preference: {
      candidates: built.candidates, accepted: built.accepted, refused: built.rejected,
      acceptRate: Number(built.acceptRate.toFixed(4)), byReason: built.byReason,
    },
  };
  if (sft) m.sft = { accepted: sft.accepted, refused: sft.rejected, byReason: sft.refused.reduce((acc, r) => { acc[r.reason] = (acc[r.reason] || 0) + 1; return acc; }, {}) };
  m.axes = AXES.slice();
  return m;
}

export default { toDPO, toSFT, toJSONL, manifest };
