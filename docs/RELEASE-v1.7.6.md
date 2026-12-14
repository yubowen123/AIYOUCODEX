框选后就能标注、识别文字和翻译。按回车复制带标注的图片，或在翻译面板单独复制原文、译文。截图不会自动发送到对话。

![macOS 原生截屏编辑器实测，序号和箭头标出重点，选区右侧显示识别原文和本地译文](https://raw.githubusercontent.com/yubowen123/AIYOUCODEX/v1.7.6/.github/assets/screenshot-v1.7.6.png)

上图使用示例页面运行 macOS 原生编辑器。框选后识别出 “The meeting starts at nine tomorrow.”，本机译为「明天九点开会」。实测「复制译文」写入的内容与面板一致。

## 从截屏到复制

1. 点击左侧「截屏与标注」或按已设的全局快捷键。框选后仍可拖动、调整大小。旧版「截图并复制」已改名，框选后按回车才复制图片。
2. 用矩形、椭圆、直线、箭头、画笔、马赛克、文字、序号标出重点。可切换颜色、撤销、钉在屏幕上或保存 PNG。
3. 只取文字时点文字识别，核对后点「复制原文」。需要翻译时点「翻译」，自动判断中英方向，也可以手动指定中文或英文，再点「复制译文」。

## 首次启用离线翻译

在 **设置 → 外观与布局 → 截屏与快捷键** 点「安装小模型」。也可搜索「OCR」或「翻译」直达。中英双向模型约 140 MB，首次安装需联网下载模型和运行环境。安装后识别、翻译均在本机完成，无需 API 密钥。截屏、标注和识别文字可独立使用。

![设置中心的试截屏、全局快捷键与安装小模型入口，示例快捷键可修改](https://raw.githubusercontent.com/yubowen123/AIYOUCODEX/v1.7.6/.github/assets/translation-settings-v1.7.6.png)

macOS 首次截屏请允许「AIYOUcodex 截图」录制屏幕。Windows 使用系统 OCR，需安装对应语言的文字识别组件。在设置页可试截屏，右键侧栏入口可修改快捷键。

中英模型使用 [Argos Translate](https://github.com/argosopentech/argospm-index) 打包的 OPUS-MT 1.9，由 Jörg Tiedemann 与 Santhosh Thottingal 发布（2020，[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)）。

## 安装与更新

先安装并打开官方 Codex 或带 Codex 工作区的 ChatGPT 桌面应用。前往 [GitHub 下载页](https://github.com/yubowen123/AIYOUCODEX/releases/tag/v1.7.6) 选择对应文件。

- macOS 按芯片选择 Apple Silicon 或 Intel ZIP，完整解压后双击「安装 AIYOUcodex.command」。
- Windows 下载 `AIYOUcodex-v1.7.6-source.tar.gz`，解压后按[安装指南](https://github.com/yubowen123/AIYOUCODEX/blob/v1.7.6/README.md)运行 `install.ps1`。
- 可用同一发布页的 `SHA256SUMS` 核对上述三个文件。
