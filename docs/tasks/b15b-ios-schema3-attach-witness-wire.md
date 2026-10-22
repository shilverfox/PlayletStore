# iOS schema3 attach witness exact 附页

状态：Root条件批准方向，待本页编码/峰值证据审阅后实施。关联 [attach reducer最小方案](b15b-ios-schema3-attach-reducer-plan.md)。无production runtime变更；不修改当前104项源码/依赖。

## 精确定位、格式和预算

- formal：现有Sessionroot内 `session-attach-prepare.enc`。
- 唯一受控temp：`.foundation-session-attach-<tx>.part`，tx为同body的lowerUUID；至多一份。不能匹配 metadata-tmp、candidate-enrollment或任意part。formal与temp同时存在、多temp、tx不同都保留并blocked；无formal时只有唯一完整认证temp可成为同事务恢复依据，attach锁内先exact promotion/readback/parent-sync后才允许inner/floor。
- purpose：`session-schema3-attach-v1`。
- envelope exact 3字段：`formatVersion:1,transactionId,cipher`。cipher canonical Base64，body/outer tx完全一致，AAD为purpose LF actualAppId LF installation LF session LF tx。
- body exact **10字段**：`formatVersion,purpose,appId,installation,transactionId,beforeFence,beforeRefresh,immutableFactsDigest,sourceFloors,inner`。不另存inner的sealed raw、不重复candidate、不存beforecipher。
- 完整witness outer≤2097152B；metadata≤16384B，定义为native深隔离body后只删除 `inner.candidateCipher` 这一个字段所得实际canonical UTF8 bytes。candidate raw≤1048576B；ordinary WAL≤2097152B、fullcodec880KiB、全事务Sessionroot≤16777216B均不变。

`beforeFence`为创建前准确已认证stable state fence。`beforeRefresh`是原refresh exact对象或null，不由JS注入。`sourceFloors`沿完整iOS `{platform:'ios',sessionProtected,sessionFileAnchor}`：protected含原formatVersion/version/digest/transactionId，原NSUUID大小写逐字保留；file anchor是完整committed payload/tag，不能只保存revision/digest。FINAL之后sourceProtected必须非null；新inner tx为native lowerUUID，first before非null且完整digest==beforeCipherHash；first after.version准确+1/hash==candidateHash；file after.revision准确beforeRevision+1/hash==candidateHash。

`inner`是普通WAL1原exact **9字段**body，只有一份：formatVersion/transactionId/domain/appId/installation/beforeCipherHash/candidateHash/candidateCipher/floors，沿原FMCExact，不擅加字段。其中candidateCipher是原始candidate bytes的Base64；编码整个body后AEAD再Base64为outer，两层与原普通WAL相同。**不是对inner sealed envelope再次Base64**。

## 原生投影与来源证明

创建必须先对原native值完整 `FSC3Validate/FSC3Encode`，包括数值精度/完整budget；用同一经过隔离的payload只去**顶层** `fence`、`refresh`，其余字段全部留在projection（包括credentials、pending、receipts、lifecycle和资源head/ref）。以原 `FSC3JSON` 的ASCII keys排序、无slash转义、无空白UTF8 bytes取SHA256。没有token trim、Unicode normalization或字符替换。private摘要只在加密witness中，不进公开日志或receipt。

native builder从真实key/AEAD/稳定floor读得before，计算投影、构造准确typed delta并验证after全codec，再seal同一次encode bytes。caller不能给任意digest、before或after；JS输入仅沿既有attach的真实boot/environment，native验证BootCurrent并独占生成realm。

恢复任何分支均核真实FINAL/P/R/OS key possession、安装scope、完整witness/inner、actualasset。active-before重核原payload的fence/refresh/projection/fullfloors；active-candidate重核准确candidate bytes、afterFence精确变换、refresh=null、投影相同。source anchor在恢复时允许是准确before、准确candidate pending或committed（合法prefix），不能要求当前anchor永久等before。protected actual只能准确before或准确after含tx，active-after还必须allafter。

## 初始发布、恢复和GC顺序

1. 既有C/outer/retained inner未FINAL时只走原enrollment链；attach witness一律不能混入。完成FINAL且精确C/旧outer/旧inner已GC才开始新attach。
2. 在Boot→Session锁和新的FINAL-only provider同步action下，先读真实stable source+P/R/asset/当前完整floors。新请求fullcodec/shape/budget/CAS全部在新副作用前完成。
3. 创建准确witness到唯一temp，完整write/fsync→parent fsync→rename→parent fsync→读取认证同body；任何耐久点失败保留可认证temp/已formal并阻断，不清唯一恢复依据。**witness先于ordinary WAL和任何floor**。
4. 使用现显式 `FSCR1CommitPreparedRetaining` 或同等新private严格mode，只接native重新认证的完整同witness body/tx/candidate/sourcefloors；不得走旧 `FMCCommitPrepared(existingInner) → FMCRecover → FMCCheckTemps(...YES)` 默认temp GC。existing inner先strict精确匹配，foreign WAL零恢复/零GC。原ordinary默认算法不改；新wrapper在active-after缺inner时独立准确stable分支收尾，不调用retaining primitive重建missing completion。未知stale只计费保留，不能按名删除腾容量。
5. 缺inner且active-before合法prefix：允许沿该准确witness重建同body/tx/candidate的普通WAL；新seal可有新nonce，不能声称等于旧sealed envelope。缺inner且active-after：不写新inner、不推进floor；只能准确tx/allafter/committedanchor/stablecandidate/asset和witness全核通过后收尾。
6. 旧attach事务target boot不要求等本次新Boot；先完成其准确原事务，再由本次真实nativeattempt判断需不需要新attach。绝不把历史candidate直接当本次新realm授权。
7. 真实stable读回后收尾普通inner及witness。每次重试对准确absent inner/witness仍重新同步Sessionroot；父目录dev/ino/owner/0700前后复核。unlink后sync失败/未知不能靠文件absence假成功。只读preBoot/inspect不写、不GC。
8. 若witness/inner都缺，则preBoot当前完全stable schema3仅走FINAL+永久P/R+真实current/asset/单调floor只读检查；native attach/recovery在同锁完成该验证后仍显式sync Sessionroot，覆盖前次witness unlink后目录同步未知的重试，之后才能报告该native操作完成。存在foreign ordinaryWAL却无witness仍blocked，不用“可解密”推native reducer来源。

