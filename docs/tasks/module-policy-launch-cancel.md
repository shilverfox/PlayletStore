# B11 / C29 策略关闭的启动取消

状态：共享与 Android/iOS 原生实现冻结；未修改宿主页面、配置诊断、session 或 native 基线 fixture。需要 Root 更新 B11 native 指纹并做正式 policy kill 端上验收，不能复用 B10 证据。

## 固定合同

`ReleaseRuntime.cancelLaunch(ticket): Promise<void>` 校验当前实例 activeTicket 与完整持久 launching 票据相同，CAS 提交仅 launching=null；revision 正常增加，generation 水位、candidate/current/previous、失败/隔离历史均不改变。旧票据、已 markHealthy/markFailed/cancel 的票据拒绝。当前 realm 仍不可再执行另一次 launch，需 fresh realm。写入失败保留 pending，并抛错；不自动失败、不尝试 fallback。

`createNativeBoot(binding).cancelRelease({releaseId,id,generation}): Promise<BootState>` 调用原生 `cancelRelease(bootId,releaseId,launchId,generation)`。新 binding 方法为可选能力以兼容旧宿主；调用缺能力明确 capability-unavailable，没有 markRelease 替代。

Android FoundationBootLedger.cancelRelease 在现有 synchronized + 文件 OS 锁内读取 current boot，精确比较 pending 的 releaseId/launchId/generation，再仅置 releasePending=null 并 fsync 原子持久化。iOS 同样通过 BootLocked/BootCurrent/BootWrite。旧 boot、旧票据、已健康导致 pending 为空均拒绝。不调用 failRelease、健康 ACK，不清 releaseFailures 或 blockedReleaseIds。非法数值 generation 在 bridge 拒绝，iOS 排除 NSNumber bool。

## 宿主接线门禁

停止当前模块执行/禁止迟到健康回调后，协调匹配的 shared/native 取消。两份账本不是一个跨介质事务：任何调用失败或进程在两次提交之间退出，必须 fail closed / Recovery，不宣称已原子取消。尚未增加跨账本取消 journal；冷恢复可能仍按残留 pending 记历史失败，不能为了隐藏它清失败历史。Root 若要求跨两账本 crash-proof policy defer，需要额外持久协调合同。

取消不说明代码从 JS realm 卸载；已执行模块的 kill 必须停止资源并 reload 到受控入口。已确认健康票据禁止取消，不能伪装健康 ACK 反操作。

## 验证

- Node24 runtime + boot：17/17；真实磁盘 sealed combo 包含取消写失败保持原字节、成功取消后冷实例重启同候选；旧/错/已健康票据拒绝，取消前后除 revision/launching 外状态严格相同。
- Boot JS 契约覆盖 capability 缺失、参数转发、原生持久错误拒绝，无健康/失败 ACK 替代。不是原生设备运行证明。
- strict TypeScript：runtime.test.ts、boot.test.ts 及依赖源码通过。
- Android `:app:compileReleaseKotlin -PreactNativeArchitectures=arm64-v8a -PfoundationInternalHost=true`，Java17：BUILD SUCCESSFUL（/tmp/b11-boot-kotlin.log）。
- iOS FoundationBoot.mm：arm64 iOS15.1 simulator SDK clang++ syntax-only 通过；不是完整链接或设备验证。

## B11 修订：持久取消 journal（取代上文最小版半取消）

正式路径现在必须使用可恢复事务，不使用前述无 journal 的旧路径。新增：

- `boot.policyAuthority(scopeKey)`：scopeKey 固定为 canonical `{appId,environment,channel}` 的 SHA256；工厂要求 beginReleaseScoped/getPolicyCancellation/ackPolicyCancellation/cancelRelease 全部原生能力。只把这个可信 native provider 传给 RuntimeOptions.policyCancellation，不接受模块传入 proof 或替身 provider。
- `boot.beginReleaseScoped(ticket,scopeKey)`：原生 pending 固定 scope；旧 beginRelease 仅历史兼容，其无 scope pending 不能执行 durable cancel。
- `boot.cancelRelease(ticket)`：真 Boot OS 锁内同时写 journal 和 pending=null。journal exact `{scopeKey,releaseId,id,generation,bootId,status:'pending'}` 使用同一 Boot HMAC 封套/原子 fsync；同原 boot 同票据重试幂等。旧 boot 不能发起取消。
- `native.getPolicyCancellation(currentBootId,scopeKey)`：当前 Boot 授权读取同安装私有 HMAC 账本，包括旧 boot 记录。错 scope 拒绝，不能当 null。
- `native.ackPolicyCancellation(currentBootId,scopeKey,releaseId,id,generation,originBootId)`：所有字段精确比较，pending→acknowledged 原子落盘；已 acknowledged 同票据幂等。后续 scoped begin 仅可清同 scope acknowledged，不能覆盖 pending。

宿主顺序：native cancel → runtime.cancelLaunch(ticket)。后者向 native authority 取 proof，strict 匹配完整 releaseId/id/generation/scope；原子 sealed combo 写 launching=null 与 policyCancellation marker，再 ACK native，最后清 shared marker。Runtime.beginLaunch 在旧 launching 自动失败处理之前执行同样恢复。因 ACK 失败而中断时，可在当前 realm 调用 reconcilePolicyCancellationNow；冷 realm begin 自动继续。全部错误上抛，不进入 fallback/失败计数分支。

三个 crash 切点：native journal 后 shared 未变→冷匹配旧 launching；shared marker 后 ACK 未完成→冷重试精确 ACK；ACK 后 marker 未清→native acknowledged 与 sealed marker 精确匹配，再清 marker。已健康且无 marker 的同票据不能反操作；journal/marker/launch 任意不一致阻断。marker 未完成期间 prepare 拒绝发布更新。generation 水位/旧失败历史不改变。

