'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { inputs, run } = require('../index');
const { install } = require('../release');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'sbomguard tests '));
test.after(() => fs.rmSync(temp, { recursive: true, force: true }));
function config(name = 'review', policy = 'default') {
  const dir = fs.mkdtempSync(path.join(temp, 'job-'));
  return {
    GITHUB_WORKSPACE: __dirname, RUNNER_TEMP: dir,
    GITHUB_OUTPUT: path.join(dir, 'output'), GITHUB_STEP_SUMMARY: path.join(dir, 'summary'),
    'INPUT_SOURCE-A': name + '/a.json', 'INPUT_SOURCE-B': name + '/b.json',
    INPUT_MERGED: name + (name === 'wrapper' ? '/wrapped.json' : '/merged.json'), INPUT_POLICY: policy,
  };
}

test('reject missing, directory, escaping or malformed inputs before download', () => {
  for (const value of ['', '.', '../index.js', 'review/a.json\nx=y', 'missing']) {
    assert.throws(() => inputs({ ...config(), INPUT_MERGED: value }), /merged/);
  }
  assert.throws(() => inputs(config('review', '--html')), /policy/);
});

test('reject a symlink to another directory outside the checkout', () => {
  const dir = fs.mkdtempSync(path.join(temp, 'checkout-'));
  fs.symlinkSync(__dirname, path.join(dir, 'escape'), 'junction');
  assert.throws(() => inputs({ ...config(), GITHUB_WORKSPACE: dir, 'INPUT_SOURCE-A': 'escape/review/a.json' }), /source-a/);
});

test('reject changed archives and network errors before extraction', async () => {
  const dir = fs.mkdtempSync(path.join(temp, 'download-'));
  await assert.rejects(install(dir, async () => new Response('tampered')), /SHA-256/);
  await assert.rejects(install(dir, async () => new Response('', { status: 404 })), /download/);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('use the published CLI with real CycloneDX merges', async t => {
  const exe = await install(temp);
  for (const [name, policy, verdict, exit, codes] of [
    ['clean', 'strict', 'Pass', 0, []],
    ['review', 'default', 'Review', 0, ['SG008', 'SG009']],
    ['review', 'strict', 'Review', 1, ['SG008', 'SG009']],
    ['redirect', 'default', 'Inconsistent', 1, ['SG005', 'SG007']],
    ['wrapper', 'graph', 'Review', 1],
    ['wrapper', 'assembly', 'Review', 0],
  ]) {
    await t.test(name + ' / ' + policy, async () => {
      const env = config(name, policy);
      assert.equal(await run(env, async () => exe), exit);
      const output = fs.readFileSync(env.GITHUB_OUTPUT, 'utf8').trim().split('\n');
      const report = JSON.parse(fs.readFileSync(output.find(v => v.startsWith('report=')).slice(7), 'utf8'));
      assert.equal(report.verdict, verdict);
      assert.equal(report.exit_code, exit);
      assert.ok(output.includes('verdict=' + verdict));
      assert.ok(output.includes('exit-code=' + exit));
      assert.ok(output.includes('findings=' + report.findings.length));
      assert.ok(output.includes('coverage=' + report.coverage.status));
      if (codes) assert.deepEqual(report.findings.map(f => f.code).sort(), codes);
      const summary = fs.readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8');
      assert.doesNotMatch(summary, /receipt|checkout|catalog/);
      assert.ok(summary.includes(verdict));
    });
  }
  await t.test('invalid JSON fails even under default policy', async () => {
    const env = { ...config(), INPUT_MERGED: 'action.test.js' };
    await assert.rejects(run(env, async () => exe), /Invalid SBOM/);
    assert.equal(fs.existsSync(env.GITHUB_OUTPUT), false);
  });
  await t.test('pass filenames with spaces and shell metacharacters literally', async () => {
    const dir = fs.mkdtempSync(path.join(temp, 'workspace-'));
    fs.cpSync(path.join(__dirname, 'review'), path.join(dir, 'a $() ; b'), { recursive: true });
    assert.equal(await run({ ...config('a $() ; b'), GITHUB_WORKSPACE: dir }, async () => exe), 0);
  });
});
