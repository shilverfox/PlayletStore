# B15b Debug / Network producer 原生授权子合同（待评审）

状态：**types/docs提案，未冻结、未实现。** Root 已接受 managed nativeCurrent+coverage+exactowner/registered-session 的授权方向，以及独立 public transport 用途边界；具体新wire、原生permit schema、ordinal/canonical算法、loader挂点与容量仍待Root/A/I评审。定义见 [managed-producer-v3-wire.ts](../contracts/managed-producer-v3-wire.ts)。不改冻结的 [lifecycle core](session-lifecycle-v3-wire.md)、SDK/Host/native、fixture或设备。

适用补充：[operation回执保留边界](session-lifecycle-v3-operation-retention.md)、[credential commitment边界](session-lifecycle-v3-credential-commitment.md)。任意UUID不能提供永久去重；当前policy中验证64hex也不代表已mint/compare原生凭据授权。

## 1. 已读真实源码与必须替换的位置

| 当前入口                                                             | 实际行为                                                                        | 新接线                                                                                                               |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `DebugHost.tsx` 创建 `transport=createNativeNetworkTransport(...)`   | 元数据用raw `request` v1，只传owner，无Sessionfence                             | managed metadata走 `requestFencedV3`，Current/networkcoverage/exactowner；不因尚未解析session就回raw                 |
| 同处 `downloads=createNativeDownloader(...)`                         | `download` v1传任意staging destinationHandle                                    | managed stage换 `downloadDebugFileV3`，native stage/artifact permit+inventory-relative file，无JS任意URL/destination |
| `NativeModuleStorage.createStage`                                    | JS生成stage→beforeCreateStage→generic mkdir                                     | native创建/登记stage permit后才mkdir；before hook不再是唯一producer门禁                                              |
| `ModuleInstaller.installContent`                                     | storage全局锁内依次download、inspect、writeManifest、commitRepair、writePointer | 每一步进入实际native授权；scope/artifact/stage/repair permit随真实installer上下文传递                                |
| `commitRepair/recoverRepairs`                                        | JS journal phase、generic move/remove/write；recovery扫journals与staging        | native accurate repair计划及每phase gate；不能扫描并删除不属于该native授权的其他stage                                |
| `RepackLocalRuntime.bind/resolve`                                    | generic readText Federation JSON，最后generic fileUrl                           | metadata受控读取；resolve返回opaque execution locator，不能裸fileURL                                                 |
| Re.Pack Android `FileSystemScriptLoader.load`                        | FileInputStream读bytes后 `NativeScriptLoader.evaluate`                          | 新native resolver读取受管内容，进入实际JS执行队列后consume rootgrant，再evaluate                                     |
| Re.Pack Android `NativeScriptLoader.cpp`                             | `callInvoker->invokeAsync` 后才 `rt->evaluateJavaScript`                        | gate必须在最终异步闭包内，不能只在enqueue前验证                                                                      |
| Re.Pack iOS `ScriptManager.executeFromFilesystem/evaluateJavascript` | 文件读取后另入runtime evaluator                                                 | 同一实际loader/evaluator消费点；不能把发fileURL当执行完成                                                            |

当前Re.Pack A `ScriptManagerModule.loadScript` 只支持http/file分支，不支持提案中的opaque scheme；当前 `RepackLocalRuntime.resolve` 也显式要求file:///。本批没改这些源码。因此只加一个bridge返回新字符串绝不算已接通，也不得在scheme不支持时回退file:///。

这里的 FoundationFilesStage 是待做的受控stage adapter角色，当前仓库实际类名为 `NativeModuleStorage`；没有假造现存类。executionURL角色由新 `executionLocatorV3` 表达，当前真实接口仍只有generic `FoundationFiles.fileUrl`。

## 2. native permit 与真正producer

每个managed请求都带exact `CurrentV3`、native debug/network coverage、准确owner/session/module/namespace。Current只允许ready active；candidate或pending-cleanup不能生产。namespace必须native确认 `debug/<debugSessionId>/<moduleId>`，不因请求自称debug或路径前缀正确就认可owner。

