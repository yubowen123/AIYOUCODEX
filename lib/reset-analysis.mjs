/** Pure analysis of attributable public statements. No account telemetry or model calls. */
const DAY = 86_400_000;
const HOUR = 3_600_000;
const valid = row => row && row.verification !== 'unverified' && ['rss', 'original'].includes(row.verification);
const date = value => Number.isFinite(Date.parse(value)) ? Date.parse(value) : null;
const when = row => date(row?.publishedAt);
const median = values => {
  if (!values.length) return null;
  const ordered = [...values].sort((a, b) => a - b), mid = Math.floor(ordered.length / 2);
  return ordered.length % 2 ? ordered[mid] : (ordered[mid - 1] + ordered[mid]) / 2;
};
const body = row => String(row?.translationSource || row?.evidence || row?.summary || '').slice(0, 6000);
const month = time => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit' }).format(time).replace('/', '-');
const boundedText = (value, max = 240) => typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '';

/** Re-analyse the existing bounded archive too, so a parser upgrade is effective immediately. */
export function materializeResetEvidence(state, now, classifyPost) {
  const supplied = (Array.isArray(state?.events) ? state.events : []).filter(row => when(row) != null && when(row) <= now);
  const history = (Array.isArray(state?.history) ? state.history : []).filter(row => when(row) != null && when(row) <= now);
  const events = new Map(supplied.map(row => [row.id, row]));
  if (typeof classifyPost === 'function') {
    for (const signal of [...history].sort((a, b) => when(a) - when(b))) {
      if (!valid(signal) || typeof signal.sourceUrl !== 'string') continue;
      let parsed;
      try { parsed = classifyPost({ id: signal.id, sourceUrl: signal.sourceUrl, publishedAt: signal.publishedAt,
        text: body(signal), postKind: signal.postKind || 'post', references: signal.references || [] }, [...events.values()], now); }
      catch { continue; }
      const statements = Array.isArray(parsed) ? parsed : [parsed];
      parsed = statements[0];
      if (!parsed || parsed.id !== signal.id) continue;
      const previous = events.get(parsed.id);
      // Explicitly verified later completion/cancellation and source links win
      // over a fresh generic parse of the same post.
      events.set(parsed.id, previous ? { ...parsed, ...previous,
        announcementKind: previous.announcementKind && previous.announcementKind !== 'intent' ? previous.announcementKind : parsed.announcementKind,
        references: [...new Set([...(previous.references || []), ...(parsed.references || []), ...(signal.references || [])])],
        postKind: signal.postKind || previous.postKind || parsed.postKind } : parsed);
      if (statements[1] && valid(events.get(parsed.id)) && !['cancelled', 'completed'].includes(previous?.status)) {
        events.set(statements[1].id, statements[1]);
      }
    }
  }
  const signals = new Map(history.map(row => [row.id, row]));
  for (const event of events.values()) if (!event.sourceId) signals.set(event.id, { ...signals.get(event.id), ...event,
    postKind: history.find(row => row.id === event.id)?.postKind || event.postKind || 'post' });
  return { events: [...events.values()].sort((a, b) => when(b) - when(a)),
    signals: [...signals.values()].sort((a, b) => when(b) - when(a)), storedSignals: history };
}

