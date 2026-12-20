# AIYOUcodex v1.7.16 · 对话内存优化、内嵌剪辑与多账号 Token 用量

## 长对话和后台内存

- 分块读取历史，复用缓冲区，减少大段工具输出的重复解析。侧栏只更新有变化的分组和新消息。刷新或增量位置不一致时自动恢复完整同步。
- 主题图片和视频按需读取。大型资产索引延后加载，闲置时释放缓存。关闭 Agent 工作区和剪辑面板后回收闲置资源。
- Apple 芯片 Mac 本地增强版对话读取测试使用同一批 1,290 条会话、30 条预览与三段对话，最长 10,292 条可见消息。两轮平均峰值 RSS 从 714.5 降至 328.5 MiB，降幅约 54%。仅测对话读取进程，整机和宿主内存另计，具体结果随数据量和设备变化。

## 在当前窗口剪辑

1. 点左侧剪辑图标，直接在 AIYOUMOVIE 中新建或打开工程，用导入按钮添加素材。顶部提供设置和全屏入口。
2. 回到原对话向 Codex 描述剪辑需求。MCP 连接当前工程，先生成剪辑计划。
3. 核对计划后在面板确认，多光标按任务依赖执行。可在设置中调节光标数量和速度。取消计划不会改动时间线。

媒体探测与导出依赖本机 FFmpeg、FFprobe。沿用原剪辑插件标识 openchatcut。旧工程文件保留，本次不自动转换。

## 查看每个账号的 Token

打开账号面板的「桌面用量」，选择全部或单个账号和年份，按每天、每周或累计查看。悬停查看中文万、亿单位和精确值，可分开查看输入、缓存、输出及推理用量。

统计依据本机会话和归档记录。缺少逐轮信息时会标明估算，无法归属的记录与外部模型单列。官方额度请在原生用量页核对。

## 如何更新

请等待现有任务结束并完全退出桌面应用，覆盖安装后从 AIYOUcodex 启动。无需清除账号和对话数据。

- **Mac** 在[发行附件](https://github.com/yubowen123/AIYOUCODEX/releases/tag/v1.7.16)选择 Apple Silicon 或 Intel ZIP，完整解压后双击「安装 AIYOUcodex.command」。
- **Windows** 下载[源码安装包](https://github.com/yubowen123/AIYOUCODEX/releases/download/v1.7.16/AIYOUcodex-v1.7.16-source.tar.gz)，解压后按[安装指南](https://github.com/yubowen123/AIYOUCODEX/blob/v1.7.16/README.md)运行 `install.ps1`。可用的账号操作取决于原生宿主接口。

[校验文件 SHA256SUMS](https://github.com/yubowen123/AIYOUCODEX/releases/download/v1.7.16/SHA256SUMS) · [上版以来的代码变化](https://github.com/yubowen123/AIYOUCODEX/compare/v1.7.15...v1.7.16)
