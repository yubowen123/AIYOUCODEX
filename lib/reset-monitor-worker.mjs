import { readResetAnnouncements, recordResetCheck, resetAnnouncementPath,
  retainResetRecords, RESET_MAX_EVENTS, RESET_MAX_HISTORY } from "./reset-announcements.mjs";
import { collectResetRss } from "./reset-rss.mjs";
import { translateResetHistory } from "./reset-translation.mjs";
import { classifyResetPost } from "./reset-classifier.mjs";
import { recordResetForecast } from "./reset-forecast-ledger.mjs";
import { nextResetMonitorRun, readResetMonitorConfig, readResetMonitorStatus, resetMonitorPath, writeMonitorJson } from "./reset-monitor-store.mjs";

/** Runs in the supervised backend, even when there is no Codex renderer/chat. */
export async function tickResetMonitor({ filePath = resetMonitorPath(), announcementPath = resetAnnouncementPath(),
  now = Date.now(), fetchImpl = fetch, translationFetchImpl = fetch, force = false } = {}) {
  const config = await readResetMonitorConfig(filePath, now);
  const previous = await readResetMonitorStatus(filePath);
  const lastRunAt = Number.isFinite(previous?.lastRunAt) ? previous.lastRunAt : null;
  const nextRunAt = nextResetMonitorRun(config, previous, now);
  const status = { schemaVersion: 1, pid: process.pid, running: true, heartbeatAt: now,
    configRevision: config.revision, lastRunAt, nextRunAt, lastStatus: previous?.lastStatus || "never",
    message: previous?.message || "等待首次采集", lastEventCount: previous?.lastEventCount || 0,
    consecutiveFailures: previous?.consecutiveFailures || 0, newestPostAt: previous?.newestPostAt || null,
    rssCache: previous?.rssCache || null, collection: previous?.collection || null,
    translationRetries: { ...previous?.translationRetries }, forecastMessage: previous?.forecastMessage || null };
  if (!config.enabled || (!force && nextRunAt > now)) {
    await writeMonitorJson(`${filePath}.status`, status);
    return { ...status, checked: false };
  }
  // One overdue check after wake/restart; never replay every missed interval.
  try {
    const batch = await collectResetRss({ filePath: announcementPath, fetchImpl, now, cache: status.rssCache });
    const old = await readResetAnnouncements(announcementPath);
    const historyById = new Map(old.history.map(record => [record.id, record]));
    const incoming = [];
    for (const record of batch.history) {
      const prior = historyById.get(record.id);
      if (prior?.verification === "rss" && prior.reviewKey === record.reviewKey
        && prior.translationSource === record.text && prior.publishedAt === record.publishedAt
        && prior.postKind === record.postKind && prior.references.join() === record.references.join()) continue;
      // Preserve up to 600 original characters even when translation is offline
      // or deferred. The persisted summary/evidence fields only keep 240.
      const next = { ...record, translationSource: record.text };
      if (prior?.translationSource === record.text && prior.evidenceTranslation) {
        next.summary = prior.summary;
        next.evidenceTranslation = prior.evidenceTranslation;
      }
      incoming.push(next);
    }
    const retained = retainResetRecords(old.history, incoming, RESET_MAX_HISTORY);
    const history = await translateResetHistory(retained, { fetchImpl: translationFetchImpl, now, retries: status.translationRetries });
    // Revisit retained RSS signals after a parser upgrade, including on 304.
    // Manual and unverified records must never be relabelled as RSS evidence.
    const known = new Set(old.events.map(event => event.id));
    const fullText = new Map(batch.candidates.map(post => [post.id, post.text]));
    const detected = [];
    for (const signal of [...history].reverse()) {
      if (signal.verification !== "rss" || known.has(signal.id)) continue;
      const text = fullText.get(signal.id) || signal.translationSource || signal.evidence;
      const event = classifyResetPost({ ...signal, text }, [...old.events, ...detected], now);
      if (event) detected.push(event);
    }
    // Only count additions that fit the same retention window as the store.
    // Otherwise evicted posts reappear as "new" on every unchanged feed.
    const events = retainResetRecords(old.events, detected, RESET_MAX_EVENTS).filter(event => !known.has(event.id));
    const message = batch.partial ? `回复订阅暂不可读，已保留原帖与历史分析；最新发布时间 ${batch.newestPostAt}。`
      : batch.notModified ? `RSS 内容未变化，复核历史后新增 ${events.length} 条公告。订阅最新发布时间 ${batch.newestPostAt}。`
      : `内置监控采集成功：读取 ${batch.fetched - (batch.replyCount || 0)} 条 Tibo 原帖、${batch.replyCount || 0} 条回复，新增 ${events.length} 条明确公告；订阅最新发布时间 ${batch.newestPostAt}。`;
    // Persist events and acknowledgements together. A crash cannot acknowledge
    // a candidate before its classification has been durably recorded.
    await recordResetCheck({ status: batch.partial ? "partial" : "ok", message, events,
      history: history.filter(record => record.verification === "rss" && historyById.get(record.id) !== record),
      collection: batch.collection || status.collection, reviewedPosts: batch.reviewedPosts },
      { filePath: announcementPath, now });
    Object.assign(status, { lastStatus: batch.partial ? "partial" : "ok", message,
      lastEventCount: events.length, consecutiveFailures: 0,
      newestPostAt: batch.newestPostAt, rssCache: batch.cache, collection: batch.collection || status.collection });
    try {
      await recordResetForecast({ state: await readResetAnnouncements(announcementPath), filePath: announcementPath, now });
      status.forecastMessage = null;
    } catch {
      // A forecast ledger write is secondary to durable public evidence.
      // Never turn a successful collection into a failed/empty observation.
      status.forecastMessage = "本次预测评估记录暂未保存；已采集的公开证据保留。";
    }
  } catch (error) {
    const message = `内置监控采集失败，保留既有公告：${error.message}`.slice(0, 300);
    await recordResetCheck({ status: "error", message, events: [] }, { filePath: announcementPath, now });
    Object.assign(status, { lastStatus: "error", message, lastEventCount: 0, consecutiveFailures: status.consecutiveFailures + 1 });
  }
  // Read configuration again: pausing/changing the interval during an HTTP
  // request must not be overwritten by that request's completion.
  const actual = await readResetMonitorConfig(filePath, now);
  const interval = actual.intervalMinutes * 60_000;
  const retryInterval = Math.max(interval, Math.min(60 * 60_000, interval * 2 ** Math.min(status.consecutiveFailures, 10)));
  Object.assign(status, { configRevision: actual.revision, lastRunAt: now,
    nextRunAt: actual.enabled ? now + retryInterval : null });
  await writeMonitorJson(`${filePath}.status`, status);
  return { ...status, checked: true };
}
