import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aiFailureHint, aiFailureText } from '../extension/lib/ai-errors.js';
import { buildPlan, runCommand } from '../extension/lib/orchestrator.js';

const QUOTA = 'CLI exited 3: error: Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 2h16m53s.\nAGY_ERROR: {"status":"RESOURCE_EXHAUSTED","error_code":429,"error_id":"b9e6eb2e"}';

test('each known failure gets its own message', () => {
  const cases = [
    ['CLI timed out after 120000ms', 'antigravity', /^Antigravity CLI took too long.*--model/],
    ['OpenAI API timed out after 120000ms', 'openai', /took too long.*faster model in Settings/],
    ['Native host request timed out', 'claude', /took too long/],
    [QUOTA, 'antigravity', /usage limit \(resets in 2h16m53s\)/],
    ['OpenAI API 429', 'openai', /usage limit\. /],
    ['Prompt length (30000 chars) exceeds the command-line limit on this platform.', 'antigravity', /too much to send/],
    ['OpenAI API 401', 'openai', /API key in Settings/],
    ['CLI exited 1: Not logged in · Please run /login', 'claude', /isn't signed in/],
    ['spawn agy ENOENT', 'antigravity', /could not be started/],
    ['CLI exited 127: GitHub Copilot CLI was not found.', 'copilot', /could not be started/],
    ['Native host has exited.', 'claude', /helper app/],
  ];
  for (const [msg, adapter, expected] of cases) assert.match(aiFailureHint(new Error(msg), adapter), expected, msg);
});

test('an unknown failure has no hint and points to the console', () => {
  assert.equal(aiFailureHint(new Error('CLI crashed'), 'claude'), '');
  assert.equal(aiFailureText('Grouping tabs', new Error('CLI crashed'), 'claude'), 'Grouping tabs failed. See the service-worker console for details.');
});

test('raw CLI output is not shown to the user', () => {
  assert.doesNotMatch(aiFailureHint(new Error(QUOTA), 'antigravity'), /AGY_ERROR|error_id|b9e6eb2e/);
});

const chromeApi = {
  storage: { local: { async get() { return {}; }, async set() {} } },
  tabs: { async query() { return [{ id: 1, url: 'https://a.com', title: 'A', windowId: 1, index: 0, pinned: false }]; } },
};
const failing = (msg) => ({ request: async () => { throw new Error(msg); } });

test('buildPlan and runCommand surface the reason', async () => {
  const warnings = [];
  const settings = { adapter: 'antigravity', enabledFeatures: { groupTabs: true }, staleTabDays: 14 };
  await buildPlan({ settings, chromeApi, now: 1, nativeClient: failing('CLI timed out after 120000ms'), onWarning: (w) => warnings.push(w) });
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /^Grouping tabs failed\. Antigravity CLI took too long/);
  await assert.rejects(() => runCommand('close all', { settings, chromeApi, nativeClient: failing(QUOTA) }), /usage limit/);
  await assert.rejects(() => runCommand('close all', { settings, chromeApi, nativeClient: failing('CLI crashed') }), /^Error: CLI crashed$/);
});
