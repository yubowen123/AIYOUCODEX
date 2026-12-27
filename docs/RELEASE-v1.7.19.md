# AIYOUcodex v1.7.19 · Tibo 重置分析与自动更新

修复了最近发帖时间已经更新，重置次数和预测却长期不变的问题。升级后会自动复核本机保留的历史原文，无需清空记录。

## 打开顶栏「Tibo 重置概率」

- **何时更新**　每次启动自动检查，默认间隔 15 分钟。面板显示上次成功时间、下次检查时间，并提供「立即检查」。手动暂停和自定义间隔会保留。
- **哪一轮完成了**　同一条帖里既有上一轮完成、又有下一轮预告时，两者分别记录。新增对简短公告、分批发放和跨日截止时间的识别，截止时间按本机时区显示。
- **依据是什么**　可查看本月与累计确认次数、最近发帖和回复、预告兑现率及可核验的历史预测。订阅缺失时会标明信息不完整，不把没读到新帖算作没有重置。

## 后台稳定性

修复历史记录满后无法写入新公告的问题。重复刷新会去重，翻译失败时保留原文。多账号共用公开公告，账号的实际额度仍各自独立。

未来 24 小时的概率是基于公开信息的估计。是否到账以账号实际额度为准，监控不会自动使用重置次数。

## 下载

- [macOS 离线安装包](https://github.com/yubowen123/AIYOUCODEX/releases/tag/v1.7.19) 按芯片选择 Apple Silicon 或 Intel。
- [Windows 源码安装包](https://github.com/yubowen123/AIYOUCODEX/releases/download/v1.7.19/AIYOUcodex-v1.7.19-source.tar.gz) 解压后按 [安装指南](https://github.com/yubowen123/AIYOUCODEX/blob/v1.7.19/README.md) 运行 `install.ps1`。
- [附件校验值](https://github.com/yubowen123/AIYOUCODEX/releases/download/v1.7.19/SHA256SUMS) · [AIYOU 官网](https://aiyou.love/install/) · [监控设置与统计口径](https://github.com/yubowen123/AIYOUCODEX/blob/v1.7.19/docs/RESET-MONITOR.md)
