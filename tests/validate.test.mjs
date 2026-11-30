// Validator tests. Counter-examples only change structural fields of real rows; they never invent a visa rule.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { loadDataset } from '../src/load.mjs';
import { HELD_DOCUMENTS, OUTCOMES, RULES, numbersInRow, validateHeldVisaRules } from '../src/validate.mjs';

const { table: file, destinations, evidenceFiles, evidence } = loadDataset();
// Fixed day inside the snapshot window, so the suite does not change behaviour after 2026-12-31.
const TODAY = '2026-11-30';
const ctx = { destinations, evidence, today: TODAY };

const clone = (value) => JSON.parse(JSON.stringify(value));
const verifiedSourcesOf = (id) => destinations.documents.find((d) => d.id === id)?.verifiedSources ?? [];
const rulesOf = (errors) => [...new Set(errors.map((e) => e.rule))];
function mutate(fn) {
  const copy = clone(file);
  fn(copy.rows[0], copy);
  return validateHeldVisaRules(copy, ctx);
}

describe('committed data/held-visa-rules.json', () => {
  it('passes every validator rule', () => {
    assert.deepEqual(validateHeldVisaRules(file, ctx), []);
    assert.ok(file.rows.length > 0);
  });

  it('reports exactly the 3 expiry errors when run as of 2027-01-01', () => {
    const errors = validateHeldVisaRules(file, { ...ctx, today: '2027-01-01' });
    assert.equal(errors.length, 3);
    assert.deepEqual(rulesOf(errors), ['valid-until']);
  });

  it('only uses held-document values that some row actually needs', () => {
    const used = new Set(file.rows.map((row) => row.heldDocument));
    assert.deepEqual([...used].sort(), [...HELD_DOCUMENTS].sort());
  });

  it('has electronic travel authorisation rows that never say 免签 (visa-free)', () => {
    const eta = file.rows.filter((row) => row.outcome === 'eligible-for-eta');
    assert.deepEqual(eta.map((row) => row.destinationId), ['New Zealand', 'New Zealand']);
    for (const row of eta) {
      assert.ok(row.statement.includes('电子旅行授权'));
      assert.ok(row.statement.includes('不是签证'));
      assert.ok(!row.statement.includes('免签'));
      assert.equal(row.stayDays, undefined);
    }
  });

  it('keeps the Costa Rica rows without a stay length and excludes Liechtenstein residence', () => {
    const cr = file.rows.filter((row) => row.destinationId === 'Costa Rica');
    assert.equal(cr.length, 10);
    for (const row of cr) {
      assert.equal(row.stayDays, undefined);
      assert.ok(!row.statement.includes('停留'));
    }
    const residence = cr.find((row) => row.heldDocument === 'schengen-residence');
    assert.ok(residence.statement.includes('列支敦士登的居留不在此列'));
    assert.ok(residence.conditions.notes.includes('列支敦士登的居留不在此列'));
  });
});

