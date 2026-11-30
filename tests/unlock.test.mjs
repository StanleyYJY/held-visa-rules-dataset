// Unlock ranking: the case-study numbers on the real data, plus small synthetic checks of the definition.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { loadDataset } from '../src/load.mjs';
import {
  activeRows,
  classifyEntryKinds,
  computeUnlock,
  ownAreaRows,
  toDestinations,
  unlockRoutes,
} from '../src/unlock.mjs';

const { table, destinations: destinationsFile } = loadDataset();
const SNAPSHOT = '2026-11-23';
const AFTER_EXPIRY = '2027-01-01';
const run = (held, today) => computeUnlock({ table, destinationsFile, held, today });
const route = (result, doc) => result.routes.find((r) => r.heldDocument === doc);
const outside = (result, doc) => result.outsideOwnArea.find((r) => r.heldDocument === doc);

describe('case-study numbers (nothing selected)', () => {
  const result = run([], SNAPSHOT);

  it('ranks the Schengen visa first at 40: 33 in its own area + 7 elsewhere', () => {
    assert.equal(result.routes[0].heldDocument, 'schengen-visa');
    const s = route(result, 'schengen-visa');
    assert.equal(s.count, 40);
    assert.equal(s.ownAreaCount, 33);
    assert.equal(s.count - s.ownAreaCount, 7);
  });

  it('ranks the US visa second at 11 (2 own territory: USA, Guam)', () => {
    assert.equal(result.routes[1].heldDocument, 'us-visa');
    assert.equal(route(result, 'us-visa').count, 11);
    assert.equal(route(result, 'us-visa').ownAreaCount, 2);
  });

  it('outside each visa\'s own area, the US visa leads 9 to 7 (Canada 8)', () => {
    assert.equal(outside(result, 'us-visa').count, 9);
    assert.equal(outside(result, 'schengen-visa').count, 7);
    assert.equal(outside(result, 'canada-visa').count, 8);
  });

  it('matches the rest of the published ranking', () => {
    assert.deepEqual(
      result.routes.map((r) => [r.heldDocument, r.count]),
      [
        ['schengen-visa', 40],
        ['us-visa', 11],
        ['canada-visa', 9],
        ['us-permanent-residence', 7],
        ['schengen-residence', 6],
        ['uk-visa', 6],
        ['canada-permanent-residence', 5],
        ['uk-permanent-residence', 4],
        ['us-residence', 3],
        ['uk-residence', 3],
        ['canada-residence', 3],
        ['japan-visa', 3],
        ['australia-visa', 3],
        ['france-multiple-entry-visa', 2],
        ['korea-visa', 2],
        ['australia-permanent-residence', 2],
        ['eu-member-state-visa', 1],
        ['singapore-visa', 1],
      ],
    );
  });

  it('derives 39 own-territory rows (32 Schengen + 2 US + 5 others) and counts 14 verified destinations', () => {
    assert.equal(result.ownAreaRowCount, 39);
    assert.equal(result.coveredDestinations, 14);
  });

  it('lists New Zealand as authorisation-only, never counted', () => {
    assert.deepEqual(route(result, 'australia-visa').etaDestinationIds, ['New Zealand']);
    assert.deepEqual(route(result, 'australia-permanent-residence').etaDestinationIds, ['New Zealand']);
    for (const r of result.routes) assert.ok(!r.destinationIds.includes('New Zealand'));
  });
});

describe('case-study numbers (marginal and expiry)', () => {
  it('a US visa adds 5 on top of a Schengen visa and ranks first', () => {
    const result = run(['schengen-visa'], SNAPSHOT);
    assert.equal(result.routes[0].heldDocument, 'us-visa');
    assert.equal(result.routes[0].count, 5);
    assert.deepEqual([...result.routes[0].destinationIds].sort(), ['Argentina', 'Chile', 'Guam', 'Panama', 'USA']);
  });

  it('a Schengen visa adds 34 on top of a US visa', () => {
    assert.equal(route(run(['us-visa'], SNAPSHOT), 'schengen-visa').count, 34);
  });

  it('after 2026-12-31: US 11 -> 10, Canada 9 -> 8, UK 6 -> 5, the rest unchanged', () => {
    const before = run([], SNAPSHOT);
    const after = run([], AFTER_EXPIRY);
    assert.equal(route(after, 'us-visa').count, 10);
    assert.equal(route(after, 'canada-visa').count, 8);
    assert.equal(route(after, 'uk-visa').count, 5);
    for (const r of before.routes) {
      if (['us-visa', 'canada-visa', 'uk-visa'].includes(r.heldDocument)) continue;
      assert.equal(route(after, r.heldDocument).count, r.count, r.heldDocument);
    }
  });

  it('keeps the dated rows through their last day', () => {
    assert.equal(route(run([], '2026-12-31'), 'us-visa').count, 11);
  });
});