function resetOccurrences(events) {
  const verified = events.filter(valid);
  const completed = verified.filter(row => row.status === 'completed').sort((a, b) => when(a) - when(b));
  const groups = [];
  for (const event of completed) {
    // Repeated propagation confirmations within six hours are one round. A
    // direct reset and a banked grant remain separate operations.
    const previous = groups.find(group => group.status === 'completed' && group.resetType === (event.resetType || 'direct')
      && when(event) - date(group.at) >= 0 && when(event) - date(group.at) <= 6 * HOUR);
    const sourceId = event.sourceId || event.id;
    if (previous) { previous.sourceIds.push(sourceId); previous.sources.push(event); continue; }
    groups.push({ id: sourceId, at: event.publishedAt, status: 'completed', resetType: event.resetType || 'direct',
      sourceIds: [sourceId], sources: [event], accountArrival: 'unknown' });
  }
  const linked = new Set(completed.flatMap(row => row.supersedes || []));
  const declarations = verified.filter(row => ['reset-day', 'batch-progress'].includes(row.announcementKind)
    || row.status === 'tentative' && /\b(?:we (?:are|'re) |i (?:am|'m) )?loading\s+(?:an?|one)\s+banked reset\b/iu.test(body(row)));
  for (const event of declarations.sort((a, b) => when(b) - when(a))) {
    if (linked.has(event.id)) continue;
    const label = /\bDay\s+(\d{1,3})\s*\//iu.exec(body(event))?.[1];
    const batchIndex = /^\s*(?:Day\s+\d{1,3}\s*\/\s*)?Banked\s+([1-3])\s*\/\s*([1-3])/iu.exec(body(event));
    // A reset-day label and the subsequent completion can straddle UTC dates.
    // This temporal grouping only deduplicates history; it never upgrades an
    // announcement to an account arrival or a verified fulfillment relation.
    const completion = groups.find(group => group.status === 'completed' && group.resetType === (event.resetType || 'direct')
      && (!label || !group.campaignDay || group.campaignDay === label)
      && date(group.at) >= when(event) && date(group.at) - when(event) <= 30 * HOUR);
    if (completion) { completion.sourceIds.push(event.id); completion.sources.push(event); if (label) completion.campaignDay = label; continue; }
    const existing = groups.find(group => group.status === 'announced' && group.resetType === (event.resetType || 'direct')
      && (!batchIndex || !group.batchIndex || group.batchIndex === batchIndex[1])
      && (label && group.campaignDay === label && Math.abs(date(group.at) - when(event)) < 36 * HOUR
        || month(date(group.at)) === month(when(event)) && Math.abs(date(group.at) - when(event)) < 6 * HOUR));
    if (existing) { existing.sourceIds.push(event.id); existing.sources.push(event); continue; }
    groups.push({ id: event.id, at: event.publishedAt, status: 'announced', resetType: event.resetType || 'direct',
      campaignDay: label || null, batchIndex: batchIndex?.[1] || null, sourceIds: [event.id], sources: [event], accountArrival: 'unknown' });
  }
  return groups.sort((a, b) => date(b.at) - date(a.at));
}

