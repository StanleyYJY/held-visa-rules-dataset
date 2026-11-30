# Held-visa entry rules dataset

A small, sourced dataset of **held-visa entry rules** for holders of an **ordinary Chinese passport**: rules of the form "holders of a valid US visa may enter without a visa". It comes with a validator and the computation of an "unlock" ranking (which additional visa or residence permit opens the most destinations).

**Snapshot as of 2026-11-23. Not maintained, and not travel advice. Entry rules change; always check the official source before travelling.**

## Result

The table has 74 rows covering 14 destinations and 18 kinds of held document, each row citing an official page of the destination with its check date. For a traveller with no other documents, a Schengen visa unlocks 40 more destinations (33 of them inside the Schengen area itself, 7 elsewhere) and a US visa 11. Counting only rules published by destinations outside each visa's own area, the US visa leads, 9 to 7. For someone who already holds a Schengen visa, the best next document is a US visa, at +5. Three rows (North Macedonia) end on 2026-12-31; after that the US visa drops to 10, the Canada visa from 9 to 8 and the UK visa from 6 to 5.

The full write-up is the case study [Which Visa Unlocks the Most Destinations](https://jyye.org/work/piaopiao/held-visa-rules), from Piaopiao Travel's "Where can I go now" page. This repository reproduces its numbers.

## Contents

```
data/held-visa-rules.json   the table (74 rows)
data/evidence/*.json        evidence notes: verbatim (abridged) quotes from official pages (8 notes, 31 quotes)
data/destinations.json      minimal destination extract needed by the validator and the unlock computation
src/validate.mjs            validator (13 rules)
src/unlock.mjs              unlock ranking
src/load.mjs                file loading and argument parsing
tests/*.test.mjs            node:test suites
```

Plain Node.js (20 or later), built-in modules only, no dependencies.

## How to run

```sh
npm test                                   # all tests (counts, validator rules, unlock numbers)
npm run validate                           # validate the table as of today; exits 1 on any error
npm run validate -- --today=2027-01-01     # reproduces the 3 expiry errors (North Macedonia)
npm run unlock                             # ranking with nothing selected, as of today
npm run unlock -- --held=schengen-visa     # marginal gain on top of a Schengen visa (US visa +5)
npm run unlock -- --today=2027-01-01       # after the North Macedonia rows expire
npm run unlock -- --held=us-visa,uk-visa --json
```

`npm run unlock` uses the current date by default, so from 2027-01-01 its default output reflects the expired rows; pass `--today=2026-11-23` to see the snapshot. The tests pin their dates and do not depend on the current date.

## Grain and primary key

One row = **one destination × one held document**. The pair `(destinationId, heldDocument)` is the primary key and is unique. If an official sentence names four documents, that is four rows.

## Data dictionary

### `data/held-visa-rules.json`

Top level: `version` (1), `description`, `rows`.

| Field | Type | Meaning |
|---|---|---|
| `destinationId` | string | Destination key; must exist in `data/destinations.json`. |
| `heldDocument` | enum (18) | The visa or residence permit already held: `us-visa`, `us-permanent-residence`, `us-residence`, `schengen-visa`, `schengen-residence`, `eu-member-state-visa`, `france-multiple-entry-visa`, `uk-visa`, `uk-permanent-residence`, `uk-residence`, `canada-visa`, `canada-permanent-residence`, `canada-residence`, `japan-visa`, `korea-visa`, `singapore-visa`, `australia-visa`, `australia-permanent-residence`. Each was added only when an official page needed it. `*-residence` means "legal resident" where the official wording does not say permanent. `eu-member-state-visa` is separate from `schengen-visa` because Switzerland, Norway, Iceland and Liechtenstein are in Schengen but not the EU. `schengen-residence` = temporary or permanent residence in an EU member state or a Schengen country. |
| `outcome` | enum (5) | `visa-free` (71 rows), `covered-by-held-visa` (the held visa is itself the destination's entry visa; 1 row, Monaco × Schengen visa), `eligible-for-eta` (may apply for an electronic travel authorisation; 2 rows, New Zealand), `eligible-for-evisa`, `eligible-for-voa` (defined, 0 rows). |
| `stayDays` | positive integer, optional | Maximum stay in days. Filled on 51 rows; left empty on 23 where the official page gives none. |
| `validUntil` | `YYYY-MM-DD`, optional | Last day of a temporary measure (inclusive). 3 rows, all 2026-12-31. |
| `conditions` | object | Structured conditions, all optional: `multipleEntryRequired` (boolean), `minRemainingValidityMonths` (positive integer), `mustHaveBeenUsed` (boolean: the held visa must already have been used), `acceptedCategories` (string array, e.g. US visa categories), `portsOfEntry` (string array), `notes` (string, Chinese). 59 of 74 rows carry at least one. Conditions are recorded, not evaluated. |
| `statement` | string (Chinese) | The user-facing sentence. It is in Chinese because the product it was built for is Chinese-language. |
| `sources` | array | Each item: `url`, `title`, `sourceClass` (`official-government`, `official-embassy` or `official-multilateral`), `checkedAt` (`YYYY-MM-DD`). 71 rows cite 1 source and 3 rows cite 2. |

### `data/evidence/*.json`

Top level: `version`, `description`, `entries`. Each entry:

| Field | Meaning |
|---|---|
| `destinationId`, `url`, `title`, `sourceClass`, `checkedAt` | Identify the page; a row source is backed by this note when all five match. |
| `reader` | Who read the page and how the quotes were taken. |
| `pageDate` | Optional: date or version shown on the page itself. |
| `quotes` | Excerpts from the page (English or Spanish), never reworded. Long passages are abridged: omitted text is marked "[…]" and every kept piece is character-for-character from the page. Each excerpt is kept just long enough to check the rule and the numbers the rows rely on. |

59 rows rest on these 8 notes; the other 15 rows cite sources already verified on the destination record (see below). No row relies on both.

### `data/destinations.json`

Top level: `version`, `description`, `documents`. Each document:

| Field | Meaning |
|---|---|
| `id` | Destination key (English). |
| `nameZh` | Chinese display name. |
| `visaType` | Entry-method label (Chinese) for an ordinary Chinese passport; entry kinds are derived from it by `classifyEntryKinds` in `src/unlock.mjs` (`免签` alone = unconditional visa-free; other labels containing `免签` = conditional visa-free; `申根` = Schengen visa; and so on). |
| `verifiedSources` | Only on table destinations that have them (7). Official sources already verified on the destination record: `url`, `title`, `sourceClass`, `checkedAt` are the match keys for row sources; `scope` is the project's short summary of what was verified on that page; for North Macedonia it also quotes the official wording, abridged with "[…]" in the same way as the evidence quotes. |

The full dataset the case study uses has **208 destinations**. This extract contains **205 entries**: the destinations needed for the computation. Destinations outside the scope of this export are omitted; they have no rows, and omitting them does not change any computed number (the tests check the case-study figures against this extract). No visa body text is included.

## Validation rules

`src/validate.mjs` checks the table and the evidence notes. Every error names its rule, and a single rule can be relaxed on its own (`validateHeldVisaRules(table, ctx, { relax: ['source-already-on-destination'] })`). 13 rules:

1. **file-shape**: top-level keys are exactly `version`, `description`, `rows`; version is 1.
2. **row-shape**: no unknown keys; required keys present; non-empty statement; `stayDays` a positive integer; conditions well-typed; sources non-empty with exactly `url`, `title`, `sourceClass`, `checkedAt`; valid URLs.
3. **destination-exists**: the destination is in `data/destinations.json`.
4. **enum-values**: `heldDocument` and `outcome` are known values.
5. **unique-row**: `(destinationId, heldDocument)` is unique.
6. **numbers-in-record-text**: every number in a row (stay days, months, amounts, dates written in the sentence) must appear in the destination's record text or in the verbatim quotes behind the row's source. Official ways of writing numbers are accepted: "six (6) months", "three months" (English words for 1–12), "US $ 500.00" (all-zero decimals). Visa category codes such as B1/B2 or H-1B are not treated as numbers. 281 number occurrences are checked.
7. **categories-in-record-text**: every accepted category and port of entry must appear in the same text.
8. **outcome-fits-record**: `visa-free` needs a destination label that mentions visa-free (`免签`); `covered-by-held-visa` is only for Schengen destinations with a Schengen document; an `eligible-for-eta` statement must say "electronic travel authorisation" (`电子旅行授权`) and must not say visa-free.
9. **source-class-official**: only destination-official classes; pages hosted under `.gov.cn` (the traveller's home-country consular service) are rejected by host name.
10. **checked-at-valid**: `checkedAt` is a real date and not in the future.
11. **valid-until**: `validUntil` is a real date, has not passed, and is stated in the sentence (as `Y年M月D日`). Run with `--today=2027-01-01` this reports 3 errors.
12. **evidence-note-shape**: evidence entries have the required keys, a destination-official class, a valid past check date, a non-empty reader and non-empty quotes.
13. **source-already-on-destination**: every row source must match (url + title + sourceClass + checkedAt) either a verified source on the destination or an evidence note for the same destination.

"Record text" in this extract is the destination's `visaType` label plus the `scope` summaries of its verified sources. In the full dataset the record text also includes the destination's other entry fields; this extract keeps only the summaries, which is a narrower (stricter) basis, and every row still passes.

## The unlock metric

`src/unlock.mjs` is a plain-JavaScript port of the page's logic.

- **Marginal, one document at a time.** For each held document not yet selected, count the destinations where it has a row that is not an electronic travel authorisation, excluding destinations that are already unconditionally visa-free and destinations already unlocked by the current selection. Documents are compared one at a time; **combinations are not evaluated**. The ranking is sorted by count, with ties in a fixed label order.
- **Own territory, added explicitly.** A short named mapping (`OWN_AREA_RULES`) adds each visa's own territory as derived rows: the Schengen visa to the 33 destinations whose entry kind is purely Schengen, the US visa to the United States and Guam, and the Canada, UK, Japan, Korea and Australia visas to the issuing country. Monaco already has a sourced row, so 32 + 2 + 5 = 39 rows are derived. They carry no source and do not count toward the 14 verified destinations.
- **Electronic travel authorisations excluded.** `eligible-for-eta` rows (New Zealand) are listed separately and never counted or ranked.
- **Temporary rules expire.** Rows whose `validUntil` is before the chosen day are dropped first (the last day still counts).
- **"Own area" vs "elsewhere".** In the output, *own area* = added destinations inside the document's own territory (sourced or derived); *elsewhere* = destinations outside it that publish a rule accepting the document. "Outside own area" in the case study is the same count computed from sourced rows only.

Snapshot output (`npm run unlock -- --today=2026-11-23`, top rows):

```
Next document (not yet held)       unlocks  own area  elsewhere
Schengen visa                           40        33          7
US visa                                 11         2          9
Canada visa                              9         1          8
US permanent residence                   7         0          7
EU or Schengen-country residence         6         0          6
UK visa                                  6         1          5
```

## Limits

- **Coverage is 14 of 208 destinations.** That is what could be verified on official pages, not the full set of real rules. Every unlock count is a floor.
- **Empty stay lengths are gaps.** 23 rows, including all 10 for Costa Rica, have none because the source gives none.
- **Three rows expire on 2026-12-31.** North Macedonia's acceptance of US, UK and Canada visas is a temporary measure. From 2027-01-01 the validator fails on those rows and the US visa drops from 11 to 10, the Canada visa from 9 to 8 and the UK visa from 6 to 5.
- **The number test proves presence, not placement.** Peru's page gives 180 days for the exemption and 183 days for the tourist visa; the test would accept either.
- **Check dates differ.** 64 rows were checked on 2026-11-22 or 2026-11-23; 5 rows on 2026-11-08 or 2026-11-14; Belize's 5 rows on 2026-07-23.
- **Own territory is coarse.** It ignores visa-specific limits such as single entry.
- **Conditions are recorded, not checked.** The computation does not ask whether a visa is multiple-entry or has six months left.
- **Scope of the traveller.** All rules apply to holders of an ordinary Chinese passport only.
- **Snapshot, not maintained.** This is the state as of 2026-11-23 and is not travel advice. Always check the official source linked in each row.

## License

Code (`src/`, `tests/`): MIT, see [LICENSE](LICENSE). Data (`data/`): CC BY 4.0 for the structured compilation, see [LICENSE-DATA.md](LICENSE-DATA.md); quoted official text remains the property of the issuing authorities and is reproduced as short attributed excerpts.
