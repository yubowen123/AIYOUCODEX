import { normalizeResetAnnouncement, RESET_RSS_SOURCE } from "./reset-announcements.mjs";

const HOUR = 3_600_000;
const NUMBERS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8,
  nine: 9, ten: 10, twelve: 12, twentyfour: 24 };
const OFFSETS = { UTC: 0, GMT: 0, PST: -8, PDT: -7, EST: -5, EDT: -4 };
const number = (value) => /^\d+$/.test(value) ? Number(value) : NUMBERS[value.toLowerCase()];
const excerpt = (text) => text.trim().split(/\s+/u).slice(0, 25).join(" ").slice(0, 240);

export function extractResetTime(text, publishedAt) {
  const published = Date.parse(publishedAt);
  if (!Number.isFinite(published)) return null;
  const nextDays = /\b(?:over\s+)?(?:the\s+)?next\s+(one|two|three|[1-3])\s+days?\b/iu.exec(text);
  if (nextDays && /\b(?:will|going to)\b/iu.test(text)) return {
    precision: "deadline", targetAt: new Date(published + number(nextDays[1]) * 24 * HOUR).toISOString(),
    timeBasis: `按原帖“${nextDays[0]}”保留未来 ${number(nextDays[1])} 天的上界；不是精确到账时刻。`,
  };
  const relative = /\b(in|within)\s+(\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten|twelve)(?:\s*(?:-|–|to)\s*(\d{1,3}))?\s*(minutes?|hours?)\b/iu.exec(text);
  if (relative && !/\b(?:about|around|roughly|approximately|maybe)\s*$/iu.test(text.slice(0, relative.index))) {
    const unit = /^minute/i.test(relative[4]) ? 60_000 : HOUR;
    const start = published + number(relative[2]) * unit;
    const target = relative[3] ? published + number(relative[3]) * unit : start;
    if (start > published && target >= start && target - published <= 30 * 24 * HOUR && target - start <= 24 * HOUR) {
      return { precision: relative[3] && target > start ? "window" : relative[1].toLowerCase() === "within" ? "deadline" : "exact",
        targetAt: new Date(target).toISOString(),
        ...(target > start ? { windowStartAt: new Date(start).toISOString() } : {}),
        timeBasis: `按原帖发布时间 ${publishedAt} 加上原文“${relative[0]}”计算。` };
    }
  }
  const iso = /\b20\d{2}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:\d{2})\b/iu.exec(text);
  if (iso && Number.isFinite(Date.parse(iso[0])) && new Date(`${iso[0].slice(0, 10)}T00:00:00Z`).toISOString().startsWith(iso[0].slice(0, 10))) return {
    precision: /\b(?:by|before|no later than)\s*$/iu.test(text.slice(0, iso.index)) ? "deadline" : "exact",
    targetAt: new Date(iso[0]).toISOString(), timeBasis: `原帖给出含时区的时间 ${iso[0]}。`,
  };
  // Resolve calendar words in the supplied timezone, even across UTC midnight.
  const clock = /\b(?:(today|tomorrow)[,\s]+)?(?:(at|by|before|no later than)\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\s*(UTC|GMT|PST|PDT|EST|EDT)\b(?:\s+(today|tomorrow)\b)?/iu.exec(text);
  if (clock) {
    const [, prefix, qualifier, hour, minute = "0", meridiem, zoneRaw, suffix] = clock;
    const lead = text.slice(0, clock.index);
    const continuation = /\b(tomorrow|today)\b[^.!?]{0,120}[.!]\s*(?:lands?|landing)\s*$/iu.exec(lead);
    const day = (prefix || suffix || continuation?.[1] || "").toLowerCase();
    if (!day || (prefix && suffix) || /\b(?:around|about|roughly|approximately)\s*$/iu.test(lead)
        || +hour < 1 || +hour > 12 || +minute > 59) return null;
    const zone = zoneRaw.toUpperCase(), offset = OFFSETS[zone];
    const localDay = new Date(published + offset * HOUR);
    const target = Date.UTC(localDay.getUTCFullYear(), localDay.getUTCMonth(), localDay.getUTCDate() + (day === "tomorrow" ? 1 : 0),
      +hour % 12 + (meridiem.toLowerCase() === "pm" ? 12 : 0), +minute) - offset * HOUR;
    if (target <= published) return null;
    const deadline = qualifier && !/^at$/iu.test(qualifier);
    return { precision: deadline ? "deadline" : "exact", targetAt: new Date(target).toISOString(),
      timeBasis: "以发帖时 " + zone + " 的日期为准，取" + (day === "tomorrow" ? "次日" : "当日") + " " + clock[0] + (deadline ? " 为预告上界。" : "。") };
  }
  const endOfDay = /\b(?:by\s+)?(?:EOD|end of (?:the )?day)\s*(UTC|GMT|PST|PDT|EST|EDT)\b/iu.exec(text);
  if (endOfDay) {
    const zone = endOfDay[1].toUpperCase(), offset = OFFSETS[zone];
    const local = new Date(published + offset * HOUR);
    const tomorrow = /\btomorrow\b/iu.test(text.slice(0, endOfDay.index));
    const target = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + (tomorrow ? 1 : 0), 23, 59, 59) - offset * HOUR;
    if (target > published) return { precision: "deadline", targetAt: new Date(target).toISOString(),
      timeBasis: `按原帖 ${zone} 当地日期${tomorrow ? "次日" : "当日"}的日末作为“${endOfDay[0]}”上界；不是精确到账时刻。` };
  }
  const absolute = /\b(20\d{2})[-/](\d{1,2})[-/](\d{1,2})[ T](\d{1,2}):(\d{2})\s*(UTC|GMT|PST|PDT|EST|EDT)\b/iu.exec(text);
  if (!absolute) return null;
  const [, year, month, day, hour, minute, zoneRaw] = absolute;
  const zone = zoneRaw.toUpperCase();
  const local = new Date(Date.UTC(+year, +month - 1, +day, +hour, +minute));
  if (local.getUTCFullYear() !== +year || local.getUTCMonth() !== +month - 1 || local.getUTCDate() !== +day
    || +hour > 23 || +minute > 59) return null;
  return { precision: /\b(?:by|before|no later than)\s*$/iu.test(text.slice(0, absolute.index)) ? "deadline" : "exact",
    targetAt: new Date(local.getTime() - OFFSETS[zone] * HOUR).toISOString(),
    timeBasis: `原帖明确给出 ${absolute[0]}；按 ${zone} = UTC${OFFSETS[zone] >= 0 ? "+" : ""}${OFFSETS[zone]} 换算。` };
}

