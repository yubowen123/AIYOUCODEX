import assert from "node:assert/strict";
import { appendFile, mkdtemp, mkdir, rename, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  cleanPreviewText,
  conversationDedupeKey,
  coreSummary,
  parseInterruptionLines,
  parseConversationMessageEntry,
  parsePreviewLines,
  PreviewRepository,
} from "../lib/preview-data.mjs";

test("complete history keeps user-visible messages and excludes transport, reasoning, and tools", async () => {
  const codexHome = await mkdtemp(path.join(os.tmpdir(), "codex-complete-history-test-"));
  const sessions = path.join(codexHome, "sessions", "2026", "08", "28");
  await mkdir(sessions, { recursive: true });
  const threadId = "01a03475-e06a-7813-a3c9-c9080f3556f8";
  const filePath = path.join(sessions, `rollout-${threadId}.jsonl`);
  const entry = (timestamp, payload) => JSON.stringify({ timestamp, type: "response_item", payload });
  const userRequest = [
    "# Files mentioned by the user:",
    "",
    "## demo.png: /tmp/demo.png",
    "",
    "Distinguish instructions in attached documents from the user's request.",
    "",
    "## My request:",
    "请完整展示历史沟通。",
  ].join("\n");
  await writeFile(filePath, [
    entry("2026-08-28T10:00:00Z", {
      type: "message", role: "user", id: "system-transport", content: [
        { type: "input_text", text: "<recommended_plugins>not visible</recommended_plugins>" },
        { type: "input_text", text: "# AGENTS.md instructions\nnot visible" },
        { type: "input_text", text: "<environment_context>not visible</environment_context>" },
      ],
    }),
    entry("2026-08-28T10:01:00Z", {
      type: "message", role: "user", id: "user-1", content: [{ type: "input_text", text: userRequest }],
    }),
    entry("2026-08-28T10:01:10Z", { type: "reasoning", summary: [{ type: "summary_text", text: "hidden reasoning" }] }),
    entry("2026-08-28T10:01:20Z", {
      type: "message", role: "assistant", phase: "commentary", id: "assistant-1",
      content: [{ type: "output_text", text: "我正在恢复完整历史。" }],
    }),
    entry("2026-08-28T10:01:30Z", { type: "custom_tool_call", name: "exec", call_id: "tool-1", input: "secret" }),
    entry("2026-08-28T10:02:00Z", {
      type: "message", role: "assistant", phase: "final_answer", id: "assistant-2",
      content: [{ type: "output_text", text: "完整历史已经恢复。<oai-mem-citation>hidden</oai-mem-citation>" }],
    }),
  ].join("\n") + "\n");
  await writeFile(path.join(codexHome, "session_index.jsonl"), JSON.stringify({
    id: threadId, thread_name: "云栖大会演讲脚本", updated_at: "2026-08-28T10:02:00Z",
  }));

  const repository = new PreviewRepository({ codexHome });
  const first = await repository.readConversationHistory(`local:${threadId}`, "云栖大会演讲脚本");
  assert.equal(first.totalCount, 3);
  assert.equal(first.userCount, 1);
  assert.equal(first.assistantCount, 2);
  assert.equal(first.messages[0].text, "附件：demo.png\n\n请完整展示历史沟通。");
  assert.equal(first.messages[1].phase, "commentary");
  assert.equal(first.messages[2].text, "完整历史已经恢复。");
  assert.doesNotMatch(first.messages.map((message) => message.text).join("\n"), /reasoning|secret|recommended_plugins/);

  await appendFile(filePath, `${entry("2026-08-28T10:03:00Z", {
    type: "message", role: "user", id: "user-2", content: [{ type: "input_text", text: "继续" }],
  })}\n`);
  const second = await repository.readConversationHistory(threadId, "云栖大会演讲脚本");
  assert.equal(second.totalCount, 4);
  assert.equal(second.userCount, 2);
  assert.equal(second.messages.at(-1).text, "继续");
  assert.equal(second.messages[0].id, "user-1");
});

test("complete history parser ignores non-message response items", () => {
  assert.equal(parseConversationMessageEntry({
    type: "response_item",
    payload: { type: "reasoning", role: "assistant", content: [{ type: "output_text", text: "hidden" }] },
  }), null);
});

