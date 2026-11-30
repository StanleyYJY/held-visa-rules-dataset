// Unlock ranking: for each held document not yet selected, how many more destinations it opens without
// needing another visa. Plain-JS port of the logic behind the "Where can I go now" page.
//
// Definition (see README):
//   - Marginal gain, one document at a time; combinations are not evaluated.
//   - Destinations whose entry kind is unconditional visa-free are always reachable and never count.
//   - Destinations already unlocked by the current selection do not count again.
//   - Rows with outcome eligible-for-eta (electronic travel authorisation) never count; they are listed apart.
//   - Rows whose validUntil has passed are dropped before anything is computed.
//   - Own territory is added by a small explicit mapping (OWN_AREA_RULES), as rows marked ownArea.
//
// Usage: node src/unlock.mjs [--held=schengen-visa,us-visa] [--today=YYYY-MM-DD] [--json]
import { pathToFileURL } from 'node:url';
import { isRealIsoDate, loadDataset, parseArgs } from './load.mjs';

/** Display labels; the key order is also the tie-break order of the ranking. */
export const HELD_DOCUMENT_LABELS = {
  'us-visa': 'US visa',
  'us-permanent-residence': 'US permanent residence',
  'us-residence': 'US legal residence',
  'schengen-visa': 'Schengen visa',
  'schengen-residence': 'EU or Schengen-country residence',
  'eu-member-state-visa': 'Visa issued by an EU member state',
  'france-multiple-entry-visa': 'France-issued multiple-entry visa',
  'uk-visa': 'UK visa',
  'uk-permanent-residence': 'UK permanent residence',
  'uk-residence': 'UK legal residence',
  'canada-visa': 'Canada visa',
  'canada-permanent-residence': 'Canada permanent residence',
  'canada-residence': 'Canada legal residence',
  'japan-visa': 'Japan visa',
  'korea-visa': 'Korea visa',
  'singapore-visa': 'Singapore visa',
  'australia-visa': 'Australia visa',
  'australia-permanent-residence': 'Australia permanent residence',
};
const HELD_DOCUMENT_ORDER = Object.keys(HELD_DOCUMENT_LABELS);
const OUTCOMES = new Set(['visa-free', 'eligible-for-evisa', 'eligible-for-voa', 'covered-by-held-visa', 'eligible-for-eta']);

export const ENTRY_KINDS = ['free', 'conditional-free', 'visa-on-arrival', 'evisa', 'schengen', 'sticker'];

/**
 * Deterministic keyword mapping from the Chinese entry-method label (visaType) to entry kinds; a destination
 * can belong to several kinds.
 *   免签 alone = unconditional visa-free ("free"); any other label containing 免签 = "conditional-free";
 *   落地 = visa on arrival; 电子签 / eTA / 电子旅行授权 ... = e-visa or electronic authorisation;
 *   申根 = Schengen visa; 贴纸签 / 需要签证 / 团签 ... = visa issued in advance ("sticker").
 */
export function classifyEntryKinds(visaType) {
  const kinds = new Set();
  if (visaType === '免签') kinds.add('free');
  else if (/免签/.test(visaType)) kinds.add('conditional-free');
  if (/落地/.test(visaType)) kinds.add('visa-on-arrival');
  if (/电子签|eVISA|eTA|ETA|eTAS|电子旅行授权|电子预申请|电子落地签/i.test(visaType)) kinds.add('evisa');
  if (/申根/.test(visaType)) kinds.add('schengen');
  if (/贴纸签|需要签证|团签|预批签|签证发给确认书/.test(visaType)) kinds.add('sticker');
  return ENTRY_KINDS.filter((k) => kinds.has(k));
}

/**
 * Own territory: the only fact encoded here is that a destination's own visa lets you enter that destination
 * (Schengen visa -> Schengen area). Each entry matches the destination's own entry-method text. No
 * "visa A lets you enter B" third-country rule lives here; those come only from sourced rows.
 *   schengenArea: destinations whose entry kinds are exactly ["schengen"].
 */
export const OWN_AREA_RULES = {
  'schengen-visa': { schengenArea: true },
  'us-visa': { destinationIds: ['USA', 'Guam'] },
  'canada-visa': { destinationIds: ['Canada'] },
  'uk-visa': { destinationIds: ['UK'] },
  'japan-visa': { destinationIds: ['Japan'] },
  'korea-visa': { destinationIds: ['Korea'] },
  'australia-visa': { destinationIds: ['Australia'] },
};

