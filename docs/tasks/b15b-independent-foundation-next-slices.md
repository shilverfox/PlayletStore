# B15b：不依赖 schema3 Host/四域的下一批独立能力

状态：只读源码审计与待实施计划；未改生产源码、CI、冻结文件或现有服务。优先顺序建议 **原生恢复原因展示 → 模块生成/构建闭包 → 发布历史分页**，三项均能交付新功能，不以继续增加模型测试代替实现。它们不要求 Session v3 ready，也不改 host_session_b13 的 NativeSession/Network/Debug/Image。

依据：[权威36C/8H清单](../foundation-development-backlog.md)、[实施记录](../implementation-status.md)、[逐批看板](../development-progress.md)。这些文件含历史段落，不能将早期“上传未实现/图片未实现/生成器未构建”当当前缺口。本次以实际源码为准：raw/multipart上传、双端图片、项目生成器独立A/I构建、公共UI/字体已存在，不重复推荐；C05/Session/Storage/Image四域、C22 managed调试链等涉及当前身份接线，不列入本片独立任务。

## 1. C34/C17/C18：真正创建第三个模块并完成生产工具链

**用户触发**：开发者执行“新建订单模块”，希望用新 moduleId 构建、生成完整资源清单并交给自建发布系统。当前必须手工修改多个脚本才能离开两个 demo。

**源码证据**：

