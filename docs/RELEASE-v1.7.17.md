## 插件侧栏自动收起与额度归零自动切换

- 打开资产控制台、剪辑等插件时，对话列表自动收起，左侧工具栏仍可用。关闭最后一个面板后，列表恢复到打开前的状态。
- 已授权多个执行账号时，手动发送下一条 GPT 消息前会核对额度。当前账号额度确认用尽后，优先选择支持所选模型、可用额度更高的账号。

### 插件和对话并排使用

面板为正文和输入框留出空间，避免窄窗口下文字被挤成一列。切换插件时列表保持收起，原本手动收起的列表不会被强制展开。修复面板打开后侧栏背景发白、标题栏遮挡的问题。

### 什么时候会换账号

在支持执行账号的宿主中，先从顶栏添加并授权其他账号。发送前按服务端返回的短周期及长期额度核对，界面四舍五入显示为 0% 不会单独触发切换。备用账号必须身份有效、额度可核实且支持当前模型。确认耗尽而没有符合条件的账号时，会提示并暂停本次发送。

进行中的任务、后台自动化与外部模型不会被转移。不会重发已提交的消息，也不会自动消耗重置次数。切换的是本轮执行账号，桌面登录保持不变。

## 如何更新

请等待现有任务结束并完全退出桌面应用，覆盖安装后从 AIYOUcodex 启动。无需清除账号和对话数据。

- **Mac** 在[发行附件](https://github.com/yubowen123/AIYOUCODEX/releases/tag/v1.7.17)选择 Apple Silicon 或 Intel ZIP，完整解压后双击「安装 AIYOUcodex.command」。
- **Windows** 下载[源码安装包](https://github.com/yubowen123/AIYOUCODEX/releases/download/v1.7.17/AIYOUcodex-v1.7.17-source.tar.gz)，解压后按[安装指南](https://github.com/yubowen123/AIYOUCODEX/blob/v1.7.17/README.md)运行 `install.ps1`。可用的账号操作取决于原生宿主接口。

[校验文件 SHA256SUMS](https://github.com/yubowen123/AIYOUCODEX/releases/download/v1.7.17/SHA256SUMS) · [上版以来的代码变化](https://github.com/yubowen123/AIYOUCODEX/compare/v1.7.16...v1.7.17)