1. 注册scope：native在实际Boot→Session gate核验internal host、current/fence、已enrolled域与准确registered session/owner，持久绑定expiresAt后发scope permit。重复相同tuple只返同事实；改变owner/目标不覆盖旧注册。
2. artifact登记：准确signed envelope和baseURL绑定scope，解析出准确artifactId、inventory及digest；进入实际Module锁→Boot→Session耐久登记。这里是身份/IO权威，**不是新native compiled-trust验签承诺**。现shared manifest/signature校验继续独立执行；`Security.verify(JS publicKey)`不能被写成native信任锚。
3. stage由native生成并绑定artifact；下载只接受inventory相对file，URL由注册的private base解析，destination由stage恢复。不能用JS传source/target字符串来换scope。
4. 文件创建、temp、下载resume、progress、完成rename、inspect、manifest写、repair每phase、pointer变更与执行读取都重入正确nativegate；注册receipt未知就不启动IO。
5. 清理先耐久retiring并关闭所有permit publication，再取消本provider捕获的准确Task，等待自己的writer/结果发布屏障，再精确删除/confirm。原生取消不能按可复用owner/requestId迟发误伤新Task。

permit本体为native-issued ordinal与opaque permitId，绑定kind、identity、app/install、boot/realm、scope/owner、coverage、artifact/stage/repair/action及expiry；revision不作为永不变的身份，**每次操作仍用fresh完整fence**。MAC正确也不能绕过native live registry、retirement和当前账户。ordinal不复用，protected prunedThrough只前进；尚未完成/unknown/execution引用不能被水位跨过。

当前 `ModuleInstaller.serial` 整笔持 `NativeModuleStorage.withExclusiveLock()` 的 generic foundation-modules OS flock。新native方法若再用新fd重取同锁会自锁，不能复制Storage外套锁缺口。提案用 `openDebugModuleTransactionV3` 持真实原生Module OS锁、发准确Current/scope绑定的transaction permit，stage/repair/pointer动作借用该真实已持锁句柄而非再次flock；普通generic lock token没有此授权。adapter的withExclusiveLock必须切到这套真实native transaction，不能同时持旧锁再调用新open。

`closeDebugModuleTransactionV3` 是**release-only**：使用准确openedCurrent/permit/scope核验原持有者，不能要求仍ready active，否则Session切换/abort后finally无法释放会锁死cleanup。它先关闭新borrow、等待捕获的实际Task/writer pins终止和publication屏障后才解锁，不授新IO或SessionACK；结果未知保留准确事务并按原permit查/重试，不擅自新开。native bridge invalidation同样取消精确对象并按屏障释放，不能仅删token map。不得持Session锁或内部monitor等待网络/JS。跨进程物理进程退出的OS释放与同进程reload/invalidate要分别测试。

当前 `ProducerPermitHeadV3` 是registry索引提案，contextDigest必须来自native canonical算法与准确payload，不能采纳JS自报hash。完整artifact inventory、native stage/repair plan、execution pin的私有payload存储及实际bytes预算还需A/I冻结；只存digest而丢恢复所需payload不合格，也不允许无限ordinary JSON sidecar。它们将需要明确扩展core私有schema/受保护reference的新版本审查，不得在旧exact loader默默添加字段。

## 3. Stage、repair、恢复与进度

| 步骤                            | 必须的真实授权/耐久顺序                                                                                                                   |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| createDebugStageV3              | 注册准确native stage及artifact/owner→durable→mkdir；JS拿stageId/permit，不拿任意可写根                                                    |
| downloadDebugFileV3             | inventory size/hash/安全相对path一致；native登记temp→gate下resume；网络等待不持Session锁；完成时重验gate再rename/publication              |
| progress                        | exact current/owner/request/task/stage/artifact关联、单调progressSequence和bytes；身份/retirement变化不再发布；无URL、token或私有绝对路径 |
| inspectDebugStageFileV3         | 拿到Module锁后fresh-read plan，防符号链接/替换；size/hash必须actual bytes，不能信download回执                                             |
| writeDebugStageManifestV3       | native写已登记的exact envelope，不能让JS换text覆盖另一个artifact                                                                          |
| repair.prepare                  | accurate native journal/target/quarantine/stage映射先耐久；缺mapping不靠同名路径猜                                                        |
| repair.isolate/publish/finalize | 每phase先读准确持久plan并校验当前scope；任意rename两端均属于同授权；写journal/fsync/readback和真实文件操作各切点可恢复                    |
| repair.recover                  | 从准确已登记plan恢复，不提升未验证stage；需要旧scope清理时用native pending cleanup authority，不能把旧Current当新active                   |
| discard stage                   | 只处理准确stage permit，completed重放零新Task取消/路径扫描；retired/pruned ordinal不能借同名stage伤新身份                                 |

