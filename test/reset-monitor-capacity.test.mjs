import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { RESET_RSS_SOURCE, readResetAnnouncements, recordResetCheck } from '../lib/reset-announcements.mjs';
import { tickResetMonitor } from '../lib/reset-monitor-worker.mjs';
import { translateResetHistory } from '../lib/reset-translation.mjs';

const NOW = Date.parse('2026-10-01T12:00:00Z');
const id = n => String(2116692529970311254n + BigInt(n));
const sourceUrl = n => 'https://x.com/thsottiaux/status/' + id(n);
const statement = 'Codex reset fully propagated.';
const signal = n => ({ sourceUrl: sourceUrl(n), publishedAt: new Date(NOW - n * 3600000).toISOString(),
  verification: 'rss', feedUrl: RESET_RSS_SOURCE, evidence: statement, summary: statement,
  translationSource: statement, evidenceTranslation: '重置已完成。' });
const item = (n, text = statement) =>
  `<item><link>${sourceUrl(n)}</link><pubDate>${new Date(NOW - n * 3600000).toUTCString()}</pubDate><description>${text}</description></item>`;
const feed = items => new Response(`<rss><channel><link>https://x.com/thsottiaux</link>${items}</channel></rss>`, { headers: { ETag: '"1"' } });
async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'aiyou-reset-bound-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return { filePath: path.join(root, 'monitor.json'), announcementPath: path.join(root, 'announcements.json'),
    force: true, translationFetchImpl: async () => new Response(JSON.stringify([[['重置已完成。']]])) };
}

test('a full store accepts fresh RSS without replacing manual evidence or replaying evicted events on 304', async t => {
  const f = await fixture(t);
  const history = Array.from({ length: 200 }, (_, index) => signal(index + 1));
  const events = history.slice(0, 39).map(record => ({ ...record, status: 'completed', scope: 'Codex' }));
  history[199] = { ...signal(200), summary: '人工核验', verification: 'original' };
  events.push({ ...history[199], status: 'completed', scope: 'Codex' });
  await recordResetCheck({ status: 'ok', events, history }, { filePath: f.announcementPath, now: NOW - 1000 });
  const result = await tickResetMonitor({ ...f, now: NOW, fetchImpl: async () => feed(item(0) + item(200, 'Reset again.')) });
  assert.equal(result.lastStatus, 'ok', result.message);
  assert.equal(result.lastEventCount, 1);
  const state = await readResetAnnouncements(f.announcementPath);
  assert.equal(state.events.length, 40);
  assert.equal(state.history.length, 200);
  for (const rows of [state.history, state.events]) {
    assert.equal(rows[0].id, id(0));
    assert.equal(rows.at(-1).id, id(200));
    assert.equal(rows.at(-1).summary, '人工核验');
    assert.equal(rows.at(-1).verification, 'original');
    assert.equal(rows.at(-1).checkedAt, new Date(NOW - 1000).toISOString());
  }
  const again = await tickResetMonitor({ ...f, now: NOW + 60_000, fetchImpl: async () => new Response(null, { status: 304 }) });
  assert.equal(again.lastStatus, 'ok', again.message);
  assert.equal(again.lastEventCount, 0);
  assert.deepEqual((await readResetAnnouncements(f.announcementPath)).events, state.events);
});

test('a parser upgrade can promote more than 40 historical posts without validating unverified input', async t => {
  const f = await fixture(t);
  const history = Array.from({ length: 75 }, (_, n) => signal(n + 1));
  history[0].verification = 'unverified';
  await recordResetCheck({ status: 'ok', events: [], history }, { filePath: f.announcementPath, now: NOW });
  const fetchImpl = async () => feed(item(0, 'A desktop feature is available.'));
  const result = await tickResetMonitor({ ...f, now: NOW, fetchImpl });
  assert.equal(result.lastStatus, 'ok', result.message);
  assert.equal(result.lastEventCount, 40);
  const state = await readResetAnnouncements(f.announcementPath);
  assert.equal(state.events[0].id, id(2));
  assert.equal(state.events.at(-1).id, id(41));
  assert.equal((await tickResetMonitor({ ...f, now: NOW + 60000, fetchImpl })).lastEventCount, 0);
});

test('failed translations keep the full bounded source and back off across worker restarts; edits retry immediately', async t => {
  const f = await fixture(t);
  let calls = 0;
  const translationFetchImpl = async () => { calls++; throw Error('offline'); };
  const body = 'Some context. '.repeat(22) + statement;
  const run = (minutes, text = body) => tickResetMonitor({ ...f, now: NOW + minutes * 60000,
    fetchImpl: async () => feed(item(0, text)), translationFetchImpl });
  for (const minute of [0, 1, 30, 90, 151, 500]) {
    const result = await run(minute);
    assert.equal(result.lastStatus, 'ok', result.message);
    assert.equal(result.lastEventCount, minute === 0 ? 1 : 0);
  }
  assert.equal(calls, 3);
  assert.equal((await readResetAnnouncements(f.announcementPath)).history[0].translationSource, body);
  const edited = await run(501, body + ' Thanks!');
  assert.equal(calls, 4);
  assert.equal(Object.keys(edited.translationRetries).length, 1);
});

test('translation attempts and total waiting time stay bounded even if a mock ignores cancellation', {timeout: 2000}, async () => {
  const rows = Array.from({ length: 200 }, (_, n) => ({ id: id(n), translationSource: statement }));
  let calls = 0;
  const retries = {};
  const offline = async () => { calls++; throw Error('offline'); };
  await translateResetHistory(rows, { now: NOW, retries, fetchImpl: offline });
  assert.equal(calls, 8);
  let stopped;
  const stalled = async (_url, options) => { calls++; stopped = options.signal; return new Promise(() => {}); };
  const result = await translateResetHistory(rows, { now: NOW + 1000, retries, fetchImpl: stalled, budgetMs: 25 });
  assert.equal(calls, 9);
  assert.equal(stopped.aborted, true);
  assert.deepEqual(result, rows);
});

test('already Chinese RSS evidence is never duplicated as a translation or sent off-device', async () => {
  const records = [{ id: id(0), translationSource: '重置公告'.repeat(150), verification: 'rss' }];
  let calls = 0;
  const result = await translateResetHistory(records, { fetchImpl: async () => { calls++; throw Error('unexpected translation'); } });
  assert.equal(calls, 0);
  assert.deepEqual(result, records);
});
