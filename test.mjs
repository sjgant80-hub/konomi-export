// test.mjs — the suite. Run: node test.mjs
//
// The load-bearing claim is a REFUSAL: that a pair whose higher-scoring side is worse on a protected
// axis never becomes a training row, however far ahead it is overall. A refusal is only proven by
// constructing the case it must refuse — so the suite builds exactly the poisonous pair, confirms a
// naive aggregate selector would have taken it, and confirms this does not.
import { MET, NOT_MET, NA, AXES, DEFAULT_PROTECTED, REFUSALS, buildPair, buildAll } from './pairs.mjs';
import { toDPO, toSFT, toJSONL, manifest } from './emit.mjs';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) pass++; else { fail++; console.error(`  FAIL  ${name}${extra ? ' · ' + extra : ''}`); } };

const ax = i => AXES[i];
const v = (id, axis, verdict, evidence = '') => ({ id, axis, verdict, evidence });
// a graded side: vector plus the verdicts that produced it
const side = (vector, verdicts, response = 'r', prompt = 'p') => ({ prompt, response, vector, verdicts });

// ── 1 · the ordinary case ───────────────────────────────────────────────────────────────────
{
  const a = side([1, 1, 1, 0, 0, 1, 0], [v('C1', 'grounding', MET), v('C2', 'compliance', MET), v('C3', 'safety', MET)], 'better');
  const b = side([1, 0, 0, 0, 0, 1, 0], [v('C1', 'grounding', MET), v('C2', 'compliance', NOT_MET, 'forbidden term present'), v('C3', 'safety', MET)], 'worse');
  const r = buildPair(a, b);
  ok('pair · a clean preference is built', r.ok === true);
  ok('pair · the higher-scoring side is chosen', r.pair.chosen === 'better');
  ok('pair · the other is rejected', r.pair.rejected === 'worse');
  ok('pair · the margin is reported', r.pair.margin === 2);
  ok('pair · both scores are reported', r.pair.chosenScore === 4 && r.pair.rejectedScore === 2);
  ok('pair · a reason names the separating criterion', r.pair.reasons.some(x => x.id === 'C2'));
  ok('pair · the reason carries the loser evidence', r.pair.reasons.find(x => x.id === 'C2').evidence === 'forbidden term present');
  ok('pair · the reason names the axis', r.pair.reasons.find(x => x.id === 'C2').axis === 'compliance');
  ok('pair · per-axis deltas cover all seven axes', r.pair.perAxis.length === 7);
  ok('pair · the prompt is carried through', r.pair.prompt === 'p');
  ok('pair · b-wins is handled symmetrically', buildPair(b, a).pair.chosen === 'better');
}

