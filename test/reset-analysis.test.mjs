import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { analyzeResetHistory, estimateResetProbability, presentResetAnnouncements, normalizeResetAnnouncement,
  readResetAnnouncements, recordResetCheck, RESET_RSS_SOURCE, createResetAnnouncementReader } from '../lib/reset-announcements.mjs';
import { classifyResetPost } from '../lib/reset-classifier.mjs';
import { recordResetForecast, readResetForecastLedger, summarizeResetForecastLedger } from '../lib/reset-forecast-ledger.mjs';

const HOUR = 3_600_000, DAY = 24 * HOUR;
const now = Date.parse('2026-11-02T06:00:00Z');
const origin = 2110000000000000000n;
const id = n => String(origin + BigInt(n));
const post = (n, time, text, kind = 'post', references = []) => ({ id: id(n), sourceUrl: `https://x.com/thsottiaux/status/${id(n)}`,
  publishedAt: new Date(time).toISOString(), text, postKind: kind, references });
const signal = p => ({ ...p, translationSource: p.text, evidence: p.text, summary: p.text, verification: 'rss', feedUrl: RESET_RSS_SOURCE });
const historical = [1, 2, 3, 4].map(n => signal(post(n, now - (16 - n * 2) * DAY, `Day ${n}/ Reset`)));
const state = (patch = {}) => ({ events: [], history: historical, checkStatus: 'ok', lastSuccessAt: new Date(now).toISOString(), ...patch });
async function fixture(t) { const dir = await mkdtemp(path.join(os.tmpdir(), 'tibo-analysis-')); t.after(() => rm(dir, { recursive: true, force: true })); return path.join(dir, 'announcements.json'); }

test('old archive is reclassified immediately into historical baseline, without inventing completed deliveries', () => {
  const result = presentResetAnnouncements(state(), now);
  assert.equal(result.analysis.metrics.announcedResets, 4);
  assert.equal(result.analysis.metrics.confirmedResets, 0);
  assert.equal(result.analysis.metrics.accountArrivalKnown, false);
  assert.equal(result.analysis.baseline.intervalCount, 3);
  assert.ok(result.probability.value > 0 && result.probability.value < 100);
  assert.equal(result.probability.confidence, 'low');
  assert.equal(result.probability.range.kind, 'heuristic-sensitivity-range');
  assert.equal(result.analysis.accuracy.value, null);
  assert.equal(result.analysis.accuracy.total, 0);
});

test('recent reply intent modifies history reference while unrelated Claude reply does not become a promise', () => {
  const base = estimateResetProbability(state(), now);
  const reply = signal(post(10, now - HOUR, '@The_Alex I do like giving resets', 'reply'));
  const result = estimateResetProbability(state({ history: [...historical, reply] }), now);
  assert.ok(result.value > base.value);
  assert.ok(result.value < 70);
  assert.equal(result.reasons.at(-1).kind, 'intent');
  const unrelated = estimateResetProbability(state({ history: [...historical, { ...reply, translationSource: '@claudeai I do like giving resets' }] }), now);
  assert.equal(unrelated.value, base.value);
});

test('next two days plan and contextual Banked 1/2 are distinct from account delivery and from an ungrounded fraction', () => {
  const plan = post(20, now - 25 * HOUR, 'Day 26/ ChatGPT accounts. Next two days will be resets… banked… do with this what you may.');
  const parsed = classifyResetPost(plan, [], now);
  assert.equal(parsed.status, 'scheduled');
  assert.equal(parsed.resetType, 'banked');
  assert.equal(parsed.precision, 'deadline');
  assert.equal(Date.parse(parsed.targetAt), Date.parse(plan.publishedAt) + 2 * DAY);
  const progress = post(21, now - 8 * HOUR, 'Banked 1/2');
  assert.equal(classifyResetPost(progress, [], now), null);
  assert.equal(classifyResetPost(progress, [parsed], now).announcementKind, 'batch-progress');
  const result = presentResetAnnouncements(state({ history: [...historical, signal(plan), signal(progress)] }), now);
  assert.equal(result.analysis.metrics.monthAnnouncedResets, 1);
  assert.equal(result.analysis.metrics.monthResets, 0);
  assert.equal(result.probability.value, 85, 'the second scheduled round remains relevant after batch 1/2');
  const reason = result.probability.reasons.find(row => row.kind === 'promise');
  assert.equal(reason.multiday, true); assert.equal(reason.targetAt, parsed.targetAt);
  assert.match(reason.sourceExcerpt, /Next two days/); assert.match(reason.detail, /多日安排/);
  assert.match(reason.detail, /调整为 85%/); assert.match(result.probability.reasons[0].detail, /历史间隔.*%/);
  assert.notEqual(result.active?.deliveryStatus, 'delivered');
});

