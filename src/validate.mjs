// Validator for data/held-visa-rules.json.
// One row = one destination × one held document. The validator only checks; it never changes data.
//
// Every error carries the name of the rule that raised it, so a single rule can be relaxed on its own:
//   validateHeldVisaRules(table, ctx, { relax: ['source-already-on-destination'] })
//
// Sources: a row source must match (url + title + sourceClass + checkedAt) either a verified source
// already listed for the destination in data/destinations.json, or an evidence note in data/evidence/
// for the same destination that records who read the page and verbatim quotes. When a row source is
// backed by an evidence note, the number and category rules also search that note's quotes.
//
// Usage: node src/validate.mjs [--today=YYYY-MM-DD]
import { pathToFileURL } from 'node:url';
import { EVIDENCE_DIR, isRealIsoDate, loadDataset, parseArgs } from './load.mjs';

export const HELD_DOCUMENTS = [
  'us-visa',
  'us-permanent-residence',
  'schengen-visa',
  'canada-visa',
  'canada-permanent-residence',
  // Multiple-entry visa issued by French consular authorities (French Polynesia and New Caledonia accept it;
  // a Schengen visa as such is not enough there).
  'france-multiple-entry-visa',
  // Temporary or permanent residence in an EU member state or a Schengen country.
  'schengen-residence',
  'uk-visa',
  'australia-visa',
  'uk-permanent-residence',
  'australia-permanent-residence',
  // "Legal resident" of the US / Canada / UK: the official wording does not say permanent, so it is not
  // folded into permanent residence.
  'us-residence',
  'canada-residence',
  'uk-residence',
  'japan-visa',
  'korea-visa',
  'singapore-visa',
  // Kept apart from schengen-visa: Switzerland, Norway, Iceland and Liechtenstein are Schengen countries
  // but not EU member states, so their Schengen visas are not "visas issued by an EU member state";
  // conversely a national visa of an EU member state is not a Schengen visa.
  'eu-member-state-visa',
];

// covered-by-held-visa: the held visa itself is the destination's entry visa (Monaco × Schengen visa).
// eligible-for-eta: may apply for an electronic travel authorisation. Not a visa and not visa-free; it is
// applied and paid for before travel. It never counts as an unlock. Its statement must say 电子旅行授权
// ("electronic travel authorisation") and must not say 免签 ("visa-free").
export const OUTCOMES = ['visa-free', 'eligible-for-evisa', 'eligible-for-voa', 'covered-by-held-visa', 'eligible-for-eta'];

// Only the destination's own government, its own embassies / foreign ministry, or multilateral bodies.
export const SOURCE_CLASSES = ['official-government', 'official-embassy', 'official-multilateral'];

export const CONDITION_KEYS = [
  'multipleEntryRequired',
  'minRemainingValidityMonths',
  'mustHaveBeenUsed',
  'acceptedCategories',
  'portsOfEntry',
  'notes',
];

// validUntil (optional): end date of a temporary measure stated by the official page. Once it has passed the
// validator fails, forcing a re-check of the official page or removal of the row.
const ROW_KEYS = ['destinationId', 'heldDocument', 'conditions', 'outcome', 'stayDays', 'validUntil', 'statement', 'sources'];
const REQUIRED_ROW_KEYS = ['destinationId', 'heldDocument', 'conditions', 'outcome', 'statement', 'sources'];
const SOURCE_KEYS = ['url', 'title', 'sourceClass', 'checkedAt'];

export const RULES = [
  'file-shape',
  'row-shape',
  'destination-exists',
  'enum-values',
  'unique-row',
  'numbers-in-record-text',
  'categories-in-record-text',
  'outcome-fits-record',
  'source-class-official',
  'checked-at-valid',
  'valid-until',
  'evidence-note-shape',
  'source-already-on-destination',
];

const EVIDENCE_KEYS = ['destinationId', 'url', 'title', 'sourceClass', 'checkedAt', 'reader', 'pageDate', 'quotes'];
const REQUIRED_EVIDENCE_KEYS = ['destinationId', 'url', 'title', 'sourceClass', 'checkedAt', 'reader', 'quotes'];

// Official pages often write small numbers as English words ("three months", "six (6) months"):
// the words for 1-12 count as stating that number.
const NUMBER_WORDS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];

