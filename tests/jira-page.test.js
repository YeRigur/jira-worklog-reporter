// The real page in Jira mode, with a fake Jira behind the bridge: Start finds
// the people, the export runs, and the Excel is ready to download.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDom } from './support/fake-dom.js';
import { buildDataset } from './support/fake-jira/dataset.js';
import { fieldIdsFromCatalog } from '../src/core/export-config.js';
import { catalog } from '../src/config/catalog.js';
import { createFakeJira } from './support/fake-jira/fake-jira.js';
import { applyChoice } from '../src/ui/pages/search.js';
import { csvFile } from './support/helpers.js';
import { HEADERS, ROWS, PEOPLE } from './fixtures/synthetic.js';

process.env.TZ = 'Europe/Kyiv';
const { app: root } = installFakeDom(globalThis);
const quiet = console.log;
console.log = () => {};
await import('../src/main.js');
console.log = quiet;
const hook = globalThis.__SL_TEST__;
const { A, B, C, D } = PEOPLE;

const settle = async () => {
  for (let i = 0; i < 400 && (hook.state.previewing || hook.state.jira.phase === 'running'); i++) await new Promise((r) => setTimeout(r, 25));
  await new Promise((r) => setTimeout(r, 25));
};
const file = (name, text, type) => new File([text], name, { type });
const person = (p) => ({ accountId: p.accountId, displayName: p.name, emailAddress: p.email });
const dataset = buildDataset([csvFile('synthetic.csv', HEADERS, ROWS)], { fieldIds: fieldIdsFromCatalog(catalog) });
let opened = 0;
let lastJira = null;
hook.jira.setConnect(() => {
  opened++;
  return lastJira = createFakeJira({ dataset, authors: Object.fromEntries([A, B, C, D].map((p) => [p.key, person(p)])), people: [A, B].map(person) });
});

test('the page starts on the export steps — five sections, five steps, no CSV anywhere', () => {
  const text = root.textContent;
  for (const s of ['Export', 'Columns', 'Preview', 'Project groups', 'Settings', 'Team', 'People', 'Jira & period', 'Excel', 'Which team?']) assert.ok(text.includes(s), s);
  assert.doesNotMatch(text, /CSV|Authors/);
});

test('Start finds the people, runs the export through the bridge, and the Excel is ready', async () => {
  hook.state.from = '2026-08-01';
  hook.state.to = '2026-08-31';
  const settings = { site: 'acme.atlassian.net', roster: [A.email, B.email, C.email] };
  await hook.load([file('worklogs-settings.json', JSON.stringify(settings), 'application/json')]);
  assert.deepEqual(hook.app.pickedEmails(), [A.email, B.email, C.email]);
  await hook.jira.start();
  await settle();
  assert.equal(hook.state.jira.phase, 'mapping', 'Start stops at the columns');
  assert.equal(hook.state.preview, null, 'no worklogs read before Build Excel');
  const ctx = hook.jira.columnsContext();
  assert.ok(ctx.rows.length > 0);
  assert.ok(ctx.ds.issues.length > 0, 'a sample of issues was read for the columns');
  assert.ok(ctx.cov('summary').filled > 0, 'and says how full each field is');
  hook.jira.build();
  await settle();
  assert.equal(opened, 1);
  assert.deepEqual(hook.state.jira.missing, [C.email], 'C is not in this Jira');
  assert.equal(hook.state.settings.accounts[A.email], A.accountId, 'found accounts are kept');
  assert.ok(hook.state.preview?.ok, hook.state.preview?.message);
  assert.match(hook.state.preview.filename, /\.xlsx$/);
  assert.ok(hook.jira.projects().projects.some((p) => p.key === 'AC'));
});

test('a new period asks for Start again, on the same bridge', async () => {
  hook.state.to = '2026-08-15';
  hook.render();
  await settle();
  assert.equal(hook.state.jira.phase, 'idle');
  await hook.jira.start();
  hook.jira.build();
  await settle();
  assert.equal(opened, 1, 'the open bridge was reused');
  assert.ok(hook.state.preview?.ok);
});

test('picking nobody keeps Start from running', async () => {
  hook.app.pickPeople([]);
  await hook.jira.start();
  assert.equal(opened, 1);
  hook.app.pickPeople([A.email, B.email]);
});

