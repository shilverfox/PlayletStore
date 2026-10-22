# C05 Android S2a r1：只读 key discovery + FDII codec

状态：2026-10-16，Root 已批准 S2a 独立实施。本片两个新 native-private 生产文件尚在独立 candidate，无 Root caller/桥注册；不创建 key/alias/目录/文件，不做 S2b bootstrap effect、受保护 head、WAL、Session capture、claim/execute 或 capabilities。S2b 的 sibling/物理预算/全部合法 partial 前缀仍待评审，不修改旧六 leaf/prepare-only RO。

## 作者源及固定依赖

新增 `FoundationDeepLinkInboxKeyProviderV1.kt`、`FoundationDeepLinkInboxBootstrapCodecV1.kt`，wrapper `android-deep-link-inbox-key-provider.test.mjs`，完整 `DeepLinkInboxKeyProviderRunner.kt`，独立 reference generator 与公开 synthetic fixture `c05-inbox-bootstrap-v1.json`，以及本文，共七份作者文件。旧 `FoundationDeepLinkInboxCodecV1.kt` / `CryptoV1.kt` 全 TU 只读复制，前后 SHA 不变。测试不依赖 candidate 的 `readonly-inputs.json` 或原作者 workspace 绝对路径；这份元数据仅是交付证据。

## Exact FDII 字节与封装边界

绑定为 `ASCII FDII[4] | format=1[1] | U32BE(descriptorLength)[4] | descriptor | U32BE(activeLength)[4] | activeFrame | authTag[32]`，总长度≤16384，拒 trailing、截断、未知 magic/format/任何有界长度不匹配。所有加法以有界 Long 先核再转 Int。activeFrame 同时先验证原 S1 `FDIB/format1/role1/sealedLength` 与范围；本 codec 不声称该 frame 已实际 AEAD 验证。

descriptor exact：

```json
{
  "appId": "<native expected app>",
  "formatVersion": 1,
  "inboxInstallation": "<lowerUUID>",
  "keyPolicyVersion": 1,
  "platform": "android",
  "purpose": "native-deep-link-inbox-bootstrap-v1"
}
```

它是上述顺序（ASCII key 排序）、无空白的准确 ASCII bytes，不调用平台 JSONObject 解码数字后比较。App/UUID 沿旧 codec，Android exact；合法输入范围不含引号、转义、控制和非ASCII，因此 descriptor 可从已校验的 native Scope 精确生成后与整个 raw descriptor 逐 byte 比较。由此拒 duplicate/escaped duplicate/未知缺失 key、invalidUTF8、surrogate、trailing、数值1.0/1e0/布尔/精度丢失等全部非canonical表示；不会先把1.000000000000000000001舍入1。

`descriptorHash = SHA256(descriptorBytes)`。possession input exact：ASCII `foundation-deeplink-inbox-bootstrap-possession-v1` + NUL + FDII 中除最后32B tag外的全部准确 bytes。AUTH 使用 HmacSHA256，tag准确32B，固定长度后 `MessageDigest.isEqual`。本片 **只批准该 bootstrap purpose**，没有 saved-state MAC/mint；未来 saved-state 独立 key/协议另定。

codec API `descriptorBytes/descriptorHash/decode/encode` 只做结构/字节 framing。`encode` 接 native tag 不计算 MAC，不返回 durable/authenticated/grant。Binding私有构造，accessor防变 copy，`toString` 固定不含材料。descriptor和raw binding cap错误为固定 `E_INVALID_REQUEST/E_INBOX_CAPACITY`，不附 cause/私有内容。

16KiB exact 用例仅是结构有效的FDIB-frame+FDII组合，tag为零，**不是合法经认证empty ledger的最大值**；provider明确拒绝它。实际合法empty对照使用四个准确schema/account-free初始对象，其中最长app256字符，记录真实长度；不加入未知padding伪造合法empty max。+1 raw和encode均拒绝。

## App-fixed 只读 namespace

base=`foundation.c05.inbox.v1.`+SHA256(strictASCII(actual Context.packageName))。五role exact：

- `.intent.<lowerUUID>.<descriptorHash>`
- `.aes.<lowerUUID>`
- `.auth.<lowerUUID>`
- `.bound.<bindingRawHash>`
- `.complete.<bindingRawHash>`

digest均64lowerhex。未知同base、prefix后缺`.`、未知role/多字段、同role第二项、两installation、descriptorHash不符、无intent的key孤儿、无完整AES/AUTH的BOUND、COMPLETE缺BOUND/不等同rawHash，都固定blocked。相同URI/OS callback没有入口。枚举是Enumeration逐条处理、常量额外空间，不把alias全量toList；出现坏同prefix即时退出。

总扫描上限4096，包括无关alias。第4096项处理后 `hasMoreElements=false` 表示已完整观察，可得结果；仍有项目则 `E_INBOX_DISCOVERY_LIMIT`，不读取第4097项、不把部分观察当empty。OS enumeration/load/KeyStore error全部固定 `E_INBOX_KEY_STATE_BLOCKED`，不当notFound；没有create/delete API，也没有finally cleanup材料。

