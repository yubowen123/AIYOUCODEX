import test from "node:test";
import assert from "node:assert/strict";
import { classifyResetPost, extractResetTime } from "../lib/reset-classifier.mjs";
import { presentResetAnnouncements, retainResetRecords, RESET_RSS_SOURCE } from "../lib/reset-announcements.mjs";

const now = Date.parse("2026-12-27T05:00:00Z");
const publishedAt = "2026-12-27T01:21:52.000Z";
function post(text, id = "2100000000000000010", at = publishedAt) {
  return { id, text, evidence: text, postKind:"post", sourceUrl:"https://x.com/thsottiaux/status/" + id,
    publishedAt:at, verification:"rss", feedUrl:RESET_RSS_SOURCE };
}
const mixed = post("Plus reset got a bit stuck, but done now. Tomorrow there is another one to celebrate the holidays. Lands by 4pm PST.");

test("one author post can close the previous round and promise the next, without double-counting a post", () => {
  const persisted = classifyResetPost(mixed, [], now);
  assert.equal(persisted.id, mixed.id);
  assert.equal(persisted.scope, "未说明");
  for (const events of [[], [persisted]]) {
    const state = {events, history:[mixed], lastSuccessAt:new Date(now).toISOString(), checkStatus:"ok"};
    const view = presentResetAnnouncements(state, now);
    assert.equal(view.active.id, mixed.id);
    assert.equal(view.active.precision,"deadline");
    assert.equal(view.active.targetAt,"2026-12-28T00:00:00.000Z");
    assert.equal(view.probability.activePromiseId, mixed.id);
    assert.equal(view.probability.latestCompleted.scope, "Plus");
    assert.equal(view.analysis.metrics.monthResets, 1);
    assert.equal(view.analysis.metrics.latestResetAt, publishedAt);
    assert.equal(view.analysis.metrics.postCount, 1);
    assert.equal(view.analysis.metrics.accountArrivalKnown, false);
    assert.deepEqual(view.analysis.resetHistory[0].sourceIds, [mixed.id]);
    assert.equal(view.analysis.announcementFulfillment.total, 0);
    assert.equal(view.recent.length, 1);
    assert.equal(presentResetAnnouncements(state, Date.parse(view.active.targetAt)).active, null);
  }
});

test("an explicitly linked completion closes only the previous forecast and leaves an untimed intent", () => {
  const old = post("Global reset tomorrow around 4pm PST.", "2100000000000000001", "2026-12-26T00:01:00.000Z");
  const next = {...post("Took a while to propagate, but all done. Tomorrow, we reset again. By EOD."), references:[old.id]};
  const view=presentResetAnnouncements({history:[next,old]},now);
  assert.equal(view.analysis.announcementFulfillment.hits, 1);
  assert.equal(view.probability.activePromiseId, next.id);
  assert.equal(view.probability.latestCompleted.sourceUrl, next.sourceUrl);
  assert.equal(view.analysis.metrics.postCount, 2);
  assert.equal(view.analysis._events.find(row => row.id === next.id).targetAt, null);
});

test("calendar boundaries use author time, reject vague or ambiguous values", () => {
  for (const text of ["tomorrow by 4pm PST", "before 4pm PST tomorrow","Tomorrow before 4:00 pm PST"]) {
    const time=extractResetTime(text,publishedAt);
    assert.equal(time.precision, "deadline");
    assert.equal(time.targetAt, "2026-12-28T00:00:00.000Z");
  }
  assert.equal(extractResetTime("Reset lands before 1pm PST today.", "2026-12-25T19:39:00Z").targetAt,"2026-12-25T21:00:00.000Z");
  assert.equal(extractResetTime("tomorrow by EOD PST",publishedAt).targetAt,"2026-12-28T07:59:59.000Z");
  for (const text of ["tomorrow around 4pm PST", "tomorrow by EOD", "tomorrow by 4pm", "today by 4pm PST","by 8pm PST","tomorrow at 2:71pm PST"])
    assert.equal(extractResetTime(text,publishedAt),null,text);
});

test("short launch notes, plans and banked grants remain distinct from UI features and speculation", () => {
  for (const text of ["Reset landed.", "My dot just confirmed that the reset is done", "Banked reset is online", "The banked reset has been activated."])
    assert.equal(classifyResetPost(post(text), [], now)?.status,"completed",text);
  assert.equal(classifyResetPost(post("Second reset landing tomorrow by 4pm PST."),[], now).status, "scheduled");
  assert.equal(classifyResetPost(post("We’ll be adding one banked reset for everyone on Go, Plus, Pro, and Business."),[],now).scope, "Go、Plus、Pro、Business");
  for (const text of ["Perhaps a banked reset.", "Password reset is done.", "Reset landing tomorrow?", "I demand a banked reset", "Reset landed?","RT @other: Reset landed.", "Codex reset button is now available.", "Maybe a reset landed."])
    assert.equal(classifyResetPost(post(text),[],now),null,text);
  assert.equal(classifyResetPost({...post("Reset landed."),postKind:"reply"},[],now),null);
  assert.equal(classifyResetPost({...mixed,sourceUrl:"https://x.com/other/status/" + mixed.id},[],now),null);
  assert.equal(presentResetAnnouncements({history:[{...mixed,verification:"unverified"}]},now).analysis.metrics.confirmedResets,0);
});
test("verified source and account evidence survive window rotation and same-ID automatic refresh", () => {
  const older={...post("old","2100000000000000003","2026-12-20T00:00:00Z"),verification:"original"};
  const receipt={...post("receipt","2100000000000000004","2026-12-21T00:00:00Z"),deliveryEvidence:"verified"};
  assert.deepEqual(retainResetRecords([older,receipt],[mixed,post("changed",older.id),post("changed",receipt.id)],2), [receipt,older]);
});