export function numberPattern(value) {
  const grouped = value >= 1000 ? value.toLocaleString('en-US') : String(value);
  // Years are written without a thousands separator: accept both forms for four-digit numbers.
  const forms = [...new Set([grouped, String(value)])].map((text) => text.replace(/[,.]/g, '\\$&'));
  // "US $ 500.00": an integer followed by an all-zero decimal part is the same number.
  const digits = String.raw`(?<![\d,.])(?:${forms.join('|')})(?:\.0+)?(?![\d,.])`;
  const word = Number.isInteger(value) && value >= 1 && value <= NUMBER_WORDS.length ? `|\\b${NUMBER_WORDS[value - 1]}\\b` : '';
  return new RegExp(`${digits}${word}`, 'i');
}

/** Numbers stated in a row: numeric fields plus standalone numbers in text (visa category codes such as B1 or H-1B are not numbers). */
export function numbersInRow(row) {
  const out = [];
  const visit = (value, path) => {
    if (typeof value === 'number') out.push({ path, value });
    else if (typeof value === 'string') {
      for (const match of value.matchAll(/(?<![\dA-Za-z.,\-/])\d+(?:\.\d+)?(?![\d.,A-Za-z])/g)) {
        out.push({ path, value: Number(match[0]) });
      }
    } else if (Array.isArray(value)) value.forEach((item, i) => visit(item, `${path}.${i}`));
    else if (value && typeof value === 'object') {
      for (const [key, child] of Object.entries(value)) visit(child, path ? `${path}.${key}` : key);
    }
  };
  // Sources (check dates etc.) are not destination facts and have their own rules; category codes are checked
  // by the category rule; validUntil is a date checked by valid-until (dates written in the sentence are still
  // checked as numbers).
  const { sources: _sources, validUntil: _validUntil, conditions = {}, ...rest } = row;
  const { acceptedCategories: _categories, ...restConditions } = conditions;
  visit({ ...rest, conditions: restConditions }, '');
  return out;
}

/** Destination record text in this extract: the entry-method label plus the summaries of its verified sources. */
export function recordText(doc) {
  return JSON.stringify([doc.visaType, (doc.verifiedSources ?? []).map((s) => s.scope ?? '')]);
}

/**
 * Shape of the evidence notes: required keys present, a valid check date not in the future, a
 * destination-official source class, a non-empty reader and non-empty verbatim quotes.
 * @param {unknown[]} entries entries of every evidence file, concatenated
 */
export function validateEvidence(entries, { today, fail }) {
  const ok = [];
  (Array.isArray(entries) ? entries : []).forEach((entry, i) => {
    const label = `evidence[${i}] ${entry?.destinationId} ${entry?.url}`;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      fail('evidence-note-shape', `${label}: entry must be an object`);
      return;
    }
    let good = true;
    const bad = (message) => {
      good = false;
      fail('evidence-note-shape', `${label}: ${message}`);
    };
    for (const key of Object.keys(entry)) if (!EVIDENCE_KEYS.includes(key)) bad(`unknown key ${key}`);
    for (const key of REQUIRED_EVIDENCE_KEYS) if (entry[key] === undefined) bad(`missing ${key}`);
    for (const key of ['destinationId', 'url', 'title', 'reader']) {
      if (entry[key] !== undefined && (typeof entry[key] !== 'string' || entry[key].trim() === '')) bad(`${key} must be a non-empty string`);
    }
    if (entry.pageDate !== undefined && (typeof entry.pageDate !== 'string' || entry.pageDate.trim() === '')) bad('pageDate must be a non-empty string');
    if (!SOURCE_CLASSES.includes(entry.sourceClass)) bad(`sourceClass ${entry.sourceClass} is not a destination-official class`);
    if (!isRealIsoDate(entry.checkedAt)) bad('checkedAt must be YYYY-MM-DD');
    else if (entry.checkedAt > today) bad(`checkedAt ${entry.checkedAt} is in the future`);
    if (!(Array.isArray(entry.quotes) && entry.quotes.length > 0 && entry.quotes.every((q) => typeof q === 'string' && q.trim()))) {
      bad('quotes must be a non-empty array of verbatim excerpts');
    }
    if (good) ok.push(entry);
  });
  return ok;
}

export function sameSource(a, b) {
  return a.url === b.url && a.title === b.title && a.sourceClass === b.sourceClass && a.checkedAt === b.checkedAt;
}

/**
 * @param {unknown} table contents of data/held-visa-rules.json
 * @param {{ destinations: { documents: any[] }, evidence?: unknown[], today?: string }} ctx
 * @param {{ relax?: string[] }} [options]
 * @returns {{ rule: string, message: string }[]}
 */
