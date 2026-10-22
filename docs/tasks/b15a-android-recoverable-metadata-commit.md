# B15a Android 可恢复原生元数据提交

状态：Android 源码/生产策略与主机文件故障用例完成，等待 Root 独立复核和新二进制验收。当前未执行 B15a Android 安装、Keystore/设备故障恢复或 API24 设备测试。B14 二进制证据不覆盖这些新源码。长期身份压缩是下一阶段，当前 256/12000 累计配额缺陷仍在。

## 实现边界

- `FoundationRecoverableCommit.kt` 是实际 native 调用的事务策略和文件提交实现；crypto、protected anchors、原生文件操作由适配器提供。journal 的读、atomic 写、durable readback、strict parse、前向恢复、临时文件 GC 均为生产实现。
- `FoundationSessionPackage.kt` 的 `read`、`write`、`writeDebug` 和 Network retirement 接入同一 WAL；Network 不再先独立 advance floor。既有 Debug/Network floor 仍独立绑定原 payload 的 digest，未覆盖/重置它们。
- `FoundationImageModule.kt` 的 identity `records/save` 接入同一 WAL；旧 HMAC index 先完整验 floor/MAC/schema，下一次真实写才迁移到私有 AES-GCM envelope3。内部 identity body 仍 formatVersion2、原256记录约束；没有改成 v3 admission/compaction。
- NativeSession public v2 wire、state schema2、credentials、operation receipts 和 public fence 语义不变。Session 现有 state.enc 的 header2/AES-GCM AAD 保持兼容；新增私有 full-cipher anchor 覆盖普通写，防止普通状态/旧 WAL 在 metadata floor 不变时被回放。
- Debug 文件策略注入 symlink 检测，生产用 API21 Os adapter，JVM 用真实 NIO；不让纯策略依赖 Android。图片原生 view 改用已依赖的 AppCompatImageView，消除 Root lint 发现的既有 AppCompatCustomView 错误。

## 精确私有 WAL1

每域目录固定 `commit.prepare`，整个日志 AES-GCM 认证。exact JSON 字段：

```ts
{
  formatVersion:1,
  transactionId:string,
  domain:'session'|'image',
  appId:string,
  installation:string,
  beforeCipherHash:null|string,
  candidateHash:string,
  candidateCipher:string, // strict canonical base64
  floors:[{
    name:string,
    before:null|{version:number,digest:string},
    after:null|{version:number,digest:string}
  }]
}
```

所有 hash 为原始 cipher 字节的 SHA256 lowercase hex；版本为正安全整数且拒 bool。floor 只能 unchanged 或 version+1，不能删除旧 floor。Session 固定顺序 `[network,debug,commit]`；Image 固定 `[image,commit]`；最后 commit 必须 version+1 且 digest 等于 candidateHash。Image 的 legacy floor 仅有版本，WAL 用 `SHA256("image-v2:"+version)` 规范表达其版本身份，candidate 内容另由 AES-GCM +完整cipher commit anchor保护，不声称旧floor本来含完整cipher digest。

Session prepare 用现有安装域原生 AES key，但 AAD 为 `appId + NUL + installation + NUL + metadata-prepare-v1`，区别于原 state AAD。Image index/prep 使用安装域独立原生 AES key，AAD purpose分别 `index-v3`、`prepare-v1`；安装域/app/domain还在认证日志体中严格校验。Image 新 envelope 是 header byte3 +12byte IV +AES-GCM cipher/tag；Session state header仍2。没有 token/link/密钥明文写 journal。

新增 Keystore anchor：`foundation.commit.session.<app>.<installation>.<version>.<candidateHash>` / `foundation.commit.image.<app>.<installation>.<version>.<candidateHash>`。原 Debug/Network/Image floor alias命名保留；每次成功提交清旧 alias，稳定只留当前。Key alias不会用 public Session revision替代私有版本。

Session candidate上限1048576，journal认证密文上限1463701字节；Image candidate上限262144，journal上限415125字节，均在2MiB以内。原Session plaintext预留29byte AES开销；Image body原250000byte预算保留。任何容量、schema或candidate binding失败发生在推进floor前。

## 提交、恢复与失败