这是可恢复跨账本事务，不是跨介质原子提交。Boot hostPending 的宿主启动健康机制仍独立，取消模块不伪造 host-ready。Host 必须阻止迟到健康/执行、遵守新能力门禁。原生 journal 的 HMAC 与 scope 校验提供权威来源，JS 类型不是对不可信 RN 代码的安全隔离；可信 Host 不向业务模块暴露原始 Boot bridge。

新版验证：25/25（runtime13 + native storage5 + boot adapter7），strict TS 通过。真实磁盘测试覆盖 native-first、ACK 写失败、ACK 已完成但 shared marker 清理失败与冷恢复，旧/错/已健康票据拒绝、generation/制品记录保留。测试中的 native authority 是明确的协议 fixture，不能声称设备 HMAC/Keychain/Keystore 已验；现有 HMAC 账本真实代码负责签名。Android Kotlin 二次编译成功，iOS SDK syntax-only 通过。完整 B11 native 构建、CLI kill 各切点及正式 policy kill 由 Root 后续执行。

## B12 三切点真实进程验收 CLI（工具已就绪，设备结果待 Root 运行）

`packages/tooling/accept-release-cancellation.mjs` 是外部进程驱动器。只有 Root 实际执行此 CLI 才会读/启动/终止设备 App；编写工具和 host test 不算设备验收通过。支持 `--platform android|ios`、`--mode native-first|shared-marker|native-ack`、`--output artifacts/<fresh-directory>`。

运行前提：新内部宿主已安装、该二进制对应的 releaseFixture 源文件 enabled=true、真实完整 A+B 已至少健康一次且本地当前 combo 与 fixture runtime 相同；host/release pending、shared launching/marker 已空。9500 release 与9501 provision、9800/9801 config 服务由 Root 单独确保可用，策略/升级准入允许 A+B；工具不启动服务、不改发布/配置决策。不自动 repair、不清 floor/失败历史、不改设备账本或密钥、不安装包。Android 默认 emulator-5554，iOS 默认既有 simulator；可使用 FOUNDATION_ANDROID_SERIAL / FOUNDATION_IOS_SIMULATOR，ADB 可由 FOUNDATION_ADB 指定。

流程：

1. 读取真实 Boot `state.json` 的 HMAC envelope（Android no_backup/foundation-boot；iOS ApplicationSupport/foundation-boot）与 scope SHA 定位的 sealed `foundation/pointers/release-combos/<sha>.json`，导出原始基线和解析基线，读取实际 channel health 基线。
2. 正常终止旧进程，启动 `release` + 指定内部 probe。只接受此次启动后、platform/mode/phase 完全匹配、actualNativeAuthority=true、syntheticArtifact=false、20 秒窗口内的 report。
3. 同一 CLI 在匹配切点立即导出 report/raw boot/raw combo；再校验窗口与同一 report 未变，随即 force-stop/terminate。native-first 要求 native pending journal + shared 同完整 launching ticket；shared-marker 要求 native pending journal + shared pending marker/launching=null；native-ack 要求 native acknowledged journal + shared pending marker/launching=null。scope/release/launch/generation/origin boot 必须精确匹配，水位不能降低，失败不能增加。
4. 冷启相同 release 模式、不传 probe。必须新 boot、同 binary，native releasePending/journal 与 shared launching/marker 均清空，maxGeneration 保持，完整被取消 A+B combo 成为 current 且 candidate=null。真实 release service channel health 中同 release/platform/generation 的 healthy launch 计数必须比启动前新增；不能用旧健康记录通过。Root 同一平台应独占该 App/服务验收，避免并发其它客户端混入聚合计数。
5. 导出最终 raw 账本、aggregate health、截图（Android 另有 UIAutomator tree），生成 report。冷恢复失败保留最后 raw 账本及可采集截图，不覆盖或回放旧文件；输出目录不可复用。host/release failure 比较允许合法健康 ACK 清除既有失败，拒绝任何新增计数。

```sh
node packages/tooling/accept-release-cancellation.mjs \
  --platform android --mode native-first \
  --output artifacts/p1-batch12-android-cancel-native-first
```

另两种 mode 及 iOS 分别用全新 output 路径执行，共 6 个独立运行。原始文件保留 HMAC tag/seal 作为证据，但工具没有私钥/密钥，不自行声称验证 MAC；该状态被新原生 Boot 和正式 ReleaseRuntime 实际读取/验证并完成新 A+B 健康链路。report 记录 `externalMacVerification:false`。admin access.json 的 token 只用于内存 GET channel health，不保存/打印 token；保存的仅 aggregate health。不会将 synthetic probe 本身当作业务模块健康。

工具 host 测试通过 5 项：三切点 schema/恢复、错 proof/水位/失败/残留 marker/不完整 A+B 拒绝、导出→kill→无 probe 冷启顺序、窗口过期不 kill、无新增 service healthy 不通过且保留最后证据。这些受控 IO fixture 测试不代表任何 AndroidKeyStore/iOS Keychain/设备运行已经通过。

截图/Android tree 是辅助现场证据；读取失败时 report 的 `captureCompleted:false` 如实保留，不替代或撤销已验证的原生账本+shared combo+新增真实 service healthy 链路。工具不会为了重截图重复启动或变更状态。host 测试 5/5 和 CLI syntax check 均通过，日志 `/tmp/b12-release-cancellation-tool-test.log`；未调用设备或服务。
