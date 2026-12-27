import { createHash } from "node:crypto";

const needsTranslation = source => /[a-z]{3}/i.test(source) && !/[\u3400-\u9fff]/u.test(source);

/** Translate public RSS text only; never send account or conversation data. */
export async function translateResetText(value, { fetchImpl = fetch, signal } = {}) {
  const source = String(value || '').slice(0, 600);
  if (!needsTranslation(source)) return source;
  const url = new URL('https://translate.googleapis.com/translate_a/single');
  for (const [key, value] of Object.entries({ client: 'gtx', sl: 'auto', tl: 'zh-CN', dt: 't', q: source })) url.searchParams.set(key, value);
  const response = await fetchImpl(url, { signal: signal || AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(`Translation HTTP ${response.status}`);
  const result = await response.json();
  const translated = result?.[0]?.map(part => part?.[0] || '').join('');
  if (!translated || !/[\u3400-\u9fff]/u.test(translated)) throw new Error('Translation returned no Chinese text');
  return translated.slice(0, 600);
}

// History is ordered newest first. Translation is optional and shares one
// deadline across the tick, even when reading a response body never settles.
const RETRY_DELAYS = [30 * 60_000, 2 * 60 * 60_000];
export async function translateResetHistory(records, { fetchImpl = fetch, now = Date.now(),
  retries = {}, budgetMs = 1800 } = {}) {
  const result = [...records];
  const pending = new Set();
  const controller = new AbortController();
  let timer, attempts = 0;
  const deadline = new Promise(resolve => {
    timer = setTimeout(() => { controller.abort(); resolve(null); }, budgetMs);
  });
  try {
    for (const [index, record] of records.entries()) {
      if (record.verification && record.verification !== 'rss') continue;
      const source = record.text || record.translationSource || record.evidence || record.summary;
      if (!source || !needsTranslation(source) || (record.translationSource === source && record.evidenceTranslation)) continue;
      // Compact keys keep all 200 backoff entries inside the monitor's 16 KiB
      // status file. An edited post gets a new key and an independent retry.
      const key = createHash('sha256').update(`${record.id}:${source}`).digest('hex').slice(0, 16);
      pending.add(key);
      const [failures, nextAt] = String(retries[key] || '0:0').split(':').map(Number);
      if (attempts >= 8 || controller.signal.aborted || failures > RETRY_DELAYS.length || nextAt > now) continue;
      attempts++;
      try {
        const translated = await Promise.race([translateResetText(source, { fetchImpl, signal: controller.signal }), deadline]);
        if (!translated) throw new Error('Translation budget exhausted');
        result[index] = { ...record, summary: translated.slice(0, 240), evidenceTranslation: translated, translationSource: source };
        delete retries[key];
      } catch {
        retries[key] = `${failures + 1}:${now + (RETRY_DELAYS[failures] || 0)}`;
      }
    }
    for (const key of Object.keys(retries)) if (!pending.has(key)) delete retries[key];
    return result;
  } finally {
    clearTimeout(timer);
  }
}