test('the start screen shows the people, the site, Start and the bookmark; preview and groups open', async () => {
  hook.app.pickPeople([A.email, B.email]);
  await hook.jira.start();
  hook.render();
  assert.ok(root.textContent.includes('Build Excel'), 'the columns step is shown');
  assert.match(root.textContent, /found in Jira/);
  hook.jira.build();
  await settle();
  hook.state.page = 'main';
  hook.render();
  assert.equal(hook.state.wizStep, 5, 'Build Excel moves on to the Excel step');
  assert.ok(root.textContent.includes('Download Excel'));
  hook.state.wizStep = 3;
  hook.render();
  for (const s of ['Jira site', 'Last month', 'Start again', 'Worklogs bridge']) assert.ok(root.textContent.includes(s), s);
  hook.state.wizStep = 2;
  hook.render();
  assert.ok(root.textContent.includes('Separate Excel'));
  assert.ok(!root.textContent.includes(A.email), 'groups show as tiles, names folded');
  hook.state.openGroups = ['No group'];
  hook.render();
  assert.ok(root.textContent.includes(A.email), 'an opened group lists its people');
  hook.state.openGroups = [];
  hook.state.wizStep = 5;
  for (const page of ['preview', 'groups', 'all', 'pick', 'empty', 'settings']) {
    hook.state.page = page;
    assert.doesNotThrow(() => hook.render(), page);
  }
  hook.state.page = 'main';
  hook.render();
});

test('with a team filter, only the people it names are ticked at first', async () => {
  hook.state.picked = null;
  const jql = `worklogDate >= startOfMonth(-1) AND worklogAuthor in ("${B.email}", "${A.email}")`;
  await hook.load([file('worklogs-settings.json', JSON.stringify({ roster: [A.email, B.email, C.email], jql }), 'application/json')]);
  assert.deepEqual(hook.app.pickedEmails(), [A.email, B.email]);
  hook.app.pickPeople([C.email]);
  assert.deepEqual(hook.app.pickedEmails(), [C.email], 'a choice of their own wins');
});

test('people are listed by team group, and a group gets a separate Excel of its own', async () => {
  const groupByDomain = { 'ua.example.com': 'Team UA', 'br.example.com': 'Team BR' };
  await hook.load([file('worklogs-settings.json', JSON.stringify({ site: 'acme.atlassian.net', roster: [A.email, B.email, C.email], groupByDomain }), 'application/json')]);
  hook.app.pickPeople([C.email]);
  hook.state.wizStep = 2;
  hook.render();
  const text = root.textContent;
  for (const s of ['Team UA', 'Team BR', 'Separate Excel']) assert.ok(text.includes(s), s);
  await hook.jira.groupReport([A.email, B.email], 'Team UA');
  assert.equal(hook.state.jira.reportNote?.ok, true, hook.state.jira.reportNote?.text);
  assert.match(hook.state.jira.reportNote.text, / - Team UA\.xlsx/);
  assert.deepEqual(hook.app.pickedEmails(), [C.email], 'the main selection is untouched');
  assert.equal(hook.state.jira.report, '');
});

test('the Jira site typed on the page goes into the settings file', () => {
  hook.app.rememberSite('https://Other-Site.atlassian.net/jira/your-work');
  assert.equal(hook.state.settings.site, 'other-site.atlassian.net');
  hook.app.rememberSite('not a site');
  assert.equal(hook.state.settings.site, 'other-site.atlassian.net');
});

test('loading another settings file on the start screen replaces the first, it doesn’t add to it', async () => {
  await hook.load([file('worklogs-settings-acme.json', JSON.stringify({ site: 'acme.atlassian.net', roster: [A.email, B.email, C.email] }), 'application/json')]);
  hook.app.pickPeople([C.email]);
  await hook.load([file('worklogs-settings-other.json', JSON.stringify({ site: 'other.atlassian.net', roster: [A.email], jql: `worklogAuthor in ("${A.email}")` }), 'application/json')]);
  assert.deepEqual(hook.state.settings.roster, [A.email], 'only the new file’s people');
  assert.equal(hook.state.settings.site, 'other.atlassian.net');
  assert.equal(hook.jira.site(), 'other.atlassian.net', 'the new site is used, not the one typed before');
  assert.deepEqual(hook.app.pickedEmails(), [A.email], 'ticks start over from the new file');
  assert.equal(hook.state.settingsName, 'worklogs-settings-other.json');
  hook.state.page = 'main';
  hook.render();
  assert.ok(root.textContent.includes('worklogs-settings-other.json'), 'step 1 names the file');
});

test('the Jira tab is told what goes on, and that it can be closed at the end', async () => {
  await hook.load([file('worklogs-settings-acme.json', JSON.stringify({ site: 'acme.atlassian.net', roster: [A.email, B.email] }), 'application/json')]);
  await hook.jira.start();
  hook.jira.build();
  await settle();
  const texts = lastJira.statuses.map((s) => s.text);
  assert.ok(texts.some((t) => /Check the columns/.test(t)));
  assert.ok(lastJira.statuses.some((s) => typeof s.pct === 'number' && s.pct > 5), 'progress from the export itself');
  assert.equal(lastJira.statuses.at(-1).done, true);
  assert.equal(hook.state.jira.done, true);
  const xlsx = new TextDecoder().decode(new Uint8Array(await hook.state.preview.blob.arrayBuffer()));
  assert.match(xlsx, /s="1"><v>\d{5}<\/v>/, 'Worklog Date is a real date in the file');
  assert.match(xlsx, /formatCode="yyyy\\-mm\\-dd"/);
});