1. 在原有 OS锁内先恢复已有 WAL，验证当前 actual cipher/floors；特别旧v2floor领先但无candidate时，不能拿调用者内存对象补造新 WAL。
2. 预先认证/验证 candidate、floors、所有尺寸；原子写 prepare，fsync文件和父目录；从磁盘 readback、比对确切 bytes并重新解密/parse，然后才允许floor推进。
3. 按固定顺序逐个推进 floor。当前floor只可为日志的before/after；不同项目的状态只能是after前缀 +before后缀。不认识的版本、同版本不同digest、非前缀组合都blocked。
4. 发布日志中的**原始候选字节**，原子rename并fsync目录；不能重新加密一份“语义相同”密文。active只能是beforeHash或candidateHash；active已是candidate而floor尚未全after属不合法状态。
5. 确认全部floor/active匹配后删除journal并fsync，清旧alias及仅本实现严格命名的孤儿part文件。稳定read/recover不强制fsync；只有实际删受控part才同步目录。

日志有效、floor全before也统一向前完成；已推进部分floor同样只前向。没有有效journal的领先floor、损坏/错安装域/回放旧journal、第三份activecipher一律blocked，不删floor、不猜plaintext。原 Session attach 和普通 mutation 都先经 store.read 恢复；Image普通读/发布所用identity读同样先恢复。不是把异步恢复留到业务ready之后。

首次bootstrap已建key但没有耐久WAL/cipher时仍blocked；旧v2已经丢失candidate的现场也仍blocked。本批只恢复**确有认证耐久candidate**的事务，不宣称覆盖所有硬件断电或安全元数据丢失情况。

## 锁与 API24

保持 Session Boot→Session OS锁；Debug physical cleanup仍Module→Boot→Session；Image local monitor→Image OS锁。WAL不跨完整网络等待、不获取反向Module锁。expectedBeforeHash防止恢复了另一份candidate后仍拿旧内存快照覆盖它。

RN目录、项目和merged manifest的minSdk实际都是24。新生产helper无 `java.nio.file`/`java.util.Base64` 链接；文件API经 `Os.lstat/rename`（API21）注入，Image锁经 `Os.open(O_NOFOLLOW)` +FileOutputStream.channel。Base64用严格有界实现。Root另外修复其他native模块既存API26 Files用法，并扩展共享 `FoundationCommitAndroidFiles.openRegularRead`；那部分验收由Root单列。

当前可以声称消除了本次静态 NewApi 缺口、实际SDK编译成功；**没有 API24 实机可用性证明**，也不能从JVM模型推出设备Keystore原子性。

## 验证与证据

`FOUNDATION_NATIVE_METADATA_COMMIT_TESTS=1` 启用两类新用例：

1. `android-recoverable-commit.test.mjs`：实际生产 Kotlin commit/payload policy +真实FS/fsync/atomic rename/flock，JCE AES-GCM及独立持久floor producer模型。覆盖每个cut、exact candidate、wrong/mixed floor、旧WAL/cipher回放、坏schema/认证/安装域、损坏durable readback、stale caller、容量、稳定read零目录fsync，以及真实双JVM进程 SIGKILL 后锁释放/恢复。
2. `android-metadata-adapters.test.mjs`：从实际源码逐字节提取 `FoundationSessionStore` / `FoundationImageIdentityLedger` 类体直接编译执行；仅排除未用RN类/import，不重写load/save算法。测试Android Context/Os/AndroidKeyStore明确使用私有host FS/JCE provider模型，**不是设备Keystore**。验证实际load/save各floor切点、旧Image HMAC先验/迁移/坏MAC拒绝、同一内存对象不能修旧floor缺candidate、fresh key-only bootstrap拒绝，以及旧Session v2 enrollment。

既有 Native Debug policy/真实文件/跨进程用例、实际 Network A/I guard、真实Host生命周期容量缺陷反例也回归。后者仍确认当前容量缺陷，不能据回归pass称长期问题已解决。

使用 Root 给定的 Java17/SDK/Gradle环境执行 `:app:compileReleaseKotlin -PfoundationInternalHost=true --offline`，无build配置绕过。新日志/结果/源码SHA见 `artifacts/p1-batch15a-android-*`。Root另做lint、实际ART probe与整包验收，不能把本文件的host模型混为其设备证据。

`FoundationSessionProbe` teardown现在仅清理其synthetic packageName +准确installation的私有commit/Network/Debug floor及自己的AES，避免二次probe遗留；它不匹配生产context/数据，不是生产迁移或安全reset工具。
