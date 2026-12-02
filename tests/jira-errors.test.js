import { test } from 'node:test';
import assert from 'node:assert/strict';
import { explainJiraFailure } from '../src/core/jira-errors.js';

test('what Jira answered, in a line a person can act on', () => {
  assert.match(explainJiraFailure({ status: 429, text: '' }), /429/);
  assert.match(explainJiraFailure({ status: 401, text: '' }), /sign in/i);
  assert.match(explainJiraFailure({ status: 403, text: '' }), /sign in|access/i);
  assert.equal(explainJiraFailure({ status: 400, text: JSON.stringify({ errorMessages: ['Field \'worklogAuthor\' is invalid.'] }) }),
    'Jira answered 400: Field \'worklogAuthor\' is invalid.');
  assert.equal(explainJiraFailure({ status: 400, text: JSON.stringify({ errorMessages: [], errors: { jql: 'The JQL is too long.' } }) }),
    'Jira answered 400: The JQL is too long.');
  assert.equal(explainJiraFailure({ status: 500, text: '<html>oops</html>' }), 'Jira answered 500.');
  assert.equal(explainJiraFailure({ error: 'The Jira tab was closed. Start again — what was read is kept.' }), 'The Jira tab was closed. Start again — what was read is kept.');
  assert.equal(explainJiraFailure(null), '');
});

test('a long answer is cut short', () => {
  const long = explainJiraFailure({ status: 400, text: JSON.stringify({ errorMessages: ['x'.repeat(500)] }) });
  assert.ok(long.length <= 200, long.length);
});
