---
name: edit-video
description: Use AIYOUMOVIE for video editing, subtitles, timeline, audio and export in the current Codex conversation.
---

# AIYOUMOVIE 剪辑

由当前 Codex 对话负责理解目标、规划步骤和调用工具。仅使用 aiyoumovie_bridge 的内嵌工程和计划工具，禁止启动独立应用或改用外部桌面 MCP。无需另启 DSH、配置第二个 Agent 或启动 OpenChatCut。

1. 只在用户要求实际剪辑时按需使用 movie_open。先调用 movie_project，核对工程名、时间线和目标。未打开正确工程、同名工程不明确或权限不足时暂停。若未连接，引导用户在 AIYOUcodex 左栏点 AIYOUMOVIE 选择工程。
2. 用 movie_tools 按名称查询原生工具的输入格式。用 movie_edit 传入本次读取的 projectKey、工具名和 arguments。先 list_media，按需查看画面、分析、读取字幕，使用真实素材 ID。不要将不同对话的工程标识混用。
3. 必须先用 begin_edit_plan 创建草案，后续步骤使用 plan_id，submit_edit_plan 后等待用户在AIYOUcodex 内嵌计划卡片核对步骤，点击「确认并多光标执行」，查询 get_edit_plan_status。旧版缺少计划工具时仅查看工程，提示升级。不要调用直接修改时间线的旧接口。批量删除、覆盖保存、付费调用及导出前确认授权。
4. 修改后重新读取工程检查时长、轨道、字幕和音画同步。工程变更或超时先核对结果，禁止盲目重试。只报告实际完成的操作。