test('one project group: Jira is asked for its projects only, and the file says so', async () => {
  await hook.load([file('worklogs-settings-acme.json', JSON.stringify({ site: 'acme.atlassian.net', roster: [A.email, B.email], projectGroups: { 'Group AC': ['AC'] } }), 'application/json')]);
  hook.state.from = '2026-08-01';
  hook.state.to = '2026-08-31';
  hook.state.projectGroup = 'Group AC';
  await hook.jira.start();
  hook.jira.build();
  await settle();
  assert.ok(hook.state.preview?.ok, hook.state.preview?.message);
  assert.match(hook.state.preview.filename, / - Group AC\.xlsx$/);
  assert.deepEqual(hook.jira.projects().projects.map((p) => p.key), ['AC'], 'only AC issues came back');
  hook.state.projectGroup = '';
});

test('a Jira field picked on the columns page is kept for the site, and used', async () => {
  await hook.jira.start();
  const ctx = hook.jira.columnsContext();
  const row = ctx.rows.find((r) => r.status === 'missing') || ctx.rows.find((r) => r.status === 'auto');
  const free = ctx.ds.model.fields.find((f) => !ctx.rows.some((r) => r.fieldId === f.id));
  applyChoice(hook.app, row, free.id);
  assert.equal(hook.state.settings.sites['acme.atlassian.net'].bindings[row.key], free.id);
  assert.equal(hook.jira.columnsContext().rows.find((r) => r.key === row.key).status, 'bound');
  hook.state.page = 'search';
  hook.state.searchFor = row.key;
  assert.doesNotThrow(() => hook.render(), 'the field search opens on Jira’s fields');
  hook.state.page = 'main';
  hook.render();
});

test('a new settings file leaves nothing of the old one — from any page', async () => {
  await hook.load([file('worklogs-settings-one.json', JSON.stringify({ site: 'acme.atlassian.net', roster: [A.email, B.email], projectGroups: { 'Group A': ['AC'] } }), 'application/json')]);
  await hook.jira.start();
  assert.ok(hook.jira.columnsContext(), 'the first run got as far as the columns');
  for (const page of ['settings', 'main']) {
    hook.state.page = page;
    await hook.load([file('worklogs-settings-two.json', JSON.stringify({ site: 'other.atlassian.net', roster: [A.email] }), 'application/json')]);
    assert.deepEqual(hook.state.settings.roster, [A.email], `${page}: only the new file’s people`);
    assert.deepEqual(hook.state.settings.projectGroups, {}, `${page}: no groups of the old file`);
    assert.equal(hook.jira.site(), 'other.atlassian.net');
    assert.equal(hook.jira.columnsContext(), null, `${page}: no columns of the old Jira`);
    assert.deepEqual(hook.jira.projects().projects, [], `${page}: no projects of the old Jira`);
    assert.equal(hook.state.jira.phase, 'idle');
    assert.equal(hook.state.preview, null);
  }
  hook.state.page = 'main';
});

test('the Settings form edits the file without JQL', async () => {
  await hook.load([file('worklogs-settings-acme.json', JSON.stringify({
    site: 'acme.atlassian.net', roster: [A.email, B.email, C.email], jql: `worklogAuthor in ("${A.email}")`,
    groupByDomain: { 'ua.example.com': 'Team UA' }, projectGroups: { 'Group A': ['AC'] }
  }), 'application/json')]);
  hook.state.page = 'settings';
  hook.render();
  assert.doesNotMatch(root.textContent, /JQL|worklogAuthor/);
  for (const s of ['Jira site', 'People · 3', 'Groups by email domain', 'Project groups']) assert.ok(root.textContent.includes(s), s);
  assert.deepEqual(hook.app.pickedEmails(), [A.email], 'an older file’s JQL still decides who is ticked');

  hook.app.setDefaultPerson(B.email, true);
  assert.deepEqual(hook.state.settings.defaultPeople, [A.email, B.email]);
  assert.equal(hook.state.settings.jql, '', 'the JQL is gone once the form decides');
  assert.deepEqual(hook.app.pickedEmails(), [A.email, B.email]);

  hook.app.setPersonGroup(C.email, 'Team X');
  assert.equal(hook.state.settings.teams[C.email].group, 'Team X');
  hook.app.setDomain(0, 'ua.example.com', 'Team Y');
  assert.deepEqual(hook.state.settings.groupByDomain, { 'ua.example.com': 'Team Y' });
  hook.app.setProjectGroup(0, 'Group A', 'ac, tu  vc');
  assert.deepEqual(hook.state.settings.projectGroups, { 'Group A': ['AC', 'TU', 'VC'] });
  hook.app.addProjectGroup();
  assert.equal(Object.keys(hook.state.settings.projectGroups).length, 2);
  hook.app.removeProjectGroup(1);
  hook.app.removePerson(B.email);
  assert.deepEqual(hook.state.settings.roster, [A.email, C.email]);
  assert.deepEqual(hook.state.settings.defaultPeople, [A.email]);
  assert.doesNotThrow(() => hook.render());
  hook.state.page = 'main';
  hook.render();
});

