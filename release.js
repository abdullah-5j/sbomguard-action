'use strict';

const { createHash } = require('node:crypto');
const { writeFileSync, chmodSync } = require('node:fs');
const { join } = require('node:path');
const { spawnSync } = require('node:child_process');

// Pin the archive digest in the Action revision, independent of the download.
const version = '1.0.0';
const assets = new Map([
  ['linux-x64', ['x86_64-unknown-linux-gnu', '405aa935af7714a13e6ba3a6135b1969cd45f8dc37dba04c86766aea7fe63730']],
  ['linux-arm64', ['aarch64-unknown-linux-gnu', 'a9d313c6154ccf2746966d885ef19b3e7a32fe93402a81e55da3b2ddbcff71e5']],
  ['darwin-x64', ['x86_64-apple-darwin', 'b8b95700e87de5ce7d62e2a75d4ec29fcaebc1f7315f8a7272247ff9070b8120']],
  ['darwin-arm64', ['aarch64-apple-darwin', 'd609c12a0fe7f31607f641c8ada6b85ce1e174e37cb696ce91eb3ac0c394bf75']],
  ['win32-x64', ['x86_64-pc-windows-msvc', 'e6c7e30bba9851c4e60bab013c29921577af9557c33c3a8d071e8d26689e2ce5']],
]);

async function install(dir, download = fetch) {
  const asset = assets.get(process.platform + '-' + process.arch);
  if (!asset) throw new Error('Unsupported OS or CPU. See the supported runners in the README.');
  const [target, digest] = asset;
  const windows = process.platform === 'win32';
  const base = 'sbomguard-' + version + '-' + target;
  const archive = base + (windows ? '.zip' : '.tar.gz');
  const url = 'https://github.com/abdullah-5j/SBOMGuard/releases/download/v' + version + '/' + archive;
  const bytes = await (async () => {
    const response = await download(url, { signal: AbortSignal.timeout(60000) });
    if (!response.ok) throw new Error();
    return Buffer.from(await response.arrayBuffer());
  })().catch(() => { throw new Error('Could not download SBOMGuard from GitHub Releases. Check network access.'); });
  if (createHash('sha256').update(bytes).digest('hex') !== digest) {
    throw new Error('SBOMGuard archive failed SHA-256 verification.');
  }
  writeFileSync(join(dir, archive), bytes, { flag: 'wx' });
  const member = windows ? 'sbomguard.exe' : base + '/sbomguard';
  const tar = windows ? join(process.env.SystemRoot, 'System32', 'tar.exe') : '/usr/bin/tar';
  const result = spawnSync(tar, ['-xf', archive, member], {
    cwd: dir, stdio: 'ignore', timeout: 30000, env: windows ? { SystemRoot: process.env.SystemRoot } : { PATH: '/usr/bin:/bin' },
  });
  if (result.status !== 0) throw new Error('Could not extract the verified CLI with system tar.');
  const exe = join(dir, member);
  if (!windows) chmodSync(exe, 0o700);
  return exe;
}

module.exports = { install, version };