`advanceDebugRepairV3` 的step是native状态机动作，不接任意JSON journal或任意rename路径。对当前code中“target不存在直接move”以及“target inventory一致仅更新signed envelope”两个短路径，也必须有同一artifact/owner permit的native gate，不能只给corruption repair长路径加门禁。

stage generic mkdir/write/move/remove和Network v1 destination/upload source都会在managed native path guard被拒。guard依据native注册的protected根/对象和实际操作source+destination，不依据调用者owner名字推断权限。祖先递归删除、跨根rename、base64、inspectFile、fileURL、Repack读取等均覆盖；public release路径不能被用来搬出managed内容再公开读。

`readDebugPointerV3/writeDebugPointerV3` 使用同一真实native transaction与exact scope，写入需expectedGeneration CAS、严格原pointer schema/合法transition、目标artifact属于该注册scope；不能写另一个namespace。它不替换原SDK健康/失败状态协议，不把JS自报pointer写成新的native健康证明。`readDebugArtifactMetadataV3` 只开放准确signed-artifact与Federation JSON两类已登记metadata；不得用任意readText向JS吐出root/chunk代码绕过execution loader。

## 4. 执行入口、C05与一次性grant

scope/prepare/locator都是事实或准备权，**均不等于已执行**。manual attempt由native单调ordinal签发，不能由JS任意UUID宣称新attempt。OS delivery必须带准确deliveryToken/activeclaim/logicalAttemptId（等于deliveryToken），由native查已持久C05 boundary，不凭JS声明“同链接”。freshcontroller规则继续，不能走旧active session fastpath证明新token就绪。

1. Host已完成真实artifact验证与beginLaunch，按准确launch generation准备execution permit；native核验本attempt与scope/artifact/launch authority关联。
2. `executionLocatorV3` 只返opaque locator，不给裸受管fileURL或script bytes；当前ScriptManager不支持时明确unsupported。
3. 实际native loader先按permit读取并校验准确inventory bytes，再在**最终JS execution queue中、紧贴evaluate入口**重入native gate并消费root ordinal，持久executionRealm/boundary pin。若native begin先赢，拒绝执行；若root gate先赢，它线性化于begin之前，后续cleanup看到执行pin，必须freshrealm才能ACK。
4. consume后释放OS锁再同步调用evaluator，不能持Session锁执行任意JS，也不能在gate后再排另一条不可控异步队列。可能已消费/已进入evaluator却reply丢失，保留unknown，绝不第二次rootgrant。
5. 同一execution的chunk读取需独立准确inventory/realm gate，不能消费第二rootgrant，也不能借chunk入口执行root。chunk重复/未知结果与prefetch策略必须native按文件/ordinal真实状态处理；metadata JSON读取不能开放任意JS文件readText。
6. C05 `markIdentityDeliveryExecuting` 的firstExecution是进入Host execute回调的持久边界，不证明load/UI完成；与native loader的rootconsume必须关联**同一个native逻辑attempt**，不发一个不相关第二attempt。已跨边界不能handoff自动重执行。只有真实onReady+安装器健康事务完成，C05才ACK module-ready。

这保证授权与native执行边界，不承诺任意JS代码沙箱、React UI exactly-once或远端请求回滚。实际新loader必须有原生编译/真实执行队列/late callback反例，不能用JS fake locator通过就打勾。

## 5. Network request/upload/raw旧入口

`requestFencedV3`：Current+networkcoverage+exactowner/requestId/taskId；native-session只从native encrypted Session取凭据，JS任意大小写Authorization拒绝；none也做同样fence/retirement检查。dispatch、每次progress、最终body/headers delivery均nativegate，refresh旧revision在当前严合同下不能发布；shared下一请求capture最新fence。

