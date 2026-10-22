# C08 Android iOS 小文件桥接

本批主 agent 实现 FoundationFiles 原生模块，并接入既有 FileService。Android 使用 Kotlin 私有 filesDir，iOS 使用 ApplicationSupport 私有目录并排除系统备份；支持 writeBase64/readBase64/list/remove/commit/freeBytes。仅用于最多 1MiB 的小文件，JS adapter 与原生层均检查边界。大文件和模块包不走该 Base64 桥接，后续应提供受控 URI/原生任务 API。

相对路径限制在 foundation 根目录，拒绝穿越、符号链接和目录删除；临时写入不覆盖既有文件，提交使用同文件系统原子 rename/move，不提供非原子降级。FileService 保持命名空间锁、字节配额和正式制品区域清理/覆盖保护。原生接口不是安全存储，不能替代 Keychain/Keystore。

原生模块采用 RN 新架构的 legacy interop 路径，主 agent 在 Android/iOS Release 验证了真实写→提交→读回。小文件 JS 编码/边界及 native inventory 反例测试、1MiB codec 边界通过；不等于真机满容量或崩溃耐久性测试。

仍待完成：原生文件句柄/大文件流、任务取消及模块销毁的完整语义、跨进程锁、fsync/journal、安装事务与回退指针、鸿蒙 adapter。当前 FileService 取消在写入返回与提交前检查，不能强行中断已开始的短原生 IO。

宿主注册由主 agent 统一完成，防止并行覆盖；Android FoundationFilesPackage 和 FoundationNetworkPackage 在 MainApplication 注册，iOS 编译源加入工程。运行证据见开发看板第三批。
