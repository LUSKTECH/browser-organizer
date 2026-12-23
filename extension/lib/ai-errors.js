import { backendInfo, isNativeHostError } from './onboarding.js';

// Where the user picks a lighter model, per backend.
function fasterModelTip(adapter) {
  if (adapter === 'openai') return 'Try a faster model in Settings, or fewer items at a time.';
  if (adapter === 'ollama') return 'Try a smaller model, or fewer items at a time.';
  return 'Try a faster model (Settings → Advanced → Extra CLI flags, for example --model <name>), or fewer items at a time.';
}

// Turns a failed AI request into one sentence the user can act on, or '' when the cause is unknown.
// The raw error is never echoed: CLI stderr can hold ids, paths and JSON. It stays in the console.
export function aiFailureHint(err, adapter) {
  const e = String((err && err.message) || err || '');
  const name = backendInfo(adapter).label;
  if (/timed out/i.test(e)) return `${name} took too long to answer. ${fasterModelTip(adapter)}`;
  if (/quota|rate.?limit|usage limit|resource_exhausted|\b429\b/i.test(e)) {
    const reset = e.match(/resets? in ((?:\d+[dhms]\s?)+)/i);
    return `${name} has reached its usage limit${reset ? ` (resets in ${reset[1].trim()})` : ''}. Wait for it to reset, or choose another backend in Settings.`;
  }
  if (/exceeds the command-line limit/i.test(e)) return `That is too much to send to ${name} at once. Try one window, or fewer items at a time.`;
  if (/\b401\b|unauthori[sz]ed|not (?:logged|signed) in|please (?:log|sign) in|api key not set/i.test(e)) {
    return `${name} isn't signed in. ${adapter === 'openai' ? 'Check your API key in Settings.' : 'Sign in from a terminal, then try again.'}`;
  }
  if (/ENOENT|exited 127\b/.test(e)) return `${name} could not be started. Check that it is installed, or choose another backend in Settings.`;
  if (e && isNativeHostError(e)) return 'Could not reach the helper app. Reload the extension and try again.';
  return '';
}

export function aiFailureText(what, err, adapter) {
  return `${what} failed. ${aiFailureHint(err, adapter) || 'See the service-worker console for details.'}`;
}