- [rspack.config.mjs:8](../../apps/mobile/rspack.config.mjs#L8) 只允许 `demo_a/demo_b`，否则 `Unknown module`；11行把目录二选一映射，host remotes也写死两项。
- [build-modules.mjs:9](../../packages/tooling/build-modules.mjs#L9)、[check-modules.mjs:8](../../packages/tooling/check-modules.mjs#L8)、[generate-module-manifests.mjs:9](../../packages/tooling/generate-module-manifests.mjs#L9) 三段都枚举固定demo，manifest version/routes/dependencies/capabilities固定。
- `packages/tooling/create-project.mjs` 已实现新App，不存在 `create-module` CLI。其99–107行工具白名单只复制既有工具；不能把新App复制成功等同于可生成新模块。
- 模块制品 schema/验证器已存在于 `packages/module-contracts`，应复用其身份/文件/兼容约束，避免另造平行 manifest。

**可独立实施边界**：

1. 新增模块描述文件/严格读取器和 `create-module` CLI，包含 moduleId、独立入口/版本、routes/dependencies/capabilities及平台；字段/路径先与原manifest约束对齐。描述仅生产构建输入，不向Host引入自由URL/未受信Remote。
2. 模板生成最小 RN default export、准确 `foundationModuleIdentity`/ready回调、一个本地PNG/字体资源示例与README。目标已存在、跨目录/symlink、重复ID拒绝，不覆写现demo或fixture。
3. 让现有 build/check/manifest 三工具从同一描述读取，并支持显式选择一个模块；不继续散落demo二选一逻辑。旧demo保持兼容。
4. 将新工具加入 create-project 复制闭包与初始化说明，在独立新App目录也可创建第三模块。Harmony沿实际Metro拆包adapter单独记录支持；不能拿A/I Federation产物冒称H产物。

**真实验收**：私有临时独立工程中生成非demo名称，如 `catalog_probe`；实际运行安装/TypeScript、A/I Re.Pack构建、完整资源inventory/摘要/manifest校验、重复共享依赖检查；对新模块资源逐一篡改或缺失须被实际validator拒绝。再用随机端口/独立SQLite的真实release-api流式上传→complete→GET读取，核原制品bytes/hash一致；仅内部测试发布，不改现服务/渠道或伪造device gate。二次生成不覆盖，原工程输入哈希不变。Harmony实际Metro/HAP构建另报；无设备不计执行。

**不扩大完成声明**：此片完成的是新模块生产/注册/发布工具闭包，不让当前Host绕过身份/信任运行第三模块；C34“第二App三端运行并发布模块”、C17/C18全门禁仍需后续真实消费者/设备证据。

## 2. C26：发布后台完整历史分页，包含选择器

**用户触发**：项目累积第501个制品/发布，运营在后台寻找旧版本以比较或回滚；当前旧记录不在列表和选项中，无法浏览完整历史。此问题与移动会话无关。

**源码证据**：

- [release-api/service.mjs:314](../../services/release-api/service.mjs#L314) 上传列表 `LIMIT 500`；[396行](../../services/release-api/service.mjs#L396) 制品列表同样固定500；发布列表也是固定500。均无next cursor，且通用路由在246行附近直接拒绝query。
- [console/app.mjs:554](../../apps/release-console/app.mjs#L554) 与628行分别只请求一次 `/artifacts`、`/releases`，UI明确显示“上限500，未提供分页”。发布表单/渠道发布选择器同样使用这个截断集合。
- 已有 `api.mjs` scope epoch/abort、RBAC、上传owner过滤、按具体ID读取和审计序列分页，不能另造宽松授权或把这些已实现部分当缺失。

**可独立实施边界**：仅 release-api/store索引、console API/UI和专属测试。先落严格分页合同（建议保留现GET默认行为、仅确切列表路由允许 `limit/cursor`），使用稳定 `(created,id)` 次序和固定本轮snapshot边界；cursor绑定app/env/列表/过滤条件，但cursor不能代替每页当前授权。普通上传仍在SQL内限制当前actor；所有分页都有有界limit，不做一次拉全表再JS切片。API新cursor合同需Root先review，避免静默破坏既有调用方。

UI增加下一页/加载更多、空/失败/重试与重复页防护；切app/env/token后取消并清旧页，迟到结果不可覆盖。制品和发布卡片以及“创建发布/对比/渠道回滚选择器”都用可检索/分页源，不能只给卡片列表分页而让旧版本仍不可选。保持现有CAS/发布验证/幂等/RBAC不变，不增加自动promotion。

**真实验收**：随机端口/私有SQLite真实服务中建立超过500条合法历史；真实HTTP逐页访问并比对完整集合/顺序/无重复无遗漏，同毫秒created与遍历期间新插入均覆盖；错scope/cursor、越权/撤销、跨actor上传均拒绝。真实console DOM与实际浏览器分别验证翻页、旧版选择、切环境后的迟到页和失败重试。此片不要求改移动App，不操作Root服务或真实production渠道，不用前端fake数据当后端分页完成。

## 3. C03/C25：原生恢复页按真实失败原因显示

**用户触发**：默认发行包无法验证原生启动状态，页面进入 Foundation Recovery，Retry灰色；当前文字却一律声称“连续未完成启动”，用户无法区分失败阈值与不可验证的存储/安全状态，也不知道为何不可重试。

**当前实际证据**：Root在独立18BF Simulator对新未签名完整Release实际启动，截图/进程/stderr位于 `artifacts/p1-batch15b-root-ios-default-launch/`，`observation.json`明确 `rnStartupAccepted=false`、屏幕Recovery/Retry disabled。未签名导致Keychain失败仍是待本地签名包对照的推断，不是已证明原因；不能把此包计作RN启动通过。

**源码证据**：

- [FoundationBoot.mm:160](../../apps/mobile/ios/Boilerplate/FoundationBoot.mm#L160) catch返回固定 `reason:storage-unavailable` 且 `BootMemory=nil`；151行实际失败计数阈值则返回 `incomplete-startup`。
- [172行](../../apps/mobile/ios/Boilerplate/FoundationBoot.mm#L172)恢复页message是固定 consecutive incomplete 文案；173行按钮由 `BootMemory!=nil` 决定，UI没有理由说明。
- `FoundationBoot.h` recovery方法只收retry block；[AppDelegade.swift:20](../../apps/mobile/ios/Boilerplate/AppDelegade.swift#L20)持有真实bootSnapshot，却没有传给恢复页。现文字还绝对声称“No RN modules executed”，在正常运行后prepareReload失败进入恢复的路径下不应据此否认之前已执行的RN。

**可独立实施边界**：保留Boot ledger/counter/Keychain/Session/重试资格与全部fail-closed判断；只通过新的native overload/受控展示输入，把现真实snapshot允许的reason及现原生可重试资格映射到固定文案。`incomplete-startup`说明连续启动失败和允许的retry；`storage-unavailable`说明启动状态不能验证、数据保留及本次为何不可retry；未知reason使用保守通用文案，绝不泄露exception/路径/密钥/旧账户。使用“模块启动已暂停”而不无条件声称从未执行过RN。展示reason不能成为授权或绕过按钮disabled的来源。若需保留旧method供调用方，wrapper只使用真实native状态，不接自由JS reason。

此片不需要schema3 Host/Session四域，不改重试算法或密钥入主，不以“能显示正确原因”宣称修复实际存储故障。未来跨平台原生恢复文案按各端真实原因单独对齐，不能把iOS修正算三端整项完成。

**真实验收**：原生真实view/model mapping与完整Swift/ObjC++ TU检查；在单独签名测试App/sim隔离场景分别走实际失败阈值、真实缺失/损坏状态、正常运行后的reload失败，核截图/AX中文案、原生reason、按钮enabled和数据哈希一致；disabled点击不会执行retry，不靠合成显示截图算底层故障。无秘密异常原文进入界面/日志。验证该UI变化不生成新Boot身份、不重置账本、不把Unavailable标为ready。

**优先级修正**：该项有最新实际用户可见误导，建议先修第3项，再推进第1/2项。原C32 native离线符号化仍是真缺口：telemetry-api当前只SourceMapConsumer，native blob≤8MiB而本次实际dSYM约182MiB；为保持最多3项，本轮不把它加入派工，亦不把归档当native符号化完成。

## 派工与合并建议

以上三个工作包各自source范围互不重叠，可按槽位推进。建议先3（已出现实际原生恢复页诊断误导），再1（让平台真正支持新业务模块），可并行2（补完整可用的发布后台）。当前任务只交计划，所有候选的源码实现/真实验收均未开始，未更改任何C/H整项状态。

## 实际运行警告记录（本次仅记录，不混入上述完成范围）

Root默认包启动stderr实际发现三类同名RCTSwiftUI类同时存在于主程序与React.framework：`_TtC10RCTSwiftUI23RCTSwiftUIContainerView`、`_TtC10RCTSwiftUI18ContainerViewModel`、`RCTSwiftUIContainerViewWrapper`。原始stderr/截图保留于 `artifacts/p1-batch15b-root-ios-default-launch/`；这不是单纯compiler warning，更不能因完整链接成功而忽略。重复原因和最小依赖/link修复尚未核定，本计划没有修改Pods/源码或声称消除；本地签名包后续对照仍需记录。此观察不证明本次Recovery由重复类导致。
