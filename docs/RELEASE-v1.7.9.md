# AIYOUcodex v1.7.9 · 多账号恢复与主题设置布局

## 重启后保留执行账号

Mac 通过 AIYOUcodex 启动时会识别本机已登记的独立账号，在首次打开模型菜单或发送消息前恢复选择。服务稍晚就绪时，顶栏会自动重试连接。首次添加账号需在官方页面授权，登录有效期内可在原窗口切换。

- 在顶栏悬停查看账号名称、剩余额度和更新时间。点击左下头像或用量也能打开账号面板。独立执行账号支持单独退出，桌面原生登录仍由「桌面设置」管理。
- 切换后，下一轮手动发送的 GPT 消息使用所选账号，沿用本地对话、项目和分区。正在运行的任务继续使用原账号。跨账号追加时会提示等待或切回，不会自动重发。
- 模型列表跟随账号刷新。所选账号不可用、模型不在可用列表或原对话无法核对时，阻止本次发送。单独配置的 DeepSeek 仍使用自己的通道。

## 主题与动效

从「设置 → 外观与布局」打开主题编辑器。调整标题、说明、分组和控件间距，滑块与百分比对齐。窄窗口下拉框和滑块自动换行，保存区按钮可折行。

## 安装与适用范围

请先保存编辑内容，等待任务结束后完全退出官方桌面应用，覆盖安装并从 AIYOUcodex 入口启动。仅刷新界面无法更新后台执行服务。

- **Mac** 在[发行附件](https://github.com/yubowen123/AIYOUCODEX/releases/tag/v1.7.9)选择 Apple Silicon 或 Intel 的 ZIP，完整解压并双击「安装 AIYOUcodex.command」。首次安装默认使用原生启动方式。尚未登记独立账号且未启用模型适配的用户，可完全退出桌面应用后在终端运行 `AIYOUCODEX_MODEL_ROUTER_ENABLED=1 "$HOME/Applications/AIYOUcodex.app/Contents/MacOS/AIYOUcodex"`，再通过顶栏「＋」添加。自定义 CLI 路径不自动接管。
- **Windows** 下载 [v1.7.9 源码安装包](https://github.com/yubowen123/AIYOUCODEX/releases/download/v1.7.9/AIYOUcodex-v1.7.9-source.tar.gz)，解压后按[安装说明](https://github.com/yubowen123/AIYOUCODEX/blob/v1.7.9/README.md)运行 `install.ps1`。包含主题布局和账号界面。账号操作取决于桌面宿主提供的原生接口，Windows 启动器未自动启用 Mac 的独立执行服务。

[下载校验文件 SHA256SUMS](https://github.com/yubowen123/AIYOUCODEX/releases/download/v1.7.9/SHA256SUMS)