/** Rules only promote explicit first-party statements. Ambiguous text stays historical data. */
export function classifyResetPost(post, knownEvents = [], now = Date.now()) {
  return classifyResetStatements(post, knownEvents, now)[0] || null;
}

// Keep the public post ID for the next announcement. Replay also counts
// the prior completion, without inventing another URL or another post.
export function classifyResetStatements(post, knownEvents = [], now = Date.now()) {
  const text = String(post?.text || "").slice(0, 6000).trim();
  const [previous = "", ...rest] = text.split(/(?<=[.!?])\s+/u);
  const nextText = rest.join(" ");
  const explicitDone = /^(?:(?:Plus|Pro|Business|Codex|ChatGPT) )?reset (?:got [^.!?]{0,40}, but )?(?:is |has )?(?:done|completed|landed|finished)(?: now)?[.!]$/iu.test(previous);
  const propagated = /\bpropagat(?:e|ing|ion)\b[^.!?]{0,30}\b(?:all done|fully completed)[.!]$/iu.test(previous)
    && /\breset\b/iu.test(nextText) && knownEvents.some(event => post.references?.includes(event.id)
      && ["rss", "original"].includes(event.verification) && ["scheduled", "tentative"].includes(event.status));
  const again = /^(?:Tomorrow,? (?:there is another (?:one|reset)|we (?:will )?reset again)|(?:Another|Next|Second) reset (?:lands? |landing )?tomorrow)\b/iu.test(nextText);
  if ((explicitDone || propagated) && again && post.postKind !== "reply" && /^https:\/\/x\.com\/thsottiaux\/status\/\d{16,22}$/.test(post.sourceUrl || "")
    && !/[?“”"]|\b(?:perhaps|might|maybe|joking|not happening|cancelled|canceled|if|unless|rumou?r|kidding|button|password|won't|will not|could|would|wish)\b/iu.test(text)) {
    const scope = /^(Plus|Pro|Business)\b/iu.exec(previous)?.[1] || "未说明";
    const common = { sourceUrl: post.sourceUrl, publishedAt: post.publishedAt, verification: "rss",
      feedUrl: RESET_RSS_SOURCE, postKind: "post", resetType: "direct" };
    const time = extractResetTime(nextText, post.publishedAt);
    try {
      const next = normalizeResetAnnouncement({ ...common, status: time ? "scheduled" : "tentative",
        ...time, scope: "未说明", evidence: excerpt(nextText), announcementKind: time ? "scheduled" : "intent",
        summary: "作者确认上一轮完成，同时预告次日再重置一次。下一轮适用范围未说明。" }, now);
      const done = normalizeResetAnnouncement({ ...common, status: "completed", scope, evidence: excerpt(previous),
        references: post.references || [], announcementKind: "completion",
        summary: "作者确认上一轮重置完成，当前账号到账仍需核验。" }, now);
      return [next, { ...done, id: done.id + ":prior", sourceId: done.id }];
    } catch { return []; }
  }
  const single = classifySingleReset(post, knownEvents, now);
  return single ? [single] : [];
}

function classifySingleReset(post, knownEvents, now) {
  const body = String(post?.text || "").replace(/[’‘]/g, "'").replace(/\breseting\b/giu, "resetting").slice(0, 6000);
  if (!/^https:\/\/x\.com\/thsottiaux\/status\/\d{16,22}$/.test(post?.sourceUrl || "")) return null;
  const knownIds = new Set(knownEvents.map((event) => event.id));
  const linked = (post.references || []).filter((id) => knownIds.has(id));
  const dailyReset = post.postKind !== "reply" && /\bDay\s+\d{1,3}\s*\//iu.test(body)
    && !/[“”"]|\b(?:someone said|they said|according to|rumou?r|wish|hope)\b/iu.test(body)
    && /(?:\bDay\s+\d{1,3}\s*\/\s*(?:Rest and |Le limit )?Reset\s*[.!]?\s*$|\btoday is (?:also )?a reset\b|\bit(?:'s| is) reset day today\b|\bthat(?:'s| is) a reset\b|\band reset\.\s*Enjoy\b)/iu.test(body);
  const bankedProgress = post.postKind !== "reply" && /^\s*(?:Day\s+\d{1,3}\s*\/\s*)?Banked\s+([1-3])\s*\/\s*([1-3])\s*[.!]?\s*$/iu.exec(body);
  const bankedPlan = bankedProgress && +bankedProgress[1] <= +bankedProgress[2] && knownEvents
    .filter(event => event.verification !== "unverified" && ["scheduled", "tentative"].includes(event.status)
      && event.resetType === "banked" && Date.parse(event.publishedAt) < Date.parse(post.publishedAt)
      && Date.parse(post.publishedAt) - Date.parse(event.publishedAt) <= 3 * 24 * HOUR)
    .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))[0];
  // Short first-party launch notes may omit Codex. Keep these patterns
  // anchored to full statements and out of conversational replies.
  const standalone = post.postKind !== "reply" && !/\b(?:password|server|device|button|feature|settings|account recovery|claude|gemini|anthropic)\b/iu.test(body)
    && /(?:^|[.!]\s+)(?:(?:Second|Plus|Pro|Business|Global|Codex) )?reset (?:lands? (?:by|before|today|tomorrow)|landing (?:today|tomorrow)|landed[.!]?(?:\s|$)|is done[.!]?(?:\s|$))|^My dot just confirmed that the reset is done[.!]?$/iu.test(body.trim());
  const productContext = standalone || /\b(?:codex|chatgpt|quota|usage|limits?|banked reset|reset counts?)\b/iu.test(body) || linked.length > 0
    || /\bresets?\s+(?:all|fully)\s+propagated\b|\breset has been processed\b/iu.test(body)
    || /\b(?:global reset|all reset for everyone|reset (?:has been )?propagated to accounts)\b/iu.test(body)
    || /\breset\b.{0,100}\b(?:all propagated|it(?:'s| is) done)\b/iu.test(body)
    || dailyReset || Boolean(bankedPlan)
    || (post.postKind === "reply" && /\b(?:giving|granting|issuing) resets?\b/iu.test(body));
  if (bankedPlan) {
    try { return normalizeResetAnnouncement({ sourceUrl: post.sourceUrl, publishedAt: post.publishedAt, status: "tentative",
      summary: "作者发布 banked 重置批次进度简写，关联此前的重置计划；未证明本账号到账。", scope: bankedPlan.scope || "未说明",
      verification: "rss", feedUrl: RESET_RSS_SOURCE, evidence: excerpt(body), resetType: "banked", postKind: "post",
      announcementKind: "batch-progress", references: [bankedPlan.id] }, now); } catch { return null; }
  }
  if (!productContext || !/\breset(?:s|ting)?\b/iu.test(body) || /^(?:RT\s+@|R\s+to\s+@)/iu.test(body)) return null;
  // Tibo's daily launch labels announce a reset day, rather than proving that
  // every subscriber has received it. Preserve this distinction in history.
  if (dailyReset) {
    try { return normalizeResetAnnouncement({ sourceUrl: post.sourceUrl, publishedAt: post.publishedAt, status: "tentative",
      summary: "作者明确宣布本次为重置日；具体到账时间与本账号到账仍待核验。", scope: "未说明", verification: "rss",
      feedUrl: RESET_RSS_SOURCE, evidence: excerpt(body), resetType: /\bbanked\b/iu.test(body) ? "banked" : "direct",
      postKind: "post", announcementKind: "reset-day", references: post.references || [] }, now); } catch { return null; }
  }
  const sentences = body.split(/(?<=[.!?])\s+/u).map((text) => text.trim()).filter(Boolean);
  const relevant = sentences.flatMap((text, index) => /\breset(?:s|ting)?\b/iu.test(text)
    ? [text, ...(sentences[index + 1] && /^(?:All propagated|It(?:'s| is) done)[.!]?$/iu.test(sentences[index + 1]) ? [sentences[index + 1]] : [])] : []);
  for (const sentence of relevant) {
    // Quotes, speculation, questions and negation are not promises of a reset.
    if (/\?|[“”"]|\b(?:perhaps|possibly|wish|hope|jok(?:e|ing)|kidding|rumou?r|according to|someone said|they said|if|maybe|might|could|would)\b/iu.test(sentence)) continue;
    if (/\breset\s+(?:button|password|settings|feature|option|api)\b/iu.test(sentence)) continue;
    let status;
    if (/\b(?:cancelled|canceled|won't happen|will not happen|not happening)\b/iu.test(sentence)) status = "cancelled";
    else if (/\b(?:not|never|won't|cannot|can't)\b/iu.test(sentence)) continue;
    else if (/^(?:All propagated|It(?:'s| is) done)[.!]?$/iu.test(sentence)) status = "completed";
    else if (!/\b(?:will|going to)\b/iu.test(sentence) && (
      /\b(?:we|i)(?:'ve| have)?\s+(?:(?:now|just|already)\s+)?(?:reset\s+(?:codex|chatgpt|usage|limits?|quotas?|(?:your|the|all|everyone's)\s+(?:usage|limits?|quotas?))|(?:added|granted|issued|sent|distributed)\s+(?:(?:an?|one|\d+|extra|new)\s+)*(?:banked\s+)?resets?(?!\s+(?:button|feature|option|API))\b)/iu.test(sentence)
      || /\breset(?:s)?\b.{0,45}\b(?:(?:all|fully) propagated|completed|finished|done|now available|now live|have (?:been )?(?:applied|granted|distributed)|has been (?:applied|granted|distributed|processed)|has been propagated to accounts)\b/iu.test(sentence)
      || (standalone && /\breset landed[.!]?$/iu.test(sentence))
      || /\bbanked reset (?:is (?:now )?online|has been activated)\b/iu.test(sentence)
      || /\ball reset for everyone\b/iu.test(sentence)
    )) status = "completed";
    else if (/\b(?:we|i)(?:'ll| will| are going to| am going to| plan to)\s+(?:reset\b|(?:add|grant|issue|send|distribute|load)\s+(?:(?:an?|one|\d+|extra|new)\s+)*(?:banked\s+)?resets?(?!\s+(?:button|feature|option|API))\b)/iu.test(sentence)
      || /\b(?:we are|we're|i am|i'm)\s+(?:resetting\b|(?:adding|granting|issuing|sending|distributing|loading)\s+(?:(?:an?|one|\d+|extra|new)\s+)*(?:banked\s+)?resets?(?!\s+(?:button|feature|option|API))\b)/iu.test(sentence)
      || (standalone && /\breset lands? (?:by|before|today|tomorrow)\b/iu.test(sentence))
      || /\b(?:global reset (?:today|tomorrow)|(?:we'll|we will) be adding (?:a|one|\d+) banked resets?)\b/iu.test(sentence)
      || /\breset(?:s)?\b.{0,35}\b(?:will|coming|scheduled|landing)\b/iu.test(sentence)
      || /\b(?:we|i)(?:'ll| will| are going to| am going to)\s+(?:do|give)\s+(?:(?:an?|one|\d+|extra|new|full|global)\s+)*(?:banked\s+)?resets?\b/iu.test(sentence)
      || /\b(?:next\s+(?:one|two|three|[1-3])\s+days?\s+will be resets?|loading\s+(?:an?|one)\s+banked reset|global reset\s+by\s+EOD)\b/iu.test(sentence)
      || /\b(?:usage|codex|chatgpt).{0,35}\b(?:will (?:be )?reset|are being reset)\b/iu.test(sentence)) status = "tentative";
    else continue;
    const resetType = /\bbanked\b|reset\s+count|reset\s+(?:credit|token)/iu.test(sentence) ? "banked" : "direct";
    const scope = ["Go", "Plus", "Pro", "Business", "Team", "Enterprise"].filter((name) => name === "Go" ? /\bGo\b/u.test(body) : new RegExp(`\\b${name}\\b`, "i").test(body)).join("、") || (/all paid ChatGPT accounts/iu.test(body) ? "所有付费 ChatGPT 账户" : "未说明");
    const time = status === "tentative" ? extractResetTime(sentence, post.publishedAt) : null;
    const finalStatus = time ? "scheduled" : status;
    const summary = status === "completed" ? `作者宣布${resetType === "banked" ? "重置次数发放" : "重置"}已完成；当前账号到账仍需核验。`
      : status === "cancelled" ? "作者宣布取消相关重置。"
        : `作者预告${resetType === "banked" ? "发放重置次数" : "即将重置"}；${time ? "已提取原帖明确时间。" : "具体时间待确认。"}`;
    const event = { sourceUrl: post.sourceUrl, publishedAt: post.publishedAt, status: finalStatus, summary, scope,
      verification: "rss", feedUrl: RESET_RSS_SOURCE, evidence: excerpt(sentence), resetType,
      ...(time || {}), postKind: post.postKind === "reply" ? "reply" : "post", references: post.references || [],
      announcementKind: status === "completed" ? "completion" : finalStatus === "scheduled" ? "scheduled" : "intent",
      supersedes: ["completed", "cancelled"].includes(status) ? linked : [] };
    try { return normalizeResetAnnouncement(event, now); }
    catch {
      // Invalid/out-of-range date extraction cannot discard an otherwise clear promise.
      if (time) return normalizeResetAnnouncement({ ...event, status: "tentative", summary: "作者预告重置；原帖时间尚不能可靠换算。" }, now);
      return null;
    }
  }
  return null;
}
