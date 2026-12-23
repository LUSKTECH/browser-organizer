import { test } from 'node:test';
import assert from 'node:assert/strict';
import { antigravityAdapter, resolveCommand } from '../native-host/adapters/antigravity.js';
import { makeFakeSpawn } from './helpers/fake-spawn.js';

test('run passes prompt last, sandboxed, without auto-approving tools', async () => {
  let seen = null;
  const spawnFn = makeFakeSpawn((stdin, command, args) => { seen = { command, args }; return { stdout: '  {"groups":[]}\n' }; });
  const out = await antigravityAdapter.run('PROMPT', { spawnFn });
  assert.equal(out, '{"groups":[]}'); // trimmed, returned raw (JSON extracted downstream)
  assert.equal(seen.args[seen.args.length - 1], 'PROMPT');
  assert.ok(seen.args.includes('--sandbox'));
  assert.ok(seen.args.includes('-p'));
  assert.ok(!seen.args.includes('--dangerously-skip-permissions')); // tools not auto-approved
});

test('BROWSER_ORGANIZER_ANTIGRAVITY_ARGS overrides the flags (prompt still last)', async () => {
  const prev = process.env.BROWSER_ORGANIZER_ANTIGRAVITY_ARGS;
  process.env.BROWSER_ORGANIZER_ANTIGRAVITY_ARGS = '--print --sandbox';
  let seen = null;
  const spawnFn = makeFakeSpawn((stdin, command, args) => { seen = args; return { stdout: '{}' }; });
  await antigravityAdapter.run('PROMPT', { spawnFn });
  // The prompt flag (-p) is appended adjacent to the prompt, after the overridden
  // flags, so an extra flag can never be swallowed as -p's value.
  assert.deepEqual(seen, ['--print', '--sandbox', '-p', 'PROMPT']);
  if (prev === undefined) delete process.env.BROWSER_ORGANIZER_ANTIGRAVITY_ARGS; else process.env.BROWSER_ORGANIZER_ANTIGRAVITY_ARGS = prev;
});

test('health returns the CLI version', async () => {
  const spawnFn = makeFakeSpawn(() => ({ stdout: 'agy 0.4.2\n' }));
  const r = await antigravityAdapter.health({ spawnFn });
  assert.match(r.version, /0\.4\.2/);
});

test('run rejects on non-zero exit with stderr', async () => {
  const spawnFn = makeFakeSpawn(() => ({ stderr: 'boom', code: 1 }));
  await assert.rejects(() => antigravityAdapter.run('x', { spawnFn }), /boom/);
});

test('resolveCommand defaults to agy and honors the env override', () => {
  const prev = process.env.BROWSER_ORGANIZER_ANTIGRAVITY_CMD;
  delete process.env.BROWSER_ORGANIZER_ANTIGRAVITY_CMD;
  assert.equal(resolveCommand(), 'agy');
  process.env.BROWSER_ORGANIZER_ANTIGRAVITY_CMD = '/opt/agy/bin/agy';
  assert.equal(resolveCommand(), '/opt/agy/bin/agy');
  if (prev === undefined) delete process.env.BROWSER_ORGANIZER_ANTIGRAVITY_CMD; else process.env.BROWSER_ORGANIZER_ANTIGRAVITY_CMD = prev;
});

test('extra flags go before -p so the prompt stays the -p value (no splice)', async () => {
  let seen = null;
  const spawnFn = makeFakeSpawn((s, c, args) => { seen = args; return { stdout: '{}' }; });
  await antigravityAdapter.run('PROMPT', { spawnFn, cli: { extraArgs: ['--model', 'gemini-x'] } });
  assert.deepEqual(seen, ['--sandbox', '--model', 'gemini-x', '-p', 'PROMPT']);
});

test('run rejects a dash-leading prompt before spawning (prompt-flag adapter)', async () => {
  let called = false;
  const spawnFn = makeFakeSpawn(() => { called = true; return { stdout: '{}' }; });
  await assert.rejects(() => antigravityAdapter.run('--approval-mode=yolo', { spawnFn }), /must not start with "-"/);
  assert.equal(called, false);
});

// Runs once per spawn, recording argv; `reply` gets the args and returns the fake child's result.
function recordRuns(reply = () => ({ stdout: '{}' })) {
  const runs = [];
  return { runs, spawnFn: makeFakeSpawn((s, c, args) => { runs.push(args); return reply(args); }) };
}

test('asks for low effort by default', async () => {
  const { runs, spawnFn } = recordRuns();
  await antigravityAdapter.run('PROMPT', { spawnFn });
  assert.deepEqual(runs, [['--sandbox', '--effort', 'low', '-p', 'PROMPT']]);
});

test("the user's own --model or --effort replaces the low-effort default", async () => {
  for (const extra of [['--model', 'gemini-x-high'], ['--model=gemini-x-high'], ['--effort', 'high'], ['--effort=high']]) {
    const { runs, spawnFn } = recordRuns();
    await antigravityAdapter.run('PROMPT', { spawnFn, cli: { extraArgs: extra } });
    assert.deepEqual(runs, [['--sandbox', ...extra, '-p', 'PROMPT']]);
  }
});

test('retries once without --effort when agy rejects the flag', async () => {
  for (const stderr of ['flags provided but not defined: -effort', 'error: invalid model selection: --effort=low']) {
    const { runs, spawnFn } = recordRuns((args) => (args.includes('--effort') ? { stderr, code: 1 } : { stdout: 'fine' }));
    assert.equal(await antigravityAdapter.run('PROMPT', { spawnFn }), 'fine');
    assert.deepEqual(runs[1], ['--sandbox', '-p', 'PROMPT']);
  }
});

test('the retry only gets the time that is left', async () => {
  // Rejected after 200ms of a 500ms budget; the retry needs 450ms, so it must time out.
  const { runs, spawnFn } = recordRuns((args) => (args.includes('--effort')
    ? { stderr: 'flags provided but not defined: -effort', code: 1, delay: 200 }
    : { stdout: 'late', delay: 450 }));
  await assert.rejects(() => antigravityAdapter.run('PROMPT', { spawnFn, timeoutMs: 500 }), /timed out/);
  assert.equal(runs.length, 2);
});

test('does not retry a runtime failure that merely mentions effort', async () => {
  const { runs, spawnFn } = recordRuns(() => ({ stderr: 'error: server overloaded while running with effort low', code: 3 }));
  await assert.rejects(() => antigravityAdapter.run('PROMPT', { spawnFn }), /overloaded/);
  assert.equal(runs.length, 1);
});

test('does not retry other failures (quota, timeout)', async () => {
  const quota = recordRuns(() => ({ stderr: 'Individual quota reached.', code: 3 }));
  await assert.rejects(() => antigravityAdapter.run('PROMPT', { spawnFn: quota.spawnFn }), /quota/);
  assert.equal(quota.runs.length, 1);
  const slow = recordRuns(() => ({ stdout: '{}', delay: 200 }));
  await assert.rejects(() => antigravityAdapter.run('PROMPT', { spawnFn: slow.spawnFn, timeoutMs: 20 }), /timed out/);
  assert.equal(slow.runs.length, 1);
});