`observeExisting()` 两次完整观察与metadata校验，snapshot相等才返回。`NO_INSTALLATION_EVIDENCE` 只表示此次完整OS namespace观察无对应alias：没有读取disk、未证明整个安装fresh、绝不可初始化。带INTENT的已识别缺key前缀只返回 `IN_PROGRESS`，本片不判定S2b是否可恢复，更不修补。`BOUND/COMPLETED`只是OS namespace阶段，不是BootstrapComplete/当前active/Session ready。单独全部OS与disk被删除无法证明历史；不承诺恶意同UID/Keystore重置/卸载重装的永久检测。

## 真实默认 KeyInfo / 封闭 open 路径

默认 factory只读取 `context.applicationContext.packageName`；连 `noBackupFilesDir` getter都不调用，不创建 OS base。生产 backend直接 `KeyStore.getInstance("AndroidKeyStore")` / load / containsAlias / getKey / `SecretKeyFactory.getKeySpec(KeyInfo)`，没有测试默认替换，不返回 SecretKey 或任意 `(key)->T` 回调。

加载每一role准确KeyInfo：alias、handle+metadata algorithm、256、origin GENERATED、userAuth=false；AES用途ENCRYPT|DECRYPT、GCM、NoPadding、digests空；AUTH和三marker用途SIGN|VERIFY、SHA256、blockModes/encryptionPaddings空。所有列表精确、没有额外用途。SDK constants来自真实Android jar；没有读取key.encoded、重构SecretKeySpec、随机化getter或自行声明硬件。KeyInfo没有randomized getter，S2a不创建key所以也不声称观察过生成请求。有效期/硬件安全级不在本片授权输出中；实际Keystore是否接受/返回这些集合要另行AppUID测试。

`openBoundInitial(raw)` 完成：bounded FDII/FDIB预检→完整namespace/metadata→从实际INTENT取scope→strict FDII decode→整个raw SHA精确等实际OS BOUND→AUTH实际HMAC→AES实际open→完整旧codec canonical验证→明文准确等empty初始ledger（version1/nextSeq1/timeFloor0/空records/episodes）→fresh namespace+handles重新验证同HMAC/AES→再次namespace复验。COMPLETE若存在也必须同hash。缺BOUND不开放；AUTH/AES替换同alias、回执/namespace改变、合法但非初始ledger都拒绝。

返回 `InitialCandidate` 私有构造；其内部工厂即使被同native模块直接调用，也必须传provider并执行同一完整OS verifier，不能绕过BOUND只把已解密bytes包装成候选。返回data防变copy，不含Stable/received/当前head/任何grant。默认backend的真实读取代码通过SDK完整编译；尚无实际生产caller。

这里采用同operation内前后观察与实际密码学证明，没有创建OS/File锁，也不冒充Store事务/敌对同UID ABA CAS。将来S2b/Store的同步唯一owner需在批准的锁协议内调用；本片不以“只读检查成功”授权任意后续写入。初始candidate只证明该初始binding，不替代S3 current head或允许回滚active。

provider只对预检非法格式返回固定 `E_INVALID_REQUEST`；包括错误HMAC/AES/ledger/metadata等统一 `E_INBOX_KEY_STATE_BLOCKED`，扫描耗尽独立码。所有Exception被固定错误替换，不带cause/path/alias/URL/cipher/tag/key。codec自身保留capacity错误；provider对于无效binding输入统一invalid，不返回unknown成功。

## 实际测试与边界

运行：

```sh
FOUNDATION_ANDROID_INBOX_KEY_TESTS=1 /Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node --test packages/foundation-native-debug/android-deep-link-inbox-key-provider.test.mjs
```

默认未设置开关应准确3skip/0pass；显式全开应3pass/0skip。完整实际新2TU+完整旧2TU编译后在JVM执行，JSONObject为 `org.json:json:20180813` 主机实现；backend/key provenance为显式模型，AES/HMAC是实际JCA，不称AndroidKeyStore执行。独立Node generator创建公开synthetic AES/AUTH key与固定nonce，只用于reference/open；生产没有nonce注入/KeyGenerator/通用MAC接口。四个reference由Node重新HMAC/AEAD验证，native逐byte对照descriptor/frame/tag/input/wholehash；20个descriptor反例独立生成。

覆盖：4096完结/4097拒、即时坏prefix退出、各role缺失/重复/metadata、首次partial不可open、bound/complete错hash、同alias密钥替换和读取中替换、异常opaque、完整旧codec+实际nonempty/非初值拒、32个tag位置篡改、header/长度/16KiB边界、防变copy/输入执行中被改、直接candidate工厂仍走OS验证。扫描循环不是4096个独立case，tag32位置各有唯一命名。最终native唯一case数和全部执行命令/前后SHA由freeze manifest记录。

两轮早期runner Kotlin编译失败（typealias嵌套引用、IntRange.dropLast）和一轮重复case命名失败保留，不计通过。当前通过记录不能覆盖这些历史日志。无模拟器/安装/系统key/Files/Session操作，S2b/真实AndroidKeyStore/ART/defaultbackend实际运行、独立saved-state授权、Boot/Session挂接、WAL/floor、完整native inbox协议仍未实施。
