# C05 S4 P1 Slice I：pure 格式/crypto 实施范围

只新增9个生产文件：Android StoreCryptoV2 / StorePreparedCodecV2 / StorePreparedCryptoV2各1；iOS对应.h/.mm共6。新增7个test/reference/doc路径；私有CI38原1100个输入逐byte不变。Root当前已单独合入explicit21，合入本片时只取本片16个NEW，不能拿本私有旧P0覆盖Root的新操作。

FDIB2/FDPT2/FDIP2精确header/AAD/purpose及上限按冻结R2；prepared reference41在整个旧主体尾部。mode0保留projection；mode1机械迁移且safe timeFloor单调（正式勘误ROOT-P1-SLICE-I-CLARIFICATIONS-1.md，SHA0fb3cd1dd61683a26e1628a62edcdf4a3a24dad8f3c7c5a8cdc8324a75b49ea0），其余旧字段准确保留；mode2 after projection等于ref。mode0/2剥projection/envelope映射原V1 ValidateSuccessor并额外保留retained envelope。所有仅结构/AEAD candidate，不授真实T/source/Current/Session/floor/durable/readiness/dispatch/URL权限。

Kotlin Scope复用当前P0 Scope；iOS使用现有FDIC1::Scope（P0 FDISC2为其alias）。新Candidate/Structure私有构造、禁止copy的C++ candidate及defensive bytes/JSON快照；Reference是可构造结构值，绝不是ParentCommitContext。保留旧Swift CryptoKit ABI做host AEAD，不改Swift或任何旧V1/P0文件。临时可控clear/key在finally擦除，未声称immutable snapshot或底层JCA/CryptoKit全部内存正式无泄漏。

实际最终JVM/JCE58、macOS ObjC++/CryptoKit58全通过，每端17正/41负、11个pre-key poison零touch、6个defensive copy。包含strict canonical524288 active与完整prepared1049155真实最大值、mode1非空双平台episode/时间增长与回退、mode0 projection/envelope防偷换、mode2引用/跨scope/AAD/role/cap/认证错误。两例authenticated legacy129-record schema-cap分别经过mode1 open/seal：Kotlin补旧CryptoV1.Capacity映射，旧classes实跑两Invalid红、新classes两Capacity绿；iOS原生产字节同输入Capacity正确。

default生产：Kotlin三个准确private constructor负编译；ObjC++三个准确private constructor、无key factory、无caller nonce五负编译；完整6 native TUs(5ObjC+++1Swift)链接，6对象均macOS platform1，无provider/testport/SecItem/SecRandom符号。默认opt-out的两test入口实际skip2不编译。Node仅构造独立raw字节/AEAD测试输入并检查literal合同期待，不作为native语义oracle。

首失败保留：私有scope父目录缺失在Popen前阻断；Kotlin误用旧private canonical编译失败；iOS NoNonce正确编译拒绝但测试正则漏“too many arguments”导致夹具失败。均保留原输出/前后pins/来源，未改旧测试或旧1100文件掩盖。

本片没有StoreJournal/Head/Session/floor/enrollment集成，没有OS Keychain/AndroidKeyStore访问、iOS/Android SDK目标/设备/签名/PBX/bridge/provider。完整P1总18新生产文件的其余9个及原8窄改路径继续待后续片；P2–P4/RN/鸿蒙和产品交付未由本片完成。Root另持独立双端31+31反例验收，作者包只把自身58+58作为直接执行证据。