test('a later same-type completion suppresses a stale single-round promise without claiming an explicit fulfillment link', () => {
  const plan = classifyResetPost(post(30, now - 2 * HOUR, 'We will reset Codex usage in four hours.'), [], now);
  const done = classifyResetPost(post(31, now - HOUR, 'We have now reset usage for all paid ChatGPT accounts.'), [], now);
  assert.equal(done.status, 'completed');
  const result = presentResetAnnouncements(state({ events: [plan, done] }), now);
  assert.ok(result.probability.value < 70);
  assert.equal(result.active, null);
  assert.ok(result.probability.reasons.some(row => row.kind === 'completed-follow-up'));
  assert.equal(result.analysis.announcementFulfillment.total, 0, 'temporal matching is not an explicit fulfilled forecast');
  const multiple = classifyResetPost(post(32, now - 3 * HOUR, 'ChatGPT. Next two days will be resets, banked resets.'), [], now);
  const bankedDone = { ...done, resetType: 'banked' };
  assert.equal(estimateResetProbability(state({ events: [multiple, bankedDone] }), now).value, 65, 'one completion does not exhaust a multi-day plan');
});

test('completion wordings across sentence boundaries, bare usage and EOD zones parse without strengthening a reset-day label', () => {
  for (const text of ['Put the reset in the bag. All propagated.', "What would you like with your side of reset? It's done.", 'We have now reset usage for all paid subscriptions for ChatGPT Work and Codex.', 'All reset for everyone. Enjoy the week.']) {
    assert.equal(classifyResetPost(post(40, now - HOUR, text), [], now).status, 'completed', text);
  }
  for (const text of ['Day 23/ iCloud plugins. Just kidding, today is a reset. Still much requested though!', 'Day 17/ It’s reset day today.', 'Day 13/ Le limit reset']) {
    const result = classifyResetPost(post(41, now - HOUR, text), [], now);
    assert.equal(result.announcementKind, 'reset-day'); assert.equal(result.status, 'tentative');
  }
  const endOfDay = classifyResetPost(post(42, Date.parse('2026-11-02T01:00:00Z'), 'Global reset landing by EOD PST time. Enjoy'), [], now);
  assert.equal(endOfDay.targetAt, '2026-11-02T07:59:59.000Z');
  assert.equal(endOfDay.precision, 'deadline');
  assert.equal(classifyResetPost(post(43, now - HOUR, 'Day 8/ They said today is a reset.'), [], now), null);
});

test('reset counts deduplicate one propagation round, preserve separate banked/direct rounds, and use Shanghai month', () => {
  const instant = Date.parse('2026-10-31T17:00:00Z');
  const a = classifyResetPost(post(50, instant, 'We have now reset usage for all paid ChatGPT accounts.'), [], now);
  const b = classifyResetPost(post(51, instant + HOUR, 'Resets all propagated.'), [], now);
  const c = classifyResetPost(post(52, instant + 2 * HOUR, 'We have granted one banked reset for ChatGPT accounts.'), [], now);
  const result = analyzeResetHistory(state({ events: [a, b, c], history: [] }), now);
  assert.equal(result.metrics.confirmedResets, 2);
  assert.equal(result.metrics.monthResets, 2);
  assert.equal(result.metrics.monthLabel, '2026-11');
});

