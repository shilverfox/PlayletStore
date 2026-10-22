# Android Stage parent identity r2

Root审查指出r1只绑定file dev/ino，未绑定rename两个parent的dev/ino和fsync FD。这是静态契约缺口；未声称设备绕过。r1所有5源码/清单/日志已存 `artifacts/p1-batch15b-android-candidate-stage-budget-r1-source`，原manifest不变。本次不改budget算法或P/R r3。

新增native metadata-only `DirectoryIdentity`，比较完整dev/ino/uid/mode。AndroidFiles构造时固定既有native Sessionroot identity，guard、write/sync/rename与mkdir恢复重核。publication在固定target dir建立后捕获source(root)/target(engine)两个准确parent；同scope用于rename前后、file sync前后、两个parent fsync前后检查。每个fsync以NOFOLLOW+NONBLOCK reopen，对FD fstat identity和path lstat identity均匹配原snapshot后才执行，结束再核两parent。未知后active replay重捕获当前合法parents，但不能跳过file与双parent durability barrier。temp→stage同parent rename与sync也固定原parent identity。

Android公开SDK没有OsConstants.O_DIRECTORY，本次编译实际发现并移除该未公开常量；使用公开NONBLOCK避免FIFO open阻塞，随后真实fstat DirectoryIdentity拒绝非directory。首轮编译失败日志单独保留 `tests-first-compile.log`，不计通过。

actual **39/39**：旧25 +新增14，SDK实际编译通过。新增真实host FS对source/target parent做同名目录替换，移动原children从而**保持原file inode/raw**，仅parent inode变化；在capture/before-rename/after-rename/source-fsync/target-fsync五个位置各验证source与target两类（10例），另4个target symlink场景。相同`DirectoryIdentity`纯比较代码由实际Androidadapter与NIO模型共享；Android Os调用本身仅SDK编译，不能把host fault model当device实测。

```sh
FOUNDATION_NATIVE_CANDIDATE_STAGE_TESTS=1 \
/Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node --test \
 packages/foundation-native-debug/android-candidate-composite-stage.test.mjs
```

phase预算与native admission的既有25例保持；真实P/R/OS/source glue、Boot/attach前恢复及业务授权仍未实现。Root另指出r3 Sidecars.guardRoot未接纳唯一Ctemp：需后续独立records r4/组合顺序验证，不能因此声明本片已完整集成。FINAL有staged C拒绝、无C冷恢复、GC缺失parent同步同样属于后续真实glue。

新源码清单及实际输出在 `artifacts/p1-batch15b-android-candidate-stage-budget-r2`。无设备/App/keys/services操作。
