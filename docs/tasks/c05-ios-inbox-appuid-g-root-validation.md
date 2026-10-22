# C05 iOS existing-only Files：G 组独立验收

Root 已验收 73 个计划内用例，10 个独立进程均通过，0 失败、0 unsupported。实际环境为 iOS 26.5 Simulator/UIKit；UID501/gid20 是 macOS 用户身份，不能据此声称物理 iPhone 沙箱隔离。

- [x] 319 个归档成员逐字节、长度和 SHA 核对；归档 SHA `3985cdc37eba55e0c1a2fcf0dbd91b480fe5ae92b8579b0c3a32006591e467fe`。
- [x] 13 个安装前冻结输入、3 个既有 Root 生产文件保持一致。
- [x] 实际安装 App 的全部 4 个文件与冻结包一致，codesign deep/strict 验证通过。
- [x] 73 个 case、10 个 group journal、10 个 UIKit 报告，共 93 份现场报告与归档一致。
- [x] 权限/模式、缺失文件、symlink/FIFO/hardlink、只读操作拒绝、生命周期、持有期间节点变化及容量边界通过。
- [x] 146 次 FD 扫描覆盖 0..2559，扫描完整；归属 inode 和容器路径 FD 均为 0。旧节点通过 before/retained/after 身份集合归因。没有额外注入任意 alias/deleted FD 的测试。
- [x] Root 目视复核 G00/G40/G60/G80/G90 截图；其余组程序核对原生结果。23756 次 assertion invocation 不等于独立用例数。
- [x] 精确清理已留证并独立确认关闭；[清理补充](../../artifacts/p1-c05-root-g-and-crypto-cleanup-r1-validation.json)，原归档保持清理前状态。

本次没有生产代码合入。不代表 I-L 双进程锁、真实磁盘耗尽/断电、Crypto/Keychain/bootstrap/WAL 或 Session/Host/系统投递授权已经实现。

证据：[Root 报告](../../artifacts/p1-c05-root-ios-appuid-g-r1-validation.json)、[可复核脚本](../../artifacts/c05-root-ios-appuid-g-r1-acceptance.py)、[保留的原始材料](../../artifacts/p1-c05-root-ios-appuid-g-r1/g-archive-index-r1.json)。
