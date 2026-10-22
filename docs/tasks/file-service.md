# C08 文件服务首批

实现平台无关 FileService 与可执行的 Node 磁盘 adapter。业务、临时、图片、调试制品、正式制品按环境/模块/账户/区域分区；匿名与同名账户不共用目录。应用调用必须注入平台 adapter，当前未实现 Android/iOS/鸿蒙文件桥接。

接口：namespacePath、validateFilePath；FileService.writeAtomic/read/usage/clear；adapter 提供 write/read/list/remove/commit/freeBytes。构造时必须明确每个区域的正整数 byte quota，本次测试为每区 10 字节验证越界，不是应用容量建议值。

writeAtomic 先复制输入 bytes，实例内按命名空间串行检查配额和空间，写临时文件后提交；取消或提交失败清理暂存，旧目标保留。正式制品区域拒绝 generic clear 与覆盖已有目标。实际正式安装的当前/回退指针管理仍在 C24，不由本接口替代。

Node adapter 真实创建/读写/rename 文件，拒绝路径越界和符号链接；目录为调用方指定的独立根目录。本实现用于工具/契约验证，不直接进入 RN bundle。检查与写入之间没有操作系统级隔离，不能声称抵御并发敌对进程的 TOCTOU；移动原生 adapter 必须补受控目录及提交/持久化保证。锁仅限同一服务实例，必须由宿主统一提供；没有跨进程锁、崩溃恢复 journal、fsync、LRU 或后台持续传输。

验证：Node24 执行 `node --test packages/foundation-files/files.test.mjs`，9 项通过，严格 tsc 通过。覆盖真实替换、账户隔离、并发配额、低磁盘/配额、取消后清理、commit失败保留旧文件、正式制品保护、路径与符号链接、区域清理。

这表示 C08 共享核心局部完成，三端原生存储和安装验收未完成。
