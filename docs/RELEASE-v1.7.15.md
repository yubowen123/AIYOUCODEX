# AIYOUcodex v1.7.15 · 启动兼容与多账号入口恢复

如果升级 ChatGPT 后启动进入「出了点问题」页面，或重启后顶栏不再显示已保存的账号，建议覆盖安装本版。

## 启动与模型列表

- 修复新版桌面端读取 DeepSeek 模型访问字段时可能触发的整页错误。默认账号和独立执行账号都会先检查模型列表的字段结构。如果扩展模型不兼容，保留官方列表，暂不显示 DeepSeek。
- 主题目录等待页面结构就绪后挂载，避免过早访问页面节点。可选模块文件缺失、语法错误或同步初始化失败时，隔离出错的模块，继续加载其他功能。

## 多账号与对话

- 修复宿主调整脚本顺序后找不到账号或会话服务的问题。初次连接失败时会自动重新读取账号列表，随后恢复常规刷新。
- 自动重试仅用于读取。切换账号、退出登录和确认重置额度不会重复提交。切换时可通过顶栏绿点核对本轮实际执行账号，新选择从下一轮开始使用。
- 补充独立配置目录的回归测试，确保新目录不会继承或覆盖默认目录中的 DeepSeek 设置。

## 如何更新

请等待现有任务结束并完全退出桌面应用，覆盖安装后从 AIYOUcodex 启动。无需清除账号和对话数据。

- **Mac** 在[发行附件](https://github.com/yubowen123/AIYOUCODEX/releases/tag/v1.7.15)选择 Apple Silicon 或 Intel ZIP，完整解压后双击「安装 AIYOUcodex.command」。
- **Windows** 下载[源码安装包](https://github.com/yubowen123/AIYOUCODEX/releases/download/v1.7.15/AIYOUcodex-v1.7.15-source.tar.gz)，解压后按[安装指南](https://github.com/yubowen123/AIYOUCODEX/blob/v1.7.15/README.md)运行 `install.ps1`。可用的账号操作取决于原生宿主接口。

[校验文件 SHA256SUMS](https://github.com/yubowen123/AIYOUCODEX/releases/download/v1.7.15/SHA256SUMS) · [上版以来的代码变化](https://github.com/yubowen123/AIYOUCODEX/compare/v1.7.14...v1.7.15)