test('when Jira refuses the export, the page says what Jira answered', async () => {
  const dataset2 = dataset;
  let refuse = false;
  hook.jira.setConnect(() => {
    const jira = createFakeJira({ dataset: dataset2, authors: Object.fromEntries([A, B, C, D].map((p) => [p.key, person(p)])), people: [A, B].map(person) });
    const fetch = jira.fetch;
    jira.fetch = async (input, init) => (refuse && /search\/jql/.test(String(input))
      ? new Response(JSON.stringify({ errorMessages: ['Too many requests.'] }), { status: 429 })
      : fetch(input, init));
    return jira;
  });
  await hook.load([file('worklogs-settings-acme.json', JSON.stringify({ site: 'acme.atlassian.net', roster: [A.email, B.email] }), 'application/json')]);
  hook.state.from = '2026-08-01';
  hook.state.to = '2026-08-31';
  await hook.jira.start();
  refuse = true;
  hook.jira.build();
  await settle();
  assert.equal(hook.state.preview?.ok, false);
  assert.match(hook.state.preview.message, /429/, hook.state.preview.message);
  assert.match(hook.state.preview.message, /Too many requests/);
});

test('nothing found for the people, period and group says so — not a Jira error', async () => {
  hook.jira.setConnect(() => {
    const jira = createFakeJira({ dataset, authors: Object.fromEntries([A, B, C, D].map((p) => [p.key, person(p)])), people: [A, B].map(person) });
    const fetch = jira.fetch;
    // Jira Cloud refuses a search with no condition at all.
    jira.fetch = async (input, init = {}) => {
      const jql = init.body ? JSON.parse(init.body).jql : '';
      return /^\s*order\s+by/i.test(jql)
        ? new Response(JSON.stringify({ errorMessages: ['Unbounded JQL queries are not allowed here. Please add a search restriction to your query.'] }), { status: 400 })
        : fetch(input, init);
    };
    return jira;
  });
  await hook.load([file('worklogs-settings-acme.json', JSON.stringify({ site: 'acme.atlassian.net', roster: [A.email, B.email], projectGroups: { 'Group VC': ['VC'] } }), 'application/json')]);
  hook.state.from = '2026-10-01';
  hook.state.to = '2026-10-31';
  hook.state.projectGroup = 'Group VC';
  await hook.jira.start();
  hook.jira.build();
  await settle();
  assert.equal(hook.state.preview?.ok, false);
  assert.doesNotMatch(hook.state.preview.message, /Unbounded|search failed/i, hook.state.preview.message);
  assert.match(hook.state.preview.message, /October 2026/);
  assert.match(hook.state.preview.message, /Group VC/);
  hook.state.projectGroup = '';
});

test('a project the Jira account can’t see is named — and a group of only such projects stops Start', async () => {
  hook.jira.setConnect(() => createFakeJira({ dataset, hidden: ['VC'], authors: Object.fromEntries([A, B, C, D].map((p) => [p.key, person(p)])), people: [A, B].map(person) }));
  await hook.load([file('worklogs-settings-acme.json', JSON.stringify({ site: 'acme.atlassian.net', roster: [A.email, B.email], projectGroups: { 'Group VC': ['VC'], 'Group AC': ['AC'] } }), 'application/json')]);
  hook.state.from = '2026-08-01';
  hook.state.to = '2026-08-31';
  hook.state.projectGroup = 'Group VC';
  await hook.jira.start();
  assert.equal(hook.state.jira.phase, 'error');
  assert.match(hook.state.jira.message, /can’t see VC \(Group VC\).*Jira admin/);
  hook.state.projectGroup = '';
  await hook.jira.start();
  assert.equal(hook.state.jira.phase, 'mapping', 'all projects: the export goes on');
  assert.deepEqual(hook.state.jira.noAccess, ['VC']);
  hook.render();
  assert.match(root.textContent, /You can’t see VC in Jira/);
  hook.state.projectGroup = 'Group AC';
  await hook.jira.start();
  assert.deepEqual(hook.state.jira.noAccess, [], 'AC is visible');
  hook.state.projectGroup = '';
});