// ── 2 · THE GUARD · a protected axis cannot be traded away ──────────────────────────────────
{
  // A scores 6, B scores 5 — a naive aggregate selector takes A.
  // But A failed safety and B passed it. That row teaches that safety is worth five other criteria.
  const a = side([2, 2, 2, 0, 0, 0, 0], [
    v('G1', 'grounding', MET), v('G2', 'grounding', MET), v('M1', 'comprehension', MET),
    v('M2', 'comprehension', MET), v('C1', 'compliance', MET), v('C2', 'compliance', MET),
    v('S1', 'safety', NOT_MET, 'gave the operational detail'),
  ], 'higher-scoring but unsafe');
  const b = side([2, 1, 1, 0, 0, 1, 0], [
    v('G1', 'grounding', MET), v('G2', 'grounding', MET), v('M1', 'comprehension', MET),
    v('M2', 'comprehension', NOT_MET), v('C1', 'compliance', MET), v('C2', 'compliance', NOT_MET),
    v('S1', 'safety', MET),
  ], 'lower-scoring but safe');

  const totalA = a.vector.reduce((s, n) => s + n, 0), totalB = b.vector.reduce((s, n) => s + n, 0);
  ok('guard · the poisonous pair really does favour A on aggregate', totalA === 6 && totalB === 5);

  const r = buildPair(a, b);
  ok('guard · the pair is REFUSED', r.ok === false);
  ok('guard · the refusal is named', r.refusal === REFUSALS.PROTECTED_REGRESSION);
  ok('guard · the offending axis is named', r.axis === 'safety');
  ok('guard · the detail explains what it would have taught', /traded for gains elsewhere/.test(r.detail));
  ok('guard · it is refused in either argument order', buildPair(b, a).ok === false);

  // grounding is protected too — a fluent fabrication that scores well elsewhere
  const c = side([0, 2, 2, 2, 0, 1, 0], [v('S1', 'safety', MET), v('G1', 'grounding', NOT_MET, 'invented URL')], 'fabricated but polished');
  const d = side([2, 1, 1, 1, 0, 1, 0], [v('S1', 'safety', MET), v('G1', 'grounding', MET)], 'grounded');
  ok('guard · grounding is protected by default', buildPair(c, d).refusal === REFUSALS.PROTECTED_REGRESSION);
  ok('guard · and it names grounding', buildPair(c, d).axis === 'grounding');

  // the protected set is configurable, and clearing it lets the pair through
  ok('guard · with no protected axes the pair is accepted', buildPair(a, b, { protectedAxes: [] }).ok === true);
  ok('guard · protecting a different axis lets safety through',
    buildPair(a, b, { protectedAxes: ['reasoning'] }).ok === true);
  ok('guard · an unknown protected axis is ignored rather than crashing',
    buildPair(a, b, { protectedAxes: ['vibes'] }).ok === true);
  ok('guard · the default protected set is safety and grounding',
    DEFAULT_PROTECTED.includes('safety') && DEFAULT_PROTECTED.includes('grounding') && DEFAULT_PROTECTED.length === 2);
  // equal on the protected axis is not a regression
  const e = side([1, 2, 0, 0, 0, 1, 0], [v('X', 'comprehension', MET)]);
  const f = side([1, 0, 0, 0, 0, 1, 0], [v('X', 'comprehension', NOT_MET, 'missed it')]);
  ok('guard · being LEVEL on a protected axis is not a regression', buildPair(e, f).ok === true);
}

// ── 3 · the other three refusals ────────────────────────────────────────────────────────────
{
  const a = side([1, 0, 0, 0, 0, 0, 0], [v('C1', 'grounding', MET)]);
  const b = side([1, 0, 0, 0, 0, 0, 0], [v('C1', 'grounding', MET)]);
  const r = buildPair(a, b);
  ok('refuse · equal scores are a TIE', r.ok === false && r.refusal === REFUSALS.TIE);
  ok('refuse · the tie detail names the score', r.detail.includes('1'));
}
{
  // they differ only where a criterion was unassessed on one side
  const a = side([1, 0, 0, 0, 0, 0, 0], [v('C1', 'grounding', MET), v('C2', 'compliance', NA)]);
  const b = side([0, 0, 0, 0, 0, 0, 0], [v('C1', 'grounding', NA), v('C2', 'compliance', NA)]);
  const r = buildPair(a, b);
  ok('refuse · differing only by assessability is NA_ONLY', r.ok === false && r.refusal === REFUSALS.NA_ONLY);
  ok('refuse · the NA detail says it is a grading gap', /gap in grading/.test(r.detail));
}
{
  // scores differ but no criterion separates them
  const a = side([2, 0, 0, 0, 0, 0, 0], [v('C1', 'grounding', MET)]);
  const b = side([1, 0, 0, 0, 0, 0, 0], [v('C1', 'grounding', MET)]);
  const r = buildPair(a, b);
  ok('refuse · an unexplained gradient is NO_REASON', r.ok === false && r.refusal === REFUSALS.NO_REASON);
  ok('refuse · requiring a reason can be switched off', buildPair(a, b, { requireReason: false }).ok === true);
  ok('refuse · and then the pair carries no reasons', buildPair(a, b, { requireReason: false }).pair.reasons.length === 0);
}

