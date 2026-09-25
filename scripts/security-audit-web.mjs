import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = process.cwd();
const ignored = new Set([
  'node_modules',
  '.git',
  '.next',
  '.mirror-sessions',
  'workers',
]);
const findings = [];

function trackedFiles() {
  try {
    return execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' })
      .split('\0')
      .filter(Boolean);
  } catch {
    return [];
  }
}

function walk(dir, result = []) {
  if (!existsSync(dir)) return result;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (ignored.has(entry.name)) continue;
    const absolute = join(dir, entry.name);
    if (entry.isDirectory()) walk(absolute, result);
    else result.push(absolute);
  }
  return result;
}

function addFinding(kind, file) {
  findings.push({ kind, file: relative(root, file) });
}

for (const file of trackedFiles()) {
  const isEnvironmentTemplate = /^\.env(?:\.[^/]+)*\.example$/.test(file);
  if (/^\.env(?:\.|$)/.test(file) && !isEnvironmentTemplate) {
    addFinding('tracked-env-file', join(root, file));
  }
  if (/\.(pem|key|p12|pfx)$/i.test(file)) {
    addFinding('tracked-private-key-file', join(root, file));
  }
}

const secretPatterns = [
  ['private-key-material', /-----BEGIN (?:RSA|OPENSSH|EC|PRIVATE) KEY-----/],
  ['github-token', /(?:ghp|github_pat|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{20,}/],
  ['supabase-secret-key', /sb_secret_[A-Za-z0-9_-]{20,}/],
];

const candidates = [
  ...trackedFiles().map((file) => join(root, file)),
  ...walk(join(root, '.next', 'static')),
];

for (const file of candidates) {
  if (!existsSync(file)) continue;
  try {
    if (!statSync(file).isFile()) continue;
    const contents = readFileSync(file, 'utf8');
    for (const [kind, pattern] of secretPatterns) {
      if (pattern.test(contents)) addFinding(kind, file);
    }
  } catch {
    // Binary or unreadable files are outside this text audit.
  }
}

const unique = [
  ...new Map(
    findings.map((item) => [`${item.kind}:${item.file}`, item])
  ).values(),
];
if (unique.length > 0) {
  console.error('Security audit found potential secret exposure:');
  for (const finding of unique)
    console.error(`- ${finding.kind}: ${finding.file}`);
  process.exitCode = 1;
} else {
  console.log(
    'Security audit passed: no tracked secret-shaped material found.'
  );
}