export function isSchengenAreaDestination(d) {
  return d.kinds.length === 1 && d.kinds[0] === 'schengen';
}

export const isEtaRow = (row) => row.outcome === 'eligible-for-eta';

/** Destinations from data/destinations.json with derived entry kinds. */
export function toDestinations(destinationsFile) {
  return destinationsFile.documents.map((d) => ({ id: d.id, nameZh: d.nameZh, visaType: d.visaType, kinds: classifyEntryKinds(d.visaType) }));
}

/** Sourced rows from data/held-visa-rules.json, keeping only known destinations, documents and outcomes. */
export function toRows(table, destinations) {
  const known = new Set(destinations.map((d) => d.id));
  return table.rows
    .filter((r) => known.has(r.destinationId) && HELD_DOCUMENT_ORDER.includes(r.heldDocument) && OUTCOMES.has(r.outcome))
    .map((r) => ({
      destinationId: r.destinationId,
      heldDocument: r.heldDocument,
      outcome: r.outcome,
      ...(r.stayDays !== undefined ? { stayDays: r.stayDays } : {}),
      ...(r.validUntil !== undefined ? { validUntil: r.validUntil } : {}),
      statement: r.statement,
      sourceUrls: r.sources.map((s) => s.url),
    }));
}

/** Drops temporary rows whose end date has passed (the end date itself is still valid). */
export function activeRows(rows, today) {
  if (today === null) return [...rows];
  return rows.filter((r) => r.validUntil === undefined || r.validUntil >= today);
}

/** Destinations covered by a document's own-territory rule. */
export function ownAreaTargets(doc, destinations) {
  const rule = OWN_AREA_RULES[doc];
  if (!rule) return [];
  if (rule.schengenArea) return destinations.filter(isSchengenAreaDestination);
  const byId = new Map(destinations.map((d) => [d.id, d]));
  return rule.destinationIds.map((id) => byId.get(id)).filter(Boolean);
}

/** Rows derived from OWN_AREA_RULES. A destination × document pair that already has a sourced row is not repeated. */
export function ownAreaRows(destinations, sourcedRows) {
  const sourced = new Set(sourcedRows.map((r) => `${r.destinationId}|${r.heldDocument}`));
  const out = [];
  for (const doc of Object.keys(OWN_AREA_RULES)) {
    for (const d of ownAreaTargets(doc, destinations)) {
      if (sourced.has(`${d.id}|${doc}`)) continue;
      out.push({ destinationId: d.id, heldDocument: doc, outcome: 'covered-by-held-visa', statement: '', sourceUrls: [], ownArea: true });
    }
  }
  return out;
}

/** Documents that appear in the rows, in label order. */
export function heldDocumentOptions(rows) {
  const used = new Set(rows.map((r) => r.heldDocument));
  return HELD_DOCUMENT_ORDER.filter((doc) => used.has(doc));
}

export function unlockedRowsByDestination(rows, selected) {
  const chosen = new Set(selected);
  const map = new Map();
  for (const r of rows) {
    if (!chosen.has(r.heldDocument)) continue;
    const list = map.get(r.destinationId) ?? [];
    list.push(r);
    map.set(r.destinationId, list);
  }
  return map;
}

const unlocksWithoutEta = (list) => (list ?? []).some((r) => !isEtaRow(r));
const alwaysReachable = (d) => d.kinds.includes('free');

/**
 * For each document not yet selected: destinations it adds beyond the current selection, excluding
 * destinations that are already visa-free and those already unlocked. Sorted by count (descending), ties in
 * label order. Electronic-travel-authorisation rows are listed in etaDestinationIds and never counted.
 * @returns {{ heldDocument: string, count: number, destinationIds: string[], etaDestinationIds: string[] }[]}
 */
