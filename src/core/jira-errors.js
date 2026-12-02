// What Jira answered when it refused a call, in one line a person can act on.
// `failure` is { status, text } for an answer, or { error } when the call
// itself failed (the Jira tab closed, no answer in time).
import { messages } from '../config/texts.js';

const MAX = 160;
const cut = (s) => (s.length > MAX ? `${s.slice(0, MAX - 1)}…` : s);

// Jira's own words from an error body: errorMessages first, then errors.
function jiraWords(text) {
  try {
    const body = JSON.parse(text);
    const list = [...(body.errorMessages || []), ...Object.values(body.errors || {})].map(String).filter(Boolean);
    return list.join(' ');
  } catch {
    return '';
  }
}

export function explainJiraFailure(failure) {
  if (!failure) return '';
  if (failure.error) return cut(String(failure.error));
  const { status } = failure;
  if (status === 401 || status === 403) return messages.signedOut;
  if (status === 429) return messages.tooManyRequests;
  const words = jiraWords(failure.text || '');
  return cut(words ? messages.jiraAnswered(status, words) : messages.jiraAnsweredBare(status));
}