`uploadFencedV3` 只接已有native授权source，此稿先定义准确debug-stage-file。actual native source snapshot读/拷贝、Task resume、结果发布都核验identity/permit/expectedsize/hash；不接raw sourceHandle。业务Storage/Image/picker导出需要各自真实native export permit子合同，未实现不伪装支持。现有multipart扩展也须完整typed schema后开放，当前提案仅raw contentType，不把原v1 multipart偷偷透传。

Root已接受公开cancel也必须精确native task permit：`prepareManagedTaskV3` 在准确Current/networkcoverage/owner和方向/resource context下签发native issuerRealm+单调ordinal+opaque token，**不启动socket或temp**。dispatch必须持原permit，第一次实际请求把完整请求plan绑定该permit，不能改变目标重发；结果未知不换新permit重做副作用。requestId/taskId只是标签，不再是取消权威。prepare reply未知时未取得permit不能dispatch；未用prepared slot按native有界realm/expiry规则回收，不能无限累积。

`cancelFencedV3/cancelDebugTransferV3` 是release-only：使用最初issuedCurrent/owner/taskpermit定位准确native Task对象，允许旧identity/abort后归还该对象，不要求旧Current仍ready，不按可复用JS requestId重新查找新Task。cancel receipt只有actual对象终止/publication屏障完成后才成功；不能证明旧对象结果时unknown，不转去取消同标签的新对象。native发行realm/ordinal不复用，retired/pruned permit不再授dispatch；缺失/重置issuer状态不得重新开放旧permit。它不承诺跨活进程强停socket或撤销服务器已发生副作用。

enrolled模式不能让未知managed请求回raw v1 request/download/upload。单看 `moduleId='host-config'` 或 `owner.sessionId` 前缀不能授权public；旧raw owner可自报，无身份也无法用它证明请求属于哪个generation。legacy internal diagnostic-services可维持显式独立profile，不能借此宣称formal nativeProducerGate ready。

## 6. 正常public用途的独立入口

Root已接受formal config/upgrade/release需要native固定public用途入口，**不要求本子片重做public release native验签**。`PublicControlTransportMethodsV3` 是待评审入口：native按编译的origin/route模板/method/参数schema与boot/realm生命周期开独立purpose，不能由JS任意origin/owner决定。request用routeId+准确参数，不能传任意URL/headers/destination。

public-purpose不读取/注入Session credentials，不获得managed roots权限；自身短期控制平面凭据必须由独立native受控site provider提供，缺provider/用途配置诚实unsupported，不拿业务Session token替代。本稿不实现该provider，也不把现JS credential cache说成native provider。若最终选择其它供证方式，须另行明确如何禁止Session credential混入和如何绑定compiled audience/route，不能省略后直接声称完整ready。

正常public release原本独立安装/制品/根目录用途保留，其existing shared签名验证继续；managed guard不阻断合法public根操作。任何未来新public file permit若要宣称native信任权威，必须有compiled trust/native验证，属于后续C06/C17前置；`Security.verify(JSkey)`不提供该能力，也不能用“public”字符串绕managed gate。

## 7. 评审及实现门槛

- [ ] Root/A/I冻结全部typed请求/响应，尤其native private完整permit payload、canonical mint、ordinal GC/pins及bytes预算。
- [ ] cold/refresh/cleanup/switch下actualCurrent与owner/coverage/stage/repair/attempt精确核验，candidate拒producer。
- [ ] 全部raw Files/Network绕过、source+dest跨根搬运、祖先删除、旧owner复用均negative；public独立用途positive。
- [ ] 下载/取消/进度/完成发布每个迟到切点，registered但写reply未知不得开始I/O；taskpermit/ordinal不复用，旧cancel与新requestId复用不能伤新Task，abort释放不要求旧Current仍ready。
- [ ] actual loader finalqueue gate/rootconsume/多chunk/重复load/reply丢失、realm变更与sameURI新token反例。
- [ ] 原子repair各phase crash/短写/fsync/双进程锁/active满容量/长循环实际bytes和磁盘有界。
- [ ] public route/method/origin/profile/realm与非Session credential provider真接线；nativefake仅证模型，不报formal ready。
- [ ] 新runtime/binary/保留数据迁移/双端设备与Harmony能力分别验收；本文没有这些证据。
