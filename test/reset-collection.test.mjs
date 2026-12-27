import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { collectResetRss, RESET_REPLIES_FEED } from '../lib/reset-rss.mjs';
import { RESET_RSS_SOURCE, readResetAnnouncements, recordResetCheck } from '../lib/reset-announcements.mjs';
import { tickResetMonitor } from '../lib/reset-monitor-worker.mjs';

const NOW = Date.parse('2026-11-01T02:00:00Z');
const ids = ['2116692529970311254', '2116692539970311254'];
const item = (id, body, date = NOW - 60000) => `<item><title>${body}</title><link>https://x.com/thsottiaux/status/${id}</link><pubDate>${new Date(date).toUTCString()}</pubDate><description>${body}</description></item>`;
const feed = entries => `<rss><channel><link>https://fxtwitter.com/thsottiaux</link>${entries}</channel></rss>`;
async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'aiyou-reset-collection-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return { filePath: path.join(root, 'monitor.json'), announcementPath: path.join(root, 'announcements.json') };
}
const chineseTranslation = async () => new Response(JSON.stringify([[['公开帖子译文。']]]));

test('an intermittent reply-feed failure falls back once, marks incomplete coverage, and keeps all-post timestamps', async t => {
  const f = await fixture(t), requests = [];
  const fetchImpl = async url => {
    requests.push(url);
    return url === RESET_REPLIES_FEED ? new Response('', { status: 404 })
      : new Response(feed(item(ids[0], 'A new desktop feature is available.')));
  };
  const result = await collectResetRss({ filePath: f.announcementPath, now: NOW, fetchImpl });
  assert.deepEqual(requests, [RESET_REPLIES_FEED, RESET_RSS_SOURCE]);
  assert.equal(result.partial, true);
  assert.equal(result.history.length, 0, 'non-reset text is not promoted to reset history');
  assert.equal(result.collection.newestPostAt, new Date(NOW - 60000).toISOString());
  assert.equal(result.collection.postsObserved, 1);
  assert.equal(result.collection.repliesCoverage, 'unavailable');
  assert.equal(result.collection.completeHistory, false);
  assert.match(result.collection.warning, /404/);
});

test('empty reply response is not no-news and a posts-only cache never suppresses retrying replies', async t => {
  const f = await fixture(t), requests = [];
  const first = await collectResetRss({ filePath: f.announcementPath, now: NOW,
    fetchImpl: async url => url === RESET_REPLIES_FEED ? new Response('')
      : new Response(feed(item(ids[0], 'Codex reset completed.')), { headers: { ETag: '"posts-v1"' } }) });
  await recordResetCheck({ status: 'partial', events: [], history: first.history, collection: first.collection }, { filePath: f.announcementPath, now: NOW });
  const next = await collectResetRss({ filePath: f.announcementPath, now: NOW + 60000, cache: first.cache,
    fetchImpl: async (url, options) => {
      requests.push(url);
      if (url === RESET_REPLIES_FEED) {
        assert.equal(options.headers['If-None-Match'], undefined);
        return new Response(feed(item(ids[1], '@someone I like giving resets')));
      }
      throw Error('unexpected posts-only request');
    } });
  assert.deepEqual(requests, [RESET_REPLIES_FEED]);
  assert.equal(next.partial, false);
  assert.equal(next.replyCount, 1);
  assert.equal(next.collection.repliesCoverage, 'observed');
  assert.equal(next.collection.latestReplyAt, new Date(NOW - 60000).toISOString());
});

test('unchanged feeds retain coverage instead of replacing it with a zero-post observation', async t => {
  const f = await fixture(t);
  const first = await collectResetRss({ filePath: f.announcementPath, now: NOW,
    fetchImpl: async () => new Response(feed(item(ids[0], 'Desktop support shipped.') + item(ids[1], '@someone Good point.', NOW - 120000)), { headers: { ETag: '"with-replies-v1"' } }) });
  await recordResetCheck({ status: 'ok', events: [], collection: first.collection }, { filePath: f.announcementPath, now: NOW });
  const next = await collectResetRss({ filePath: f.announcementPath, now: NOW + 15 * 60000,
    cache: first.cache, fetchImpl: async () => new Response(null, { status: 304 }) });
  assert.equal(next.notModified, true);
  assert.equal(next.collection.postsObserved, 1);
  assert.equal(next.collection.repliesObserved, 1);
  assert.equal(next.collection.oldestPostAt, first.collection.oldestPostAt);
  assert.equal(next.collection.fetchedAt, new Date(NOW + 15 * 60000).toISOString());
});

test('worker replays bounded historical text beyond seven days and persists partial coverage without pretending success', async t => {
  const f = await fixture(t), oldAt = NOW - 14 * 86400000;
  await recordResetCheck({ status: 'ok', events: [], history: [{ sourceUrl: `https://x.com/thsottiaux/status/${ids[0]}`,
    publishedAt: new Date(oldAt).toISOString(), text: 'Codex reset fully propagated.',
    summary: 'Codex reset fully propagated.', evidence: 'Codex reset fully propagated.',
    verification: 'rss', feedUrl: RESET_RSS_SOURCE }] }, { filePath: f.announcementPath, now: NOW - 3600000 });
  const result = await tickResetMonitor({ ...f, now: NOW, force: true, translationFetchImpl: chineseTranslation,
    fetchImpl: async url => url === RESET_REPLIES_FEED ? new Response('offline', { status: 503 })
      : new Response(feed(item(ids[1], 'A desktop feature shipped.'))) });
  assert.equal(result.lastStatus, 'partial');
  assert.equal(result.lastEventCount, 1);
  const state = await readResetAnnouncements(f.announcementPath);
  assert.equal(state.events.find(event => event.id === ids[0])?.status, 'completed');
  assert.equal(state.checkStatus, 'partial');
  assert.equal(state.lastSuccessAt, new Date(NOW - 3600000).toISOString(), 'partial retrieval does not claim a full scan');
  assert.equal(state.collection.repliesCoverage, 'unavailable');
});