export function validateHeldVisaRules(table, ctx, options = {}) {
  const relaxed = new Set(options.relax ?? []);
  const errors = [];
  const fail = (rule, message) => {
    if (!relaxed.has(rule)) errors.push({ rule, message });
  };
  const today = ctx.today ?? new Date().toISOString().slice(0, 10);
  const destinationById = new Map(ctx.destinations.documents.map((doc) => [doc.id, doc]));
  const evidence = validateEvidence(ctx.evidence ?? [], { today, fail });

  if (!table || typeof table !== 'object' || Array.isArray(table)) {
    fail('file-shape', 'file must be an object');
    return errors;
  }
  const keys = Object.keys(table);
  if (keys.join(',') !== 'version,description,rows') fail('file-shape', `top-level keys must be version,description,rows (got ${keys})`);
  if (table.version !== 1) fail('file-shape', 'version must be 1');
  if (!Array.isArray(table.rows)) {
    fail('file-shape', 'rows must be an array');
    return errors;
  }

  const seen = new Set();
  table.rows.forEach((row, i) => {
    const label = `rows[${i}] ${row?.destinationId} × ${row?.heldDocument}`;
    if (!row || typeof row !== 'object') {
      fail('row-shape', `${label}: row must be an object`);
      return;
    }
    for (const key of Object.keys(row)) if (!ROW_KEYS.includes(key)) fail('row-shape', `${label}: unknown key ${key}`);
    for (const key of REQUIRED_ROW_KEYS) if (row[key] === undefined) fail('row-shape', `${label}: missing ${key}`);
    if (typeof row.statement !== 'string' || row.statement.trim() === '') fail('row-shape', `${label}: statement must be a non-empty string`);
    if (row.stayDays !== undefined && !(Number.isInteger(row.stayDays) && row.stayDays > 0)) {
      fail('row-shape', `${label}: stayDays must be a positive integer`);
    }
    if (row.validUntil !== undefined) {
      if (!isRealIsoDate(row.validUntil)) fail('valid-until', `${label}: validUntil must be YYYY-MM-DD`);
      else {
        if (row.validUntil < today) fail('valid-until', `${label}: validUntil ${row.validUntil} has passed; re-check the official page or remove the row`);
        // The end date is information the traveller needs: the sentence must state it (as Y年M月D日).
        const [y, m, d] = row.validUntil.split('-').map(Number);
        if (typeof row.statement === 'string' && !row.statement.replace(/\s/g, '').includes(`${y}年${m}月${d}日`)) {
          fail('valid-until', `${label}: statement must state the end date as ${y}年${m}月${d}日`);
        }
      }
    }
    const conditions = row.conditions ?? {};
    if (typeof conditions !== 'object' || Array.isArray(conditions)) fail('row-shape', `${label}: conditions must be an object`);
    else {
      for (const key of Object.keys(conditions)) if (!CONDITION_KEYS.includes(key)) fail('row-shape', `${label}: unknown condition ${key}`);
      for (const key of ['multipleEntryRequired', 'mustHaveBeenUsed']) {
        if (conditions[key] !== undefined && typeof conditions[key] !== 'boolean') fail('row-shape', `${label}: ${key} must be boolean`);
      }
      if (conditions.minRemainingValidityMonths !== undefined && !(Number.isInteger(conditions.minRemainingValidityMonths) && conditions.minRemainingValidityMonths > 0)) {
        fail('row-shape', `${label}: minRemainingValidityMonths must be a positive integer`);
      }
      for (const key of ['acceptedCategories', 'portsOfEntry']) {
        const value = conditions[key];
        if (value !== undefined && !(Array.isArray(value) && value.length > 0 && value.every((v) => typeof v === 'string' && v))) {
          fail('row-shape', `${label}: ${key} must be a non-empty string array`);
        }
      }
      if (conditions.notes !== undefined && (typeof conditions.notes !== 'string' || !conditions.notes)) fail('row-shape', `${label}: notes must be a non-empty string`);
    }
    if (!Array.isArray(row.sources) || row.sources.length === 0) fail('row-shape', `${label}: sources must be a non-empty array`);

    const doc = destinationById.get(row.destinationId);
    if (!doc) {
      fail('destination-exists', `${label}: destination not found in data/destinations.json`);
      return;
    }

    if (!HELD_DOCUMENTS.includes(row.heldDocument)) fail('enum-values', `${label}: unknown heldDocument`);
    if (!OUTCOMES.includes(row.outcome)) fail('enum-values', `${label}: unknown outcome ${row.outcome}`);

    const key = `${row.destinationId}|${row.heldDocument}`;
    if (seen.has(key)) fail('unique-row', `${label}: duplicate destination × heldDocument`);
    seen.add(key);

    // Row sources backed by an evidence note: that note's verbatim quotes also count as record text.
    const rowEvidence = (Array.isArray(row.sources) ? row.sources : []).flatMap((source) =>
      source && typeof source === 'object'
        ? evidence.filter((entry) => entry.destinationId === row.destinationId && sameSource(entry, source))
        : [],
    );
    const text = recordText(doc) + JSON.stringify(rowEvidence.map((entry) => entry.quotes));
    for (const { path, value } of numbersInRow(row)) {
      if (!numberPattern(value).test(text)) fail('numbers-in-record-text', `${label}: ${path}=${value} not found in the destination record text`);
    }
    for (const category of conditions.acceptedCategories ?? []) {
      if (!text.includes(category)) fail('categories-in-record-text', `${label}: category ${category} not found in the destination record text`);
    }
    for (const port of conditions.portsOfEntry ?? []) {
      if (!text.includes(port)) fail('categories-in-record-text', `${label}: port ${port} not found in the destination record text`);
    }

    // The outcome must fit the destination's entry-method label: visa-free rows need a label mentioning
    // 免签 (visa-free); covered-by-held-visa is only for Schengen (申根) destinations with a Schengen document.
    if (row.outcome === 'visa-free' && !String(doc.visaType).includes('免签')) {
      fail('outcome-fits-record', `${label}: outcome visa-free but visaType "${doc.visaType}" does not mention 免签`);
    }
    if (row.outcome === 'covered-by-held-visa' && !(String(doc.visaType).includes('申根') && String(row.heldDocument).startsWith('schengen-'))) {
      fail('outcome-fits-record', `${label}: covered-by-held-visa is only for Schengen destinations with a Schengen document`);
    }
    if (row.outcome === 'eligible-for-eta' && typeof row.statement === 'string') {
      if (!row.statement.includes('电子旅行授权')) fail('outcome-fits-record', `${label}: eligible-for-eta statement must say 电子旅行授权`);
      if (row.statement.includes('免签')) fail('outcome-fits-record', `${label}: eligible-for-eta statement must not say 免签`);
    }

    const listed = doc.verifiedSources ?? [];
    for (const [j, source] of (Array.isArray(row.sources) ? row.sources : []).entries()) {
      const sLabel = `${label} sources[${j}]`;
      if (!source || typeof source !== 'object' || Object.keys(source).join(',') !== SOURCE_KEYS.join(',')) {
        fail('row-shape', `${sLabel}: source keys must be ${SOURCE_KEYS.join(',')}`);
        continue;
      }
      if (!SOURCE_CLASSES.includes(source.sourceClass)) fail('source-class-official', `${sLabel}: sourceClass ${source.sourceClass} is not a destination-official class`);
      let host = '';
      try {
        host = new URL(source.url).hostname;
      } catch {
        fail('row-shape', `${sLabel}: url is not a valid URL`);
      }
      // Pages of the traveller's home-country consular service are not destination-official.
      if (host.endsWith('.gov.cn')) fail('source-class-official', `${sLabel}: Chinese consular pages (.gov.cn) are not destination-official`);
      if (!isRealIsoDate(source.checkedAt)) fail('checked-at-valid', `${sLabel}: checkedAt must be YYYY-MM-DD`);
      else if (source.checkedAt > today) fail('checked-at-valid', `${sLabel}: checkedAt ${source.checkedAt} is in the future`);
      const match =
        listed.some((s) => sameSource(s, source)) ||
        evidence.some((entry) => entry.destinationId === row.destinationId && sameSource(entry, source));
      if (!match) {
        fail(
          'source-already-on-destination',
          `${sLabel}: url/title/sourceClass/checkedAt must match a verified source already on ${row.destinationId} or an evidence note under ${EVIDENCE_DIR}/`,
        );
      }
    }
  });
  return errors;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const today = typeof args.today === 'string' ? args.today : new Date().toISOString().slice(0, 10);
  if (!isRealIsoDate(today)) {
    console.error(`--today must be YYYY-MM-DD (got ${args.today})`);
    process.exit(2);
  }
  const { table, destinations, evidenceFiles, evidence } = loadDataset();
  const errors = validateHeldVisaRules(table, { destinations, evidence, today });
  const rows = Array.isArray(table.rows) ? table.rows : [];
  console.log(
    `held-visa-rules: ${rows.length} rows, ${new Set(rows.map((r) => r.destinationId)).size} destinations, ` +
      `${evidenceFiles.length} evidence files (${evidence.length} notes), ${RULES.length} rules, today=${today}`,
  );
  if (errors.length === 0) {
    console.log('OK: 0 errors');
    return;
  }
  for (const e of errors) console.error(`[${e.rule}] ${e.message}`);
  console.error(`FAILED: ${errors.length} error(s)`);
  process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
