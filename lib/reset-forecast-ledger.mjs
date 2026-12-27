import { mkdir, open, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import { sharedResetMonitorEnvironment } from './reset-monitor-store.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { classifyResetStatements } from './reset-classifier.mjs';
import { buildResetAnalysis, buildResetForecast } from './reset-analysis.mjs';

const DAY = 86_400_000;
const MAX_RECORDS = 512;
const MAX_BYTES = 2 * 1024 * 1024;
const date = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? Date.parse(value) : null;
const announcementFile = () => sharedResetMonitorEnvironment().AIYOUCODEX_RESET_ANNOUNCEMENTS_PATH;
export const resetForecastLedgerPath = filePath => `${filePath || announcementFile()}.forecasts.json`;
const empty = () => ({ schemaVersion: 1, target: 'public-reset-announcement', createdAt: null, records: [] });

export async function readResetForecastLedger(filePath) {
  let raw;
  try {
    const file = await open(resetForecastLedgerPath(filePath), 'r');
    try { const stat = await file.stat(); if (stat.size > MAX_BYTES) throw new Error('Forecast ledger exceeds its bounded size'); raw = JSON.parse(await file.readFile('utf8')); }
    finally { await file.close(); }
  } catch (error) { if (error.code === 'ENOENT') return empty(); throw error; }
  if (raw?.schemaVersion !== 1 || !Array.isArray(raw.records) || raw.records.length > MAX_RECORDS) throw new Error('Invalid forecast ledger');
  const records = raw.records.filter(row => row && typeof row.id === 'string' && /^[a-f0-9]{24}$/.test(row.id)
    && row.prospective === true && date(row.createdAt) != null && date(row.targetEndAt) === date(row.createdAt) + DAY
    && Number.isFinite(row.value) && row.value >= 0 && row.value <= 100)
    .map(row => ({ id: row.id, createdAt: row.createdAt, targetEndAt: row.targetEndAt, value: row.value,
      range: row.range && Number.isFinite(row.range.low) && Number.isFinite(row.range.high) ? { low: row.range.low, high: row.range.high } : null,
      methodVersion: String(row.methodVersion || '').slice(0, 80), prospective: true,
      knownOccurrenceIds: (Array.isArray(row.knownOccurrenceIds) ? row.knownOccurrenceIds : []).filter(id => /^\d{16,22}$/.test(id)).slice(0, 60),
      outcome: ['hit', 'miss', 'pending', 'unresolved'].includes(row.outcome) ? row.outcome : 'pending',
      actual: typeof row.actual === 'boolean' ? row.actual : null,
      outcomeSourceIds: (Array.isArray(row.outcomeSourceIds) ? row.outcomeSourceIds : []).filter(id => /^\d{16,22}$/.test(id)).slice(0, 20),
      settledAt: date(row.settledAt) == null ? null : row.settledAt }));
  return { ...empty(), createdAt: date(raw.createdAt) == null ? null : raw.createdAt, records };
}

function settleRows(ledger, state, now, analysis) {
  const occurrences = analysis.resetHistory || [];
  return ledger.records.map(row => {
    const start = date(row.createdAt), end = date(row.targetEndAt);
    if (start > now) return { ...row, outcome: 'unresolved', actual: null, outcomeSourceIds: [], settledAt: null };
    if (end > now) return { ...row, outcome: 'pending', actual: null, outcomeSourceIds: [], settledAt: null };
    const observed = occurrences.filter(event => date(event.at) > start && date(event.at) <= end
      && !row.knownOccurrenceIds.includes(event.id));
    const coverage = state?.collection;
    const covered = coverage?.completeHistory === true && coverage.repliesCoverage === 'observed'
      && date(coverage.oldestPostAt) != null && date(coverage.oldestPostAt) <= start
      && date(coverage.fetchedAt) != null && date(coverage.fetchedAt) >= end;
    // Finding no post in an incomplete archive is not evidence of no reset.
    const actual = observed.length ? true : covered ? false : null;
    const outcome = actual == null ? 'unresolved' : (row.value >= 50) === actual ? 'hit' : 'miss';
    return { ...row, actual, outcome, outcomeSourceIds: observed.flatMap(event => event.sourceIds || [event.id]).slice(0, 20),
      settledAt: actual == null ? null : row.settledAt || new Date(now).toISOString() };
  });
}

export function summarizeResetForecastLedger(ledger, state, now = Date.now(), analysis = buildResetAnalysis(state, now, { classifyPost: classifyResetStatements })) {
  const rows = settleRows(ledger || empty(), state, now, analysis);
  const resolved = rows.filter(row => ['hit', 'miss'].includes(row.outcome));
  const hits = resolved.filter(row => row.outcome === 'hit').length;
  const pending = rows.filter(row => row.outcome === 'pending').length;
  const unresolved = rows.filter(row => row.outcome === 'unresolved').length;
  return { value: resolved.length ? Math.round(hits / resolved.length * 100) : null, hits, total: resolved.length, pending, unresolved,
    recorded: rows.length, method: 'prospective-24h-windows', threshold: 50,
    target: '作者是否在未来24小时公开宣布下一轮重置，不是账号到账',
    overlappingWindows: true, calibrated: false,
    firstRecordedAt: rows[0]?.createdAt || null,
    reason: resolved.length ? `事前保存的 ${resolved.length} 个可结算 24 小时窗口中 ${hits} 个方向判断命中；窗口可能重叠，不是独立统计校准。`
      : rows.length ? `已开始保存事前预测；${pending} 个窗口未结束，${unresolved} 个窗口因覆盖不足无法结算。`
        : '尚无事前预测记录，首次采集后开始记录；历史兑现率不冒充预测准确率。',
    recent: rows.slice(-12).reverse().map(({ id, createdAt, targetEndAt, value, outcome, actual }) => ({ id, createdAt, targetEndAt, value, outcome, actual })) };
}

/** At most one immutable prediction per six-hour bucket; never backfills a past window. */
export async function recordResetForecast({ state, filePath, now = Date.now() } = {}) {
  const analysis = buildResetAnalysis(state, now, { classifyPost: classifyResetStatements });
  const forecast = buildResetForecast(state, analysis, now);
  const target = resetForecastLedgerPath(filePath);
  await mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
  let lock;
  try { lock = await open(`${target}.lock`, 'wx', 0o600); }
  catch (error) { if (error.code === 'EEXIST') return { recorded: false, reason: 'busy' }; throw error; }
  const temporary = `${target}.${randomUUID()}.tmp`;
  try {
    const previous = await readResetForecastLedger(filePath);
    const rows = settleRows(previous, state, now, analysis);
    const bucket = Math.floor(now / (6 * 3_600_000));
    const id = createHash('sha256').update(`public-reset-announcement:${bucket}`).digest('hex').slice(0, 24);
    const exists = rows.some(row => row.id === id);
    let recorded = false;
    if (!exists && Number.isFinite(forecast.value)) {
      rows.push({ id, createdAt: new Date(now).toISOString(), targetEndAt: new Date(now + DAY).toISOString(),
        value: forecast.value, range: forecast.range ? { low: forecast.range.low, high: forecast.range.high } : null,
        methodVersion: forecast.methodVersion, prospective: true,
        knownOccurrenceIds: analysis.resetHistory.map(row => row.id).slice(0, 60),
        outcome: 'pending', actual: null, outcomeSourceIds: [], settledAt: null });
      recorded = true;
    }
    const next = { ...empty(), createdAt: previous.createdAt || new Date(now).toISOString(),
      records: rows.sort((a, b) => date(a.createdAt) - date(b.createdAt)).slice(-MAX_RECORDS) };
    const content = JSON.stringify(next, null, 2) + '\n';
    if (Buffer.byteLength(content) > MAX_BYTES) throw new Error('Forecast ledger exceeds its bounded size');
    const file = await open(temporary, 'wx', 0o600);
    try { await file.writeFile(content); await file.sync(); } finally { await file.close(); }
    await rename(temporary, target);
    return { recorded, records: next.records.length, accuracy: summarizeResetForecastLedger(next, state, now, analysis) };
  } finally {
    await unlink(temporary).catch(() => {});
    await lock.close(); await unlink(`${target}.lock`).catch(() => {});
  }
}
