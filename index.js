'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { install, version } = require('./release');

const policies = new Map([
  ['default', []], ['strict', ['--strict']],
  ['graph', ['--strict=graph']], ['assembly', ['--strict=assembly']],
]);

function resolveInput(root, name, value) {
  if (!value || /[\0\r\n]/.test(value)) throw new Error('Missing or invalid input ' + name + '.');
  try {
    const file = fs.realpathSync(path.resolve(root, value));
    const rel = path.relative(root, file);
    if (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel) && fs.statSync(file).isFile()) {
      return file;
    }
  } catch { /* Do not echo paths from the caller. */ }
  throw new Error(name + ' must reference a regular file inside GITHUB_WORKSPACE.');
}

function inputs(env) {
  const policy = env.INPUT_POLICY ?? 'default';
  if (!policies.has(policy)) throw new Error('Choose default, strict, graph or assembly for policy.');
  const root = fs.realpathSync(env.GITHUB_WORKSPACE);
  const files = ['source-a', 'source-b', 'merged'].map(name =>
    resolveInput(root, name, env['INPUT_' + name.toUpperCase()]));
  return { files, policy };
}

function verify(exe, dir, { files, policy }) {
  const report = path.join(dir, 'report.json');
  const fd = fs.openSync(report, 'wx', 0o600);
  let result;
  try {
    result = spawnSync(exe, ['verify', ...files, '--json', ...policies.get(policy)], {
      cwd: dir, stdio: ['ignore', fd, 'ignore'], timeout: 300000,
      env: process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {},
    });
  } finally {
    fs.closeSync(fd);
  }
  if (result.status === 2) throw new Error('Invalid SBOMs. Check CycloneDX 1.6 JSON, roots and references with sbomguard inspect.');
  if (![0, 1].includes(result.status)) throw new Error('CLI execution failed or timed out. Check runner compatibility.');
  const data = JSON.parse(fs.readFileSync(report, 'utf8'));
  const status = data.coverage?.status;
  if (data.report_version !== 5 || data.exit_code !== result.status ||
      !['Pass', 'Review', 'Inconsistent'].includes(data.verdict) ||
      !Array.isArray(data.findings) || !/^[a-z_]+$/.test(String(status)) || typeof status !== 'string') {
    throw new Error('Unexpected SBOMGuard report format.');
  }
  return { verdict: data.verdict, findings: data.findings.length, coverage: status, report, 'exit-code': result.status };
}

function publish(env, values) {
  const lines = Object.entries(values).map(([k, v]) => {
    if (/[\r\n]/.test(String(v))) throw new Error('Unsafe output path.');
    return k + '=' + v + '\n';
  });
  fs.appendFileSync(env.GITHUB_OUTPUT, lines.join(''));
}

async function run(env, installer = install) {
  const config = inputs(env);
  const dir = fs.mkdtempSync(path.join(env.RUNNER_TEMP, 'sbomguard-'));
  const tools = fs.mkdirSync(path.join(dir, 'cli'), { recursive: true });
  let out;
  try {
    const exe = await installer(tools);
    out = verify(exe, dir, config);
  } finally {
    fs.rmSync(tools, { recursive: true, force: true });
  }

  const blocked = out['exit-code'] === 1;
  const summary = [
    '### SBOMGuard ' + version + ' · ' + (blocked ? 'Blocked' : 'Allowed'),
    '', '| Verdict | Policy | Findings | Link coverage |', '| --- | --- | ---: | --- |',
    '| ' + [out.verdict, config.policy, out.findings, out.coverage].join(' | ') + ' |', '',
  ];
  if (out.coverage !== 'complete') summary.push('Some links could not be checked. Inspect the JSON report.', '');
  if (env.GITHUB_STEP_SUMMARY) fs.appendFileSync(env.GITHUB_STEP_SUMMARY, summary.join('\n'));
  publish(env, out);
  console.log('SBOMGuard ' + version + ' · ' + out.verdict + ' · ' + out.findings + ' finding(s) · ' + out.coverage + ' coverage');
  if (blocked) console.log('::error::SBOMGuard blocked this merge under the ' + config.policy + ' policy. See the JSON report.');
  return out['exit-code'];
}

if (require.main === module) {
  run(process.env).then(code => { process.exitCode = code; }).catch(error => {
    // Never pass raw CLI diagnostics or arbitrary file contents to the runner.
    const reason = error.constructor === Error && !error.code && !/[\r\n]/.test(error.message)
      ? error.message : 'Unable to complete verification. Check runner paths and permissions.';
    console.log('::error::' + reason);
    publish(process.env, { 'exit-code': 2 });
    process.exitCode = 2;
  });
}

module.exports = { inputs, run, verify };
