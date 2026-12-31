// Normalizes release asset names and rewrites the release body so each
// platform has a clear, labelled section with direct download links.
//
// Asset names become:
//   Telegram-Drive-Android-<version>.apk
//   Telegram-Drive-Windows-<version>-x64-setup.exe / -x64.msi
//   Telegram-Drive-Linux-<version>-x86_64.AppImage / -amd64.deb / -x86_64.rpm
//   Telegram-Drive-macOS-<version>-arm64.dmg / -arm64.app.tar.gz
// Signature files keep the same name plus ".sig". latest.json keeps its name
// because the in-app updater fetches it from a fixed URL.
import { execSync } from 'node:child_process';

const version = process.env.RELEASE_VERSION || process.argv[2];
const repo = process.env.GITHUB_REPOSITORY || process.argv[3];
const token = process.env.GITHUB_TOKEN;

if (!version || !/^\d+\.\d+\.\d+$/.test(version)) {
  console.error(`Bad release version: ${version}`);
  process.exit(1);
}
if (!repo || !token) {
  console.error('GITHUB_REPOSITORY and GITHUB_TOKEN are required.');
  process.exit(1);
}

const tag = `v${version}`;
const api = `https://api.github.com/repos/${repo}`;
const headers = {
  Authorization: `Bearer ${token}`,
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
  'User-Agent': 'telegram-drive-release',
};

async function gh(path, options = {}) {
  const method = options.method || 'GET';
  const maxAttempts = 5;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let failure;
    try {
      const res = await fetch(`${api}${path}`, {
        ...options,
        headers: {
          ...headers,
          ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        },
      });
      if (res.ok) {
        if (res.status === 204) return null;
        const text = await res.text();
        return text ? JSON.parse(text) : null;
      }
      const detail = await res.text();
      failure = new Error(`${method} ${path} -> ${res.status}`);
      failure.status = res.status;
      failure.detail = detail;
    } catch (e) {
      failure = e;
    }
    // GitHub sometimes returns 5xx or 429 for one call under load.
    // Retry with backoff; rename and release-body updates are safe to repeat.
    const transient = failure?.status === undefined || failure.status >= 500 || failure.status === 429;
    if (!transient || attempt === maxAttempts) throw failure;
    const wait = Math.min(1000 * 2 ** (attempt - 1), 8000);
    console.warn(`${method} ${path} failed (${failure.status ?? failure.message}); retry ${attempt}/${maxAttempts - 1} in ${wait}ms`);
    await new Promise((resolve) => setTimeout(resolve, wait));
  }
}

/** Map a raw build asset name to a clear, platform-labelled name. */
function targetName(name) {
  if (name === 'latest.json') return name;

  const isSig = name.endsWith('.sig');
  const base = isSig ? name.slice(0, -4) : name;
  let mapped = null;

  if (base.endsWith('.apk')) {
    mapped = `Telegram-Drive-Android-${version}.apk`;
  } else if (base.endsWith('.exe')) {
    mapped = `Telegram-Drive-Windows-${version}-x64-setup.exe`;
  } else if (base.endsWith('.msi')) {
    mapped = `Telegram-Drive-Windows-${version}-x64.msi`;
  } else if (base.endsWith('.AppImage')) {
    mapped = `Telegram-Drive-Linux-${version}-x86_64.AppImage`;
  } else if (base.endsWith('.deb')) {
    mapped = `Telegram-Drive-Linux-${version}-amd64.deb`;
  } else if (base.endsWith('.rpm')) {
    mapped = `Telegram-Drive-Linux-${version}-x86_64.rpm`;
  } else if (base.endsWith('.dmg')) {
    const arch = /aarch64|arm64/i.test(base) ? 'arm64' : 'x64';
    mapped = `Telegram-Drive-macOS-${version}-${arch}.dmg`;
  } else if (base.endsWith('.app.tar.gz')) {
    const arch = /aarch64|arm64/i.test(base) ? 'arm64' : 'x64';
    mapped = `Telegram-Drive-macOS-${version}-${arch}.app.tar.gz`;
  }

  if (!mapped) return name;
  return isSig ? `${mapped}.sig` : mapped;
}

function formatSize(bytes) {
  if (!bytes) return '';
  const mb = bytes / (1024 * 1024);
  return mb >= 1 ? ` · ${mb.toFixed(1)} MB` : ` · ${(bytes / 1024).toFixed(0)} KB`;
}

function describe(name) {
  if (/Android.*\.apk$/.test(name)) return 'Android 8.0+ phones and tablets';
  if (/Windows.*-setup\.exe$/.test(name)) return 'Windows 10/11 · 64-bit installer';
  if (/Windows.*\.msi$/.test(name)) return 'Windows 10/11 · 64-bit MSI package';
  if (/Linux.*\.AppImage$/.test(name)) return 'Most Linux distributions · x86_64 · portable';
  if (/Linux.*\.deb$/.test(name)) return 'Debian / Ubuntu · amd64';
  if (/Linux.*\.rpm$/.test(name)) return 'Fedora / RHEL · x86_64';
  if (/macOS.*\.dmg$/.test(name)) return 'Apple Silicon (M1 and newer) · disk image';
  if (/macOS.*\.app\.tar\.gz$/.test(name)) return 'Apple Silicon (M1 and newer) · app archive';
  return '';
}