describe('destinations extract', () => {
  const destinations = toDestinations(destinationsFile);

  it('has 45 unconditional visa-free and 33 Schengen-only destinations', () => {
    assert.equal(destinations.filter((d) => d.kinds.includes('free')).length, 45);
    assert.equal(destinations.filter((d) => d.kinds.length === 1 && d.kinds[0] === 'schengen').length, 33);
  });

  it('keeps only id, nameZh, visaType and (on table destinations) verifiedSources', () => {
    for (const d of destinationsFile.documents) {
      for (const key of Object.keys(d)) assert.ok(['id', 'nameZh', 'visaType', 'verifiedSources'].includes(key), key);
    }
  });
});

describe('definition (synthetic data)', () => {
  const D = (id, visaType) => ({ id, nameZh: id, visaType, kinds: classifyEntryKinds(visaType) });
  const R = (destinationId, heldDocument, outcome = 'visa-free', extra = {}) => ({ destinationId, heldDocument, outcome, statement: '', sourceUrls: [], ...extra });
  const dests = [D('A', '免签'), D('B', '贴纸签/有条件免签'), D('C', '贴纸签'), D('S1', '申根签'), D('S2', '申根签'), D('E', '电子签')];

  it('classifies entry-method labels deterministically', () => {
    assert.deepEqual(classifyEntryKinds('免签'), ['free']);
    assert.deepEqual(classifyEntryKinds('贴纸签/有条件免签'), ['conditional-free', 'sticker']);
    assert.deepEqual(classifyEntryKinds('电子签；也可按口岸规则办理落地签'), ['visa-on-arrival', 'evisa']);
    assert.deepEqual(classifyEntryKinds('申根签'), ['schengen']);
  });

  it('never counts destinations that are already visa-free', () => {
    const routes = unlockRoutes(dests, [R('A', 'us-visa'), R('B', 'us-visa')], []);
    assert.deepEqual(routes[0].destinationIds, ['B']);
  });

  it('does not count destinations the current selection already unlocks', () => {
    const rows = [R('B', 'us-visa'), R('B', 'canada-visa'), R('C', 'canada-visa')];
    const routes = unlockRoutes(dests, rows, ['us-visa']);
    assert.deepEqual(routes, [{ heldDocument: 'canada-visa', count: 1, destinationIds: ['C'], etaDestinationIds: [] }]);
  });

  it('compares documents one at a time, sorted by count with ties in label order', () => {
    const rows = [R('B', 'canada-visa'), R('C', 'us-visa'), R('B', 'uk-visa'), R('C', 'uk-visa')];
    assert.deepEqual(
      unlockRoutes(dests, rows, []).map((r) => [r.heldDocument, r.count]),
      [
        ['uk-visa', 2],
        ['us-visa', 1],
        ['canada-visa', 1],
      ],
    );
  });

  it('keeps electronic travel authorisation rows out of the count', () => {
    const routes = unlockRoutes(dests, [R('C', 'australia-visa', 'eligible-for-eta')], []);
    assert.deepEqual(routes, [{ heldDocument: 'australia-visa', count: 0, destinationIds: [], etaDestinationIds: ['C'] }]);
  });

  it('adds own territory without duplicating a sourced row', () => {
    const own = ownAreaRows(dests, [R('S1', 'schengen-visa', 'covered-by-held-visa')]);
    assert.deepEqual(own.map((r) => [r.destinationId, r.heldDocument, r.ownArea]), [['S2', 'schengen-visa', true]]);
  });

  it('drops rows whose validUntil has passed, keeping the last day', () => {
    const rows = [R('B', 'us-visa', 'visa-free', { validUntil: '2026-12-31' })];
    assert.equal(activeRows(rows, '2026-12-31').length, 1);
    assert.equal(activeRows(rows, '2027-01-01').length, 0);
    assert.equal(activeRows(rows, null).length, 1);
  });
});