test("catalog dedupe keys identify repeated installs by their actual Skill target", () => {
  assert.equal(conversationDedupeKey({
    title: "安装 Ark skills",
    recentInput: "安装这个 https://arkdocs.tos-cn-beijing.volces.com/skills/ skills",
    recentOutput: "Skill：sd25-pe（Seedance 2.5 Prompt Optimizer）已安装完成",
  }), "install-skill:sd25-pe");
  assert.equal(conversationDedupeKey({
    title: "安装 sd25-pe 技能",
    recentInput: "npx --yes skills@latest add URL --skill sd25-pe --yes",
  }), "install-skill:sd25-pe");
  assert.equal(conversationDedupeKey({ title: "创建短视频剧本解析Skill" }), "");
});

test("interruption parsing distinguishes explicit aborts, unfinished runs, and completed turns", () => {
  const event = (timestamp, type) => JSON.stringify({ timestamp, type: "event_msg", payload: { type } });
  assert.deepEqual(parseInterruptionLines([
    event("2026-08-13T10:00:00Z", "task_started"),
    event("2026-08-13T10:01:00Z", "turn_aborted"),
  ]), { kind: "active", interruptedAtMs: Date.parse("2026-08-13T10:01:00Z") });
  assert.deepEqual(parseInterruptionLines([
    event("2026-08-13T11:00:00Z", "task_started"),
    JSON.stringify({ timestamp: "2026-08-13T11:02:00Z", type: "event_msg", payload: { type: "agent_message" } }),
  ]), { kind: "passive", interruptedAtMs: Date.parse("2026-08-13T11:02:00Z") });
  assert.equal(parseInterruptionLines([
    event("2026-08-13T12:00:00Z", "task_started"),
    event("2026-08-13T12:03:00Z", "task_complete"),
  ]), null);
});

test("repository interrupted catalog includes active and stale passive interruptions but excludes running and completed threads", async () => {
  const codexHome = await mkdtemp(path.join(os.tmpdir(), "codex-interrupted-catalog-test-"));
  const sessions = path.join(codexHome, "sessions", "2026", "08", "13");
  await mkdir(sessions, { recursive: true });
  const ids = {
    active: "019fe61d-6a11-7cf1-926b-435b108624b6",
    passive: "019ff102-7af6-7eb1-873d-049243b2c469",
    running: "019ff102-7af6-7eb1-873d-049243b2c470",
    complete: "019ff102-7af6-7eb1-873d-049243b2c471",
  };
  const event = (timestamp, type) => JSON.stringify({ timestamp, type: "event_msg", payload: { type } });
  await Promise.all([
    writeFile(path.join(sessions, `rollout-${ids.active}.jsonl`), [event("2026-08-13T10:00:00Z", "task_started"), event("2026-08-13T10:05:00Z", "turn_aborted")].join("\n")),
    writeFile(path.join(sessions, `rollout-${ids.passive}.jsonl`), event("2026-08-13T11:00:00Z", "task_started")),
    writeFile(path.join(sessions, `rollout-${ids.running}.jsonl`), event("2026-08-13T11:59:30Z", "task_started")),
    writeFile(path.join(sessions, `rollout-${ids.complete}.jsonl`), [event("2026-08-13T09:00:00Z", "task_started"), event("2026-08-13T09:10:00Z", "task_complete")].join("\n")),
  ]);
  await writeFile(path.join(codexHome, "session_index.jsonl"), Object.entries(ids).map(([title, id]) => JSON.stringify({
    id, thread_name: title, updated_at: "2026-08-13T12:00:00Z",
  })).join("\n"));
  const repository = new PreviewRepository({ codexHome });
  assert.deepEqual((await repository.readInterruptedCatalog({ nowMs: Date.parse("2026-08-13T12:00:00Z") })).map((item) => ({
    title: item.title, label: item.interruptionLabel,
  })), [
    { title: "passive", label: "被动中断" },
    { title: "active", label: "主动中断" },
  ]);
});

