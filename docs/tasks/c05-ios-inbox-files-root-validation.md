# C05 iOS Inbox 文件层：Root 验收

日期：2026-10-16。验收existing-only物理Files/lease分片；尚未接真实原生收件、Store或Session。

- [x] Root完整阅读新.h/.mm，独立专项 **4/4、0skip**；**116个唯一Foundation/POSIX用例**、独立exec进程flock竞争/释放后重取通过。
- [x] 三种实际SDK target均编译完整生产.mm和default-interface，共六份object；**不定义测试backend宏**。Root独立编译输出SHA与保留object逐份相同，symbol检查没有TestAccess/TestConfig。
- [x] 核验候选43文件归档的实际字节、大小和SHA，精确合入六个新增作者文件；旧codec及提案不改。
- [x] 合入后默认 **1pass/3skip**，没有将skip计为原生执行。
- [ ] 实际iOS AppUID/defaultFactory、完整App链接、设备/模拟器运行另测。本片没有修改PBX或生产入口。
- [ ] crypto/MAC/floor、初始化、WAL、OS投递及Session/Host授权仍待，C05整项未关闭。

见[作者记录](b15c-ios-inbox-existing-files-lease-r1.md)及[Root批准范围](c05-native-inbox-files-implementation-scope.md)。当前bundle/home/support绑定、六leaf/配额、单.mm进程registry、dirfd-relative IO、RENAME_EXCL和封闭可retain lease已实现。macOS测试上下文明确synthetic，不拿其UID或BundleID代替iOS App证据。

Root审查补强：新建temp绑定原始fd inode到首次读回；lease持续检查原RO/RW formal类别；callback异常仍尝试parent/lock最终复验，随后失效handle并释放FD/registry。escaped handle本身保持合法，方法在IO前拒绝，避免使用析构后的栈引用。same-lease observation不能由新lease复用；只读prepare-only不获得mutation权限。

独立日志：[116用例/进程锁/SDK](../../artifacts/p1-c05-root-ios-inbox-files-r1-tests.log)、[默认执行](../../artifacts/p1-c05-root-ios-inbox-files-r1-default.log)、[合入清单](../../artifacts/p1-c05-root-ios-inbox-files-r1/merge.json)。候选binary和六object、完整命令及旧WIP/失败边界保留在冻结证据，旧日志不重标最终同源通过。

合作锁和目录fd不能提供按旧bytes/inode的内核CAS；未知结果可能已经产生副作用。file/dir fsync与准确读回不等于硬件断电保证，也不产生投递、消费或执行授权。
