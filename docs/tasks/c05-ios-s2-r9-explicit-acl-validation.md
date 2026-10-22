# iOS R9 显式默认 ACL 验证

状态：2026-10-21，新 SDK 完整产物及实际三阶段运行均经主控和独立验收；七文件 writer 修复已合入，统一 CI r37 通过。验收范围为历史 S2 native22 探针，完整 Main/S3abc/Journal、S4 和业务准入仍待。

本轮验证显式 `SecAccessControlCreateWithFlags(AfterFirstUnlockThisDeviceOnly, 0)` 写入能否与严格读取策略闭合。R8 返回 ACL 与新默认 ACL 不等是实际观察；它还不能证明生产根因。R9 不放宽读取检查。

- [x] 从已冻结 R8 的历史 S2 source40 出发，七路径必要变化；native22 仅 Keychain append 改变，其余 21 个文件、头文件、读取逻辑和诊断代码逐字节相同。
- [x] append 普通构建分支与已审 writer 的实际默认预处理 token 相同；无 S3b 删除接口或新 factory 测试端口混入。
- [x] 23 条主机命令通过；52 项诊断、21 项启动协议、55 项控制器测试通过；14 个 object 和两个 executable 均为 macOS 主机产物。它们不证明 iOS 系统存取。
- [x] 主控核对 217 项冻结材料、source40 与实际 R8 基线、新 native v2 preimage 和控制器操作定义；CI36 的 1,089 项生产输入保持不变。[主控预审](../../artifacts/p1-c05-ios-s2-r9-source-preliminary-root-r1/validation.json)。
- [x] 独立源码/主机审查完成；主控核对独审 305 项材料、额外 55 项纯测试及默认拒绝证据。[正式源码接受](../../artifacts/p1-c05-ios-s2-r9-source-root-r1/validation.json)。
- [x] 新 canonical owned SDK 准备包主控核验通过：65 项输入、四项工具当前字节、17 项纯 mock 及默认拒绝；执行器只更新 approval kind，单次 180 秒/总 200 秒边界不变。[准备验收](../../artifacts/p1-c05-ios-s2-r9-sdk-preparation-root-r1/validation.json)。仍需独审及外部执行批准。
- [x] 单次新双架构 SDK 构建成功：子进程约 4.93 秒，总约 5.27 秒；源码 40 项前后准确，已观察 PID/PG94381 消失。预执行前 40 项另行实时取样，不把冻结清单当作计时采样。[物理闭合回执](../../artifacts/p1-c05-ios-s2-r9-sdk-physical-root-r1/physical-closure.json)。
- [x] 主控首轮产物检查通过：六 slices 的 435 页、special slots、host 空权限和 sim own3、资源封印及 26 个 Clang object；Swift/完整链接来源仍交完整独审。[首轮产物证据](../../artifacts/p1-c05-ios-s2-r9-artifact-root-r1/validation.json)。
- [x] runtime 准备包 43 项及 16 项纯测试已由主控核验，原执行器操作体不变；只读全局清点 37 个现存实例及七个失败现场均在，没有新建设备。[控制器准备](../../artifacts/p1-c05-ios-s2-r9-runtime-prep-root-r1/validation.json)。
- [x] 完整新产物独审：28 object、六 thin link、四 filelist、六 slice、435 页/22 slots，Swift 和 owner 闭合及九条官方只读签名检查通过。[完整产物接受](../../artifacts/p1-c05-ios-s2-r9-artifact-root-acceptance-r1/validation.json)。
- [x] 新 App/namespace 三阶段实际通过：INITIAL_VALIDATED、COLD_EXISTING_VALIDATED、COMPLETE_MISSING_LOCK_REJECTED；同安装三个不同 PID，五份 Keychain 材料与原生摘要保持一致，缺锁后不补造。
- [x] 主控及独审核验 72 子命令（34 simctl/38 ps）、11 轮库存保护 `[37,38×10]`、三份原始报告和安装六文件。首两 PID 退出已证明，最后 PID 不宣称退出；新实例保留。[运行接受](../../artifacts/p1-c05-ios-s2-r9-runtime-outcome-root-r1/independent-acceptance.json)。
- [x] 七文件 writer 精确合入，CI r37 的 1,091 输入前后不变，Node1299 pass/742 skip/0 fail、React/类型/lint通过；releaseReady=false。
- [ ] 完整 Main/S3abc/Journal 和 S4 后续验收。

App 为 `com.foundation.c05.ios.s2probe.r9`；source40 archive SHA256 为 `07391d8b07b63d1620133cebc7314118d304323cf40399f62b7ad5adcbaa4172`，native v2 digest 为 `f5a6b1860de9384f5669021d919a14930492873e2cdb0eb478735375cbaa784d`。controller9 archive SHA256 为 `4365c090c6e444748e5846705cb5b2d0f7c088dba1e9c1187bb7fbe4853d561a`。

控制器保留 initial → cold → complete-missing-lock 协议，只有前一阶段 PASS 才进入下一阶段；UNKNOWN 停止，不重试。所有旧实例均受保护，最低 37 个，并显式包含 R2—R8 七个失败实例。源码内五份旧计划保持原字节、仅作历史材料；新 SDK、签名树、代码页和运行收据必须来自 R9 本次产物。

本次新实例 `E43BCCCD-E1BC-4A85-A32C-DAD89AA81249`、PID4653/4816/4939，执行总约 35.51 秒。后续最低保护数量提高为 38，R9 成功现场也须保留。Root 在首次外层派发时误留摘要占位符，被默认拒绝且 controllerAttempts=0；补正确摘要后仅实际派发一次，原拒绝留档，不是设备重试。外层原 `runtimeExecuted:false` 是既有固定占位，未修改它；实际运行由原子命令、报告和独立接受回执证明。

完整平台、S4、Main/S3abc/Journal、真机和正式发布签名的验收不由本探针替代。原始失败与 UNKNOWN 继续保留。

[本轮完整源码与运行证据归档](../../artifacts/p1-c05-ios-s2-r9-root-r1-freeze-validation.json)共 1,238 成员，SHA256 `708144760cd140aa32a1bc991cbfb35bbd279f3f185103c84c99d647bd5ce9d4`。独立包源/主机305、新SDK231、实际运行354及控制器准备43项均逐一核验；归档未重跑SDK或设备。归档辅助脚本首次语法检查失败在执行前停止，修正后仅执行一次归档，原失败源留档。
