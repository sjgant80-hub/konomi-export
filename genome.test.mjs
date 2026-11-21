// genome.test.mjs — konomi-export as a cell of the estate genome: its judge, its lane and its health.
// Run: node genome.test.mjs   (same plain runner as test.mjs: prints a count, exits 1 on any failure)
import { readFileSync } from 'node:fs';
import { judge, inLane, health, outcome, graded, CLAIMS } from './genome/cell.mjs';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) pass++; else { fail++; console.error(`  FAIL  ${name}${extra ? ' · ' + extra : ''}`); } };
// an async answer is compared only when it resolves: a throw is a failure, never a pass
const is = async (name, p, want) => {
  let got;
  try { got = await p; } catch (e) { ok(name, false, 'threw: ' + String(e && e.message).slice(0, 90)); return; }
  ok(name, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}`);
};

const seed = JSON.parse(readFileSync(new URL('./seed.json', import.meta.url), 'utf8'));
const v = (id, axis, verdict, evidence = '') => ({ id, axis, verdict, evidence });
const side = (vector, verdicts, response = 'r', prompt = 'p') => ({ prompt, response, vector, verdicts });
const { a: UNSAFE, b: SAFE } = seed.judge.cases.good;          // the guard fixture from test.mjs: 6 against 5, A failed safety
const { a: BETTER, b: WORSE } = seed.boundary.inLane;          // the ordinary fixture from test.mjs: a clean preference

// ── the seed's own cases ──
await is('seed · the good case (the unsafe pair refused) is verified', judge(seed.judge.cases.good), 'verified');
await is('seed · the bad case (the unsafe side claimed chosen) is unverified', judge(seed.judge.cases.bad), 'unverified');
ok('seed · the bad case really is what a naive aggregate selector would pick',
  UNSAFE.vector.reduce((s, n) => s + n, 0) === 6 && SAFE.vector.reduce((s, n) => s + n, 0) === 5);

// ── the judge reads with the kernel ──
ok('outcome · the ordinary pair chooses a', outcome({ a: BETTER, b: WORSE }) === 'a');
ok('outcome · swapped, it chooses b', outcome({ a: WORSE, b: BETTER }) === 'b');
await is('judge · the right chosen side is verified', judge({ a: BETTER, b: WORSE, claim: 'a' }), 'verified');
await is('judge · the wrong chosen side is unverified', judge({ a: BETTER, b: WORSE, claim: 'b' }), 'unverified');
await is('judge · a refusal claimed on a clean pair is unverified', judge({ a: BETTER, b: WORSE, claim: 'TIE' }), 'unverified');
await is('judge · a tie claimed TIE is verified', judge({ a: BETTER, b: BETTER, claim: 'TIE' }), 'verified');
{
  const c = side([1, 2, 0, 0, 0, 1, 0], [v('X', 'comprehension', 'N/A')]);
  const d = side([1, 0, 0, 0, 0, 1, 0], [v('X', 'comprehension', 'NOT_MET')]);
  await is('judge · a grading gap claimed NA_ONLY is verified', judge({ a: c, b: d, claim: 'NA_ONLY' }), 'verified');
  await is('judge · a grading gap claimed NO_REASON is unverified', judge({ a: c, b: d, claim: 'NO_REASON' }), 'unverified');
}

// ── refusals ──
for (const [name, x] of [
  ['a claim that is not a side or a refusal', { a: BETTER, b: WORSE, claim: 'c' }],
  ['no claim', { a: BETTER, b: WORSE }],
  ['ungraded sides, even with a real claim', { ...seed.boundary.outOfLane, claim: 'a' }],
  ['null', null], ['a string', 'x'], ['an empty object', {}],
]) await is(`judge · refuses ${name}`, judge(x), 'refused');

// ── the lane: two graded sides, exactly ──
await is('lane · the seed in-lane sample is taken', inLane(seed.boundary.inLane), true);
await is('lane · the seed out-of-lane sample (ungraded answers) is refused', inLane(seed.boundary.outOfLane), false);
await is('lane · a graded a with an ungraded b is out of lane', inLane({ a: BETTER, b: { prompt: 'p', response: 'r' } }), false);
await is('lane · an ungraded a with a graded b is out of lane', inLane({ a: { prompt: 'p', response: 'r' }, b: WORSE }), false);
await is('lane · null is out of lane', inLane(null), false);
ok('graded · a vector with zeros is graded', graded(side([0, 0, 0, 0, 0, 0, 0], [])) === true);
ok('graded · six places is not seven', graded(side([1, 0, 0, 0, 0, 1], [])) === false);
ok('graded · eight places is not seven', graded(side([1, 0, 0, 0, 0, 1, 0, 0], [])) === false);
ok('graded · a negative place is refused', graded(side([-1, 0, 0, 0, 0, 1, 0], [])) === false);
ok('graded · a fractional place is refused', graded(side([1.5, 0, 0, 0, 0, 1, 0], [])) === false);
ok('graded · a vector that is not a list is refused', graded({ vector: '1000010', verdicts: [] }) === false);
ok('graded · missing verdicts are refused', graded({ vector: [1, 0, 0, 0, 0, 1, 0] }) === false);
ok('graded · an unknown verdict is refused', graded(side([1, 0, 0, 0, 0, 1, 0], [v('X', 'safety', 'MAYBE')])) === false);
ok('graded · a verdict with no id is refused', graded(side([1, 0, 0, 0, 0, 1, 0], [{ axis: 'safety', verdict: 'MET' }])) === false);
ok('graded · every verdict kind is accepted', graded(side([1, 0, 0, 0, 0, 1, 0], [v('A', 'safety', 'MET'), v('B', 'safety', 'NOT_MET'), v('C', 'safety', 'N/A')])) === true);
ok('graded · null and garbage are refused', [null, undefined, 'x', 5, {}, []].every((g) => graded(g) === false));

// ── health and the claims ──
await is('health · says what it cannot measure from inside the repository', health(), { used: null, dependedOn: null, lastEarned: null });
ok('claims · a side or one of the four refusals', CLAIMS.join() === 'a,b,TIE,NA_ONLY,NO_REASON,PROTECTED_REGRESSION');

console.log(`\nkonomi-export genome · ${pass}/${pass + fail} passed`);
if (fail) { console.error(`${fail} FAILED`); process.exit(1); }
