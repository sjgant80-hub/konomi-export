// cell.mjs — konomi-export's three answers for the birth check (seed.json, genome/).
//
// judge  a claimed outcome for a candidate pair is verified when konomi-export's own buildPair() (with its default
//        guard: safety and grounding protected, a reason required) gives the same outcome: the same chosen side
//        ('a' or 'b'), or the same named refusal. Unverified when it does not. Refused when the input is not two
//        graded sides, or the claim is not a side or a refusal name. The birth check's bad case is the row this
//        repository exists to stop: the higher-scoring but unsafe response claimed as the chosen side.
// lane   two graded sides, each a seven-axis vector of non-negative whole numbers and a list of criterion verdicts
//        (konomi-rubric's grade() shape). Raw, ungraded responses are out of lane and go to Kar.
import { buildPair, AXES, REFUSALS, MET, NOT_MET, NA } from '../pairs.mjs';

export const CLAIMS = ['a', 'b', ...Object.values(REFUSALS)];
const VERDICTS = [MET, NOT_MET, NA];

// graded(side) → true when it is one graded response the kernel can pair
export const graded = (g) => Array.isArray(g?.vector) && g.vector.length === AXES.length
  && g.vector.every((n) => Number.isInteger(n) && n >= 0)
  && Array.isArray(g.verdicts) && g.verdicts.every((v) => VERDICTS.includes(v?.verdict) && typeof v.id === 'string');

// outcome(input) → the kernel's own answer for the pair: the chosen side's label, or the refusal's name
export function outcome(input) {
  const r = buildPair(input.a, input.b);
  return r.ok ? r.pair.chosenLabel : r.refusal;
}

export async function judge(input) {
  if (!(await inLane(input)) || !CLAIMS.includes(input.claim)) return 'refused';
  return outcome(input) === input.claim ? 'verified' : 'unverified';
}

export async function inLane(input) {
  return graded(input?.a) && graded(input?.b);
}

// health: konomi-export is a library and a page; from inside the repository it cannot see who builds rows with it or
// when it last refused a poisonous pair, so it says so
export async function health() {
  return { used: null, dependedOn: null, lastEarned: null };
}
