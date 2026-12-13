// Execution lifecycle only. Tool failures and prose mentioning errors are not
// task failures, and an explicit user abort is not a network error.
export function parseThreadExecutionLines(lines) {
  // Only the most recent lifecycle event can determine the current state.
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    if (!line?.includes('"event_msg"') && !line?.includes('\\u')) continue;
    let entry;
    try { entry = JSON.parse(line); } catch { continue; }
    if (entry?.type !== "event_msg") continue;
    const event = entry.payload;
    if (!event) continue;
    let state;
    if (event.type === "task_started") state = "running";
    else if (event.type === "task_complete") state = "completed";
    else if (event.type === "turn_aborted") state = "idle";
    else if (["error", "turn_failed", "task_failed"].includes(event.type)) state = "error";
    if (state) return { state, turnId: event.turn_id || "", revision: `${event.turn_id || ""}:${entry.timestamp || ""}` };
  }
  return null;
}