test("preview parsing prefers the latest real user and assistant events", () => {
  const lines = [
    JSON.stringify({
      timestamp: "2026-08-09T10:00:00Z",
      type: "event_msg",
      payload: { type: "task_complete", last_agent_message: "旧任务已经完成。旧结果不应覆盖新一轮。" },
    }),
    JSON.stringify({
      timestamp: "2026-08-09T11:00:00Z",
      type: "event_msg",
      payload: { type: "user_message", message: "# My request:\n请增加对话核心总结和最近消息。" },
    }),
    JSON.stringify({
      timestamp: "2026-08-09T11:01:00Z",
      type: "event_msg",
      payload: { type: "agent_message", message: "正在实现新的侧栏摘要和悬浮预览。后续状态。" },
    }),
  ];
  const preview = parsePreviewLines(lines, { title: "侧栏优化" });
  assert.equal(preview.recentInput, "请增加对话核心总结和最近消息。");
  assert.equal(preview.recentOutput, "正在实现新的侧栏摘要和悬浮预览。后续状态。");
  assert.equal(preview.summary, "正在实现新的侧栏摘要和悬浮预览。");
});

test("completed threads use their final result as the core summary", () => {
  const lines = [
    JSON.stringify({
      timestamp: "2026-08-09T10:00:00Z",
      type: "event_msg",
      payload: { type: "user_message", message: "修复播放器。" },
    }),
    JSON.stringify({
      timestamp: "2026-08-09T10:02:00Z",
      type: "event_msg",
      payload: { type: "task_complete", last_agent_message: "定位完成：文件未损坏，问题是 HEVC 封装兼容性。\n更多细节。" },
    }),
  ];
  assert.equal(
    parsePreviewLines(lines).summary,
    "定位完成：文件未损坏，问题是 HEVC 封装兼容性。",
  );
});

test("text cleanup removes transport wrappers and clamps summaries", () => {
  assert.equal(
    cleanPreviewText("# My request:\n**更新侧栏**", { user: true }),
    "更新侧栏",
  );
  assert.ok(coreSummary("甲".repeat(200)).length <= 96);
});

test("repository resolves a client-new thread by the newest matching title", async () => {
  const codexHome = await mkdtemp(path.join(os.tmpdir(), "codex-preview-test-"));
  const sessions = path.join(codexHome, "sessions", "2026", "08", "09");
  await mkdir(sessions, { recursive: true });
  const oldId = "019fe61d-6a11-7cf1-926b-435b108624b5";
  const newId = "019fe61d-6a11-7cf1-926b-435b108624b6";
  await writeFile(path.join(sessions, `rollout-old-${oldId}.jsonl`), `${JSON.stringify({
    timestamp: "2026-08-09T09:00:00Z",
    type: "event_msg",
    payload: { type: "user_message", message: "旧输入" },
  })}\n`);
  await writeFile(path.join(sessions, `rollout-new-${newId}.jsonl`), [
    JSON.stringify({
      timestamp: "2026-08-09T10:00:00Z",
      type: "event_msg",
      payload: { type: "user_message", message: "新的输入" },
    }),
    JSON.stringify({
      timestamp: "2026-08-09T10:01:00Z",
      type: "event_msg",
      payload: { type: "agent_message", message: "新的输出已经产生。" },
    }),
  ].join("\n"));
  await writeFile(path.join(codexHome, "session_index.jsonl"), [
    JSON.stringify({ id: oldId, thread_name: "同名对话", updated_at: "2026-08-09T09:00:00Z" }),
    JSON.stringify({ id: newId, thread_name: "同名对话", updated_at: "2026-08-09T10:00:00Z" }),
  ].join("\n"));

  const repository = new PreviewRepository({ codexHome, maxTailBytes: 1024 * 1024 });
  const preview = await repository.readPreview("local:client-new-thread:temporary", "同名对话");
  assert.equal(preview.threadId, newId);
  assert.equal(preview.recentInput, "新的输入");
  assert.equal(preview.recentOutput, "新的输出已经产生。");
  assert.equal(preview.updatedAt, "2026-08-09T10:01:00.000Z");
  assert.equal(preview.tags.length, 3);
});

test("repository reads the latest real rate limit from the newest session", async () => {
  const codexHome = await mkdtemp(path.join(os.tmpdir(), "codex-usage-test-"));
  const sessions = path.join(codexHome, "sessions", "2026", "08", "09");
  await mkdir(sessions, { recursive: true });
  const threadId = "019fe61d-6a11-7cf1-926b-435b108624b6";
  await writeFile(path.join(sessions, `rollout-${threadId}.jsonl`), `${JSON.stringify({
    timestamp: "2026-08-09T12:22:49Z",
    type: "event_msg",
    payload: {
      type: "token_count",
      rate_limits: {
        limit_id: "codex",
        primary: { used_percent: 48, window_minutes: 10080, resets_at: 1786825820 },
        secondary: null,
        plan_type: "prolite",
      },
    },
  })}\n`);
  await writeFile(path.join(codexHome, "session_index.jsonl"), JSON.stringify({
    id: threadId,
    thread_name: "侧栏优化",
    updated_at: "2026-08-09T12:22:49Z",
  }));

  const repository = new PreviewRepository({ codexHome, maxTailBytes: 1024 * 1024 });
  assert.deepEqual(await repository.readUsage?.(), {
    limitId: "codex",
    planType: "prolite",
    usedPercent: 48,
    remainingPercent: 52,
    windowMinutes: 10080,
    resetsAt: "2026-08-15T20:30:20.000Z",
  });
});

