# AIYOUcodex v1.7.10 · 多账号浏览器授权

## 添加账号

1. 点顶栏账号旁的「＋」，在系统默认浏览器中完成官方授权。添加账号不再使用内置网页。
2. 回到原窗口，展开账号面板，核对新账号和剩余额度。之前的账号和对话仍会保留。
3. 需要更换执行账号时，点对应账号的「切换」。添加账号本身不会切走当前对话。

## 网页提示「未能启动登录流程」时

- 展开顶栏账号面板，点 **「独立窗口授权」**。如果还有未完成的授权，插件会先取消该次请求，再打开独立的临时浏览器窗口。请只在新窗口中继续，授权完成后关闭该窗口。
- 独立窗口不复用日常浏览器的登录状态。Mac 支持安装在「应用程序」中的 Ego Lite、Chrome 或 Edge，Windows 支持标准安装路径下的 Edge 或 Chrome。没有这些浏览器时，仍可使用常规授权。
- 如需沿用默认浏览器，可在等待期间点「重新授权」。放弃本次操作可点「取消添加」。请求超时后请重新添加，旧页面无法继续使用。

## 安装与验证

请等待进行中的任务结束，完全退出桌面应用，覆盖安装后从 AIYOUcodex 入口重新启动，让后台服务也加载新版。

- **Mac** 在[发行附件](https://github.com/yubowen123/AIYOUCODEX/releases/tag/v1.7.10)选择 Apple Silicon 或 Intel ZIP，完整解压并双击「安装 AIYOUcodex.command」。首次启用独立执行服务的条件见[多账号说明](https://github.com/yubowen123/AIYOUCODEX/blob/v1.7.10/docs/RELEASE-v1.7.9.md)。
- **Windows** 下载[源码安装包](https://github.com/yubowen123/AIYOUCODEX/releases/download/v1.7.10/AIYOUcodex-v1.7.10-source.tar.gz)，解压后按[安装指南](https://github.com/yubowen123/AIYOUCODEX/blob/v1.7.10/README.md)运行 `install.ps1`。可用的账号操作取决于原生宿主接口。
- Mac 桌面实测从两个账号增至三个，三组额度均有显示。独立窗口通过两轮本地模拟站点的会话隔离测试。Windows 的浏览器派发通过模拟测试，尚未实机验证真实登录。

[校验文件 SHA256SUMS](https://github.com/yubowen123/AIYOUCODEX/releases/download/v1.7.10/SHA256SUMS) · [版本差异](https://github.com/yubowen123/AIYOUCODEX/compare/v1.7.9...v1.7.10)