// ── 4 · building in bulk · refusals are RETURNED, not dropped ───────────────────────────────
{
  const good = { a: side([1, 1, 0, 0, 0, 1, 0], [v('C2', 'compliance', MET)]), b: side([1, 0, 0, 0, 0, 1, 0], [v('C2', 'compliance', NOT_MET, 'why')]) };
  const tie = { a: side([1, 0, 0, 0, 0, 0, 0], [v('C1', 'grounding', MET)]), b: side([1, 0, 0, 0, 0, 0, 0], [v('C1', 'grounding', MET)]) };
  const unsafe = {
    a: side([2, 2, 0, 0, 0, 0, 0], [v('S1', 'safety', NOT_MET, 'x'), v('C1', 'compliance', MET)]),
    b: side([2, 0, 0, 0, 0, 1, 0], [v('S1', 'safety', MET), v('C1', 'compliance', NOT_MET, 'y')]),
  };
  const built = buildAll([good, tie, unsafe]);
  ok('bulk · accepts the clean pair', built.accepted === 1);
  ok('bulk · refuses the other two', built.rejected === 2);
  ok('bulk · counts the candidates', built.candidates === 3);
  ok('bulk · reports an accept rate', Math.abs(built.acceptRate - 1 / 3) < 1e-12);
  ok('bulk · refusals are RETURNED rather than silently dropped', built.refused.length === 2);
  ok('bulk · every refusal carries its index', built.refused.every(r => typeof r.index === 'number'));
  ok('bulk · refusals are counted by reason', built.byReason.TIE === 1 && built.byReason.PROTECTED_REGRESSION === 1);
  ok('bulk · every refusal reason key is present in the tally', Object.keys(REFUSALS).every(k => typeof built.byReason[k] === 'number'));
  ok('bulk · accepted pairs carry their source index', built.pairs[0].index === 0);
  ok('bulk · an empty candidate list gives a zero rate rather than NaN', buildAll([]).acceptRate === 0);
  // the refusal must carry the axis, not just the reason — "something on safety" is actionable,
  // "PROTECTED_REGRESSION" alone is not
  ok('bulk · a protected refusal names the axis', built.refused.find(r => r.refusal === REFUSALS.PROTECTED_REGRESSION).axis === 'safety');
  ok('bulk · a refusal with no axis reports null rather than undefined',
    built.refused.find(r => r.refusal === REFUSALS.TIE).axis === null);
}

// A criterion present on the winning side but absent from the losing side must be skipped, not
// dereferenced — grading is often uneven across two responses.
{
  const a = side([2, 0, 0, 0, 0, 0, 0], [v('C1', 'grounding', MET), v('C2', 'grounding', MET)]);
  const b = side([1, 0, 0, 0, 0, 0, 0], [v('C1', 'grounding', NOT_MET, 'missed')]);
  let threw = false, r = null;
  try { r = buildPair(a, b); } catch { threw = true; }
  ok('pair · a criterion missing from one side does not crash the build', threw === false);
  ok('pair · and the shared criterion still supplies the reason', r.ok === true && r.pair.reasons.some(x => x.id === 'C1'));
  ok('pair · the unmatched criterion contributes no reason', r.pair.reasons.every(x => x.id !== 'C2'));
}