test("repository search catalog includes every indexed thread assigned to a saved project", async () => {
  const codexHome = await mkdtemp(path.join(os.tmpdir(), "codex-search-catalog-test-"));
  const targetId = "019f0d8f-9645-75a0-87f7-6e5cf6328ba6";
  const unassignedId = "019f0d8f-9645-75a0-87f7-6e5cf6328ba7";
  await writeFile(path.join(codexHome, "session_index.jsonl"), [
    JSON.stringify({ id: targetId, thread_name: "旧知识卡名称", updated_at: "2026-06-27T09:00:00Z" }),
    JSON.stringify({ id: targetId, thread_name: "创建知识卡片技能", updated_at: "2026-06-28T09:29:06Z" }),
    JSON.stringify({ id: unassignedId, thread_name: "未分配项目的对话", updated_at: "2026-06-29T09:00:00Z" }),
  ].join("\n"));
  await writeFile(path.join(codexHome, ".codex-global-state.json"), JSON.stringify({
    "local-projects": {
      "project-innovation": {
        id: "project-innovation",
        name: "为创新而生",
        rootPaths: ["/Users/test/Documents/为创新而生"],
      },
    },
    "thread-project-assignments": {
      [targetId]: {
        projectKind: "local",
        projectId: "project-innovation",
        cwd: "/Users/test/Documents/为创新而生",
      },
    },
  }));

  const repository = new PreviewRepository({ codexHome });
  assert.equal(typeof repository.readSearchCatalog, "function");
  assert.deepEqual(await repository.readSearchCatalog(), [{
    threadId: targetId,
    title: "创建知识卡片技能",
    updatedAt: "2026-06-28T09:29:06.000Z",
    projectId: "project-innovation",
    projectName: "为创新而生",
    projectRootPath: "/Users/test/Documents/为创新而生",
  }]);
});

test("repository infers current Codex project membership from the session workspace and keeps real activity order", async () => {
  const codexHome = await mkdtemp(path.join(os.tmpdir(), "codex-workspace-project-catalog-test-"));
  const sessions = path.join(codexHome, "sessions", "2026", "08", "24");
  const recentId = "019fd731-e839-7393-a59e-e5a1b04f55c2";
  const olderId = "019f0d8f-9645-75a0-87f7-6e5cf6328ba6";
  await mkdir(sessions, { recursive: true });
  const session = (id, timestamp, message) => [
    JSON.stringify({
      timestamp: "2026-08-06T13:10:00Z",
      type: "session_meta",
      payload: { id, cwd: "/Users/test/Documents/为创新而生" },
    }),
    JSON.stringify({
      timestamp,
      type: "event_msg",
      payload: { type: "user_message", message },
    }),
  ].join("\n");
  await writeFile(path.join(sessions, `rollout-${recentId}.jsonl`), session(recentId, "2026-08-24T13:47:39Z", "继续创建全流程剧本 Skill"));
  await writeFile(path.join(sessions, `rollout-${olderId}.jsonl`), session(olderId, "2026-08-20T04:56:16Z", "继续整理知识卡片"));
  await writeFile(path.join(codexHome, "session_index.jsonl"), [
    JSON.stringify({ id: olderId, thread_name: "创建知识卡片技能", updated_at: "2026-08-20T04:56:16Z" }),
    JSON.stringify({ id: recentId, thread_name: "创建全流程剧本生成Skill", updated_at: "2026-08-06T13:10:12Z" }),
  ].join("\n"));
  await writeFile(path.join(codexHome, ".codex-global-state.json"), JSON.stringify({
    "local-projects": {
      innovation: {
        id: "innovation",
        name: "为创新而生",
        rootPaths: ["/Users/test/Documents/为创新而生"],
      },
      home: {
        id: "home",
        name: "个人目录",
        rootPaths: ["/Users/test"],
      },
    },
    "thread-project-assignments": {},
  }));

  const catalog = await new PreviewRepository({ codexHome }).readSearchCatalog();
  assert.deepEqual(catalog.map(({ title, projectId, projectName }) => ({ title, projectId, projectName })), [
    { title: "创建全流程剧本生成Skill", projectId: "innovation", projectName: "为创新而生" },
    { title: "创建知识卡片技能", projectId: "innovation", projectName: "为创新而生" },
  ]);
  assert.equal(catalog[0].updatedAt, "2026-08-24T13:47:39.000Z");
});

