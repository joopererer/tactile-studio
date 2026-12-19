import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Reproducible Shredly frozen core directory fingerprint (W2.7a/W2.7b).
 *
 * Rules:
 * - Directory: src/simulators/shredly/
 * - Ordering: lexicographical sort of relative paths (standard JS Array.prototype.sort())
 * - Path normalization: path.relative(process.cwd(), fullPath) using OS separator (Windows `\` matches W2.7a baseline)
 * - Hash input: update(relPath) + update(rawFileBytes) for each file
 * - Algorithm: SHA-256 hex digest
 *
 * NOTE: Historical W2.6 Addendum fingerprint `da56fafce2eaf31df3067438946bd9e23090368df8c24d5c4e6685dd385b7f3b`
 * was computed with an earlier unarchived script and MUST NOT be compared directly against this digest.
 */

const EXPECTED_COUNT = 40;
const EXPECTED_SHA256 = '0d5a8f5e976319cca678dbcff46a3d81945eac0ab0e801134631c6b9a4e7183a';
const CORE_DIR = path.resolve(process.cwd(), 'src', 'simulators', 'shredly');

function walk(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walk(full));
    } else {
      results.push(full);
    }
  }
  return results.sort();
}

const files = walk(CORE_DIR);
const hash = crypto.createHash('sha256');
for (const file of files) {
  const rel = path.relative(process.cwd(), file);
  hash.update(rel);
  hash.update(fs.readFileSync(file));
}
const digest = hash.digest('hex');

console.log(`CORE_DIR: src/simulators/shredly/`);
console.log(`CORE_FILES_COUNT: ${files.length} (expected ${EXPECTED_COUNT})`);
console.log(`CORE_SHA256_RELPATH_CONTENT: ${digest}`);
console.log(`EXPECTED_SHA256_W2_7A:       ${EXPECTED_SHA256}`);

const countOk = files.length === EXPECTED_COUNT;
const hashOk = digest === EXPECTED_SHA256;
console.log(`MATCH: ${countOk && hashOk ? 'PASS' : 'FAIL'}`);

if (!countOk || !hashOk) {
  process.exit(1);
}