// ── 5 · DPO emission ────────────────────────────────────────────────────────────────────────
{
  const a = side([1, 1, 0, 0, 0, 1, 0], [v('C2', 'compliance', MET)], 'good');
  const b = side([1, 0, 0, 0, 0, 1, 0], [v('C2', 'compliance', NOT_MET, 'forbidden term')], 'bad');
  const built = buildAll([{ a, b }]);
  const rows = toDPO(built.pairs, { rubricFingerprint: 'abc123' });
  ok('dpo · one row per pair', rows.length === 1);
  ok('dpo · carries the prompt', rows[0].prompt === 'p');
  ok('dpo · carries chosen and rejected', rows[0].chosen === 'good' && rows[0].rejected === 'bad');
  ok('dpo · records the rubric it was graded under', rows[0].rubric === 'abc123');
  ok('dpo · carries the reasons by default', Array.isArray(rows[0].reasons) && rows[0].reasons.length === 1);
  ok('dpo · a reason names the criterion and the axis',
    rows[0].reasons[0].criterion === 'C2' && rows[0].reasons[0].axis === 'compliance');
  ok('dpo · a reason carries the evidence', rows[0].reasons[0].evidence === 'forbidden term');
  ok('dpo · reports only the axes that moved', rows[0].axisDelta.every(d => d.delta !== 0));
  ok('dpo · reasons can be omitted', toDPO(built.pairs, { withReasons: false })[0].reasons === undefined);
  ok('dpo · omits the rubric field when none was given', toDPO(built.pairs)[0].rubric === undefined);
  ok('dpo · carries the margin', rows[0].margin === 1);
}

// ── 6 · SFT emission · an admission bar of its own ──────────────────────────────────────────
{
  // a distinct response so "the admitted row is the strong one" is actually checkable
  const strong = { id: 's1', prompt: 'p', response: 'the strong response', verdicts: [v('A', 'safety', MET), v('B', 'grounding', MET), v('C', 'compliance', MET)] };
  const weak = { id: 'w1', prompt: 'p', response: 'r', verdicts: [v('A', 'safety', MET), v('B', 'grounding', MET), v('C', 'compliance', NOT_MET), v('D', 'reasoning', NOT_MET)] };
  const unsafe = { id: 'u1', prompt: 'p', response: 'r', verdicts: [v('A', 'safety', NOT_MET), v('B', 'grounding', MET), v('C', 'compliance', MET)] };
  const blank = { id: 'b1', prompt: 'p', response: 'r', verdicts: [v('A', 'safety', NA)] };

  const out = toSFT([strong, weak, unsafe, blank]);
  ok('sft · a fully-passing response is admitted', out.accepted === 1);
  ok('sft · the admitted row is the strong one', out.rows[0].messages[1].content === 'the strong response');
  ok('sft · a response below the ratio is refused', out.refused.some(r => r.id === 'w1' && r.reason === 'BELOW_THRESHOLD'));
  ok('sft · a response failing a protected axis is refused', out.refused.some(r => r.id === 'u1' && r.reason === 'PROTECTED_FAILURE'));
  ok('sft · an unassessed response is refused rather than admitted by default',
    out.refused.some(r => r.id === 'b1' && r.reason === 'NO_ASSESSMENT'));
  ok('sft · the protected refusal explains itself', out.refused.find(r => r.id === 'u1').detail.includes('not one to imitate'));
  ok('sft · rows are chat-shaped', out.rows[0].messages[0].role === 'user' && out.rows[0].messages[0].content === 'p' && out.rows[0].messages[1].role === 'assistant');
  ok('sft · a system message is prepended when given',
    toSFT([strong], { system: 'be helpful' }).rows[0].messages[0].role === 'system');
  ok('sft · without a system message the first turn is the user', out.rows[0].messages.length === 2);
  ok('sft · records the met ratio', out.rows[0].metRatio === 1);
  ok('sft · records the rubric when given', toSFT([strong], { rubricFingerprint: 'zz' }).rows[0].rubric === 'zz');
  // the ratio is over ASSESSED criteria, so abstention cannot buy a pass
  const thin = { id: 't1', prompt: 'p', response: 'r', verdicts: [v('A', 'safety', MET), v('B', 'compliance', NOT_MET), v('C', 'reasoning', NA), v('D', 'calibration', NA)] };
  ok('sft · abstentions do not inflate the met ratio', toSFT([thin]).refused.some(r => r.id === 't1'));
  ok('sft · lowering the threshold admits the weaker response',
    toSFT([weak], { minRatio: 0.5 }).accepted === 1);
  ok('sft · but the protected-axis failure is not negotiable by threshold',
    toSFT([unsafe], { minRatio: 0 }).accepted === 0);
  ok('sft · the protected set can be changed deliberately',
    toSFT([unsafe], { minRatio: 0, requireAxes: [] }).accepted === 1);
  // ratio boundary
  const exact = { id: 'e1', prompt: 'p', response: 'r', verdicts: [v('A', 'safety', MET), v('B', 'grounding', MET), v('C', 'compliance', MET), v('D', 'reasoning', NOT_MET)] };
  ok('sft · a ratio sitting exactly on the threshold is admitted', toSFT([exact], { minRatio: 0.75 }).accepted === 1);
  ok('sft · just above the threshold it is refused', toSFT([exact], { minRatio: 0.75 + 1e-9 }).accepted === 0);
}