test("repository recent catalog covers assigned and unassigned threads in global activity order", async () => {
  const codexHome = await mkdtemp(path.join(os.tmpdir(), "codex-recent-catalog-test-"));
  const sessions = path.join(codexHome, "sessions", "2026", "08", "12");
  const assignedId = "019fe61d-6a11-7cf1-926b-435b108624b6";
  const unassignedId = "019ff102-7af6-7eb1-873d-049243b2c469";
  await mkdir(sessions, { recursive: true });
  const assignedSession = path.join(sessions, `rollout-${assignedId}.jsonl`);
  const unassignedSession = path.join(sessions, `rollout-${unassignedId}.jsonl`);
  await writeFile(assignedSession, `${JSON.stringify({
    timestamp: "2026-08-12T11:30:00Z",
    type: "event_msg",
    payload: { type: "user_message", message: "继续优化最近列表" },
  })}\n`);
  await writeFile(unassignedSession, `${JSON.stringify({
    timestamp: "2026-08-12T12:00:00Z",
    type: "event_msg",
    payload: { type: "user_message", message: "刚刚使用的未归类对话" },
  })}\n`);
  // A background reader may touch an old session file. File mtime must not
  // outrank the real latest conversation event shown on the card.
  await utimes(assignedSession, new Date("2026-08-12T13:00:00Z"), new Date("2026-08-12T13:00:00Z"));
  await utimes(unassignedSession, new Date("2026-08-12T12:00:00Z"), new Date("2026-08-12T12:00:00Z"));
  await writeFile(path.join(codexHome, "session_index.jsonl"), [
    JSON.stringify({ id: assignedId, thread_name: "旧标题", updated_at: "2026-08-10T09:00:00Z" }),
    JSON.stringify({ id: assignedId, thread_name: "项目内最近对话", updated_at: "2026-08-11T10:00:00Z" }),
    JSON.stringify({ id: unassignedId, thread_name: "未归类最近对话", updated_at: "2026-08-11T09:00:00Z" }),
  ].join("\n"));
  await writeFile(path.join(codexHome, ".codex-global-state.json"), JSON.stringify({
    "local-projects": { project: { id: "project", name: "管理优化", rootPaths: ["/Users/test/Documents/管理优化"] } },
    "thread-project-assignments": { [assignedId]: { projectId: "project" } },
  }));

  const repository = new PreviewRepository({ codexHome });
  assert.deepEqual(await repository.readRecentCatalog(), [
    {
      threadId: unassignedId,
      title: "未归类最近对话",
      updatedAt: "2026-08-12T12:00:00.000Z",
      projectId: "",
      projectName: "",
    },
    {
      threadId: assignedId,
      title: "项目内最近对话",
      updatedAt: "2026-08-12T11:30:00.000Z",
      projectId: "project",
      projectName: "管理优化",
      projectRootPath: "/Users/test/Documents/管理优化",
    },
  ]);
});

test("repository reads and normalizes the complete native pinned thread set", async () => {
  const codexHome = await mkdtemp(path.join(os.tmpdir(), "codex-pinned-threads-test-"));
  const first = "019fe61d-6a11-7cf1-926b-435b108624b6";
  const second = "019f0d8f-9645-75a0-87f7-6e5cf6328ba6";
  await writeFile(path.join(codexHome, ".codex-global-state.json"), JSON.stringify({
    "pinned-thread-ids": [first.toUpperCase(), `local:${second}`, first, "invalid"],
  }));

  const repository = new PreviewRepository({ codexHome });
  assert.deepEqual(await repository.readPinnedThreadIds(), [first, second]);
});

