// Loads the dataset files that ship in data/. Node built-ins only.
import fs from 'node:fs';

export const ROOT = new URL('../', import.meta.url);
export const EVIDENCE_DIR = 'data/evidence';

const readJson = (relative) => JSON.parse(fs.readFileSync(new URL(relative, ROOT), 'utf8'));

/** @returns {{ table: any, destinations: any, evidenceFiles: { name: string, content: any }[], evidence: any[] }} */
export function loadDataset() {
  const table = readJson('data/held-visa-rules.json');
  const destinations = readJson('data/destinations.json');
  const evidenceFiles = fs
    .readdirSync(new URL(`${EVIDENCE_DIR}/`, ROOT))
    .filter((name) => name.endsWith('.json'))
    .sort()
    .map((name) => ({ name, content: readJson(`${EVIDENCE_DIR}/${name}`) }));
  const evidence = evidenceFiles.flatMap((f) => (Array.isArray(f.content.entries) ? f.content.entries : []));
  return { table, destinations, evidenceFiles, evidence };
}

/** Parses `--name=value` options from argv. */
export function parseArgs(argv) {
  const out = {};
  for (const arg of argv) {
    const m = /^--([a-z-]+)=(.*)$/.exec(arg);
    if (m) out[m[1]] = m[2];
    else if (arg.startsWith('--')) out[arg.slice(2)] = true;
  }
  return out;
}

export function isRealIsoDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}
