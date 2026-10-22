# C05 Android Inbox Crypto S1：独立 active frame

状态：Root 已批准S1仅Android实施。本revision在独立candidate新增完整native TU与tests/reference，没有改Root生产源码或旧codec，没有生产caller、Files/key provider/bootstrap/floor/WAL/Session/Host/React接线，也不返回capability true。iOS内容是public synthetic reference，未实现或验收iOS crypto。

## 新文件与只读依赖

- `apps/mobile/android/app/src/main/java/com/boilerplate/FoundationDeepLinkInboxCryptoV1.kt`：完整private primitive。
- `packages/foundation-native-debug/android-deep-link-inbox-crypto.test.mjs`：独立wrapper，无candidate metadata或外部作者workspace运行依赖。
- `packages/foundation-native-debug/test-tools/DeepLinkInboxCryptoRunner.kt`：实际完整TU/JCA主机runner。
- `packages/foundation-native-debug/test-tools/generate-c05-inbox-crypto-v1.mjs`：Node独立测试reference generator，非生产导入/签发API。
- `packages/foundation-native-debug/test-tools/c05-inbox-crypto-v1.json`：public synthetic golden，生成输出不再经formatter重排；`--check`精确比较。

只读编译依赖为完整旧 `FoundationDeepLinkInboxCodecV1.kt`，SHA `ac7a89be278a3e92a781851ef7ed1386dd5762cd46c612b575cf80a769710d74`。既有ledger PURPOSE精确为`native-deep-link-ingress-v1`；本active AEAD PURPOSE精确为`native-deep-link-inbox-active-v1`，两者不替换或混用。新增primitive只组合旧encode/decode，不改URL、数字、平台、TTL、record/episode或successor合同。

## Exact bytes与处理顺序

Frame为以下连续bytes，无隐式字段、padding或trailing：

```text
ASCII FDIB (4)
format 0x01 (1)
role active 0x01 (1)
sealedLength U32BE (4)
nonce (12)
ciphertext (canonical ledger UTF8)
GCM tag (16)
```

header10B，sealedLength=canonicalPlainBytes+28，whole=plain+38。输入plain非空且≤524288，最大frame精确524326。sealedLength先按unsigned Long解析、界限检查，再与whole长度精确比较，不按声明长度分配。role2、未知format/magic、截断、trailing、非法长度、超cap均拒绝，不把prepare或OS delivery handle当active。

AAD精确拼接：ASCII`foundation-deeplink-inbox-aead-v1`+NUL+本frame的header10B，然后依次四个`U32BE byteLength + ASCII bytes`：appId、inboxInstallation、platform、`native-deep-link-inbox-active-v1`。app/UUID沿旧codec internal validator，platform只能精确android；validated文本均ASCII，不进行lossy修复或扩账户范围。header也在AAD内，不接受caller指定AAD/purpose/nonce。

sealActive：先scope→旧codec encode→旧codec decode+encode二次确认生成的immutable canonical snapshot→准确size/header，再调用JCA `AES/GCM/NoPadding`，ENCRYPT_MODE用existing SecretKey由provider随机nonce，检查iv12，AAD后doFinal，tag16。重复encode/decode是为了使caller JSON发生并发变化也不能把未经复核的plaintext送入JCA，不保留caller对象。生产无deterministic nonce接口。成功或异常都清零本次private plaintext副本，不宣称清零JVM/平台所有副本。

openActive：先scope→bounded immutable frame copy→header/长度完整校验，再真实JCA DECRYPT_MODE/GCMParameterSpec128+nonce/AAD认证，最后完整旧codec decode+encode且plaintext必须逐byte等canonical。即使tag有效，whitespace、合法但非canonical数字/排序、duplicate/unknown/badUTF8/URL/TTL仍拒绝。SHA256在JCA错误保护内计算准确frameHash；返回候选只持防变plaintext副本与expected scope副本。

## 私有API与错误

外部native API仅 `sealActive(JSONObject, Scope, SecretKey):ByteArray` / `openActive(ByteArray, Scope, SecretKey):CryptoCandidate`。CryptoCandidate真实constructor为private；companion authenticate也是同一完整验证流程，没有从任意plaintext创建已验证候选的工厂。ledger()/canonicalBytes()每次返回新对象/bytes，frameHash仅native私有，toString固定`CryptoCandidate(private)`。输入frame/返回JSON/bytes的后续修改不改变已打开的候选。

