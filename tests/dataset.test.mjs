// Table counts quoted in the README and the case study.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { loadDataset } from '../src/load.mjs';
import { HELD_DOCUMENTS, numbersInRow, sameSource } from '../src/validate.mjs';

const { table, destinations, evidenceFiles, evidence } = loadDataset();
const rows = table.rows;
const count = (list) => list.reduce((m, k) => m.set(k, (m.get(k) ?? 0) + 1), new Map());

describe('table counts', () => {
  it('has 74 rows across 14 destinations and 18 held-document types', () => {
    assert.equal(rows.length, 74);
    assert.equal(new Set(rows.map((r) => r.destinationId)).size, 14);
    assert.equal(new Set(rows.map((r) => r.heldDocument)).size, 18);
    assert.deepEqual([...new Set(rows.map((r) => r.heldDocument))].sort(), [...HELD_DOCUMENTS].sort());
  });

  it('has rows per destination as published', () => {
    assert.deepEqual(Object.fromEntries(count(rows.map((r) => r.destinationId))), {
      Argentina: 2,
      Belize: 5,
      Monaco: 1,
      'French Polynesia': 1,
      'New Caledonia': 1,
      'North Macedonia': 5,
      Cyprus: 2,
      Peru: 10,
      'Dominican Republic': 8,
      Chile: 3,
      Panama: 15,
      'New Zealand': 2,
      Mexico: 9,
      'Costa Rica': 10,
    });
  });

  it('uses 3 of 5 outcomes: visa-free 71, covered-by-held-visa 1, eligible-for-eta 2', () => {
    assert.deepEqual(Object.fromEntries(count(rows.map((r) => r.outcome))), {
      'visa-free': 71,
      'covered-by-held-visa': 1,
      'eligible-for-eta': 2,
    });
  });

  it('fills the stay length on 51 rows and leaves it empty on 23', () => {
    assert.equal(rows.filter((r) => r.stayDays !== undefined).length, 51);
    assert.equal(rows.filter((r) => r.stayDays === undefined).length, 23);
  });

  it('has at least one structured condition on 59 rows', () => {
    assert.equal(rows.filter((r) => Object.keys(r.conditions).length > 0).length, 59);
  });

  it('has 3 dated rows, all ending 2026-12-31', () => {
    const dated = rows.filter((r) => r.validUntil !== undefined);
    assert.equal(dated.length, 3);
    assert.ok(dated.every((r) => r.validUntil === '2026-12-31' && r.destinationId === 'North Macedonia'));
  });

  it('rests 59 rows on evidence notes and 15 on sources already verified on the destination, none on both', () => {
    const byId = new Map(destinations.documents.map((d) => [d.id, d]));
    let onEvidence = 0;
    let onVerified = 0;
    for (const row of rows) {
      const ev = row.sources.every((s) => evidence.some((e) => e.destinationId === row.destinationId && sameSource(e, s)));
      const vs = row.sources.every((s) => (byId.get(row.destinationId).verifiedSources ?? []).some((v) => sameSource(v, s)));
      assert.ok(ev !== vs, `${row.destinationId} × ${row.heldDocument}`);
      if (ev) onEvidence += 1;
      if (vs) onVerified += 1;
    }
    assert.equal(onEvidence, 59);
    assert.equal(onVerified, 15);
  });

  it('has check dates: 64 rows on 2026-11-22/23, 5 rows on 2026-11-08/14, 5 rows on 2026-07-23', () => {
    const dateGroup = (row) => {
      const dates = new Set(row.sources.map((s) => s.checkedAt));
      assert.equal(dates.size, 1, `${row.destinationId} × ${row.heldDocument} mixes check dates`);
      const [date] = dates;
      if (date === '2026-11-22' || date === '2026-11-23') return 'nov-22-23';
      if (date === '2026-11-08' || date === '2026-11-14') return 'nov-08-14';
      if (date === '2026-07-23') return 'jul-23';
      return date;
    };
    assert.deepEqual(Object.fromEntries(count(rows.map(dateGroup))), { 'jul-23': 5, 'nov-08-14': 5, 'nov-22-23': 64 });
    assert.ok(rows.filter((r) => dateGroup(r) === 'jul-23').every((r) => r.destinationId === 'Belize'));
  });

  it('marks omissions in abridged quotes with […] and keeps every quote non-empty', () => {
    for (const e of evidence) {
      for (const q of e.quotes) {
        assert.ok(q.replaceAll('[…]', '').trim().length > 0);
        assert.ok(!/\[\.\.\.\]/.test(q), 'use […], not [...]');
      }
    }
  });

  it('has 4 evidence files with 8 notes and 31 quotes', () => {
    assert.equal(evidenceFiles.length, 4);
    assert.equal(evidence.length, 8);
    assert.equal(evidence.reduce((n, e) => n + e.quotes.length, 0), 31);
  });

  it('checks 281 number occurrences', () => {
    assert.equal(rows.reduce((n, r) => n + numbersInRow(r).length, 0), 281);
  });

  it('every table destination is in the destinations extract', () => {
    const ids = new Set(destinations.documents.map((d) => d.id));
    for (const row of rows) assert.ok(ids.has(row.destinationId), row.destinationId);
  });
});