function fulfillment(events, signals) {
  const eligible = events.filter(row => valid(row) && ['scheduled', 'tentative'].includes(row.status)
    && !['reset-day', 'batch-progress'].includes(row.announcementKind));
  const cases = [], resolved = new Set();
  for (const event of events.filter(row => valid(row) && ['completed', 'cancelled'].includes(row.status))) {
    const source = signals.find(row => row.id === event.id) || event;
    const linkedIds = new Set(event.references || []);
    const preserved = [source.translationSource, source.evidence, source.summary, event.evidence].filter(value => typeof value === 'string').join('\n');
    for (const match of preserved.matchAll(/https:\/\/(?:x\.com|twitter\.com)\/thsottiaux\/status\/(\d{16,22})(?=$|[\s/?#.,;:!<>"')\]])/giu)) linkedIds.add(match[1]);
    const relation = event.relationVerification;
    if (relation && typeof relation === 'object' && relation.type === 'original-post-reference'
      && relation.sourceUrl === event.sourceUrl && ['original', 'rss'].includes(relation.verification)) {
      for (const reference of Array.isArray(relation.referencedIds) ? relation.referencedIds : []) linkedIds.add(reference);
    }
    // Legacy supersedes can be a UI/lifecycle association, not a citation
    // extracted from the author's post. It must not manufacture a hit rate.
    const promises = eligible.filter(row => linkedIds.has(row.id) && when(row) < when(event));
    if (!promises.length) continue;
    promises.forEach(row => resolved.add(row.id));
    cases.push({ id: event.sourceId || event.id, outcome: event.status === 'completed' ? 'fulfilled' : 'cancelled',
      announcementIds: promises.map(row => row.id), sourceUrl: event.sourceUrl, resolvedAt: event.publishedAt });
  }
  const hits = cases.filter(row => row.outcome === 'fulfilled').length, total = cases.length;
  return { value: total ? Math.round(hits / total * 100) : null, hits, total,
    unresolved: eligible.filter(row => !resolved.has(row.id)).length, announcementCount: eligible.length,
    method: 'explicit-source-link', scope: '作者预告的公开兑现，不是预测准确率或本账号到账率', cases: cases.slice(0, 20),
    reason: total ? `仅 ${total} 个有明确原帖关联的已结案预告，${hits} 个有完成声明；未关联预告不记作失败。`
      : '暂无可明确关联的预告—完成样本，不能以时间相近伪造兑现率。' };
}

export function buildResetAnalysis(state, now = Date.now(), { classifyPost } = {}) {
  const { events, signals, storedSignals } = materializeResetEvidence(state, now, classifyPost);
  const superseded = new Set(events.flatMap(row => row.supersedes || []));
  const current = events.filter(row => !superseded.has(row.id));
  const occurrences = resetOccurrences(events);
  const completed = occurrences.filter(row => row.status === 'completed');
  const verifiedSignals = signals.filter(valid);
  const oldestAt = verifiedSignals.at(-1)?.publishedAt || null;
  const newestAt = verifiedSignals[0]?.publishedAt || null;
  const latestPostAt = [state?.collection?.latestOriginalPostAt, ...signals.filter(row => row.postKind !== 'reply').map(row => row.publishedAt)]
    .filter(value => date(value) != null && date(value) <= now).sort((a, b) => date(b) - date(a))[0] || null;
  const latestReplyAt = [state?.collection?.latestReplyAt, signals.find(row => row.postKind === 'reply')?.publishedAt]
    .filter(value => date(value) != null && date(value) <= now).sort((a, b) => date(b) - date(a))[0] || null;
  const activeMonth = month(now);
  const intervals = [...occurrences].reverse().map((row, index, rows) => index ? (date(row.at) - date(rows[index - 1].at)) / HOUR : 0)
    .filter(value => value >= 6 && value <= 60 * 24);
  const completedIntervals = [...completed].reverse().map((row, index, rows) => index ? (date(row.at) - date(rows[index - 1].at)) / HOUR : 0).filter(value => value > 0);
  const metrics = {
    confirmedResets: completed.length, announcedResets: occurrences.length,
    monthResets: completed.filter(row => month(date(row.at)) === activeMonth).length,
    monthAnnouncedResets: occurrences.filter(row => month(date(row.at)) === activeMonth).length,
    monthLabel: activeMonth, latestPostAt, latestReplyAt, latestActivityAt: state?.collection?.newestPostAt || newestAt, latestResetAt: completed[0]?.at || null,
    latestAnnouncedResetAt: events.find(row => valid(row) && row.status !== 'cancelled')?.publishedAt || null,
    postCount: verifiedSignals.filter(row => row.postKind !== 'reply').length,
    replyCount: verifiedSignals.filter(row => row.postKind === 'reply').length,
    coverageStartAt: oldestAt, coverageEndAt: newestAt,
    coverageDays: oldestAt && newestAt ? Math.max(1, Math.ceil((date(newestAt) - date(oldestAt)) / DAY)) : 0,
    completeHistory: state?.collection?.completeHistory === true,
    latestCollection: state?.collection ? { posts: state.collection.postsObserved || 0, replies: state.collection.repliesObserved || 0, repliesCoverage: state.collection.repliesCoverage, fetchedAt: state.collection.fetchedAt } : null,
    accountArrivalKnown: false,
  };
  const counts = { total: events.length, historyTotal: signals.length, historicalSignals: storedSignals.length, current: current.length,
    scheduled: events.filter(row => row.status === 'scheduled').length, tentative: events.filter(row => row.status === 'tentative').length,
    completed: completed.length, cancelled: events.filter(row => row.status === 'cancelled').length, superseded: superseded.size };
  const typical = median(intervals.slice(-12));
  const baseline = { value: intervals.length >= 2 ? Math.max(5, Math.min(75, Math.round((1 - Math.exp(-24 / typical)) * 100 / 5) * 5)) : null,
    resetCount: occurrences.length, confirmedResetCount: completed.length, intervalCount: intervals.length,
    medianIntervalHours: typical, coverageDays: metrics.coverageDays, completeHistory: metrics.completeHistory,
    method: 'observed-interval-heuristic', population: '作者明确宣布的公开重置轮次，不是单个账号到账',
    explanation: intervals.length >= 2 ? `以最近 ${Math.min(12, intervals.length)} 个已观察到的重置声明间隔估算；记录缺口可能拉长间隔，不推断固定周期。`
      : '至少需要 3 个可区分的公开重置轮次才能建立历史间隔参考。' };
  const months = new Map();
  for (const row of occurrences) {
    const key = month(date(row.at)), item = months.get(key) || { month: key, announced: 0, confirmed: 0 };
    item.announced++; if (row.status === 'completed') item.confirmed++; months.set(key, item);
  }
  const analysis = { counts, metrics, latestPublishedAt: latestPostAt || newestAt, latestCompletedAt: metrics.latestResetAt,
    medianIntervalHours: median(completedIntervals), confidence: null, baseline,
    announcementFulfillment: fulfillment(events, signals),
    accuracy: { value: null, hits: 0, total: 0, pending: 0, unresolved: 0, method: 'prospective-24h-windows',
      reason: '尚无事前保存且可结算的预测样本；不使用已发生的历史重置回填预测准确率。' },
    summary: signals.length ? `已整理 ${metrics.postCount} 条帖子、${metrics.replyCount} 条回复，覆盖 ${metrics.coverageDays} 天；辨认出 ${occurrences.length} 轮公开重置声明，其中 ${completed.length} 轮有明确完成声明。${intervals.length < 2 ? '完成或重置声明样本不足，暂不推断固定周期。' : baseline.explanation}` : '暂无历史重置信号可供分析。',
    patternSummary: [baseline.explanation, '预告、重置日声明、完成声明分别记录；公开完成声明不等于当前账号到账。',
      metrics.completeHistory ? '历史覆盖已核验。' : '历史来源有缺口，未采集到的日期不能视为没有重置。'],
    history: signals.map(row => ({ id: row.id, publishedAt: row.publishedAt, status: row.status || 'signal', precision: row.precision || 'unknown', verification: row.verification, superseded: superseded.has(row.id) })),
    resetHistory: occurrences.slice(0, 60).map(row => ({ id: row.id, at: row.at, status: row.status, resetType: row.resetType,
      sourceIds: row.sourceIds, accountArrival: row.accountArrival, sourceUrl: row.sources[0]?.sourceUrl,
      summary: row.status === 'completed' ? '作者明确宣布本轮重置已完成；账号到账需另行核验。' : '作者明确宣布重置日或批次进度，尚无关联完成声明。' })),
    monthly: [...months.values()].sort((a, b) => b.month.localeCompare(a.month)).slice(0, 12),
  };
  Object.defineProperty(analysis, '_events', { value: events, enumerable: false });
  Object.defineProperty(analysis, '_signals', { value: signals, enumerable: false });
  return analysis;
}

/** An explainable heuristic, never labelled as a calibrated statistical probability. */
export function buildResetForecast(state, analysis, now = Date.now()) {
  const events = analysis._events || [], signals = analysis._signals || [];
  const completed = events.filter(row => valid(row) && row.status === 'completed').sort((a, b) => when(b) - when(a))[0] || null;
  const latestOccurrence = analysis.resetHistory[0];
  const after = latestOccurrence ? date(latestOccurrence.at) : completed ? when(completed) : now - 2 * DAY;
  const superseded = new Set(events.flatMap(row => row.supersedes || []));
  const eligible = events.filter(row => valid(row) && !superseded.has(row.id) && when(row) <= now && now - when(row) < 3 * DAY
    && !['reset-day', 'batch-progress'].includes(row.announcementKind));
  const multipleRounds = row => /\b(?:next\s+(?:two|three|[2-3])\s+days?|each day|every day|[2-3]\s+resets?)\b|未来\s*[2-3]\s*天/iu.test(`${body(row)} ${row.timeBasis || ''}`);
  const completedFollowUp = row => !multipleRounds(row) && events.find(done => valid(done) && done.status === 'completed'
    && done.resetType === row.resetType && when(done) > when(row) && when(done) - when(row) <= 3 * DAY
    && (date(row.targetAt) == null || Math.abs(when(done) - date(row.targetAt)) <= 36 * HOUR));
  const followedUp = eligible.filter(row => ['scheduled', 'tentative'].includes(row.status) && completedFollowUp(row));
  const promise = eligible.filter(row => !completedFollowUp(row) && (row.status === 'scheduled' && date(row.targetAt) > now && date(row.targetAt) <= now + 2 * DAY
    || row.status === 'tentative' && (when(row) > after || events.some(done => done.sourceId === row.id && when(done) === after)) && now - when(row) < 2 * DAY))
    .sort((a, b) => (a.status === 'scheduled' ? 0 : 1) - (b.status === 'scheduled' ? 0 : 1) || when(b) - when(a))[0];
  const cancelled = eligible.find(row => row.status === 'cancelled' && when(row) > after && (!promise || when(row) >= when(promise)));
  const freshSignals = signals.filter(row => valid(row) && when(row) > after && now - when(row) < DAY && !/@claudeai\b|\banthropic\b/iu.test(body(row)));
  const positive = freshSignals.find(row => /\b(?:like giving resets|(?:giving|granting) resets|reset.{0,35}(?:vote|both)|(?:vote|both).{0,35}reset|demand a reset|not enough resets)\b/iu.test(body(row)));
  const checked = date(state?.collection?.fetchedAt) ?? date(state?.lastSuccessAt);
  const ageMinutes = checked == null ? null : Math.max(0, Math.round((now - checked) / 60_000));
  const stale = state?.checkStatus !== 'ok' || ageMinutes == null || ageMinutes > 30;
  let value = analysis.baseline.value, source = null;
  const reasons = [];
  if (value != null) reasons.push({ kind: 'history', label: '历史重置间隔',
    detail: `历史间隔给出约 ${value}% 的 24 小时参考值。${analysis.baseline.explanation}`, weight: value,
    baselineValue: value, sourceUrl: null, publishedAt: null,
    sourceExamples: analysis.resetHistory.slice(0, 3).map(row => ({ sourceUrl: row.sourceUrl, at: row.at, status: row.status })),
    intervalCount: analysis.baseline.intervalCount, medianIntervalHours: analysis.baseline.medianIntervalHours });
  if (followedUp.length) reasons.push({ kind: 'completed-follow-up', label: '单轮预告已有后续完成声明',
    detail: '同类重置在预告之后已有完成声明，不继续把旧承诺算作下一轮高概率；时间归并不计入明确关联的兑现率。',
    weight: 0, sourceUrl: completedFollowUp(followedUp[0])?.sourceUrl || null, publishedAt: completedFollowUp(followedUp[0])?.publishedAt || null });
  if (latestOccurrence && now - date(latestOccurrence.at) < 12 * HOUR && value != null) {
    const reduction = Math.round(value * (0.55 + 0.45 * Math.max(0, now - date(latestOccurrence.at)) / (12 * HOUR)));
    reasons.push({ kind: 'recent-reset', label: '本轮已有重置声明', detail: '刚发生的公开重置与下一次重置分开统计，降低仅由历史频率产生的近期估计。', weight: reduction - value,
      sourceUrl: latestOccurrence.sourceUrl, publishedAt: latestOccurrence.at }); value = reduction;
  }
  if (cancelled) { value = 5; source = cancelled;
    reasons.push({ kind: 'cancellation', label: '作者明确取消', detail: cancelled.summary, weight: -60, sourceUrl: cancelled.sourceUrl, publishedAt: cancelled.publishedAt }); }
  else if (promise) {
    const horizon = date(promise.targetAt) == null ? null : (date(promise.targetAt) - now) / HOUR;
    const next = promise.status === 'scheduled' ? horizon > 24 ? 65 : promise.precision === 'deadline' ? 85 : 90 : 75;
    const original = signals.find(row => row.id === promise.id) || promise;
    const multiday = multipleRounds(promise);
    const progress = signals.filter(row => row.announcementKind === 'batch-progress' && when(row) > when(promise));
    const delta = next - (value || 0);
    const windowDetail = horizon == null ? '原帖没有可可靠换算的具体时刻，不能显示精确倒计时。'
      : horizon > 24 ? `该计划的窗口上界距今约 ${Math.ceil(horizon)} 小时，部分安排可能落在 24 小时之外。`
        : `该计划的窗口上界距今约 ${Math.ceil(horizon)} 小时，仍覆盖未来 24 小时内的安排；上界不是精确到账时刻。`;
    const multidayDetail = multiday ? `这是多日安排${progress.length ? '，后续批次进度简写不能证明整项安排已全部完成' : '，不能当作只有一轮的预告'}。` : '';
    reasons.push({ kind: promise.postKind === 'reply' ? 'reply-promise' : 'promise', label: promise.status === 'scheduled' ? horizon > 24 ? '未来两日明确计划' : '24 小时内明确预告' : '作者明确意向，时间未定',
      detail: `${windowDetail}${multidayDetail}在${value == null ? '缺少可用历史基线时' : `历史参考约 ${value}% 的基础上`}，该明确计划按规则将参考值调整为 ${next}%${delta > 0 ? `（增加 ${delta} 个百分点）` : ''}；未经统计校准。`,
      weight: delta, adjustedValue: next, baselineValue: value, sourceUrl: promise.sourceUrl, publishedAt: promise.publishedAt,
      sourceExcerpt: boundedText(body(original), 500), evidence: boundedText(promise.evidence, 240),
      evidenceTranslation: boundedText(original.evidenceTranslation || (/\p{Script=Han}/u.test(original.summary || '') ? original.summary : ''), 600),
      timeBasis: boundedText(promise.timeBasis, 300), windowStartAt: promise.windowStartAt || null,
      targetAt: promise.targetAt || null, precision: promise.precision || 'unknown', multiday,
      remainingWindowHours: horizon == null ? null : Math.max(0, Math.ceil(horizon * 10) / 10), progressEvidenceIds: progress.map(row => row.id).slice(0, 8) }); value = next; source = promise;
  } else if (positive) { const next = value == null ? 35 : Math.min(65, value + (positive.postKind === 'reply' ? 8 : 12));
    reasons.push({ kind: 'intent', label: positive.postKind === 'reply' ? '回复中的弱意向' : '帖子中的弱意向',
      detail: `作者表达重置意愿或参与讨论，尚不是重置承诺。按弱信号将参考值${value == null ? '设为' : `从 ${value}% 调整为`} ${next}%，不按明确排期处理。`,
      weight: next - (value || 0), sourceUrl: positive.sourceUrl, publishedAt: positive.publishedAt,
      sourceExcerpt: boundedText(body(positive), 500), evidenceTranslation: boundedText(positive.evidenceTranslation || '', 600),
      targetAt: null, precision: 'unknown', multiday: false }); value = next; source = positive; }
  if (stale) reasons.push({ kind: 'coverage', label: '最新覆盖有缺口', detail: ageMinutes == null ? '尚无可核验的最近采集时间。' : `最近核验距今 ${ageMinutes} 分钟；旧证据不能证明当前没有新消息。`, weight: 0, sourceUrl: null, publishedAt: null });
  if (state?.collection?.requestedReplies && state.collection.repliesCoverage !== 'observed') reasons.push({ kind: 'replies', label: '回复覆盖不足', detail: '未可靠获得当前回复，不将缺失回复解释为作者未预告。', weight: 0, sourceUrl: null, publishedAt: null });
  const lowSample = analysis.baseline.intervalCount < 5;
  const confidence = value == null ? 'insufficient' : stale || lowSample || !analysis.metrics.completeHistory ? 'low' : 'medium';
  const width = Math.min(40, (promise ? 12 : lowSample ? 25 : 18) + (stale ? 12 : 0) + (!analysis.metrics.completeHistory ? 8 : 0));
  const range = value == null ? null : { low: Math.max(0, value - width), high: Math.min(99, value + width), kind: 'heuristic-sensitivity-range', label: '启发式参考范围，不是统计置信区间' };
  const label = value == null ? '样本不足' : value >= 70 ? '可能性较高' : value >= 40 ? '可能性中等' : '可能性较低';
  const reason = cancelled ? '作者明确取消重置。' : promise ? promise.summary : positive ? '作者表达重置意愿，尚未承诺。'
    : value != null ? '当前未读到新的明确承诺，使用历史公开重置间隔作参考。'
      : completed ? '最近重置已完成，历史样本还不足以估计下一次。' : '历史重置样本不足，不能给出有依据的数值。';
  const latestReset = analysis.metrics.latestResetAt;
  return { value, range, label, confidence, approximate: true, horizonHours: 24, method: '历史间隔 + 公开帖子及回复的规则估计，未经统计校准',
    methodVersion: 'tibo-public-history-v3', target: '未来24小时作者公开宣布下一轮重置；不代表本账号到账',
    stale, ageMinutes, reason, reasons, sourceUrl: source?.sourceUrl || null, latestCompleted: completed,
    baseline: analysis.baseline, asOf: new Date(now).toISOString(), activePromiseId: promise?.id || null,
    dismissedPromiseIds: followedUp.map(row => row.id),
    verdict: value == null ? '历史样本不足，暂不能可靠判断下一轮重置。' : `未来24小时重置${label}，参考值约 ${value}%。${latestReset ? '最近一次已有作者完成声明；本账号到账仍需核验。' : '尚未记录可明确核验的完成声明。'}`,
    latestPublicResetAt: latestOccurrence?.at || null, latestConfirmedResetAt: latestReset };
}
