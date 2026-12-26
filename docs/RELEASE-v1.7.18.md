# AIYOUcodex v1.7.18 · 从 3D 预演到创作画布

在 Codex 对话里规划镜头，确认方案后看舞台搭建过程，再把画面或短片送到同一对话的创作画布。预演项目单独保存，方便之后调整机位和运镜。

## 从一句话开始搭景

从左侧栏打开 **3D 预演台**，选择示例或创建场景。可以在对话里试试这条指令。

> 在 3D 预演台搭一个清晨的海港。镜头从水面缓慢推向灯塔，最后转向码头。先给我看布光、机位和运动方案，等我确认再执行。

- 预演台使用 Codex 规划，支持草模、标准和精细三档。确认方案后可观看多光标演示，继续调整物体、灯光和相机。
- 在右上角点 **导出 → 图片或视频 → 导出到画布**。图片按当前视角或镜头画幅导出，不带辅助线。视频可选 MP4 或 WebM。单个素材上限 128 MiB，GLB 可单独下载。
- 优先写入当前对话正在使用的画布，其次使用该对话已选的项目。首次使用且未选项目时，按场景名称新建画布。等待画布确认节点保存后再切换页面。
- 切换对话、关闭预演台或失去画布编辑权时，提交前会停止写入。若在保存时断开，请先回原画布核对，避免重复导入。

![预演台里的海港示例和导出按钮](https://raw.githubusercontent.com/yubowen123/AIYOUCODEX/v1.7.18/docs/images/v1.7.18/previz.png)

## 在画布继续创作

连续导出时自动寻找空位，图片与视频分开排布。视频分块写入，重开项目会恢复缩略图，鼠标移入视频节点可预览。下图来自本地隔离联调，画布重新打开后保留了海港图片和 15 秒的 1080p 预演视频。

![重新打开创作画布后的图片和视频节点](https://raw.githubusercontent.com/yubowen123/AIYOUCODEX/v1.7.18/docs/images/v1.7.18/canvas.png)

## 账号与对话

- 额度用尽时再次核对可用账号，保留已选模型。切换账号与发送操作冲突时停止该次请求，避免投递到旧账号。
- 识别已登记账号的会话目录和压缩记录，修复切换账号后部分历史对话加载、归档和恢复失败的问题。运行中的会话仍受保护。

## 安装与升级

请在当前任务结束后退出桌面应用，覆盖安装并通过 AIYOUcodex 重新启动。已有对话和账号数据无需清空。安装器同时注册预演技能，保留同名的自定义技能。新技能可在新对话中使用。

- [macOS 发行附件](https://github.com/yubowen123/AIYOUCODEX/releases/tag/v1.7.18) 按芯片选择 Apple Silicon 或 Intel ZIP，完整解压后双击「安装 AIYOUcodex.command」。
- [Windows 源码安装包](https://github.com/yubowen123/AIYOUCODEX/releases/download/v1.7.18/AIYOUcodex-v1.7.18-source.tar.gz) 解压后按[安装指南](https://github.com/yubowen123/AIYOUCODEX/blob/v1.7.18/README.md)运行 `install.ps1`。
- [附件校验值](https://github.com/yubowen123/AIYOUCODEX/releases/download/v1.7.18/SHA256SUMS) · [AIYOU 官网](https://aiyou.love/install/)