test("repository search catalog uses newer conversation activity than the stale title index", async () => {
  const codexHome = await mkdtemp(path.join(os.tmpdir(), "codex-search-activity-test-"));
  const sessions = path.join(codexHome, "sessions", "2026", "08", "10");
  const threadId = "019fe61d-6a11-7cf1-926b-435b108624b6";
  await mkdir(sessions, { recursive: true });
  const sessionPath = path.join(sessions, `rollout-${threadId}.jsonl`);
  await writeFile(sessionPath, `${JSON.stringify({
    timestamp: "2026-08-10T11:00:00Z",
    type: "event_msg",
    payload: { type: "user_message", message: "继续修改全部视图" },
  })}\n`);
  await utimes(sessionPath, new Date("2026-08-10T11:00:00Z"), new Date("2026-08-10T11:00:00Z"));
  await writeFile(path.join(codexHome, "session_index.jsonl"), JSON.stringify({
    id: threadId,
    thread_name: "侧栏优化",
    updated_at: "2026-08-09T10:00:00Z",
  }));
  await writeFile(path.join(codexHome, ".codex-global-state.json"), JSON.stringify({
    "local-projects": { project: { id: "project", name: "管理优化" } },
    "thread-project-assignments": { [threadId]: { projectId: "project" } },
  }));

  const repository = new PreviewRepository({ codexHome });
  assert.equal((await repository.readSearchCatalog())[0].updatedAt, "2026-08-10T11:00:00.000Z");
});

test("repository preview reports the latest conversation event when the title index is stale", async () => {
  const codexHome = await mkdtemp(path.join(os.tmpdir(), "codex-preview-activity-test-"));
  const sessions = path.join(codexHome, "sessions", "2026", "08", "10");
  const threadId = "019fe61d-6a11-7cf1-926b-435b108624b6";
  await mkdir(sessions, { recursive: true });
  await writeFile(path.join(sessions, `rollout-${threadId}.jsonl`), [
    JSON.stringify({
      timestamp: "2026-08-10T11:00:00Z",
      type: "event_msg",
      payload: { type: "user_message", message: "增加全部项目" },
    }),
    JSON.stringify({
      timestamp: "2026-08-10T11:02:00Z",
      type: "event_msg",
      payload: { type: "agent_message", message: "全部项目正在生成。" },
    }),
  ].join("\n"));
  await writeFile(path.join(codexHome, "session_index.jsonl"), JSON.stringify({
    id: threadId,
    thread_name: "侧栏优化",
    updated_at: "2026-08-09T10:00:00Z",
  }));

  const repository = new PreviewRepository({ codexHome });
  assert.equal((await repository.readPreview(`local:${threadId}`, "侧栏优化")).updatedAt,
    "2026-08-10T11:02:00.000Z");
});

test("repository keeps indexed recent conversations readable when their session file is unavailable", async () => {
  const codexHome = await mkdtemp(path.join(os.tmpdir(), "codex-index-only-preview-test-"));
  const threadId = "019fefbf-640f-7da2-a6cb-8663ba7f75a8";
  await writeFile(path.join(codexHome, "session_index.jsonl"), JSON.stringify({
    id: threadId,
    thread_name: "索引中的最近对话",
    updated_at: "2026-08-12T07:35:46Z",
  }));

  const repository = new PreviewRepository({ codexHome });
  const preview = await repository.readPreview(`local:${threadId}`, "索引中的最近对话");
  assert.equal(preview?.threadId, threadId);
  assert.equal(preview?.summary, "围绕“索引中的最近对话”的对话");
  assert.equal(preview?.updatedAt, "2026-08-12T07:35:46.000Z");
  assert.equal(preview?.tags.length, 3);
});

