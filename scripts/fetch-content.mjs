// Fetches the content repo's dashboard files, deriving the repo from CONTENT_REPO_SLUG, and exports
// <NAME>_JSON=<absolute path> for each (appended to $GITHUB_ENV when set, else printed).
// Usage: node scripts/fetch-content.mjs [outDir]   (outDir defaults to $RUNNER_TEMP/content)
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

const SITE_LINKS_PATH = new URL('../src/app/core/data/site-links.ts', import.meta.url);
const SLUG_PATTERN = /export const CONTENT_REPO_SLUG\s*=\s*'([^']+)'/;
const CONTENT_BRANCH = 'main';
const DEMO_SLUG_PATTERN = /export const DEMO_REPO_SLUG\s*=\s*'([^']+)'/;
const DEMO_REF = 'HEAD';
const DEMO_PROGRESS_SCHEMA = 'dashboard/progress.schema.json';
const DEMO_PROGRESS_SCHEMA_TARGET = 'demo-progress.schema.json';
const DEMO_PROGRESS_SCHEMA_ENV = 'DEMO_PROGRESS_SCHEMA_JSON';
const CONTENT_FILES = [
  'dashboard/showcase.json',
  'dashboard/practice.json',
  'dashboard/cheat-sheets.json',
  'dashboard/pattern-sense.json',
  'dashboard/progress.schema.json',
  'dashboard/practice.schema.json',
  'dashboard/big-o.schema.json',
  'dashboard/cheat-sheets.schema.json',
  'dashboard/showcase.schema.json',
  'dashboard/pattern-sense.schema.json',
  'scripts/fixtures/streak-parity.json',
];

function fail(message) {
  console.error(message);
  process.exit(1);
}

function readSlug(pattern, constName) {
  const match = pattern.exec(readFileSync(SITE_LINKS_PATH, 'utf8'));
  if (!match) {
    fail(`${constName} not found in ${SITE_LINKS_PATH.pathname}`);
  }
  return match[1];
}

function resolveOutDir() {
  const dir = process.argv[2] ?? (process.env.RUNNER_TEMP ? join(process.env.RUNNER_TEMP, 'content') : undefined);
  if (!dir) {
    fail('No out dir: pass one as the first argument or set RUNNER_TEMP');
  }
  return resolve(dir);
}

function envName(file) {
  return `${basename(file, '.json').toUpperCase().replace(/[-.]/g, '_')}_JSON`;
}

async function fetchFile(slug, file, outDir) {
  const url = `https://raw.githubusercontent.com/${slug}/${CONTENT_BRANCH}/${file}`;
  let response;
  try {
    response = await fetch(url);
  } catch (error) {
    fail(`Fetch failed for ${url}: ${error.message}`);
  }
  if (!response.ok) {
    fail(`HTTP ${response.status} for ${url}`);
  }
  const target = join(outDir, basename(file));
  writeFileSync(target, Buffer.from(await response.arrayBuffer()));
  return `${envName(file)}=${target}`;
}

// The demo repo is what the default landing renders; its progress schema is a second producer's contract.
// Fetched from its default branch (HEAD), saved under its own name so it never overwrites the content copy.
async function fetchDemoProgressSchema(outDir) {
  const slug = readSlug(DEMO_SLUG_PATTERN, 'DEMO_REPO_SLUG');
  const url = `https://raw.githubusercontent.com/${slug}/${DEMO_REF}/${DEMO_PROGRESS_SCHEMA}`;
  let response;
  try {
    response = await fetch(url);
  } catch (error) {
    fail(`Fetch failed for ${url}: ${error.message}`);
  }
  if (!response.ok) {
    fail(`HTTP ${response.status} for ${url}`);
  }
  const target = join(outDir, DEMO_PROGRESS_SCHEMA_TARGET);
  writeFileSync(target, Buffer.from(await response.arrayBuffer()));
  return `${DEMO_PROGRESS_SCHEMA_ENV}=${target}`;
}

const slug = readSlug(SLUG_PATTERN, 'CONTENT_REPO_SLUG');
const outDir = resolveOutDir();
mkdirSync(outDir, { recursive: true });
const lines = [];
for (const file of CONTENT_FILES) {
  lines.push(await fetchFile(slug, file, outDir));
}
lines.push(await fetchDemoProgressSchema(outDir));
const output = `${lines.join('\n')}\n`;
if (process.env.GITHUB_ENV) {
  appendFileSync(process.env.GITHUB_ENV, output);
} else {
  process.stdout.write(output);
}