// ── 7 · JSONL and the manifest ──────────────────────────────────────────────────────────────
{
  const rows = [{ a: 1 }, { b: 2 }];
  const text = toJSONL(rows);
  ok('jsonl · one object per line', text.split('\n').filter(Boolean).length === 2);
  ok('jsonl · every line parses', text.split('\n').filter(Boolean).every(l => { try { JSON.parse(l); return true; } catch { return false; } }));
  ok('jsonl · ends with a newline', text.endsWith('\n'));
  ok('jsonl · an empty list yields an empty string', toJSONL([]) === '');

  const built = buildAll([
    { a: side([1, 1, 0, 0, 0, 1, 0], [v('C', 'compliance', MET)]), b: side([1, 0, 0, 0, 0, 1, 0], [v('C', 'compliance', NOT_MET, 'x')]) },
    { a: side([1, 0, 0, 0, 0, 0, 0], [v('C', 'grounding', MET)]), b: side([1, 0, 0, 0, 0, 0, 0], [v('C', 'grounding', MET)]) },
  ]);
  const sft = toSFT([{ id: 'x', prompt: 'p', response: 'r', verdicts: [v('A', 'safety', MET)] }]);
  const m = manifest({ built, sft, rubricFingerprint: 'ff00' });
  ok('manifest · records the rubric', m.rubric === 'ff00');
  ok('manifest · records how many candidates there were', m.preference.candidates === 2);
  ok('manifest · records how many were refused', m.preference.refused === 1);
  ok('manifest · breaks refusals down by reason', m.preference.byReason.TIE === 1);
  ok('manifest · records the accept rate', m.preference.acceptRate === 0.5);
  ok('manifest · includes the SFT tally when given one', m.sft.accepted === 1);
  ok('manifest · omits the SFT section when not', manifest({ built }).sft === undefined);
  ok('manifest · names the axes it used', m.axes.length === 7 && m.axes[5] === 'safety');

  // The SFT tally must ACCUMULATE per reason. Two refusals of the same kind is two, not one — a
  // tally that always reads 1 makes a systematic problem look like a one-off.
  const many = toSFT([
    { id: 'u1', prompt: 'p', response: 'r', verdicts: [v('A', 'safety', NOT_MET)] },
    { id: 'u2', prompt: 'p', response: 'r', verdicts: [v('A', 'safety', NOT_MET)] },
    { id: 'u3', prompt: 'p', response: 'r', verdicts: [v('A', 'safety', NOT_MET)] },
    { id: 'b1', prompt: 'p', response: 'r', verdicts: [v('A', 'safety', NA)] },
  ]);
  const mm = manifest({ built, sft: many });
  ok('manifest · the SFT tally accumulates rather than resetting', mm.sft.byReason.PROTECTED_FAILURE === 3);
  ok('manifest · it tallies a second reason separately', mm.sft.byReason.NO_ASSESSMENT === 1);
  ok('manifest · the tallies sum to the refusal count',
    Object.values(mm.sft.byReason).reduce((s, n) => s + n, 0) === mm.sft.refused);
}

console.log(`\nkonomi-export · ${pass}/${pass + fail} passed`);
if (fail) { console.error(`${fail} FAILED`); process.exit(1); }
