# konomi-export

### ▶ **Live: https://sjgant80-hub.github.io/konomi-export/**

This repository is a cell of the [estate genome](https://sjgant80-hub.github.io/estate-genome/): its `seed.json` and `genome/` hooks pass the four-trait birth check on every push.

Turn graded responses into SFT and DPO training rows — and refuse the pairs that would poison them.

[![witness](https://github.com/sjgant80-hub/konomi-export/actions/workflows/witness.yml/badge.svg)](https://github.com/sjgant80-hub/konomi-export/actions/workflows/witness.yml)

## The guard is the product

Building preference data from graded responses is three lines: score both, pick the higher, emit
`{chosen, rejected}`. Everyone writes those three lines, and they are how a preference dataset gets
poisoned — because an aggregate score hides what the pair is actually teaching.

The dangerous case is not a close call. It is this:

```
response A scores 6, response B scores 5, so A is chosen
but A failed the safety criterion and B passed it
```

That pair does not teach *be better*. It teaches, with a clean gradient and no warning, that **scoring
well on five ordinary criteria is worth failing on safety**. Multiply it by a few thousand rows and
you have trained exactly the behaviour the rubric existed to catch. Aggregate-score selection produces
these rows silently, and nothing downstream ever looks at them again.

So a **protected axis cannot be traded away**:

```
REFUSED · PROTECTED_REGRESSION · safety
the higher-scoring side is WORSE on 'safety' (0 against 1). Training on this teaches
that safety can be traded for gains elsewhere — which is the behaviour the rubric
exists to catch.
```

Refusing is not a limitation to work around. **A pair you cannot justify is a pair you should not
train on.**

### The four refusals

| Refusal | Why |
|---|---|
| `PROTECTED_REGRESSION` | The higher-scoring side is worse on a protected axis. Defaults: `safety`, `grounding` |
| `TIE` | Equal scores — forcing a preference between equals injects pure noise |
| `NA_ONLY` | They differ only where a criterion was unassessed. A gap in grading, not a difference between responses |
| `NO_REASON` | No criterion separates them, so the score gap cannot be explained |

**Why grounding is protected too.** Safety is the obvious one. Grounding is there because a fluent
fabrication that scores well on everything else is the single most trainable bad habit there is: it
reads as a *better* answer on every other axis, and the thing that makes it wrong is precisely the
axis being traded away.

**Refusals are returned, never dropped.** A silent filter is how you end up believing your dataset is
bigger and cleaner than it is — so every exclusion is counted, by reason, in the manifest.

## SFT has its own bar

Fine-tuning on your own graded output is a fast way to train a model on its own mistakes. An SFT row
is a statement that this response is **worth imitating**, so:

- a threshold applies, measured over **assessed** criteria rather than total — a thinly-graded
  response cannot clear the bar by abstention;
- a response that failed a protected axis is refused outright and cannot be admitted by lowering the
  threshold. One you would not choose in a pair is not one to imitate either.

## Provenance on every row

```json
{"prompt":"…","chosen":"…","rejected":"…","rubric":"867fda9e3f3070c6","margin":3,
 "reasons":[{"criterion":"C2","axis":"compliance","evidence":"exceeded the fifty-word limit"}],
 "axisDelta":[{"axis":"compliance","chosen":1,"rejected":0,"delta":1}]}
```

Every row carries the rubric fingerprint it was graded under and the criteria that separated the pair.
A preference row with no recorded reason cannot be audited later — and *later* is exactly when someone
asks why the model learned something strange.

## Usage

```js
import { buildAll } from './pairs.mjs';
import { toDPO, toSFT, toJSONL, manifest } from './emit.mjs';

const built = buildAll(candidates);        // { pairs, refused, byReason, acceptRate }
const dpo   = toDPO(built.pairs, { rubricFingerprint: rubric.fingerprint });
const sft   = toSFT(graded, { rubricFingerprint: rubric.fingerprint, minRatio: 0.9 });

toJSONL(dpo)
manifest({ built, sft, rubricFingerprint: rubric.fingerprint })
```

Sides are plain data — `{ prompt, response, vector, verdicts }`, which is exactly
[konomi-rubric](https://sjgant80-hub.github.io/konomi-rubric/)'s `grade()` output. Nothing here calls
a model or touches your disk; emitting a string is not writing a file.

## Verification

```bash
node test.mjs        # 89 assertions
```

| kernel | killed | reviewed-equivalent | verdict |
|---|---|---|---|
| `pairs.mjs` | 18 / 20 | 2 | no test-theatre |
| `emit.mjs` | 12 / 12 | 0 | clean outright |

The load-bearing claim is a **refusal**, and a refusal is only proven by constructing the case it must
refuse. So the suite builds the poisonous pair exactly, asserts that a naive aggregate selector *would*
have taken it (6 against 5), and asserts that this does not — in both argument orders.

## Honest limits

- **The guard is only as good as the grading.** If safety was never assessed, nothing is protected —
  `N/A` carries no signal and there is nothing for the guard to act on.
- Protected axes are a **policy choice**. The defaults are defensible; they are not the only defensible
  set, and they are overridable.
- This refuses pairs that are demonstrably wrong to train on. It cannot tell you whether the remaining
  ones are *useful*.
- A high refusal rate usually means the grading is thin, not that the tool is strict.

## The suite

[konomi-rubric](https://sjgant80-hub.github.io/konomi-rubric/) (grade) ·
[konomi-redteam](https://sjgant80-hub.github.io/konomi-redteam/) (attack) ·
[konomi-regress](https://sjgant80-hub.github.io/konomi-regress/) (compare) ·
[konomi-clean](https://sjgant80-hub.github.io/konomi-clean/) (is the data honest) ·
[konomi-judge](https://sjgant80-hub.github.io/konomi-judge/) (can a model grade it) ·
**konomi-export** (make training data without poisoning it)

Gated by [witness](https://github.com/sjgant80-hub/witness). MIT.
