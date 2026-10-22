# C05 Android Inbox 文件层：Root 验收

日期：2026-10-16。本页只验收 existing-only Files/lease 分片，未完成原生扫码收件或 Session 授权。

- [x] Root阅读完整新生产TU和接口，独立运行 **3/3、0skip**，包括 **127个唯一Kotlin用例**、六个完整生产TU的SDK36编译、两个新JVM实际OS锁竞争。
- [x] 核验24文件候选源码与证据归档、四个新增作者文件、五个未改旧TU及实际编译依赖SHA，精确合入四个新文件。
- [x] 合入后完整宿主 `:app:compileReleaseKotlin --offline` **14秒成功**，189任务，保留26份本片实际class。
- [x] 默认测试明确 **0pass/3skip**，不依赖候选metadata或原作者绝对workspace；skip不计为原生通过。
- [ ] AndroidBackend实际AppUID运行待后续探针；本片只对该backend进行真实SDK和完整宿主编译。
- [ ] 初始化、密钥/MAC、防回滚、WAL、OS深链投递、Session/Host接线及业务ready仍待。

共同 [实施范围](c05-native-inbox-files-implementation-scope.md)和[作者记录](c05-android-inbox-files-lease-r1.md)明确六leaf、只读prepare-only、固定Context根、容量、FD/锁、错误与非合作同UID竞争边界。主机使用真实JDK文件系统、权限与FileChannel OS锁；Context、UID/fd关联、空间与故障注入明确为模型，没有ART或设备结论。

Root审查修复的两类缺口均有反例：操作最初准确Node跨sync/rename/unlink持续绑定，新建temp还绑定原始fd到首次读回；测试包装移除candidate根metadata/绝对作者路径依赖。候选早期82/125用例与编译失败日志保留，不重标最终127用例。

Root首轮归档检查误把包内前缀当workspace相对路径，在写生产源码前停止；修正为明确24文件允许集后逐字节核验成功，保留[首轮日志](../../artifacts/p1-c05-root-android-inbox-files-r1-merge-attempt.log)。没有为此修改生产实现。

独立证据：[127用例/SDK/OS锁](../../artifacts/p1-c05-root-android-inbox-files-r1-tests.log)、[默认测试](../../artifacts/p1-c05-root-android-inbox-files-r1-default.log)、[完整Kotlin编译](../../artifacts/p1-c05-root-android-inbox-files-r1-gradle.log)、[精确合入](../../artifacts/p1-c05-root-android-inbox-files-r1-merge.json)。本次Gradle还实际执行默认宿主JS bundling；未构建模块制品、APK或运行设备。