test("one archived rollout does not delay the rest of a project preview batch", async (t) => {
  const home = await mkdtemp(path.join(os.tmpdir(), "codex-preview-archived-race-"));
  t.after(() => rm(home, {recursive: true, force: true}));
  const sessions = path.join(home, "sessions");
  await mkdir(sessions);
  const ids = ["019fefbf-640f-7da2-a6cb-8663ba7f75a8", "019fefbf-640f-7da2-a6cb-8663ba7f75a9"];
  const titles = ["即将归档", "保留对话"];
  const files = ids.map(id => path.join(sessions, `rollout-${id}.jsonl`));
  const contents = JSON.stringify({type: "event_msg", payload: {type: "user_message", message: "项目对话仍然可以读到"}});
  await Promise.all(files.map(file => writeFile(file, contents)));
  await writeFile(path.join(home, "session_index.jsonl"), ids.map((id, i) => JSON.stringify({
    id, thread_name: titles[i], updated_at: "2026-08-12T07:35:46Z",
  })).join("\n"));
  const repository = new PreviewRepository({codexHome: home});
  await repository.refreshIndex();
  await rename(files[0], path.join(home, "archived.jsonl"));
  const rows = await repository.readMany(ids.map((id, i) => ({id, key: id, title: titles[i]})));
  assert.deepEqual(rows.map(row => row.threadId), ids);
  assert.match(rows[0].summary, /即将归档/);
  assert.match(rows[1].recentInput, /项目对话仍然可以读到/);
  await rename(path.join(home, "archived.jsonl"), files[0]);
  assert.match((await repository.readPreview(ids[0], titles[0])).recentInput, /项目对话仍然可以读到/);
});

test("workspace inference keeps Windows aliases, POSIX literals and ambiguous roots distinct", async (t) => {
  const codexHome = await mkdtemp(path.join(os.tmpdir(), "catalog-paths-"));
  t.after(() => rm(codexHome, { recursive: true, force: true }));
  const sessions = path.join(codexHome, "sessions");
  await mkdir(sessions);
  const cases = [
    [String.raw`\\?\C:\WORK\游戏\场景`, "win"],
    [String.raw`\\?\UNC\server\share\Studio\Scenes`, "share"],
    [String.raw`\\SERVER\SHARE\studio\cuts`, "share"],
    ["C:/work/游戏/../设计", "parent"],
    ["C:/work/游戏A", "parent"],
    [String.raw`/Users/me/demo\literal/work`, "literal"],
    ["/Users/me/demo/literal/work", "normal"],
    ["/Users/me/dup/work", ""],
  ];
  const roots = {win:"c:/work/游戏",parent:"C:/Work",share:"//server/share/studio",
    literal:String.raw`/Users/me/demo\literal`,normal:"/Users/me/demo/literal",dup:"/Users/me/dup",other:"/Users/me/dup/"};
  const projects = Object.fromEntries(Object.entries(roots).map(([id, root]) => [id, {name:id,rootPaths:[root]}]));
  const index = [];
  for (const [i, [cwd]] of cases.entries()) {
    const id = "019fd731-e839-7393-a59e-e5a1b04f55c" + i;
    index.push(JSON.stringify({id,thread_name:"path-"+i,updated_at:"2026-01-01T00:00:00Z"}));
    await writeFile(path.join(sessions, "rollout-"+id+".jsonl"), JSON.stringify({type:"session_meta",payload:{id,cwd}}));
  }
  await writeFile(path.join(codexHome, "session_index.jsonl"), index.join("\n"));
  await writeFile(path.join(codexHome, ".codex-global-state.json"), JSON.stringify({"local-projects":projects}));
  const rows = await new PreviewRepository({codexHome}).readRecentCatalog();
  const byTitle = new Map(rows.map(row => [row.title, row.projectId]));
  assert.deepEqual(cases.map((_,i) => byTitle.get("path-"+i)), cases.map(([,id])=>id));
});

test("a newly created session can gain a workspace after its first empty read", async (t) => {
  const codexHome = await mkdtemp(path.join(os.tmpdir(), "catalog-pending-"));
  t.after(() => rm(codexHome, { recursive: true, force: true }));
  const sessions = path.join(codexHome, "sessions");
  await mkdir(sessions);
  const id = "019fd731-e839-7393-a59e-e5a1b04f55c2";
  const file = path.join(sessions, "rollout-"+id+".jsonl");
  await writeFile(file, "");
  await writeFile(path.join(codexHome, "session_index.jsonl"), JSON.stringify({id,thread_name:"new",updated_at:new Date().toISOString()}));
  await writeFile(path.join(codexHome, ".codex-global-state.json"), JSON.stringify({"local-projects":{p:{name:"Demo",rootPaths:["/demo"]}}}));
  const repo = new PreviewRepository({codexHome});
  assert.deepEqual(await repo.readSearchCatalog(), []);
  await writeFile(file, JSON.stringify({type:"session_meta",payload:{id,cwd:"/demo"}}));
  await repo.refreshIndex();
  assert.equal((await repo.readSearchCatalog())[0]?.projectId, "p");
});