固定错误：`E_INVALID_REQUEST`（scope/frame/ledger/canonical坏）、`E_INBOX_CAPACITY`（容量）、`E_INBOX_AUTHENTICATION`（JCA错误）。均为新固定异常、不附cause/底层私有文本；不存在返回原error或在error中输出link/tag/cipher/key。错误消息含private sentinel的测试key已覆盖，不能把其JCA错误误归成功/输出secret。

SecretKey直接传Cipher，不访问encoded、不重建SecretKeySpec。**SecretKeySpec仅在harness**；JDK Mac/Cipher provider内部可能读取synthetic encoded，不当成AndroidKeyStore。S1不证明key256bit/KeyInfo/非导出/实际OS来源/安装授权，这些属于未实现的key provider。持有任意native key不因此得到delivery/Current/grant；本片认证候选不是Stable/Received/ready，里面source仍只有结构合法性。

## Synthetic golden与准确边界

golden固定公开32B synthetic key（00..1f），nonce只在reference生成/open向量固定。24 positive reference中Android/iOS各12：empty、fresh、匿名/账号source、restore-pending结构、三类terminal、Unicode URL、最大appId、safe integer maxima、真正完整32record精确512KiB ledger。iOS variant去掉Android episode taskId、scope/ledger platform=ios，并重新准确padding512KiB，不能把taskId=0伪装iOS。

30 negative reference中Android/iOS各15：真实AES有效tag包裹的非canonical/duplicate/fraction/unknown/badUTF8/trailing/wrong ledger purpose/app/install/URL/TTL，以及完整结构而canonical524289的+1输入。+1只违反byte budget，record/episode/URL单项界限仍维持；不是用任意填充plaintext冒充合法完整codec候选。每个raw/AAD/frameSHA都由独立Node AES-GCM生成并解密复核。

Android当前仅对12本平台正例实际JCA open、seal随机往返；对本平台14个malformed payload在认证后拒、+1在frame容量预检拒。全部27个iOS reference（12正/15负）只验证Android scope preflight拒绝，**不计iOS decoder/crypto通过**。Node独立54次AEAD解密证明reference密码学字节关系，不证明各平台ledger业务有效或OS授权。

## 同源测试统计与运行

```sh
FOUNDATION_ANDROID_INBOX_CRYPTO_TESTS=1 node --test packages/foundation-native-debug/android-deep-link-inbox-crypto.test.mjs
node packages/foundation-native-debug/test-tools/generate-c05-inbox-crypto-v1.mjs --check
```

最终opt-in三个suites：

1. Node reference准确重生成与全部54 AEAD opens。
2. 完整新Crypto+旧Codec在JDK/JCA主机执行444个命名合同例：golden/随机往返、nonce+cipher+tag每byte篡改、scope/header/长度等JCA前拒、认证后strict/canonical、max/+1、opaque错误、防变copy/私有constructor。
3. 同两完整production TUs对真实Android SDK36编译，无抽取/stub。

JCA前拒的测试使用两种同时观测：不提供crypto service的Provider lookup计数器，以及读取就抛private sentinel的SecretKey；对应拒绝调用两者计数均不变，合法key调用另验证instrumentation确实会发生。这样不是仅看错误码就推断未进入JCA。provider计数是本JDK进程内真实JCA lookup观测，非Android OS IO。

另有64次真实随机seal nonce样本不重复，是**一条命名测试中的64次采样**，不额外加64通过，也不宣称证明随机性/永不重复。每个本平台positive额外两次随机seal/open是其命名例内部动作，不与444或54相加。SDK编译不算ART/Keystore运行。

首次SDK编译因Kotlin外层不能调nested private constructor失败，原日志保留；之后将authenticate实现在候选companion内，全路径验证后才构造，无unsafe plaintext factory。首轮actual tests已3/3、444例通过；最终portable独立copy不含readonly-inputs.json，默认真实0pass/3skip，opt-in真实3pass/0skip。所有source与fixture前后SHA核对，fixture不依赖Root绝对路径。

本轮JVM runtime为真实JDK17 JCA、host org.json20180813；实际AndroidBackend/ART/AndroidKeyStore、iOS CryptoKit/Keychain、device均未运行。仅有测试临时目录，after准确清理；未创建App/OS keys或触发任何Session/Host。Root独立验收前仍为候选，S2/S3/S4未获实现授权。