test('fulfillment uses only prior explicitly linked announcements, never same-day guesses or retroactive promises', () => {
  const promise = classifyResetPost(post(60, now - 4 * HOUR, 'We will reset Codex usage in two hours.'), [], now);
  const done = classifyResetPost(post(61, now - HOUR, 'Reset all propagated.', 'post', [promise.id]), [promise], now);
  const retro = { ...promise, id: id(62), publishedAt: new Date(now).toISOString() };
  const result = analyzeResetHistory(state({ events: [promise, retro, { ...done, supersedes: [promise.id, retro.id] }], history: [] }), now);
  assert.equal(result.announcementFulfillment.hits, 1);
  assert.equal(result.announcementFulfillment.total, 1);
  assert.equal(result.announcementFulfillment.unresolved, 1);
  assert.equal(result.accuracy.total, 0);
});

test('legacy supersedes-only associations do not manufacture fulfilled cases or a perfect fulfillment rate', () => {
  const promise = classifyResetPost(post(80, now - 4 * HOUR, 'We will reset Codex usage in two hours.'), [], now);
  const done = classifyResetPost(post(81, now - HOUR, 'Reset all propagated.'), [], now);
  const legacy = { ...done, supersedes: [promise.id], references: [] };
  const unproven = analyzeResetHistory(state({ events: [promise, legacy], history: [] }), now).announcementFulfillment;
  assert.equal(unproven.value, null); assert.equal(unproven.hits, 0); assert.equal(unproven.total, 0); assert.equal(unproven.unresolved, 1);
  const sourceLinked = analyzeResetHistory(state({ events: [promise, { ...legacy, evidence: `${done.evidence} ${promise.sourceUrl}` }], history: [] }), now).announcementFulfillment;
  assert.equal(sourceLinked.hits, 1); assert.equal(sourceLinked.total, 1); assert.equal(sourceLinked.unresolved, 0);
  const originalReference = analyzeResetHistory(state({ events: [promise, { ...legacy, references: [promise.id] }], history: [] }), now).announcementFulfillment;
  assert.equal(originalReference.hits, 1);
  const uncheckedMarker = analyzeResetHistory(state({ events: [promise, { ...legacy, relationVerification: 'manual' }], history: [] }), now).announcementFulfillment;
  assert.equal(uncheckedMarker.total, 0);
});

test('consecutive campaign days do not collapse into one later completion just because they fall within thirty hours', () => {
  const history = [signal(post(64, now - 26 * HOUR, 'Day 7/ Reset')), signal(post(65, now - 2 * HOUR, 'Day 8/ Reset'))];
  const done = classifyResetPost(post(66, now - HOUR, 'Reset all propagated.'), [], now);
  const analysis = analyzeResetHistory(state({ history, events: [done] }), now);
  assert.equal(analysis.metrics.announcedResets, 2);
  assert.equal(analysis.metrics.confirmedResets, 1);
  const completed = analysis.resetHistory.find(row => row.status === 'completed');
  assert.ok(completed.sourceIds.includes(id(65)));
  assert.ok(!completed.sourceIds.includes(id(64)));
});

test('failed or incomplete acquisition retains an approximate historical likelihood and widens its explanation', () => {
  const fresh = estimateResetProbability(state(), now);
  const stale = estimateResetProbability(state({ checkStatus: 'partial', lastSuccessAt: new Date(now - 2 * DAY).toISOString(),
    collection: { fetchedAt: new Date(now).toISOString(), requestedReplies: true, repliesCoverage: 'unavailable' } }), now);
  assert.equal(stale.value, fresh.value);
  assert.equal(stale.stale, true);
  assert.ok(stale.range.low <= fresh.range.low);
  assert.ok(stale.reasons.some(row => row.kind === 'replies'));
});

