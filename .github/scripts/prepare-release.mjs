// Sets the app version for a release build and builds release notes from the
// commits since the last release tag. Writes notes as a step output "body".
import { execSync } from 'node:child_process';
import fs from 'node:fs';

const version = process.argv[2];
if (!version || !/^\d+\.\d+\.\d+$/.test(version)) {
  console.error(`Bad version: ${version}`);
  process.exit(1);
}

function replaceFirst(file, pattern, replacement) {
  const text = fs.readFileSync(file, 'utf8');
  if (!pattern.test(text)) {
    throw new Error(`Pattern not found in ${file}`);
  }
  fs.writeFileSync(file, text.replace(pattern, replacement));
}

// package.json, tauri.conf.json
replaceFirst('app/package.json', /("version":\s*")[^"]+(")/, `$1${version}$2`);
replaceFirst('app/src-tauri/tauri.conf.json', /("version":\s*")[^"]+(")/, `$1${version}$2`);
// Cargo.toml ([package] version) and Cargo.lock (app package version)
replaceFirst('app/src-tauri/Cargo.toml', /(version\s*=\s*")[^"]+(")/, `$1${version}$2`);
replaceFirst(
  'app/src-tauri/Cargo.lock',
  /(name = "app"\r?\nversion = ")[^"]+(")/,
  `$1${version}$2`
);
// package-lock.json (top-level and root package version)
const lock = JSON.parse(fs.readFileSync('app/package-lock.json', 'utf8'));
lock.version = version;
if (lock.packages && lock.packages['']) lock.packages[''].version = version;
fs.writeFileSync('app/package-lock.json', JSON.stringify(lock, null, 2) + '\n');

let lastTag = '';
try {
  lastTag = execSync('git describe --tags --abbrev=0 --match "v*"', {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();
} catch {
  // No earlier release tag.
}

const range = lastTag ? `${lastTag}..HEAD` : 'HEAD';
const raw = execSync(`git log ${range} --no-merges --pretty=format:%s`, {
  encoding: 'utf8',
}).trim();
const commits = raw ? raw.split(/\r?\n/).filter(Boolean) : [];

const features = [];
const fixes = [];
const others = [];
for (const subject of commits) {
  if (/^(feat|feature)(\([^)]*\))?!?:/i.test(subject)) {
    features.push(subject.replace(/^(feat|feature)(\([^)]*\))?!?:\s*/i, ''));
  } else if (/^fix(\([^)]*\))?!?:/i.test(subject)) {
    fixes.push(subject.replace(/^fix(\([^)]*\))?!?:\s*/i, ''));
  } else {
    others.push(subject);
  }
}

const lines = [`## Telegram Drive v${version}`, ''];
if (features.length) {
  lines.push('### New Features', ...features.map((s) => `- ${s}`), '');
}
if (fixes.length) {
  lines.push('### Bug Fixes', ...fixes.map((s) => `- ${s}`), '');
}
if (others.length) {
  lines.push('### Other Changes', ...others.map((s) => `- ${s}`), '');
}
if (!commits.length) {
  lines.push('Maintenance and stability improvements.', '');
}
lines.push(
  '### Downloads',
  '- **Windows:** Telegram Drive_%_x64-setup.exe',
  '- **Linux:** Telegram Drive_%_amd64.AppImage',
  '- **macOS:** Telegram Drive_%_aarch64.dmg'
);

const body = lines.join('\n');
if (process.env.GITHUB_OUTPUT) {
  fs.appendFileSync(process.env.GITHUB_OUTPUT, `body<<EOF_RELEASE_NOTES\n${body}\nEOF_RELEASE_NOTES\n`);
} else {
  console.log(body);
}
