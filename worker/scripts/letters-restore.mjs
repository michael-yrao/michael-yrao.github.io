// Decrypts a letters.enc backup (see src/letters/backup.ts).
//
//   LETTERS_BACKUP_KEY=<base64> node scripts/letters-restore.mjs <letters.enc> --list
//   LETTERS_BACKUP_KEY=<base64> node scripts/letters-restore.mjs <letters.enc> --out <file.json>
//   LETTERS_BACKUP_KEY=<base64> node scripts/letters-restore.mjs <letters.enc> --sql <file.sql>
//
// --list prints row counts and each letter's pair, number, status and dates; with LETTERS_KEY set
// too, its title. --out writes the snapshot JSON (letters stay sealed under LETTERS_KEY). --sql writes
// INSERT statements for an empty database, to load with
//   npx wrangler d1 execute LETTERS --remote --file <file.sql>
// The keys come from the environment so they stay out of shell history.
import { readFileSync, writeFileSync } from 'node:fs';

const BACKUP_KEY_ENV = 'LETTERS_BACKUP_KEY';
const LETTERS_KEY_ENV = 'LETTERS_KEY';
const KEY_BYTES = 32;
const SNAPSHOT_VERSION = 1;
// Parents before children, so foreign keys hold while the inserts run.
const TABLE_ORDER = ['accounts', 'passkeys', 'correspondences', 'envelopes', 'letters'];
const USAGE = `usage: ${BACKUP_KEY_ENV}=<base64 key> node letters-restore.mjs <letters.enc> (--list | --out <file> | --sql <file>)`;

function fail(message) {
  console.error(message);
  process.exit(1);
}

function fromBase64(text) {
  return Uint8Array.from(Buffer.from(text, 'base64'));
}

async function open(sealed, keyBase64, keyName) {
  const payload = typeof sealed === 'string' ? JSON.parse(sealed) : sealed;
  if (payload.v !== 1 || payload.alg !== 'AES-256-GCM') fail('unsupported sealed format');
  const keyBytes = fromBase64(keyBase64);
  if (keyBytes.length !== KEY_BYTES) fail(`${keyName} must decode to ${KEY_BYTES} bytes`);
  const key = await crypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['decrypt']);
  try {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(payload.iv) }, key, fromBase64(payload.ct));
    return new TextDecoder().decode(plain);
  } catch {
    return fail(`decryption failed: wrong ${keyName} or a damaged file`);
  }
}

function sqlValue(value) {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'number') return String(value);
  return `'${String(value).replace(/'/g, "''")}'`;
}

function toSql(snapshot) {
  const lines = [];
  for (const table of TABLE_ORDER) {
    for (const row of snapshot.tables[table] ?? []) {
      const columns = Object.keys(row);
      lines.push(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map((column) => sqlValue(row[column])).join(', ')});`);
    }
  }
  return `${lines.join('\n')}\n`;
}

async function list(snapshot) {
  const lettersKey = process.env[LETTERS_KEY_ENV];
  for (const table of TABLE_ORDER) console.log(`${table}: ${(snapshot.tables[table] ?? []).length}`);
  for (const letter of snapshot.tables.letters ?? []) {
    const title = lettersKey ? ` ${JSON.parse(await open(letter.sealed, lettersKey, LETTERS_KEY_ENV)).title}` : '';
    console.log(`${letter.correspondence_id}  #${letter.number ?? '-'}  ${letter.status}  ${letter.sent_at ?? letter.updated_at}${title}`);
  }
}

async function main() {
  const [filePath, mode, outPath] = process.argv.slice(2);
  const keyBase64 = process.env[BACKUP_KEY_ENV];
  if (!filePath || !keyBase64) fail(USAGE);
  if (mode !== '--list' && !((mode === '--out' || mode === '--sql') && outPath)) fail(USAGE);

  const snapshot = JSON.parse(await open(readFileSync(filePath, 'utf8'), keyBase64, BACKUP_KEY_ENV));
  if (snapshot.version !== SNAPSHOT_VERSION) fail(`unsupported snapshot version ${snapshot.version}`);
  if (mode === '--list') await list(snapshot);
  else if (mode === '--out') writeFileSync(outPath, JSON.stringify(snapshot, null, 2));
  else writeFileSync(outPath, toSql(snapshot));
}

await main();