test('prospective ledger is immutable within a bucket and only settles after its actual future window', async t => {
  const filePath = await fixture(t);
  const first = await recordResetForecast({ state: state(), filePath, now });
  assert.equal(first.recorded, true); assert.equal(first.accuracy.pending, 1); assert.equal(first.accuracy.total, 0);
  const stored = await readResetForecastLedger(filePath);
  assert.equal(stored.records[0].createdAt, new Date(now).toISOString());
  assert.equal(stored.records[0].targetEndAt, new Date(now + DAY).toISOString());
  const promise = classifyResetPost(post(70, now + HOUR, 'We will reset Codex usage in two hours.'), [], now + HOUR);
  await recordResetForecast({ state: state({ events: [promise] }), filePath, now: now + HOUR });
  const unchanged = await readResetForecastLedger(filePath);
  assert.equal(unchanged.records.length, 1); assert.equal(unchanged.records[0].value, stored.records[0].value);
  const done = classifyResetPost(post(71, now + 3 * HOUR, 'Reset all propagated.'), [], now + 3 * HOUR);
  const beforeEnd = summarizeResetForecastLedger(stored, state({ events: [done] }), now + 4 * HOUR);
  assert.equal(beforeEnd.pending, 1); assert.equal(beforeEnd.total, 0);
  const settled = summarizeResetForecastLedger(stored, state({ events: [done] }), now + DAY + HOUR);
  assert.equal(settled.total, 1); assert.equal(settled.value, stored.records[0].value >= 50 ? 100 : 0);
  const backwards = summarizeResetForecastLedger({ ...stored, records: [{ ...stored.records[0], createdAt: new Date(now + 4 * HOUR).toISOString(), targetEndAt: new Date(now + 4 * HOUR + DAY).toISOString() }] }, state({ events: [done] }), now + 2 * DAY);
  assert.equal(backwards.total, 0, 'an already-known completion cannot settle a later-created forecast');
  if (process.platform !== 'win32') assert.equal((await stat(`${filePath}.forecasts.json`)).mode & 0o777, 0o600);
});

test('absence in incomplete collection is unresolved, while an explicitly complete window may settle negative', async t => {
  const filePath = await fixture(t); await recordResetForecast({ state: state(), filePath, now });
  const ledger = await readResetForecastLedger(filePath);
  const missing = summarizeResetForecastLedger(ledger, state(), now + DAY + HOUR);
  assert.equal(missing.total, 0); assert.equal(missing.unresolved, 1);
  const covered = summarizeResetForecastLedger(ledger, state({ collection: { completeHistory: true, repliesCoverage: 'observed', oldestPostAt: new Date(now - DAY).toISOString(), fetchedAt: new Date(now + 2 * DAY).toISOString() } }), now + 2 * DAY);
  assert.equal(covered.total, 1); assert.equal(covered.unresolved, 0);
});

test('bounded translated archive and acquisition coverage survive disk write, without overwriting good metadata on an error', async t => {
  t.mock.timers.enable({ apis: ['Date'], now });
  const filePath = await fixture(t);
  const rows = Array.from({ length: 200 }, (_, index) => ({ ...signal(post(100 + index, now - (index + 1) * HOUR, 'Day 3/ Reset')),
    summary: '中'.repeat(240), evidenceTranslation: '中'.repeat(600), translationSource: 'r'.repeat(600), evidence: 'r'.repeat(240) }));
  const collection = { sourceUrl: RESET_RSS_SOURCE, requestedReplies: true, repliesObserved: 41, postsObserved: 19, repliesCoverage: 'observed',
    newestPostAt: new Date(now - HOUR / 2).toISOString(), latestOriginalPostAt: new Date(now - HOUR).toISOString(), latestReplyAt: new Date(now - HOUR / 2).toISOString(),
    oldestPostAt: new Date(now - 8 * DAY).toISOString(), fetchedAt: new Date(now).toISOString(), completeHistory: false };
  await recordResetCheck({ status: 'ok', events: [], history: rows, collection }, { filePath, now });
  assert.ok((await stat(filePath)).size > 128 * 1024);
  const reread = await readResetAnnouncements(filePath);
  assert.equal(reread.history.length, 200); assert.equal(reread.collection.repliesObserved, 41);
  assert.equal(reread.collection.latestOriginalPostAt, collection.latestOriginalPostAt);
  await recordResetCheck({ status: 'error', events: [], message: 'network failed' }, { filePath, now: now + HOUR });
  assert.equal((await readResetAnnouncements(filePath)).collection.fetchedAt, collection.fetchedAt);
  const analysis = presentResetAnnouncements(reread, now).analysis;
  assert.equal(analysis.metrics.latestPostAt, collection.latestOriginalPostAt);
  assert.equal(analysis.metrics.latestReplyAt, collection.latestReplyAt);
});
