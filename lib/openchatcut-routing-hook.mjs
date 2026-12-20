import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { efficiencyRootPath, readEfficiencyJson, validateEfficiencyThreadId, withEfficiencyFileLock, writeEfficiencyJson } from "./efficiency-store.mjs";

export const OPENCHATCUT_PLUGIN_ID = "openchatcut@aiyoucodex-bundled";
export const OPENCHATCUT_ROUTING_CONTEXT_LIMIT = 700;
const START_SOURCES = new Set(["startup", "resume", "compact", "clear"]);
const digest = value => createHash("sha256").update(value).digest("hex");

// Read the native host's plugin preference, never renderer notes or Skill content.
export async function nativeOpenChatCutEnabled({ codexHome = process.env.CODEX_HOME || path.join(os.homedir(), ".codex") } = {}) {
  try {
    const text = await readFile(path.join(codexHome, "config.toml"), "utf8");
    if (Buffer.byteLength(text) > 1024 * 1024) return false;
    // A partial dependency installation must not disable the existing hooks.
    const { parse } = await import("smol-toml");
    const config = parse(text.replace(/^\uFEFF/u, ""));
    return config.plugins?.[OPENCHATCUT_PLUGIN_ID]?.enabled === true && config.mcp_servers?.openchatcut?.enabled !== false && config.mcp_servers?.aiyoumovie_bridge?.enabled !== false;
  } catch { return false; }
}

export function isEditingPrompt(prompt) {
  if (typeof prompt !== "string") return false;
  const bounded = prompt.slice(0, 24000);
  if (/剪辑|剪片|剪视频|视频裁剪|视频拼接|音频剪辑|多机位|时间线|混剪|\b(?:video|audio|film|footage|clip)\b[^\n]{0,100}\b(?:edit|editing|cut|trim|split|merge|splice|montage|timeline)\b|\b(?:edit|editing|cut|trim|split|merge|splice)\b[^\n]{0,100}\b(?:video|audio|film|footage|clips?)\b/iu.test(bounded)) return true;
  if (/调研|介绍|解释|区别|是什么|有哪些能力|如何使用|怎么使用/u.test(bounded)) return false;
  const workflow = /口播净剪|动态包装|长片拆条|产品故事|AI\s*影像|知识成片/u;
  const operation = /删除填充词|删(?:掉|除)?静音|去停顿|跳切|(?:生成|添加|加|修改)字幕|响度标准化|横转竖/u;
  return operation.test(bounded) || workflow.test(bounded) && (/帮|开始|制作|做|处理|改成|使用|工作流/u.test(bounded)
    || /^\s*(?:口播净剪|动态包装|长片拆条|产品故事|AI\s*影像|知识成片)\s*(?:[。，:：！？!?\n]|$)/u.test(bounded));
}

export function renderOpenChatCutRoutingContext(threadId) {
  const id = validateEfficiencyThreadId(threadId);
  return [
    "[AIYOUcodex AIYOUMOVIE editing integration]",
    "遵从用户本轮明确指定的工具。仅在用户要求实际剪辑时使用 openchatcut:edit-video。剪辑由当前 Codex 对话规划和执行，仅使用 aiyoumovie_bridge 连接 AIYOUcodex 内嵌工程，不启动 DSH 或独立应用。普通对话和调研不打开编辑器。",
    "先用 movie_project 核对当前工程，通过 movie_tools 查参数，movie_edit 携带 projectKey 调用。用 movie_open 检查内嵌连接。用 begin_edit_plan 建草案，提交后等待用户在内嵌工作区确认多光标执行，核对 get_edit_plan_status。旧版无计划工具时只读。工程变化、未激活、未连接时停止并提示，不能自动改用其他编辑器。尊重用户选择、权限及计划确认，未获授权不导出或覆盖。",
    `Current threadId: ${JSON.stringify(id)}`,
  ].join("\n");
}

/** Only called with the native host's stdin event. The efficiency toggle is independent. */
export async function runOpenChatCutRoutingHook(event, { codexHome, statePath = path.join(efficiencyRootPath(), "openchatcut-routing.json"),
  enabled, now = Date.now() } = {}) {
  const eventName = event?.hook_event_name;
  if (!["SessionStart", "UserPromptSubmit"].includes(eventName) || event?.agent_id || event?.agent_type) return "";
  if (eventName === "SessionStart" && !START_SOURCES.has(event.source)) return "";
  if (eventName === "UserPromptSubmit" && !isEditingPrompt(event.prompt)) return "";
  if (!(enabled ?? await nativeOpenChatCutEnabled({ codexHome }))) return "";
  const threadId = validateEfficiencyThreadId(event.session_id);
  const turnId = typeof event.turn_id === "string" && event.turn_id.length <= 128 ? event.turn_id : "";
  const fingerprint = digest(JSON.stringify([eventName, event.source || "", turnId, event.event_id || "", typeof event.prompt === "string" ? event.prompt : ""]));
  return withEfficiencyFileLock(statePath, async () => {
    const state = await readEfficiencyJson(statePath, { schemaVersion: 1, sessions: {} });
    if (state.schemaVersion !== 1 || !state.sessions || typeof state.sessions !== "object" || Array.isArray(state.sessions)) return "";
    const previous = state.sessions[threadId];
    if (previous?.fingerprint === fingerprint && (turnId || now - previous.observedAt < 1500)) return "";
    state.sessions[threadId] = { fingerprint, observedAt: now };
    const ids = Object.keys(state.sessions);
    if (ids.length > 1024) {
      ids.sort((a, b) => state.sessions[a].observedAt - state.sessions[b].observedAt);
      for (const id of ids.slice(0, ids.length - 1024)) delete state.sessions[id];
    }
    await writeEfficiencyJson(statePath, state);
    return renderOpenChatCutRoutingContext(threadId);
  }, { timeoutMs: 1000 });
}