function buildChangelog() {
  let previous = '';
  try {
    const tags = execSync('git tag --list "v*" --sort=-v:refname', {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .split(/\r?\n/)
      .map((t) => t.trim())
      .filter(Boolean)
      .filter((t) => t !== tag);
    previous = tags[0] || '';
  } catch {
    previous = '';
  }

  let raw = '';
  try {
    const range = previous ? `${previous}..HEAD` : 'HEAD';
    raw = execSync(`git log ${range} --no-merges --pretty=format:%s`, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    raw = '';
  }

  const commits = raw ? raw.split(/\r?\n/).filter(Boolean) : [];
  const features = [];
  const fixes = [];
  const others = [];
  for (const subject of commits) {
    if (/^(feat|feature)(\([^)]*\))?!?:/i.test(subject)) {
      features.push(subject.replace(/^(feat|feature)(\([^)]*\))?!?:\s*/i, ''));
    } else if (/^fix(\([^)]*\))?!?:/i.test(subject)) {
      fixes.push(subject.replace(/^fix(\([^)]*\))?!?:\s*/i, ''));
    } else if (!/^chore(\(release\)|\(ci\))?!?:/i.test(subject)) {
      others.push(subject);
    }
  }

  const sections = [];
  if (features.length) sections.push({ title: 'New features', items: features });
  if (fixes.length) sections.push({ title: 'Bug fixes', items: fixes });
  if (others.length) sections.push({ title: 'Other changes', items: others });
  return { sections, previous };
}

try {
  const release = await gh(`/releases/tags/${encodeURIComponent(tag)}`);
  const assets = release.assets || [];
  const renameMap = {};

  for (const asset of assets) {
    const newName = targetName(asset.name);
    if (newName === asset.name) continue;
    renameMap[asset.name] = newName;
    await gh(`/releases/assets/${asset.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ name: newName }),
    });
    console.log(`Renamed ${asset.name} -> ${newName}`);
  }

  const updated = await gh(`/releases/tags/${encodeURIComponent(tag)}`);
  const finalAssets = updated.assets || [];

  // Keep latest.json's download URLs in sync with the renamed assets so the
  // in-app updater can actually fetch the new binaries.
  const latestAsset = finalAssets.find((a) => a.name === 'latest.json');
  if (latestAsset) {
    try {
      const r = await fetch(latestAsset.browser_download_url);
      if (!r.ok) throw new Error(`fetch latest.json -> ${r.status}`);
      const json = await r.json();
      let changed = false;
      if (json && json.platforms && typeof json.platforms === 'object') {
        for (const key of Object.keys(json.platforms)) {
          const p = json.platforms[key];
          if (!p || typeof p.url !== 'string') continue;
          try {
            const u = new URL(p.url);
            const base = u.pathname.split('/').pop();
            if (!base) continue;
            const mapped = targetName(base);
            const assetExists = finalAssets.some((a) => a.name === mapped);
            if (mapped !== base && assetExists) {
              u.pathname = u.pathname.slice(0, u.pathname.length - base.length) + mapped;
              p.url = u.toString();
              changed = true;
            }
          } catch {}
        }
      }
      if (changed) {
        // Delete the old asset, then upload the updated one.
        await gh(`/releases/assets/${latestAsset.id}`, { method: 'DELETE' });
        const uploadUrl = (updated.upload_url || release.upload_url || '').replace(/\{.*$/, '');
        const uploadRes = await fetch(`${uploadUrl}?name=latest.json`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/vnd.github+json',
            'Content-Type': 'application/json',
            'X-GitHub-Api-Version': '2022-11-28',
            'User-Agent': 'telegram-drive-release',
          },
          body: JSON.stringify(json, null, 2),
        });
        if (!uploadRes.ok) {
          const detail = await uploadRes.text();
          throw new Error(`upload latest.json -> ${uploadRes.status}: ${detail}`);
        }
        console.log('Updated latest.json download URLs to renamed assets.');
      }
    } catch (e) {
      console.warn(`Could not update latest.json URLs: ${e.message}`);
    }
  }

  const groups = [
    {
      title: 'Android',
      match: (n) => /^Telegram-Drive-Android-.*\.apk$/.test(n),
    },
    {
      title: 'Windows',
      match: (n) => /^Telegram-Drive-Windows-.*\.(exe|msi)$/.test(n),
    },
    {
      title: 'Linux',
      match: (n) => /^Telegram-Drive-Linux-.*\.(AppImage|deb|rpm)$/.test(n),
    },
    {
      title: 'macOS',
      match: (n) => /^Telegram-Drive-macOS-.*\.(dmg|app\.tar\.gz)$/.test(n),
    },
  ];

  const lines = [
    `## Telegram Drive ${tag}`,
    '',
    'Pick the download for your device. Each file name shows the platform, version, and architecture.',
    '',
  ];

  for (const group of groups) {
    const items = finalAssets
      .filter((a) => group.match(a.name))
      .sort((a, b) => a.name.localeCompare(b.name));
    if (!items.length) continue;
    lines.push(`### ${group.title}`, '');
    for (const a of items) {
      lines.push(`- [${a.name}](${a.browser_download_url}) — ${describe(a.name)}${formatSize(a.size)}`);
    }
    lines.push('');
  }

  const { sections } = buildChangelog();
  if (sections.length) {
    lines.push('### Release notes', '');
    for (const section of sections) {
      lines.push(`**${section.title}**`);
      for (const item of section.items) lines.push(`- ${item}`);
      lines.push('');
    }
  } else {
    lines.push('Maintenance and stability improvements.', '');
  }

  lines.push(
    '---',
    '',
    '`latest.json` and `*.sig` files are for in-app updates. Keep their names unchanged.'
  );

  await gh(`/releases/${release.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ body: lines.join('\n') }),
  });

  console.log(`Release ${tag} updated with grouped platform downloads.`);
} catch (err) {
  if (err.status === 404) {
    console.log(`Release ${tag} was not found; nothing to finalize.`);
    process.exit(0);
  }
  console.error(err.message);
  if (err.detail) console.error(err.detail);
  process.exit(1);
}
