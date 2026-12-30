# 主题与宿主适配

## 当前源码入口

以下为仓库相对路径；先识别实际 checkout，不假定机器上的绝对目录。

| 范围 | AIYOUcodex | AIYOUDSH |
|---|---|---|
| 共同角色和验证 | `lib/theme-adapter-contract.mjs` | `aiyou/lib/theme-adapter-contract.mjs` |
| 开机播放器 | `lib/theme-startup.mjs` | `aiyou/lib/theme-startup.mjs` |
| 配色/主题构建 | `lib/theme-package.mjs`、`lib/theme-build.mjs` | `aiyou/modules/theme/` |
| 工作区背景 | `lib/theme-catalog.mjs` 接入 `lib/theme-workspace.mjs` | 由 DSH 主题模块按宿主能力适配 |
| 配置归属 | 主题 catalog 和独立主题 prefKey | 原生 theme 插件及 `configuration.mjs` |
| 设置入口 | `inject/settings-hub.user.js` 的 appearance | `aiyou/platform-adapter.mjs`、原生 sidebar |

两个 `theme-adapter-contract.mjs` 与两个 startup 播放器应保持同版。修改共享逻辑后同步并验证哈希，不复制用户主题库、账号配置或个人媒体。

## 共享语义角色

别名为 `--aiyou-ui-<role>`。当前必须具备：

`text muted link success danger warning bg surface panel card message composer control menu border shadow radius-control radius-card radius-message space-message-x space-message-y`

调用 `themeAdapterCss(host)` 产生映射。组件消费别名；适配器将别名指向宿主原变量。Codex 使用 `--aiyou-*` 材质，DSH 使用 `--dsw-*` 和 `--aiyou-harness-*`。新增平台保持角色含义，不要求复制同一个宿主变量名。

用户/助手泡壳几何统一不等于所有主题固定尺寸。参考图确定该主题尺寸；先读 computed style 并区分消息、工具结果、欢迎卡。嵌套富文本不应重复绘制外壳。

## 背景与文字验收

按宿主实际能力分别验证静态图、轮播、事件媒体和用户自选壁纸。用一张两侧都有标志物的图片检查构图，再用最亮和最暗的帧检查阅读。

| 场景 | 通过条件 |
|---|---|
| 侧栏收放、改变宽高比、展开右侧面板 | 壁纸在同一坐标系内等比缩放，分栏处不断裂、不重复。铺满模式保留主要视觉焦点，完整显示模式保留整幅图，允许留边。 |
| 浅色与深色、默认与全透明 | 标题、摘要、时间、状态、正文、链接和输入提示可区分。先调局部底色和前景色，轻阴影只辅助阅读，避免加重整屏遮罩。 |
| 透明度与交互 | 分别调整壁纸、侧栏、卡片、聊天区、气泡和输入区，其他层保持原设置。检查弹层、关闭图标、说明文字和主次按钮在悬停、键盘焦点和禁用时仍可辨认。 |
| 切换与恢复 | 从浅色切换到深色，再切回、取消或保存并重开。每款主题恢复自己的素材、设置和文字颜色，系统默认不残留皮肤样式。 |
| 播放与回退 | 左右共用背景播放器。普通对话切换不重复解码同一媒体。切换主题后旧播放器、音频与监听器释放。减少动态效果或媒体加载失败时仍有静态画面。 |

记录实际窗口尺寸、背景范围、叠色后的文字对比度和首帧表现。将色卡校验、隔离测试与实机结果分开报告。

## 启动与事务

`themeAdapterProfile()` 包含 structure、transactions、startup、events、eventMedia；它是能力声明，不是已播放成功的证明。当前 Codex 可观察事件媒体槽，DSH 仅 static-or-background-loop，基础启动播放器共用。

DSH 保留既有 schema3、会话卡片/画布颜色及配置 revision；Codex 主题包沿用 `schemaVersion:1` 和 `renderer:aiyoucodex-theme-v1`。二者存储格式分别迁移，不为统一界面而强制改成同一种持久化格式。

设置 owner 提供嵌入视图时，保留其 preview/save/cancel/finalizer。每次新事务有独立 generation；销毁旧 dialog 后不能由旧 close 回调撤销新草稿。Hub 需观察 owner 的真实关闭，包括直接移除 dialog 的取消实现。

## 验证入口

按实际文件存在情况运行，调整后的报告注明宿主与测试范围：

```sh
# AIYOUcodex
node --test test/theme-adapter-contract.test.mjs test/theme-startup.test.mjs test/theme-catalog.test.mjs test/settings-hub.test.mjs

# AIYOUDSH
node scripts/build-addon.mjs
node scripts/verify-addon.mjs
node aiyou/verify.mjs
node aiyou/verify-embedded.mjs
```

构建通过不等于当前运行窗口已加载。安装后读回主题身份、配置及界面，冷启动动画与其他 OS 的表现分别记录。没有完成实机验证的项目不标成已验收。