## preBoot与旧consumer分流

新增ordinary-v3只读reader必须直接核witness和before/after vector，不能先调用 `FCG1StableFinal` / `config.validateStable` / `FSCEP1Publication.resume` 把合法pending cut挡死，也不能先ordinary recovery。preBoot只报告可恢复现场，不写Boot/Session身份。attach在Boot→Session下重新验证后恢复；旧FSLoad/FSSave/Debug/Network始终不消费该WAL。

无FINAL、P/R不全、C orphan、缺secret/source、不同purpose/tx、第三cipher、错floor/非法delta/不可信temp等全部保留并blocked。合法普通schema3 WAL的识别不改变原enrollment active-after缺retained-inner规则。

## 实际编码测量及其限制

独立host probe仅新增于 `artifacts/p1-batch15b-ios-attach-witness-budget-probe.test.mjs`，复用真实native `FSCE1Canonical/FNCJSON`、原 `FMCJSON` 和 `FoundationSessionCrypto.swift`/CryptoKit；不修改冻结测试或生产源。它使用rawcandidate容量上界1MiB的synthetic bytes、256字符Id上界、safe整数上界、完整source anchor/tag和一份inner。**这是编码表示容量证明，不是合法fullcodec candidate或native授权测试。**

实测zero候选表示：plaintext1,401,934B，AEAD1,401,962B，wholewitness1,869,370B，metadata3,809B；本轮普通WAL实际1,895,175B（AEAD nonce会使旧JSON slash转义开销微幅变化）。另全0xff候选使Base64全slash；新purpose noSlash canonical的wholewitness长度不变。原ordinary FMCJSON允许slash转义，极端synthetic候选会在其原2MiB限制下被拒；不放宽旧encoder/容量，也不把本probe当所有任意rawcandidate都能发行。实现必须在witness耐久前完成真正ordinary-envelope容量preflight；如原helper后续新nonce导致超限，继续fail closed保留witness，不能推进floor。

复跑：`FOUNDATION_IOS_CANDIDATE_GATE_TESTS=1 node --test artifacts/p1-batch15b-ios-attach-witness-budget-probe.test.mjs`。日志同前缀 `.log`。无设备/真实Keychain/服务操作。

## 原生阶段峰值清单（实施约束）

新planner逐文件lstat/regular/owner/0600及父目录身份检查，累计整个Sessionroot（未知文件与stale temps也计费，不能删除腾空间）。只有完整认证映射到本事务的witness/inner/P/R/anchor等才可从基线拆成阶段角色；外国或坏role拒绝，不凭文件名减账。

固定计费角色：

| 角色 | 阶段上界 / 处理 |
| --- | --- |
| installation.secret/bootstrap/session.lock/commit marker/immutable asset/其它现存文件 | 按实际bytes全部计入，未知stale不豁免 |
| 永久P/R正式+未来受控temp | 沿已批准147456B reserve；只有实际认证P/R正式bytes可由基线扣除并换此reserve一次 |
| witness | 原准确outer实际W≤2MiB；无formal时只有唯一temp，rename同FS不复制；已有formal重试只重sync、不能再造第二W |
| ordinary inner | 真实认证J或新创建reserve上限2MiB；现存同计划formal走recover不再造第二formal/temp；唯一残留ordinary temp仍另外按实际计费，不猜采纳 |
| 新anchor临时 / marker临时 | 以本次 `FSAnchor/FSJSON` 和真实marker encoded bytes预先计量；完整认证当前anchor/marker角色后才从基线扣除，并reserve最大before/after formal+next temp，覆盖revision 9→10变长；禁止用无解释4096余量扣账 |
| iOS active/candidate/protectedfloor/OS latch | 在Keychain系统DB，不算成Sessionroot可控物理空间；不得宣称16MiB覆盖系统DB |

新事务简化最大阶段式：`B + 147456 + W + 2097152 + maxAnchorFormalBytes + maxAnchorTempBytes + 2*targetMarkerBytes`，B是整个原生库存减**准确认证**P/R正式、当前事务witness/inner、完整认证当前anchor/marker角色后其余实际bytes（包括锁、asset和stale）。同一角色不再以FNC旧2Creserve重复计；回放按实际角色相同式，source/target/temp都不漏计。需将该保守reserve与每次实际atomic创建前inventory重核相连，任何阶段>16MiB先拒绝，无floor推进。

该预算目前没有增加普通WAL或Root批准的全事务cap。实现后必须实际FS exact/plus-one库存、未知file/foreignrole、两formal/temp错误组合、短写/磁盘满/所有sync未知反例验证，不能只用本代数式称原生planner已实现。