describe('validator rules', () => {
  it('names 13 rules, including source-already-on-destination', () => {
    assert.equal(RULES.length, 13);
    assert.ok(RULES.includes('source-already-on-destination'));
  });

  it('rejects unknown top-level keys', () => {
    assert.ok(rulesOf(mutate((_row, copy) => (copy.extra = true))).includes('file-shape'));
  });

  it('rejects unknown row keys and empty statements', () => {
    assert.ok(rulesOf(mutate((row) => (row.checked = true))).includes('row-shape'));
    assert.ok(rulesOf(mutate((row) => (row.statement = ''))).includes('row-shape'));
  });

  it('rejects a destination that is not in the destinations extract', () => {
    assert.ok(rulesOf(mutate((row) => (row.destinationId = 'Nowhere Land'))).includes('destination-exists'));
  });

  it('rejects unknown held-document and outcome values', () => {
    assert.ok(rulesOf(mutate((row) => (row.heldDocument = 'mystery-visa'))).includes('enum-values'));
    assert.ok(rulesOf(mutate((row) => (row.outcome = 'maybe'))).includes('enum-values'));
  });

  it('rejects duplicate destination × held-document rows', () => {
    assert.ok(rulesOf(mutate((row, copy) => copy.rows.push(clone(row)))).includes('unique-row'));
  });

  it('rejects a number that the destination record never states', () => {
    // An implausible number, only to prove the rule fires.
    assert.ok(rulesOf(mutate((row) => (row.stayDays = 98765))).includes('numbers-in-record-text'));
    assert.ok(rulesOf(mutate((row) => (row.statement = `${row.statement}98765`))).includes('numbers-in-record-text'));
  });

  it('ignores visa category codes when collecting numbers, but checks the codes themselves', () => {
    const row = { statement: 'B1/B2 与 H-1B，最长30天', conditions: { acceptedCategories: ['H-1B'] }, sources: [] };
    assert.deepEqual(numbersInRow(row).map((n) => n.value), [30]);
    assert.ok(rulesOf(mutate((r) => (r.conditions = { acceptedCategories: ['ZZ-9'] }))).includes('categories-in-record-text'));
  });

  it('rejects an outcome that does not fit the destination record', () => {
    assert.ok(rulesOf(mutate((row) => (row.outcome = 'covered-by-held-visa'))).includes('outcome-fits-record'));
  });

  it('rejects non-official source classes and Chinese consular hosts', () => {
    assert.ok(rulesOf(mutate((row) => (row.sources[0].sourceClass = 'china-consular-reference'))).includes('source-class-official'));
    assert.ok(rulesOf(mutate((row) => (row.sources[0].sourceClass = 'iata'))).includes('source-class-official'));
    assert.ok(rulesOf(mutate((row) => (row.sources[0].url = 'https://example.gov.cn/page'))).includes('source-class-official'));
  });

  it('rejects malformed and future checkedAt dates', () => {
    assert.ok(rulesOf(mutate((row) => (row.sources[0].checkedAt = '2026-13-40'))).includes('checked-at-valid'));
    assert.ok(rulesOf(mutate((row) => (row.sources[0].checkedAt = '2999-01-01'))).includes('checked-at-valid'));
  });

  it('keeps temporary rows dated: validUntil must be a real date, not passed, and stated in the sentence', () => {
    const dated = file.rows.findIndex((row) => row.validUntil !== undefined);
    assert.ok(dated >= 0);
    const withDated = (fn, today) => {
      const copy = clone(file);
      fn(copy.rows[dated]);
      return rulesOf(validateHeldVisaRules(copy, { ...ctx, ...(today ? { today } : {}) }));
    };
    assert.ok(!withDated(() => {}).includes('valid-until'));
    assert.ok(withDated((row) => (row.validUntil = '2026-02-30')).includes('valid-until'));
    // Fails once the end date has passed.
    assert.ok(withDated(() => {}, '2027-01-01').includes('valid-until'));
    // The end date itself is still valid.
    assert.ok(!withDated(() => {}, '2026-12-31').includes('valid-until'));
    assert.ok(withDated((row) => (row.statement = row.statement.replace(/至\d{4}年\d+月\d+日/, ''))).includes('valid-until'));
  });

  it('rejects a source that is not already a verified source on the destination', () => {
    const errors = mutate((row) => (row.sources[0].checkedAt = '2026-01-01'));
    assert.deepEqual(rulesOf(errors), ['source-already-on-destination']);
  });

  describe('row sources backed by an evidence note', () => {
    const ownIndex = file.rows.findIndex((row) => !verifiedSourcesOf(row.destinationId).some((s) => s.url === row.sources[0].url));
    const withOwn = (fn, ctxFn = (c) => c) => {
      const copy = clone(file);
      const c = clone(ctx);
      fn(copy.rows[ownIndex], c);
      return rulesOf(validateHeldVisaRules(copy, ctxFn(c)));
    };

    it('has such rows, every one matched by an evidence entry with reader and quotes', () => {
      assert.ok(ownIndex >= 0);
      for (const f of evidenceFiles) assert.deepEqual(Object.keys(f.content), ['version', 'description', 'entries']);
      assert.deepEqual(withOwn(() => {}), []);
    });

    it('fails when the evidence note is missing or does not match the source exactly', () => {
      assert.ok(withOwn((_row, c) => (c.evidence = [])).includes('source-already-on-destination'));
      assert.ok(withOwn((row) => (row.sources[0].title = `${row.sources[0].title} (edited)`)).includes('source-already-on-destination'));
      // Evidence filed under another destination does not count.
      assert.ok(
        withOwn((row, c) => {
          for (const entry of c.evidence) if (entry.url === row.sources[0].url) entry.destinationId = 'Belize';
        }).includes('source-already-on-destination'),
      );
    });

    it('rejects evidence entries without a reader, quotes, an official class or a valid date', () => {
      const breakEvidence = (fn) =>
        withOwn((row, c) => {
          for (const entry of c.evidence) if (entry.url === row.sources[0].url) fn(entry);
        });
      assert.ok(breakEvidence((e) => delete e.reader).includes('evidence-note-shape'));
      assert.ok(breakEvidence((e) => (e.quotes = [])).includes('evidence-note-shape'));
      assert.ok(breakEvidence((e) => (e.sourceClass = 'iata')).includes('evidence-note-shape'));
      assert.ok(breakEvidence((e) => (e.checkedAt = '2999-01-01')).includes('evidence-note-shape'));
      assert.ok(breakEvidence((e) => (e.extra = true)).includes('evidence-note-shape'));
    });

    it('checks row numbers against the record text plus the evidence quotes', () => {
      assert.ok(withOwn((row) => (row.statement = `${row.statement}98765`)).includes('numbers-in-record-text'));
    });
  });

  it('accepts small numbers written as English words and amounts with zero decimals in the evidence quotes', () => {
    const panama = file.rows.findIndex((row) => row.destinationId === 'Panama' && row.heldDocument === 'us-visa');
    assert.ok(panama >= 0);
    const row = file.rows[panama];
    assert.ok(row.statement.includes('3个月'));
    assert.ok(row.statement.includes('500美元'));
    const copy = clone(file);
    assert.deepEqual(rulesOf(validateHeldVisaRules(copy, ctx)), []);
    // Numbers the source does not state (four months, USD 501) are still rejected.
    copy.rows[panama].statement = row.statement.replace('3个月', '4个月');
    assert.ok(rulesOf(validateHeldVisaRules(copy, ctx)).includes('numbers-in-record-text'));
    copy.rows[panama].statement = row.statement.replace('500美元', '501美元');
    assert.ok(rulesOf(validateHeldVisaRules(copy, ctx)).includes('numbers-in-record-text'));
  });

  it('accepts eligible-for-eta as an outcome but requires 电子旅行授权 and forbids 免签 in its sentence', () => {
    assert.ok(OUTCOMES.includes('eligible-for-eta'));
    assert.ok(rulesOf(mutate((row) => (row.outcome = 'eligible-for-eta'))).includes('outcome-fits-record'));
    // Test sentences only; not real rules.
    const etaRule = (statement) =>
      mutate((row) => {
        row.outcome = 'eligible-for-eta';
        row.statement = statement;
      }).filter((e) => e.rule === 'outcome-fits-record');
    assert.deepEqual(etaRule('出发前可申请电子旅行授权'), []);
    assert.match(etaRule('出发前可申请电子旅行授权，免签入境').map((e) => e.message).join('\n'), /免签/);
  });

  it('keeps the EU-member-state visa separate from the Schengen visa', () => {
    assert.ok(HELD_DOCUMENTS.includes('eu-member-state-visa'));
    assert.equal(file.rows.some((row) => row.destinationId === 'Panama' && row.heldDocument === 'schengen-visa'), false);
    assert.equal(file.rows.some((row) => row.destinationId === 'Panama' && row.heldDocument === 'schengen-residence'), false);
    const eu = file.rows.find((row) => row.heldDocument === 'eu-member-state-visa');
    assert.ok(eu.statement.includes('欧盟成员国签发的'));
  });

  it('lets source-already-on-destination be relaxed on its own, keeping every other rule', () => {
    const copy = clone(file);
    copy.rows[0].sources[0].url = 'https://example.org/new-official-page';
    assert.deepEqual(validateHeldVisaRules(copy, ctx, { relax: ['source-already-on-destination'] }), []);
    copy.rows[0].sources[0].sourceClass = 'iata';
    assert.deepEqual(rulesOf(validateHeldVisaRules(copy, ctx, { relax: ['source-already-on-destination'] })), ['source-class-official']);
  });
});
