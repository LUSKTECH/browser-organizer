// Antigravity CLI adapter (`agy`) — Google's successor to gemini-cli.
//
// `agy --sandbox -p "<prompt>"` runs non-interactively and prints PLAIN TEXT
// (there is no command-line JSON output mode yet), so we return the raw stdout and
// let the dispatcher's JSON parser extract the JSON the prompt asked for. The
// prompt is the value of `-p`, delivered via promptFlag so an Advanced extra flag
// can't be swallowed as -p's value.
//
// SECURITY: agy is an agentic CLI. We run it with `--sandbox` (terminal
// restrictions) and deliberately do NOT pass `--dangerously-skip-permissions`,
// so a prompt-injected tab title cannot get tools auto-approved. Auth uses the
// user's persisted `agy` login (subscription) or, if set, GEMINI_API_KEY /
// ANTIGRAVITY_API_KEY — never an inline key.

import { makeCliAdapter } from './cli-adapter.js';
import { extraArgs, DEFAULT_TIMEOUT } from '../config.js';

const ARGS_ENV = 'BROWSER_ORGANIZER_ANTIGRAVITY_ARGS';

const cliAdapter = makeCliAdapter({
  name: 'antigravity',
  cmdEnv: 'BROWSER_ORGANIZER_ANTIGRAVITY_CMD',
  defaultCmd: 'agy',
  argsEnv: ARGS_ENV,
  defaultArgs: ['--sandbox'],
  promptFlag: '-p',
  authEnv: ['GEMINI_API_KEY', 'ANTIGRAVITY_API_KEY'],
  allowedExtraFlags: { '--model': 'value', '--effort': 'value' },
});

// Sorting tabs is a light task, but agy's default reasoning effort can take minutes on it and
// hit the timeout. Ask for low effort unless the user (or the operator's env override) chose
// their own flags: agy rejects --effort low next to e.g. --model gemini-4-hydrogen-high.
const LOW_EFFORT = ['--effort', 'low'];
const FLAG_REJECTED = /^CLI exited \d+: (?:error: )?(?:flags? provided but not defined: -+effort|invalid model selection)/i;

function choseOwnFlags(extra) {
  return !!process.env[ARGS_ENV] || extra.some((a) => /^--(model|effort)(=|$)/.test(a));
}

export const antigravityAdapter = {
  ...cliAdapter,
  async run(prompt, opts = {}) {
    const extra = extraArgs(opts);
    if (choseOwnFlags(extra)) return cliAdapter.run(prompt, opts);
    const budget = opts.timeoutMs ?? DEFAULT_TIMEOUT;
    const started = Date.now();
    try {
      return await cliAdapter.run(prompt, { ...opts, cli: { ...opts.cli, extraArgs: [...extra, ...LOW_EFFORT] } });
    } catch (err) {
      // agy before 1.1.5 has no --effort, and some models have no low setting. agy rejects both
      // before doing any work, so run again with its own default, in the time that is left.
      const timeoutMs = budget - (Date.now() - started);
      if (!FLAG_REJECTED.test(String(err && err.message)) || timeoutMs <= 0) throw err;
      return cliAdapter.run(prompt, { ...opts, timeoutMs });
    }
  },
};

export const resolveCommand = antigravityAdapter.resolveCommand;