export function unlockRoutes(destinations, rows, selected) {
  const byId = new Map(destinations.map((d) => [d.id, d]));
  const reachable = new Set();
  const etaReachable = new Set();
  for (const [id, list] of unlockedRowsByDestination(rows, selected)) {
    if (unlocksWithoutEta(list)) reachable.add(id);
    else etaReachable.add(id);
  }
  for (const d of destinations) if (alwaysReachable(d)) reachable.add(d.id);
  const chosen = new Set(selected);
  return heldDocumentOptions(rows)
    .filter((doc) => !chosen.has(doc))
    .map((doc, order) => {
      const fresh = rows.filter((r) => r.heldDocument === doc && byId.has(r.destinationId) && !reachable.has(r.destinationId));
      const ids = [...new Set(fresh.filter((r) => !isEtaRow(r)).map((r) => r.destinationId))];
      const etaIds = [
        ...new Set(
          fresh.filter((r) => isEtaRow(r) && !ids.includes(r.destinationId) && !etaReachable.has(r.destinationId)).map((r) => r.destinationId),
        ),
      ];
      return { route: { heldDocument: doc, count: ids.length, destinationIds: ids, etaDestinationIds: etaIds }, order };
    })
    .sort((a, b) => b.route.count - a.route.count || a.order - b.order)
    .map(({ route }) => route);
}

/** Destinations with at least one sourced row (own-territory rows are not counted). */
export function coveredDestinationCount(rows) {
  return new Set(rows.filter((r) => !r.ownArea).map((r) => r.destinationId)).size;
}

/** Everything the page computes for a selection and a day. */
export function computeUnlock({ table, destinationsFile, held = [], today }) {
  const destinations = toDestinations(destinationsFile);
  const sourced = activeRows(toRows(table, destinations), today);
  const own = ownAreaRows(destinations, sourced);
  const rows = [...sourced, ...own];
  const routes = unlockRoutes(destinations, rows, held);
  // Outside own area: only rules published by destinations outside each visa's own territory.
  const outside = unlockRoutes(destinations, sourced, held).map((route) => {
    const ownIds = new Set(ownAreaTargets(route.heldDocument, destinations).map((d) => d.id));
    const ids = route.destinationIds.filter((id) => !ownIds.has(id));
    return { heldDocument: route.heldDocument, count: ids.length, destinationIds: ids };
  });
  return {
    today,
    held,
    destinationCount: destinations.length,
    coveredDestinations: coveredDestinationCount(rows),
    sourcedRowCount: sourced.length,
    ownAreaRowCount: own.length,
    // ownAreaCount: added destinations inside the document's own territory (sourced or derived row);
    // the rest are destinations elsewhere that publish a rule accepting the document.
    routes: routes.map((r) => {
      const ownIds = new Set(ownAreaTargets(r.heldDocument, destinations).map((d) => d.id));
      return { ...r, ownAreaCount: r.destinationIds.filter((id) => ownIds.has(id)).length };
    }),
    outsideOwnArea: outside,
  };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const today = typeof args.today === 'string' ? args.today : new Date().toISOString().slice(0, 10);
  if (!isRealIsoDate(today)) {
    console.error(`--today must be YYYY-MM-DD (got ${args.today})`);
    process.exit(2);
  }
  const held = typeof args.held === 'string' && args.held ? args.held.split(',').map((s) => s.trim()).filter(Boolean) : [];
  const unknown = held.filter((h) => !HELD_DOCUMENT_ORDER.includes(h));
  if (unknown.length) {
    console.error(`unknown held document(s): ${unknown.join(', ')}\nknown: ${HELD_DOCUMENT_ORDER.join(', ')}`);
    process.exit(2);
  }
  const { table, destinations } = loadDataset();
  const result = computeUnlock({ table, destinationsFile: destinations, held, today });
  if (args.json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  console.log(`today=${today}  held=${held.length ? held.join(',') : '(none)'}`);
  console.log(
    `${result.destinationCount} destinations in extract; ${result.coveredDestinations} with sourced rules; ` +
      `${result.sourcedRowCount} active sourced rows + ${result.ownAreaRowCount} own-territory rows`,
  );
  console.log('');
  console.log('Next document (not yet held)       unlocks  own area  elsewhere  ETA only (not counted)');
  for (const r of result.routes) {
    const label = HELD_DOCUMENT_LABELS[r.heldDocument].padEnd(34).slice(0, 34);
    console.log(
      `${label} ${String(r.count).padStart(7)} ${String(r.ownAreaCount).padStart(9)} ${String(r.count - r.ownAreaCount).padStart(10)}  ` +
        `${r.etaDestinationIds.join(', ') || '-'}`,
    );
  }
  console.log('');
  console.log('own area = destinations inside the document\'s own territory (Schengen area, USA + Guam, the issuing country);');
  console.log('elsewhere = destinations outside it that publish a rule accepting the document.');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
