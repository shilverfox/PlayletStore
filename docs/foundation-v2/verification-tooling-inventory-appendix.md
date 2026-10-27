# 验证工具逐文件附录

对应[收敛方案](verification-tooling-inventory.md)。2026-10-26，基线 608 文件，现存 585 文件；23 项已归档（Git 历史，提交待定），下表保留其删除前行数供审计；默认结果采用 Claude 正常环境逐文件 TSV，不使用沙箱结果。

调度列 yes 表示默认清单；具名 npm/Jenkins 表示已存在专项；no 表示无合格调度。辅助文件 n/a，不能继承测试的 pass。旧 Jenkins 递归发现和文档 CLI 不算明确专项。用途、调用索引与原生依赖保留首次 grep 核对结果；新增去向依据说明实际动作。

## `apps/harmony/tooling`

| 文件 | 行数 | 用途 | 调用方/引用证据 | 本机原生依赖 | 默认回归调度 | 默认环境结果 | 分类 | 去向依据/专项要求 |
| --- | ---: | --- | --- | --- | --- | --- | --- | --- |
| `app-info-lock.test.cjs` | 42 | 验证：actual AppInfo returns the existing installation ID without rewrite or namespace migration | R008:2 导入/读取；tools/delivery/test-patterns.json patterns | 无：Node + ArkTS loader/受控 ports 回归 | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `app-store.test.cjs` | 547 | 验证：actual ArkTS AppStore empty compiled targets is explicitly unsupported | 无静态调用方；tools/delivery/test-patterns.json patterns | 无：Node + ArkTS loader/受控 ports 回归 | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `build-module-assets.cjs` | 27 | 实现 buildModuleAssets 所列入口逻辑 | R011:8 导入/读取；R028:8 调用 | 原生工具/设备路径线索：设备/RN（具体分支由调用方选用） | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `build-modules.sh` | 10 | 发布模板/支持资源，由所列消费边界使用 | R026:7 npm/清单；R031:25 调用；R041:61 调用；R043:600 调用；R201:571 调用；R202:648 调用；R362:80 调用 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `build-release-modules.cjs` | 192 | 实现 validateReleaseBuildLayout, directory, destination, copy 所列入口逻辑 | R028:10 调用；R040:1401 导入/读取；R041:59 引用；R043:598 引用；R362:78 引用 | 原生工具/设备路径线索：设备/RN（具体分支由调用方选用） | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `credential-store.test.cjs` | 105 | 验证：actual CredentialStore existence failure ${code}: write/delete make zero filesystem or key mutations | R009:2 导入/读取；R220:46 引用；tools/delivery/test-patterns.json patterns | 无：Node + ArkTS loader/受控 ports 回归 | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `debug-fixture.test.cjs` | 18 | 发布模板/支持资源，由所列消费边界使用 | 无静态调用方；文档 R093；tools/delivery/test-patterns.json patterns | 无：Node + ArkTS loader/受控 ports 回归 | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `ets-test-loader.cjs` | 55 | Test-only syntax adapter. Platform imports are replaced by each test's explicit | R012:5 导入/读取；R013:5 导入/读取；R033:9 导入/读取；R037:10 导入/读取 | 无直接 SDK 执行；Node/Python 工具 | no（辅助文件；随调用测试） | n/a | `ci-keep` | 随 apps/harmony/tooling/native-boot-library.test.cjs 的已核对导入/读取链保留 |
| `files-lock.test.cjs` | 162 | 验证：actual FoundationFiles contention ${code} reaches zero and positive deadlines, closes its FD and returns E_TIMEOUT | R010:2 导入/读取；tools/delivery/test-patterns.json patterns | 无：Node + ArkTS loader/受控 ports 回归 | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `generate-debug-fixture.cjs` | 66 | Local internal fixture only. No private key is serialized; no native runtime gate is asserted. | 无静态调用方；文档 R093 | 原生工具/设备路径线索：设备/RN（具体分支由调用方选用） | no | n/a | `merge` | 向量生成/维护策略并入共享工具入口；保留数据与再生能力 |
| `host-services.test.cjs` | 4 | 验证：actual ArkTS lifecycle source tracks two abilities, realm identity, event subscription and disposal | 无静态调用方；tools/delivery/test-patterns.json patterns | 无：Node + ArkTS loader/受控 ports 回归 | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `merge-module-assets.cjs` | 119 | Locale-independent, deliberately conservative caseless key (also folds ß/SS, | R011:7 导入/读取；R027:5 导入/读取；R029:5 导入/读取 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `module-resources.jest.cjs` | 3 | 发布模板/支持资源，由所列消费边界使用 | R219:103 检查/清单；R220:44 检查/清单 | 无直接 SDK 执行；Node/Python 工具 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 packages/tooling/foundation-verification-plan.test.mjs 的已核对导入/读取链保留 |
| `module-resources.renderer.cjs` | 41 | 验证：actual RN consumer withholds module-ready until font result and native image onLoad | R032:3 检查/清单 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `merge` | 未纳入192文件实测的 renderer/构建辅助；并入受调度 renderer 专项，须保留场景后退出旧入口 |
| `native-app-info-library.test.cjs` | 57 | 验证：actual getInfo preserves Harmony metadata values, logical screen and on-disk identity across instances | R015 导入/读取；tools/delivery/test-patterns.json patterns | 原生工具/设备路径线索：鸿蒙（具体分支由调用方选用） | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `native-boot-library.test.cjs` | 333 | 验证：actual public Index/old forwarders and package factory share one coordinator and bridge class | R311:87 测试入口 | 无：Node + ArkTS loader/受控 ports 回归 | yes | pass | `ci-keep` | 已调度；默认通过 |
| `native-debug-identity.test.cjs` | 387 | 验证：actual Debug capability and exact fence reject unknown fields/stale ownership without bootstrap | R311:108 测试入口 | 无：Node + ArkTS loader/受控 ports 回归 | yes | pass | `ci-keep` | 已调度；默认通过 |
| `native-diagnostics.jest.cjs` | 3 | 发布模板/支持资源，由所列消费边界使用 | R219:109 引用；R220:49 引用 | 无直接 SDK 执行；Node/Python 工具 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 packages/tooling/foundation-verification-plan.test.mjs 的已核对导入/读取链保留 |
| `native-diagnostics.renderer.cjs` | 191 | 验证：actual diagnostics owns bounded actions and independent selectable persistent result; all 13 actions are reachable in the list | R035:3 引用 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `merge` | 未纳入192文件实测的 renderer/构建辅助；并入受调度 renderer 专项，须保留场景后退出旧入口 |
| `native-files-library.test.cjs` | 88 | 验证：actual trusted Files policy and package snapshots reject production/default debug cleanup | R016 导入/读取；tools/delivery/test-patterns.json patterns | 原生工具/设备路径线索：鸿蒙（具体分支由调用方选用） | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `native-image-identity.test.cjs` | 294 | 验证：actual Image registry binds installation/domain/generation and only permits precommit prepare or authenticated select | R311:107 测试入口 | 无：Node + ArkTS loader/受控 ports 回归 | yes | pass | `ci-keep` | 已调度；默认通过 |
| `native-lifecycle-library.test.cjs` | 105 | 验证：actual module, library public Index and old HostServices forward exactly the same native singleton | R017 导入/读取；tools/delivery/test-patterns.json patterns | 无：Node + ArkTS loader/受控 ports 回归 | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `native-permissions-library.test.cjs` | 763 | 验证：default unavailable resolves status/request but rejects settings before any camera/access/UI or foreground call | R018 导入/读取；文档 R179；tools/delivery/test-patterns.json patterns | 无：Node + ArkTS loader/受控 ports 回归 | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `native-security-library.test.cjs` | 637 | 验证：actual independent default Error class preserves code/message and native host factory preserves old constructor identity | R019 导入/读取；tools/delivery/test-patterns.json patterns | 无：Node + ArkTS loader/受控 ports 回归 | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `native-session-bootstrap.test.mjs` | 274 | 验证：actual five-domain host restores, prepares durable scopes, clears real QueryClient and retires old resources | R311:109 测试入口 | 无：Node + ArkTS loader/受控 ports 回归 | yes | pass | `ci-keep` | 已调度；默认通过 |
| `native-session-library.test.cjs` | 450 | 验证：current native package has four actual factories and no JS authority configuration | R311:106 测试入口 | 无：Node + ArkTS loader/受控 ports 回归 | yes | pass | `ci-keep` | 已调度；默认通过 |
| `permissions-host-services.test.cjs` | 67 | 验证：actual Harmony JS host exposes the public permission provider without requesting UI on start | R311:59 测试入口 | 无：Node + ArkTS loader/受控 ports 回归 | yes | pass | `ci-keep` | 已调度；默认通过 |
| `release-control.test.cjs` | 335 | 验证：native owner admission binds exact context, stage and page; SHOWN alone is not ACTIVE | R020 导入/读取；R040:514 引用；R220:280 引用；tools/delivery/test-patterns.json patterns | 原生工具/设备路径线索：鸿蒙（具体分支由调用方选用） | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `release-execution.test.cjs` | 1530 | 验证：actual ArkTS canonical JSON agrees with shared canonical contract including unicode/null/arrays | R021:2 导入/读取；tools/delivery/test-patterns.json patterns | 无：Node + ArkTS loader/受控 ports 回归 | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `release-native-plan.test.cjs` | 67 | 验证：TU-private actual plan is not exported or registered; both production gates remain false | R022:2 导入/读取；tools/delivery/test-patterns.json patterns | 无：Node + ArkTS loader/受控 ports 回归 | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `release-preparation.test.cjs` | 882 | 验证：disabled first-party policy performs zero IO, has no launch/health methods | R023:2 导入/读取；R040:313 引用；tools/delivery/test-patterns.json patterns | 无：Node + ArkTS loader/受控 ports 回归 | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `release-render-host.cpp` | 358 | 验证：formal actual handler two roots require fresh native precommit before drawn; one-shot commit and all cleanup | R045:16 引用 | 间接：原生 harness/模板编译，平台按调用方 | no | n/a | `merge` | 未纳入192文件实测的 renderer/构建辅助；并入受调度 renderer 专项，须保留场景后退出旧入口 |
| `release-signed-content.test.cjs` | 106 | 验证：B2a actual native verifier validates the exact shared P256 frames and manifest identities | R024:2 导入/读取；R220:295 引用；tools/delivery/test-patterns.json patterns | 无：Node + ArkTS loader/受控 ports 回归 | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `resource-paths.cjs` | 60 | 实现 assetMetadata, literal, walk, actualResolver 所列入口逻辑 | R014:12 检查/清单；R048:9 检查/清单 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `runtime-baseline-fixture.cjs` | 165 | Tiny synthetic files exercise the actual inventory algorithm without an SDK, | R042:241 导入/读取 | 无：Node 静态 fixture，不需 SDK | no（辅助文件；随调用测试） | n/a | `ci-keep` | 随 apps/harmony/tooling/runtime-baseline-inventory.test.cjs 的已核对导入/读取链保留 |
| `runtime-baseline-inventory.test.cjs` | 469 | 验证：legacy baseline refuses Production before reading missing graph or SDK | R103:96 npm/清单；R311:55 测试入口 | 原生工具/设备路径线索：鸿蒙（具体分支由调用方选用） | yes | pass | `ci-keep` | 已调度；默认通过 |
| `runtime-baseline.cjs` | 735 | Build-input evidence only; never a native/device compatibility gate. | R031:4 导入/读取；R041:6 导入/读取；R042:12 导入/读取；R044:11 导入/读取；R047:3 导入/读取；R362:20 引用；文档 R093 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `runtime-baseline.test.cjs` | 184 | Exercise the exact inventory and digest functions used by baseline against | 无静态调用方；tools/delivery/test-patterns.json patterns | 无：Node + ArkTS loader/受控 ports 回归 | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `security-digest.test.cjs` | 179 | 验证：HOST actual Security empty SHA256 skips rejected empty update but always finalizes the fresh digest | R025:2 导入/读取；tools/delivery/test-patterns.json patterns | 无：Node + ArkTS loader/受控 ports 回归 | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `session-baseline-preload.cjs` | 35 | Explicit historical-source comparison only, isolated --require test process. | 无静态调用方 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `archive` | 已归档（Git 历史，提交待定）；逐文件路径/文件名、npm/Jenkins、清单与目录读取已复核，无现存代码消费 |
| `session-test-ports.cjs` | 338 | Actual authored ETS is executed. Node crypto and real host files are explicit | R012:375 导入/读取；R034:10 导入/读取；R036:9 导入/读取；R038:10 导入/读取；R039:5 导入/读取 | 无直接 SDK 执行；Node/Python 工具 | no（辅助文件；随调用测试） | n/a | `ci-keep` | 随 apps/harmony/tooling/native-session-library.test.cjs 的已核对导入/读取链保留 |
| `test-release-render-host.sh` | 26 | 说明：Local C++17 host contract only. Never builds SDK/APK/HAP or operates devices. | 无静态调用方 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `merge` | 未纳入192文件实测的 renderer/构建辅助；并入受调度 renderer 专项，须保留场景后退出旧入口 |
| `test-upload-host.sh` | 17 | 说明：Host-only source regression, not Harmony-device validation. Temporary output is removed. | 无静态调用方 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `merge` | 未纳入192文件实测的 renderer/构建辅助；并入受调度 renderer 专项，须保留场景后退出旧入口 |
| `verify-backup-policy.py` | 55 | 实现 require, backup_extension, verify 所列入口逻辑 | R031:59 调用；R046:10 导入/读取 | 无直接 SDK 执行；Node/Python 工具 | no（辅助文件；随调用测试） | n/a | `ci-keep` | 随 apps/harmony/tooling/verify-backup-policy.test.py 的已核对导入/读取链保留 |
| `verify-backup-policy.test.py` | 77 | 实现 setUp, run_fixture, test_existing_source_manifest_accepts_pretty_and_compact_json, test_exported_source_is_rejected_despite_correct_co 所列入口逻辑 | R063:47 CI；文档 R093 | 无直接 SDK 执行；Node/Python 工具 | ci/Jenkinsfile Harmony release and modules（ACTION=build） | pass | `ci-keep` | 已调度；默认通过 |
| `verify-capability-inputs.py` | 57 | Check frozen input identities and compiled manifest, never device behavior. | 无静态调用方 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `verify-debug-fixture.cjs` | 24 | 实现 verify 所列入口逻辑 | R030:2 导入/读取；文档 R093 | 无直接 SDK 执行；Node/Python 工具 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 apps/harmony/tooling/debug-fixture.test.cjs 的已核对导入/读取链保留 |
| `verify-module-resource-candidate.py` | 63 | Actual candidate HAP/artifact inputs, without claiming device execution. | 无静态调用方 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `verify-modules-hap.py` | 15 | 发布模板/支持资源，由所列消费边界使用 | R031:55 调用；文档 R005 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `verify-modules.cjs` | 38 | 发布模板/支持资源，由所列消费边界使用 | R026:8 npm/清单；R028:9 调用 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `verify-resource-hap.py` | 56 | Inspect actual unsigned HAP resources; never asserts font pixels/device use. | 无静态调用方 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 交付或构建必需，保留公开边界 |

## `apps/mobile/scripts`

| 文件 | 行数 | 用途 | 调用方/引用证据 | 本机原生依赖 | 默认回归调度 | 默认环境结果 | 分类 | 去向依据/专项要求 |
| --- | ---: | --- | --- | --- | --- | --- | --- | --- |
| `debug-capacity-lifecycle.test.mjs` | 509 | 验证：actual production Debug policy plus formal Host orchestration permanently exhausts 256 records after 255 cold anonymous restores without any D | 无静态调用方 | 是：opt-in 原生编译（FOUNDATION_CAPACITY_RESULT,FOUNDATION_KOTLIN_MAVEN_CACHE） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；开关 FOUNDATION_CAPACITY_RESULT,FOUNDATION_KOTLIN_MAVEN_CACHE,FOUNDATION_NATIVE_DEBUG_IDENTITY_TESTS,FOUNDATION_NATIVE_TEST_JAVA,JAVA_HOME；工具链 按原生 harness 配置；见依赖列 |
| `debug-host.renderer.cjs` | 727 | 验证：managed host consumes native handoff once and uses the exact shared runtime, durable hooks and owner | R054:6 引用 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `merge` | 未纳入192文件实测的 renderer/构建辅助；并入受调度 renderer 专项，须保留场景后退出旧入口 |
| `host-acceptance-config.renderer.cjs` | 232 | 验证：actual configuration caller pins custom loopback request/provision to compiled shared scope and build runtime | R055:8 引用；R104:7 引用 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `merge` | 未纳入192文件实测的 renderer/构建辅助；并入受调度 renderer 专项，须保留场景后退出旧入口 |
| `host-acceptance.renderer.cjs` | 446 | 验证：actual BootHost uses same detached compiled acceptance for build runtime and config provider; diagnostic has no business Session | R055:7 引用；R104:7 引用 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `merge` | 未纳入192文件实测的 renderer/构建辅助；并入受调度 renderer 专项，须保留场景后退出旧入口 |
| `host-bootstrap.renderer.cjs` | 447 | 验证：profile derivation never accepts unguarded diagnostics or lets native flags bypass a configured business site | R056:6 引用 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `merge` | 未纳入192文件实测的 renderer/构建辅助；并入受调度 renderer 专项，须保留场景后退出旧入口 |
| `host-module-admission.renderer.cjs` | 403 | 验证：managed admission requires explicit context fields and complete live resources; legacy objects cannot fall through | R057:6 引用 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `merge` | 未纳入192文件实测的 renderer/构建辅助；并入受调度 renderer 专项，须保留场景后退出旧入口 |
| `host-session-debug.test.ts` | 861 | 验证：controller durably registers session before artifact HTTP, stage before mkdir, execution realm before execute | R061:13 引用；R311:39 测试入口 | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 已调度；默认通过 |
| `host-session-network.test.ts` | 347 | 验证：V2 absent or falsely advertising a legacy bridge fails before IO | R061:9 引用；R294:509 引用；R311:37 测试入口 | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 已调度；默认通过 |
| `host-session.test.ts` | 979 | 验证：required provider absent is rejected before native attach, never an ACK | R061:8 引用；R311:38 测试入口；文档 R091 | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 已调度；默认通过 |
| `jest.debug-host.config.cjs` | 18 | 发布模板/支持资源，由所列消费边界使用 | 无静态调用方 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `merge` | 未纳入192文件实测的 renderer/构建辅助；并入受调度 renderer 专项，须保留场景后退出旧入口 |
| `jest.host-acceptance.config.cjs` | 21 | 发布模板/支持资源，由所列消费边界使用 | 无静态调用方 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `merge` | 未纳入192文件实测的 renderer/构建辅助；并入受调度 renderer 专项，须保留场景后退出旧入口 |
| `jest.host-bootstrap.config.cjs` | 18 | 发布模板/支持资源，由所列消费边界使用 | 无静态调用方 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `merge` | 未纳入192文件实测的 renderer/构建辅助；并入受调度 renderer 专项，须保留场景后退出旧入口 |
| `jest.host-module-admission.config.cjs` | 19 | 发布模板/支持资源，由所列消费边界使用 | 无静态调用方 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `merge` | 未纳入192文件实测的 renderer/构建辅助；并入受调度 renderer 专项，须保留场景后退出旧入口 |
| `jest.managed-session-observer.config.cjs` | 18 | 发布模板/支持资源，由所列消费边界使用 | 无静态调用方 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `merge` | 未纳入192文件实测的 renderer/构建辅助；并入受调度 renderer 专项，须保留场景后退出旧入口 |
| `jest.module-routing.config.cjs` | 18 | 发布模板/支持资源，由所列消费边界使用 | 无静态调用方 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `merge` | 未纳入192文件实测的 renderer/构建辅助；并入受调度 renderer 专项，须保留场景后退出旧入口 |
| `jest.production-entry.config.cjs` | 18 | 发布模板/支持资源，由所列消费边界使用 | 无静态调用方 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `merge` | 未纳入192文件实测的 renderer/构建辅助；并入受调度 renderer 专项，须保留场景后退出旧入口 |
| `managed-session-observer.renderer.cjs` | 244 | 验证：managed report reads only public snapshots and never performs Session/Query/Image mutation or exposes private fields | R058:6 引用 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `merge` | 未纳入192文件实测的 renderer/构建辅助；并入受调度 renderer 专项，须保留场景后退出旧入口 |
| `module-routing.renderer.cjs` | 122 | 验证：managed internal-tools mounts module consumers without raw account/storage/image probes | R059:6 引用 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `merge` | 未纳入192文件实测的 renderer/构建辅助；并入受调度 renderer 专项，须保留场景后退出旧入口 |
| `production-entry.renderer.cjs` | 183 | 验证：configured upgrade initialization failure never mounts the production business subtree | R060:6 引用 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `merge` | 未纳入192文件实测的 renderer/构建辅助；并入受调度 renderer 专项，须保留场景后退出旧入口 |
| `release-admission-races.test.ts` | 388 | 验证：late aborted ticket cannot be cancelled before native begin; correct durable native begin→cancel→shared reconcile preserves candidate | R062:3 引用；R311:104 测试入口 | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 已调度；默认通过 |
| `storage-retention-capacity.test.mjs` | 102 | 验证：actual Storage FS transactions exhaust lifetime identity targets after 256 same-account generations | 无静态调用方 | 无直接 SDK 执行；Node/Python 工具 | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；开关 FOUNDATION_NATIVE_DEBUG_IDENTITY_TESTS,FOUNDATION_STORAGE_CAPACITY_RESULT；工具链 按原生 harness 配置；见依赖列 |
| `tsconfig.host-session.json` | 15 | 配置/测试向量，由所列消费者解析；键：extends, compilerOptions, noEmit, types | R062:2 引用 | 无：文本/配置/向量，由消费者决定环境 | no | n/a | `merge` | 未纳入192文件实测的 renderer/构建辅助；并入受调度 renderer 专项，须保留场景后退出旧入口 |
| `tsconfig.release-admission-review.json` | 4 | 配置/测试向量，由所列消费者解析；键：extends, include | 无静态调用方 | 无：文本/配置/向量，由消费者决定环境 | no | n/a | `merge` | 未纳入192文件实测的 renderer/构建辅助；并入受调度 renderer 专项，须保留场景后退出旧入口 |

## `packages/foundation-native-debug`

| 文件 | 行数 | 用途 | 调用方/引用证据 | 本机原生依赖 | 默认回归调度 | 默认环境结果 | 分类 | 去向依据/专项要求 | 迁移后路径 |
| --- | ---: | --- | --- | --- | --- | --- | --- | --- | --- |
| `CHANGELOG.md` | 6 | 说明：Changelog | R145 发布 files | 无：文本/配置/向量，由消费者决定环境 | no | n/a | `product` | 交付或构建必需，保留公开边界 | 未迁移（产品或历史归档） |
| `README.md` | 11 | 说明：@foundation/native-debug | R145 发布 files | 无：文本/配置/向量，由消费者决定环境 | no | n/a | `product` | 交付或构建必需，保留公开边界 | 未迁移（产品或历史归档） |
| `android-candidate-composite-stage.test.mjs` | 495 | 实现 jar, execute, prepare, call 所列入口逻辑 | R219:43 递归测试发现→ci/Jenkinsfile；R334:27 引用 | 是：opt-in 原生编译（FOUNDATION_KOTLIN_MAVEN_CACHE,FOUNDATION_NATIVE_CANDIDATE_STAGE_TESTS） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；复用 tools/with-node24.sh node tests/consumers/native-consumer/run-session-native-regressions.mjs legacy；开关 ANDROID_HOME,FOUNDATION_KOTLIN_MAVEN_CACHE,FOUNDATION_NATIVE_CANDIDATE_STAGE_TESTS,FOUNDATION_NATIVE_TEST_JAVA；工具链 JDK17/Kotlin、Android SDK | `tests/native/mobile-host/android-candidate-composite-stage.test.mjs` |
| `android-candidate-enrollment-builder.test.mjs` | 445 | 实现 exec, jar, prepare, file 所列入口逻辑 | R219:43 递归测试发现→ci/Jenkinsfile；R334:17 引用 | 是：opt-in 原生编译（FOUNDATION_KOTLIN_MAVEN_CACHE,FOUNDATION_NATIVE_CANDIDATE_BUILDER_TESTS） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；复用 tools/with-node24.sh node tests/consumers/native-consumer/run-session-native-regressions.mjs legacy；开关 ANDROID_HOME,FOUNDATION_KOTLIN_MAVEN_CACHE,FOUNDATION_NATIVE_CANDIDATE_BUILDER_TESTS,FOUNDATION_NATIVE_TEST_JDK；工具链 JDK17/Kotlin、Android SDK | `tests/native/mobile-host/android-candidate-enrollment-builder.test.mjs` |
| `android-candidate-enrollment-gate.test.mjs` | 861 | 实现 exec, jar, prepare, file 所列入口逻辑 | R127:15 引用；R181:50 引用；R219:43 递归测试发现→ci/Jenkinsfile；R334:25 引用 | 是：opt-in 原生编译（FOUNDATION_KOTLIN_MAVEN_CACHE,FOUNDATION_NATIVE_CANDIDATE_GATE_TESTS） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；复用 tools/with-node24.sh node tests/consumers/native-consumer/run-session-native-regressions.mjs legacy；开关 ANDROID_HOME,FOUNDATION_KOTLIN_MAVEN_CACHE,FOUNDATION_NATIVE_CANDIDATE_GATE_TESTS,FOUNDATION_NATIVE_SCHEMA3_ATTACH_ONLY,FOUNDATION_NATIVE_TEST_JDK；工具链 JDK17/Kotlin、Android SDK | `tests/native/mobile-host/android-candidate-enrollment-gate.test.mjs` |
| `android-candidate-enrollment-records.test.mjs` | 289 | 验证：actual native P/R exact codec, AES isolation, add-only FS and unknown-result recovery; SDK compiles | R219:43 递归测试发现→ci/Jenkinsfile；R334:11 引用 | 是：opt-in 原生编译（FOUNDATION_ANDROID_ENROLLMENT_RECORD_EVIDENCE_DIR,FOUNDATION_ANDROID_ENROLLMENT_RECORD_TESTS） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；复用 tools/with-node24.sh node tests/consumers/native-consumer/run-session-native-regressions.mjs legacy；开关 ANDROID_HOME,FOUNDATION_ANDROID_ENROLLMENT_RECORD_EVIDENCE_DIR,FOUNDATION_ANDROID_ENROLLMENT_RECORD_TESTS,FOUNDATION_KOTLIN_MAVEN_CACHE,FOUNDATION_NATIVE_TEST_JAVA；工具链 JDK17/Kotlin、Android SDK | `tests/native/mobile-host/android-candidate-enrollment-records.test.mjs` |
| `android-candidate-existing-root.test.mjs` | 188 | 验证：actual existing-root method: Context alias and 12 failclosed metadata cases (host model) | R219:43 递归测试发现→ci/Jenkinsfile；R334:10 引用 | 是：opt-in 原生编译（FOUNDATION_ANDROID_EXISTING_ROOT_TESTS） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；复用 tools/with-node24.sh node tests/consumers/native-consumer/run-session-native-regressions.mjs legacy；开关 FOUNDATION_ANDROID_EXISTING_ROOT_TESTS；工具链 JDK17/Kotlin、Android SDK | `tests/native/mobile-host/android-candidate-existing-root.test.mjs` |
| `android-candidate-gate-build-policy.test.mjs` | 112 | 验证：actual Gradle Groovy enrollment policy block rejects partial/invalid compile inputs | R219:43 递归测试发现→ci/Jenkinsfile | 无直接 SDK 执行；Node/Python 工具 | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；开关 FOUNDATION_NATIVE_CANDIDATE_GATE_TESTS；工具链 JDK17/Kotlin、Android SDK | `tests/native/mobile-host/android-candidate-gate-build-policy.test.mjs` |
| `android-candidate-key-provider.test.mjs` | 378 | 验证：trusted native OS base admits exact 0700 regardless of group | R148:10 引用；R149:6 引用；R150:6 引用；R219:43 递归测试发现→ci/Jenkinsfile；R334:32 引用 | 是：opt-in 原生编译（FOUNDATION_ANDROID_CANDIDATE_KEY_PROVIDER_EVIDENCE_DIR,FOUNDATION_ANDROID_CANDIDATE_KEY_PROVIDER_TESTS） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；复用 tools/with-node24.sh node tests/consumers/native-consumer/run-session-native-regressions.mjs legacy；开关 ANDROID_HOME,FOUNDATION_ANDROID_CANDIDATE_KEY_PROVIDER_EVIDENCE_DIR,FOUNDATION_ANDROID_CANDIDATE_KEY_PROVIDER_TESTS,FOUNDATION_KOTLIN_MAVEN_CACHE,FOUNDATION_NATIVE_TEST_JAVA；工具链 JDK17/Kotlin、Android SDK | `tests/native/mobile-host/android-candidate-key-provider.test.mjs` |
| `android-deep-link-inbox-bootstrap.test.mjs` | 31 | 验证：S2b complete production owner and fixed IO: JCA, real POSIX FS and every effect cut | R219:43 递归测试发现→ci/Jenkinsfile；R334:13 引用 | 是：opt-in 原生编译（FOUNDATION_ANDROID_INBOX_BOOTSTRAP_TESTS,FOUNDATION_KOTLIN_MAVEN_CACHE） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；复用 tools/with-node24.sh node tests/consumers/native-consumer/run-session-native-regressions.mjs legacy；开关 ANDROID_HOME,FOUNDATION_ANDROID_INBOX_BOOTSTRAP_TESTS,FOUNDATION_KOTLIN_MAVEN_CACHE,FOUNDATION_NATIVE_TEST_JAVA；工具链 JDK17/Kotlin、Android SDK | `tests/native/mobile-host/android-deep-link-inbox-bootstrap.test.mjs` |
| `android-deep-link-inbox-crypto.test.mjs` | 190 | 验证：independent Node synthetic reference exact regeneration and all AEAD opens | R219:43 递归测试发现→ci/Jenkinsfile；文档 R091 | 是：opt-in 原生编译（FOUNDATION_ANDROID_INBOX_CRYPTO_TESTS,FOUNDATION_KOTLIN_MAVEN_CACHE） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；开关 ANDROID_HOME,FOUNDATION_ANDROID_INBOX_CRYPTO_TESTS,FOUNDATION_KOTLIN_MAVEN_CACHE,FOUNDATION_NATIVE_TEST_JAVA；工具链 JDK17/Kotlin、Android SDK | `tests/native/mobile-host/android-deep-link-inbox-crypto.test.mjs` |
| `android-deep-link-inbox-files.test.mjs` | 267 | 验证：complete new Files TU actual host FS and explicit Context/Os/fd model contracts | R219:43 递归测试发现→ci/Jenkinsfile；R334:23 引用 | 是：opt-in 原生编译（FOUNDATION_ANDROID_INBOX_FILES_TESTS,FOUNDATION_KOTLIN_MAVEN_CACHE） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；复用 tools/with-node24.sh node tests/consumers/native-consumer/run-session-native-regressions.mjs legacy；开关 ANDROID_HOME,FOUNDATION_ANDROID_INBOX_FILES_TESTS,FOUNDATION_KOTLIN_MAVEN_CACHE,FOUNDATION_NATIVE_TEST_JAVA；工具链 JDK17/Kotlin、Android SDK | `tests/native/mobile-host/android-deep-link-inbox-files.test.mjs` |
| `android-deep-link-inbox-key-provider.test.mjs` | 242 | 验证：independent public synthetic FDII/HMAC/AEAD reference regenerates exactly | R219:43 递归测试发现→ci/Jenkinsfile | 是：opt-in 原生编译（FOUNDATION_ANDROID_INBOX_KEY_TESTS,FOUNDATION_KOTLIN_MAVEN_CACHE） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；开关 ANDROID_HOME,FOUNDATION_ANDROID_INBOX_KEY_TESTS,FOUNDATION_KOTLIN_MAVEN_CACHE,FOUNDATION_NATIVE_TEST_JAVA；工具链 JDK17/Kotlin、Android SDK | `tests/native/mobile-host/android-deep-link-inbox-key-provider.test.mjs` |
| `android-deep-link-inbox-store-codec.test.mjs` | 45 | 验证：independent Store V2 reference agrees with frozen synthetic golden | R219:43 递归测试发现→ci/Jenkinsfile；tools/delivery/test-patterns.json patterns | 是：opt-in 原生编译（FOUNDATION_ANDROID_INBOX_STORE_CODEC_TESTS,FOUNDATION_INBOX_STORE_EVIDENCE） | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 | `tests/native/mobile-host/android-deep-link-inbox-store-codec.test.mjs` |
| `android-deep-link-inbox-store-p1.test.mjs` | 30 | 实现 cmd, checkResult 所列入口逻辑 | R219:43 递归测试发现→ci/Jenkinsfile | 是：opt-in 原生编译（FOUNDATION_S4_P1_DEPS,FOUNDATION_S4_P1_HOST_TESTS） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；开关 FOUNDATION_S4_P1_DEPS,FOUNDATION_S4_P1_HOST_TESTS,FOUNDATION_S4_P1_HOST_WORK；工具链 JDK17/Kotlin、Android SDK | `tests/native/mobile-host/android-deep-link-inbox-store-p1.test.mjs` |
| `android-deep-link-ingress-codec.test.mjs` | 241 | 验证：actual new Kotlin ingress codec and pure reducer contracts (host JSONObject, synthetic evidence) | R219:43 递归测试发现→ci/Jenkinsfile；tools/delivery/test-patterns.json patterns | 是：opt-in 原生编译（FOUNDATION_ANDROID_DEEP_LINK_INGRESS_TESTS,FOUNDATION_KOTLIN_MAVEN_CACHE） | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 | `tests/native/mobile-host/android-deep-link-ingress-codec.test.mjs` |
| `android-enrollment-publication.test.mjs` | 561 | 实现 exec, jar, prepare, file 所列入口逻辑 | R219:43 递归测试发现→ci/Jenkinsfile；R334:18 引用 | 是：opt-in 原生编译（FOUNDATION_KOTLIN_MAVEN_CACHE,FOUNDATION_NATIVE_ENROLLMENT_PUBLICATION_TESTS） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；复用 tools/with-node24.sh node tests/consumers/native-consumer/run-session-native-regressions.mjs legacy；开关 ANDROID_HOME,FOUNDATION_KOTLIN_MAVEN_CACHE,FOUNDATION_NATIVE_ENROLLMENT_PUBLICATION_TESTS,FOUNDATION_NATIVE_TEST_JDK；工具链 JDK17/Kotlin、Android SDK | `tests/native/mobile-host/android-enrollment-publication.test.mjs` |
| `android-file-descriptor-ownership.test.mjs` | 36 | 验证：SDK compiles actual owned file adapters and exact image lock; optional isolated ART proves zero descriptor growth | R219:43 递归测试发现→ci/Jenkinsfile | 无直接 SDK 执行；Node/Python 工具 | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；开关 FOUNDATION_ANDROID_FILE_FD_OUTPUT,FOUNDATION_ANDROID_FILE_FD_SERIAL,FOUNDATION_ANDROID_FILE_FD_TESTS；工具链 JDK17/Kotlin、Android SDK | `tests/native/mobile-host/android-file-descriptor-ownership.test.mjs` |
| `android-identity.test.mjs` | 897 | Active prepare is idempotent and retains committed eligible escrow. | R219:43 递归测试发现→ci/Jenkinsfile；R334:16 引用 | 是：opt-in 原生编译（FOUNDATION_KOTLIN_MAVEN_CACHE,FOUNDATION_NATIVE_DEBUG_IDENTITY_TESTS） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；复用 tools/with-node24.sh node tests/consumers/native-consumer/run-session-native-regressions.mjs legacy；开关 FOUNDATION_KOTLIN_MAVEN_CACHE,FOUNDATION_NATIVE_DEBUG_IDENTITY_TESTS,FOUNDATION_NATIVE_TEST_JAVA,JAVA_HOME；工具链 JDK17/Kotlin、Android SDK | `tests/native/mobile-host/android-identity.test.mjs` |
| `android-lifecycle-v3-policy.test.mjs` | 232 | 验证：actual Kotlin A1 policy consumes shared A/I exact-wire negative and positive cases | R182:17 引用；R219:43 递归测试发现→ci/Jenkinsfile；R334:22 引用 | 是：opt-in 原生编译（FOUNDATION_KOTLIN_MAVEN_CACHE,FOUNDATION_NATIVE_LIFECYCLE_V3_TESTS） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；复用 tools/with-node24.sh node tests/consumers/native-consumer/run-session-native-regressions.mjs legacy；开关 FOUNDATION_KOTLIN_MAVEN_CACHE,FOUNDATION_NATIVE_LIFECYCLE_V3_TESTS,FOUNDATION_NATIVE_TEST_JAVA；工具链 JDK17/Kotlin、Android SDK | `tests/native/mobile-host/android-lifecycle-v3-policy.test.mjs` |
| `android-metadata-adapters.test.mjs` | 432 | Byte-for-byte bodies of the actual production classes; only unused platform imports/other RN classes are excluded. | R219:43 递归测试发现→ci/Jenkinsfile；R334:15 引用 | 是：opt-in 原生编译（FOUNDATION_KOTLIN_MAVEN_CACHE,FOUNDATION_NATIVE_METADATA_COMMIT_TESTS） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；复用 tools/with-node24.sh node tests/consumers/native-consumer/run-session-native-regressions.mjs legacy；开关 FOUNDATION_KOTLIN_MAVEN_CACHE,FOUNDATION_NATIVE_METADATA_COMMIT_TESTS,FOUNDATION_NATIVE_TEST_JDK；工具链 JDK17/Kotlin、Android SDK | `tests/native/mobile-host/android-metadata-adapters.test.mjs` |
| `android-network-legacy-composite.test.mjs` | 819 | 实现 jar, execute, prepare, call 所列入口逻辑 | R219:43 递归测试发现→ci/Jenkinsfile；R334:14 引用 | 是：opt-in 原生编译（FOUNDATION_KOTLIN_MAVEN_CACHE,FOUNDATION_NATIVE_NETWORK_COMPOSITE_TESTS） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；复用 tools/with-node24.sh node tests/consumers/native-consumer/run-session-native-regressions.mjs legacy；开关 FOUNDATION_KOTLIN_MAVEN_CACHE,FOUNDATION_NATIVE_NETWORK_COMPOSITE_TESTS,FOUNDATION_NATIVE_TEST_JAVA；工具链 JDK17/Kotlin、Android SDK | `tests/native/mobile-host/android-network-legacy-composite.test.mjs` |
| `android-prepared-commit.test.mjs` | 383 | Test-native outer authority: real AES-GCM/readback and exact full source / | R219:43 递归测试发现→ci/Jenkinsfile；R334:28 引用 | 是：opt-in 原生编译（FOUNDATION_KOTLIN_MAVEN_CACHE,FOUNDATION_NATIVE_PREPARED_COMMIT_TESTS） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；复用 tools/with-node24.sh node tests/consumers/native-consumer/run-session-native-regressions.mjs legacy；开关 FOUNDATION_KOTLIN_MAVEN_CACHE,FOUNDATION_NATIVE_PREPARED_COMMIT_TESTS,FOUNDATION_NATIVE_TEST_JAVA；工具链 JDK17/Kotlin、Android SDK | `tests/native/mobile-host/android-prepared-commit.test.mjs` |
| `android-recoverable-commit.test.mjs` | 496 | 实现 jar, execute, prepare, inputFile 所列入口逻辑 | R219:43 递归测试发现→ci/Jenkinsfile；R334:12 引用 | 是：opt-in 原生编译（FOUNDATION_KOTLIN_MAVEN_CACHE,FOUNDATION_NATIVE_METADATA_COMMIT_TESTS） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；复用 tools/with-node24.sh node tests/consumers/native-consumer/run-session-native-regressions.mjs legacy；开关 FOUNDATION_KOTLIN_MAVEN_CACHE,FOUNDATION_NATIVE_METADATA_COMMIT_TESTS,FOUNDATION_NATIVE_TEST_JAVA；工具链 JDK17/Kotlin、Android SDK | `tests/native/mobile-host/android-recoverable-commit.test.mjs` |
| `android-retained-commit.test.mjs` | 337 | FINAL-only absent-inner retry must re-sync its authenticated parent. | R219:43 递归测试发现→ci/Jenkinsfile；R334:26 引用 | 是：opt-in 原生编译（FOUNDATION_KOTLIN_MAVEN_CACHE,FOUNDATION_NATIVE_RETAINED_COMMIT_TESTS） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；复用 tools/with-node24.sh node tests/consumers/native-consumer/run-session-native-regressions.mjs legacy；开关 ANDROID_HOME,FOUNDATION_KOTLIN_MAVEN_CACHE,FOUNDATION_NATIVE_RETAINED_COMMIT_TESTS,FOUNDATION_NATIVE_TEST_JAVA；工具链 JDK17/Kotlin、Android SDK | `tests/native/mobile-host/android-retained-commit.test.mjs` |
| `android-retained-composite.test.mjs` | 267 | FINAL retry durably confirms both already absent parent entries. | R219:43 递归测试发现→ci/Jenkinsfile；R334:21 引用 | 是：opt-in 原生编译（FOUNDATION_KOTLIN_MAVEN_CACHE,FOUNDATION_NATIVE_RETAINED_COMPOSITE_TESTS） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；复用 tools/with-node24.sh node tests/consumers/native-consumer/run-session-native-regressions.mjs legacy；开关 FOUNDATION_KOTLIN_MAVEN_CACHE,FOUNDATION_NATIVE_RETAINED_COMPOSITE_TESTS,FOUNDATION_NATIVE_TEST_JAVA；工具链 JDK17/Kotlin、Android SDK | `tests/native/mobile-host/android-retained-composite.test.mjs` |
| `android-schema3-attach.test.mjs` | 343 | 实现 t, enrolled, read, facts 所列入口逻辑 | R219:43 递归测试发现→ci/Jenkinsfile | 无直接 SDK 执行；Node/Python 工具 | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；开关 FOUNDATION_NATIVE_SCHEMA3_ATTACH_ONLY,FOUNDATION_NATIVE_SCHEMA3_ATTACH_TESTS；工具链 JDK17/Kotlin、Android SDK | `tests/native/mobile-host/android-schema3-attach.test.mjs` |
| `android-session-v3-persistence.test.mjs` | 612 | 实现 exec, jar, prepare, file 所列入口逻辑 | R219:43 递归测试发现→ci/Jenkinsfile；R334:24 引用 | 是：opt-in 原生编译（FOUNDATION_KOTLIN_MAVEN_CACHE,FOUNDATION_NATIVE_SESSION_V3_PERSISTENCE_TESTS） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；复用 tools/with-node24.sh node tests/consumers/native-consumer/run-session-native-regressions.mjs legacy；开关 FOUNDATION_KOTLIN_MAVEN_CACHE,FOUNDATION_NATIVE_SESSION_V3_PERSISTENCE_TESTS,FOUNDATION_NATIVE_TEST_JDK；工具链 JDK17/Kotlin、Android SDK | `tests/native/mobile-host/android-session-v3-persistence.test.mjs` |
| `candidate-commitment-native.test.mjs` | 255 | 验证：actual Kotlin canonical/JCE HMAC + fixed32 comparison match all golden/negative cases; Android SDK compiles | R151:9 引用；R182:20 引用；R219:43 递归测试发现→ci/Jenkinsfile；R334:30 引用 | 是：opt-in 原生编译（FOUNDATION_KOTLIN_MAVEN_CACHE,FOUNDATION_NATIVE_CANDIDATE_TESTS） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；复用 tools/with-node24.sh node tests/consumers/native-consumer/run-session-native-regressions.mjs legacy；开关 ANDROID_HOME,FOUNDATION_KOTLIN_MAVEN_CACHE,FOUNDATION_NATIVE_CANDIDATE_TESTS,FOUNDATION_NATIVE_TEST_JAVA；工具链 Node24、JDK17/Kotlin/共享 Gradle compiler、Xcode/SDK/Pods（按文件平台） | `tests/native/mobile-host/candidate-commitment-native.test.mjs` |
| `candidate-commitment-reference.test.mjs` | 226 | 验证：fixture declares the approved version, public synthetic 32B key and full 33882B maximum | R151:15 引用；R152:23 引用；R219:43 递归测试发现→ci/Jenkinsfile；tools/delivery/test-patterns.json patterns | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 | `tests/native/mobile-host/candidate-commitment-reference.test.mjs` |
| `debug.test.ts` | 123 | 验证：noninternal host cannot invoke camera or reload | R219:43 递归测试发现→ci/Jenkinsfile；R311:96 测试入口；R312:45 引用 | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 已调度；默认通过 | 未迁移（产品或历史归档） |
| `deep-link-inbox-store-journal.test.mjs` | 27 | 实现 command 所列入口逻辑 | R219:43 递归测试发现→ci/Jenkinsfile | 是：opt-in 原生编译（FOUNDATION_STORE_JOURNAL_ANDROID_TYPES,FOUNDATION_STORE_JOURNAL_DEPS） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；开关 FOUNDATION_STORE_JOURNAL_ANDROID_TYPES,FOUNDATION_STORE_JOURNAL_DEPS,FOUNDATION_STORE_JOURNAL_HOST_TESTS,FOUNDATION_STORE_JOURNAL_WORK；工具链 按原生 harness 配置；见依赖列 | `tests/native/mobile-host/deep-link-inbox-store-journal.test.mjs` |
| `ios-deep-link-inbox-bootstrap.test.mjs` | 33 | 验证：complete actual classes: bootstrap cold recovery, 168 precise cuts and real owned kernel locks | R219:43 递归测试发现→ci/Jenkinsfile | 是：opt-in 原生编译（FOUNDATION_IOS_INBOX_BOOTSTRAP_EVIDENCE_DIR,FOUNDATION_IOS_INBOX_BOOTSTRAP_TESTS） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；开关 FOUNDATION_IOS_INBOX_BOOTSTRAP_EVIDENCE_DIR,FOUNDATION_IOS_INBOX_BOOTSTRAP_TESTS；工具链 macOS/Xcode/clang | `tests/native/mobile-host/ios-deep-link-inbox-bootstrap.test.mjs` |
| `ios-deep-link-inbox-crypto.test.mjs` | 342 | 验证：frozen cross-platform reference exact regeneration and independent Node AEAD bytes | R219:43 递归测试发现→ci/Jenkinsfile；文档 R091 | 是：opt-in 原生编译（FOUNDATION_IOS_INBOX_CRYPTO_EVIDENCE_DIR,FOUNDATION_IOS_INBOX_CRYPTO_TESTS） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；开关 FOUNDATION_IOS_INBOX_CRYPTO_EVIDENCE_DIR,FOUNDATION_IOS_INBOX_CRYPTO_TESTS；工具链 macOS/Xcode/clang | `tests/native/mobile-host/ios-deep-link-inbox-crypto.test.mjs` |
| `ios-deep-link-inbox-default-acl-writer.test.mjs` | 17 | 验证：explicit public default ACL writer uses actual production TU and injected ports | R219:43 递归测试发现→ci/Jenkinsfile | 是：opt-in 原生编译（FOUNDATION_IOS_INBOX_WRITER_EVIDENCE_DIR,FOUNDATION_IOS_INBOX_WRITER_TESTS） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；开关 FOUNDATION_IOS_INBOX_WRITER_EVIDENCE_DIR,FOUNDATION_IOS_INBOX_WRITER_TESTS；工具链 macOS/Xcode/clang | `tests/native/mobile-host/ios-deep-link-inbox-default-acl-writer.test.mjs` |
| `ios-deep-link-inbox-files.test.mjs` | 55 | 验证：immutable reviewed pure codec support remains exact; no old pure component edited | R219:43 递归测试发现→ci/Jenkinsfile；tools/delivery/test-patterns.json patterns | 是：opt-in 原生编译（FOUNDATION_IOS_INBOX_FILES_TESTS） | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 | `tests/native/mobile-host/ios-deep-link-inbox-files.test.mjs` |
| `ios-deep-link-inbox-head.test.mjs` | 33 | 验证：ordinary head writer and existing-only loader actual native host matrix | R219:43 递归测试发现→ci/Jenkinsfile | 是：opt-in 原生编译（FOUNDATION_IOS_INBOX_HEAD_EVIDENCE_DIR,FOUNDATION_IOS_INBOX_HEAD_TESTS） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；开关 FOUNDATION_IOS_INBOX_HEAD_EVIDENCE_DIR,FOUNDATION_IOS_INBOX_HEAD_TESTS；工具链 macOS/Xcode/clang | `tests/native/mobile-host/ios-deep-link-inbox-head.test.mjs` |
| `ios-deep-link-inbox-journal.test.mjs` | 27 | 验证：Journal actual host commit/recovery and error boundaries | R219:43 递归测试发现→ci/Jenkinsfile；文档 R091 | 是：opt-in 原生编译（FOUNDATION_IOS_INBOX_JOURNAL_EVIDENCE_DIR,FOUNDATION_IOS_INBOX_JOURNAL_TESTS） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；开关 FOUNDATION_IOS_INBOX_JOURNAL_EVIDENCE_DIR,FOUNDATION_IOS_INBOX_JOURNAL_TESTS；工具链 macOS/Xcode/clang | `tests/native/mobile-host/ios-deep-link-inbox-journal.test.mjs` |
| `ios-deep-link-inbox-key-provider.test.mjs` | 35 | 验证：bounded query contracts and real CryptoKit HMAC using injected SecItem port | R219:43 递归测试发现→ci/Jenkinsfile | 是：opt-in 原生编译（FOUNDATION_IOS_INBOX_KEYS_EVIDENCE_DIR,FOUNDATION_IOS_INBOX_KEYS_TESTS） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；开关 FOUNDATION_IOS_INBOX_KEYS_EVIDENCE_DIR,FOUNDATION_IOS_INBOX_KEYS_TESTS；工具链 macOS/Xcode/clang | `tests/native/mobile-host/ios-deep-link-inbox-key-provider.test.mjs` |
| `ios-deep-link-inbox-prepared.test.mjs` | 41 | 验证：independent exact Node golden and real maximum dual-ledger bytes | R219:43 递归测试发现→ci/Jenkinsfile | 是：opt-in 原生编译（FOUNDATION_IOS_INBOX_PREPARED_EVIDENCE_DIR,FOUNDATION_IOS_INBOX_PREPARED_TESTS） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；开关 FOUNDATION_IOS_INBOX_PREPARED_EVIDENCE_DIR,FOUNDATION_IOS_INBOX_PREPARED_TESTS；工具链 macOS/Xcode/clang | `tests/native/mobile-host/ios-deep-link-inbox-prepared.test.mjs` |
| `ios-deep-link-inbox-store-codec.test.mjs` | 21 | 验证：actual complete ObjC++ Store V2 + frozen V1 execute candidate plans on macOS | R219:43 递归测试发现→ci/Jenkinsfile | 是：opt-in 原生编译（FOUNDATION_INBOX_STORE_EVIDENCE,FOUNDATION_INBOX_STORE_FIXTURE） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；开关 FOUNDATION_INBOX_STORE_EVIDENCE,FOUNDATION_INBOX_STORE_FIXTURE,FOUNDATION_IOS_INBOX_STORE_CODEC_TESTS；工具链 macOS/Xcode/clang | `tests/native/mobile-host/ios-deep-link-inbox-store-codec.test.mjs` |
| `ios-deep-link-inbox-store-p1.test.mjs` | 30 | 实现 cmd, checkResult 所列入口逻辑 | R219:43 递归测试发现→ci/Jenkinsfile | 是：opt-in 原生编译（FOUNDATION_S4_P1_HOST_TESTS,FOUNDATION_S4_P1_HOST_WORK） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；开关 FOUNDATION_S4_P1_HOST_TESTS,FOUNDATION_S4_P1_HOST_WORK；工具链 macOS/Xcode/clang | `tests/native/mobile-host/ios-deep-link-inbox-store-p1.test.mjs` |
| `ios-deep-link-ingress-codec.test.mjs` | 41 | 验证：shared fixed golden keeps 14 complete canonical bytes/hashes and explicit platform branches | R219:43 递归测试发现→ci/Jenkinsfile；tools/delivery/test-patterns.json patterns | 是：opt-in 原生编译（FOUNDATION_IOS_DEEP_LINK_INGRESS_TESTS） | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 | `tests/native/mobile-host/ios-deep-link-ingress-codec.test.mjs` |
| `ios-identity.test.mjs` | 1137 | Simulate a crash after one exact delete but before Session receipt save. | R219:43 递归测试发现→ci/Jenkinsfile；R334:31 引用 | 是：opt-in 原生编译（FOUNDATION_NATIVE_DEBUG_IDENTITY_TESTS） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；复用 tools/with-node24.sh node tests/consumers/native-consumer/run-session-native-regressions.mjs legacy；开关 FOUNDATION_NATIVE_DEBUG_IDENTITY_TESTS；工具链 macOS/Xcode/clang | `tests/native/mobile-host/ios-identity.test.mjs` |
| `ios-lifecycle-policy.test.mjs` | 54 | Shared fixtures encode Android's native pending field names. This mechanical | R182:18 引用；R219:43 递归测试发现→ci/Jenkinsfile；R334:33 引用 | 是：opt-in 原生编译（FOUNDATION_NATIVE_LIFECYCLE_TESTS） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；复用 tools/with-node24.sh node tests/consumers/native-consumer/run-session-native-regressions.mjs legacy；开关 FOUNDATION_NATIVE_LIFECYCLE_TESTS；工具链 macOS/Xcode/clang | `tests/native/mobile-host/ios-lifecycle-policy.test.mjs` |
| `key-possession-native.test.mjs` | 291 | 验证：actual possession-v1 Kotlin canonical/JCE HMAC + fixed32 comparison match all golden/negative cases; Android SDK compiles | R153:7 引用；R182:21 引用；R219:43 递归测试发现→ci/Jenkinsfile；R334:19 引用 | 是：opt-in 原生编译（FOUNDATION_KOTLIN_MAVEN_CACHE,FOUNDATION_NATIVE_KEY_POSSESSION_TESTS） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；复用 tools/with-node24.sh node tests/consumers/native-consumer/run-session-native-regressions.mjs legacy；开关 ANDROID_HOME,FOUNDATION_KOTLIN_MAVEN_CACHE,FOUNDATION_NATIVE_KEY_POSSESSION_TESTS,FOUNDATION_NATIVE_TEST_JAVA；工具链 Node24、JDK17/Kotlin/共享 Gradle compiler、Xcode/SDK/Pods（按文件平台） | `tests/native/mobile-host/key-possession-native.test.mjs` |
| `package.json` | 32 | 发布包入口、版本、依赖及 files 白名单 | R098:134 引用 | 无：文本/配置/向量，由消费者决定环境 | no | n/a | `product` | 交付或构建必需，保留公开边界 | 未迁移（产品或历史归档） |
| `session-deep-link-commit-p1.test.mjs` | 35 | 验证：S4 Floor/Commit ${platform} actual native vectors and durable file model | R219:43 递归测试发现→ci/Jenkinsfile；R334:20 引用 | 是：opt-in 原生编译（FOUNDATION_NATIVE_TEST_JDK,FOUNDATION_S4_COMMIT_DEPS） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；复用 tools/with-node24.sh node tests/consumers/native-consumer/run-session-native-regressions.mjs legacy；开关 FOUNDATION_NATIVE_TEST_JDK,FOUNDATION_S4_COMMIT_DEPS,FOUNDATION_S4_COMMIT_HOST_TESTS,FOUNDATION_S4_COMMIT_WORK；工具链 Node24、JDK17/Kotlin/共享 Gradle compiler、Xcode/SDK/Pods（按文件平台） | `tests/native/mobile-host/session-deep-link-commit-p1.test.mjs` |
| `session-payload-native.test.mjs` | 670 | 验证：actual Kotlin full codec + strict decode/shared/negative inputs; Android SDK compiles | R154:7 引用；R182:19 引用；R219:43 递归测试发现→ci/Jenkinsfile；R334:29 引用 | 是：opt-in 原生编译（FOUNDATION_KOTLIN_MAVEN_CACHE,FOUNDATION_NATIVE_PAYLOAD_TESTS） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；复用 tools/with-node24.sh node tests/consumers/native-consumer/run-session-native-regressions.mjs legacy；开关 ANDROID_HOME,FOUNDATION_KOTLIN_MAVEN_CACHE,FOUNDATION_NATIVE_PAYLOAD_TESTS,FOUNDATION_NATIVE_TEST_JAVA；工具链 Node24、JDK17/Kotlin/共享 Gradle compiler、Xcode/SDK/Pods（按文件平台） | `tests/native/mobile-host/session-payload-native.test.mjs` |
| `src/index.ts` | 130 | Do not retain native messages: they may contain a scanned session URL. | R053:188 导入/读取；R099:931 包源码入口与构建清单 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 交付或构建必需，保留公开边界 | 未迁移（产品或历史归档） |
| `test-cases/android-candidate-key-provider-source-r2.json` | 37 | 配置/测试向量，由所列消费者解析；键：formatVersion, status, fixes, sourceFiles | 无静态调用方 | 无：文本/配置/向量，由消费者决定环境 | no | n/a | `archive` | 已归档（Git 历史，提交待定）；逐文件路径/文件名、npm/Jenkins、清单与目录读取已复核，无现存代码消费 | 未迁移（产品或历史归档） |
| `test-cases/android-candidate-key-provider-source-r3.json` | 24 | 配置/测试向量，由所列消费者解析；键：revision, scope, sources, apps/mobile/android/app/src/main/java/com/boilerplate/FoundationSessionCandidateKeyProviderV1.kt | 无静态调用方 | 无：文本/配置/向量，由消费者决定环境 | no | n/a | `archive` | 已归档（Git 历史，提交待定）；逐文件路径/文件名、npm/Jenkins、清单与目录读取已复核，无现存代码消费 | 未迁移（产品或历史归档） |
| `test-cases/android-candidate-key-provider-source.json` | 22 | 配置/测试向量，由所列消费者解析；键：formatVersion, scope, sourceFiles, apps/mobile/android/app/src/main/java/com/boilerplate/FoundationSessionCandidateKeyProvider | 无静态调用方 | 无：文本/配置/向量，由消费者决定环境 | no | n/a | `archive` | 已归档（Git 历史，提交待定）；逐文件路径/文件名、npm/Jenkins、清单与目录读取已复核，无现存代码消费 | 未迁移（产品或历史归档） |
| `test-cases/candidate-commitment-native-source.json` | 45 | 配置/测试向量，由所列消费者解析；键：formatVersion, status, canonicalVersion, maxMessageBytes | 无静态调用方；文档 R068 | 无：文本/配置/向量，由消费者决定环境 | no | n/a | `archive` | 已归档（Git 历史，提交待定）；逐文件路径/文件名、npm/Jenkins、清单与目录读取已复核，无现存代码消费 | 未迁移（产品或历史归档） |
| `test-cases/candidate-commitment-reference-source.json` | 28 | 配置/测试向量，由所列消费者解析；键：formatVersion, task, status, canonicalVersion | 无静态调用方 | 无：文本/配置/向量，由消费者决定环境 | no | n/a | `archive` | 已归档（Git 历史，提交待定）；逐文件路径/文件名、npm/Jenkins、清单与目录读取已复核，无现存代码消费 | 未迁移（产品或历史归档） |
| `test-cases/candidate-commitment-v1.json` | 1063 | 配置/测试向量，由所列消费者解析；键：formatVersion, canonicalVersion, purpose, syntheticKeyHex | R109:33 引用；R129:21 引用；R130:14 引用；R148:20 引用；R149:15 引用；R150:15 引用；R151:16 引用；R152:24 引用；R165:12 引用；R182:156 引用 | 无：文本/配置/向量，由消费者决定环境 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/candidate-commitment-reference.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-cases/candidate-commitment-v1.json` |
| `test-cases/key-possession-native-source.json` | 23 | 配置/测试向量，由所列消费者解析；键：formatVersion, scope, sourceFiles, apps/mobile/android/app/src/main/java/com/boilerplate/FoundationSessionCandidateKeyPossessi | 无静态调用方 | 无：文本/配置/向量，由消费者决定环境 | no | n/a | `archive` | 已归档（Git 历史，提交待定）；逐文件路径/文件名、npm/Jenkins、清单与目录读取已复核，无现存代码消费 | 未迁移（产品或历史归档） |
| `test-cases/key-possession-v1.json` | 2044 | 配置/测试向量，由所列消费者解析；键：formatVersion, purpose, publicSyntheticKeyHex, prefixHex | R108:33 引用；R109:32 引用；R144:23 引用；R148:19 引用；R149:14 引用；R150:14 引用；R153:12 引用；R166:7 引用；R182:157 引用 | 无：文本/配置/向量，由消费者决定环境 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/key-possession-native.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-cases/key-possession-v1.json` |
| `test-cases/session-lifecycle-v3-policy.json` | 16773 | 配置/测试向量，由所列消费者解析；键：formatVersion, cases, name, action | R120:156 引用；R143:46 导入/读取；R151:21 引用；R182:154 引用 | 无：文本/配置/向量，由消费者决定环境 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/ios-lifecycle-policy.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-cases/session-lifecycle-v3-policy.json` |
| `test-cases/session-payload-native-source.json` | 51 | 配置/测试向量，由所列消费者解析；键：formatVersion, status, sourceHashes, apps/mobile/android/app/src/main/java/com/boilerplate/FoundationSessionPayloadCodecV3.kt | 无静态调用方 | 无：文本/配置/向量，由消费者决定环境 | no | n/a | `archive` | 已归档（Git 历史，提交待定）；逐文件路径/文件名、npm/Jenkins、清单与目录读取已复核，无现存代码消费 | 未迁移（产品或历史归档） |
| `test-cases/session-payload-v3.json` | 21494 | 配置/测试向量，由所列消费者解析；键：formatVersion, purpose, appId, installation | R147:21 引用；R154:16 引用；R167:7 引用；R182:155 引用 | 无：文本/配置/向量，由消费者决定环境 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/session-payload-native.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-cases/session-payload-v3.json` |
| `test-tools/CandidateCompositeStageRunner.kt` | 237 | Move original children, retaining SAME file inode/raw. Only parent inode | R105:75 引用 | 间接：原生 harness；间接：原生 harness/模板编译，平台按调用方 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/android-candidate-composite-stage.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-tools/CandidateCompositeStageRunner.kt` |
| `test-tools/DeepLinkInboxBootstrapIOSRunner.mm` | 787 | Hard guard: injected host runners must never reach the real Keychain. | R132:10 引用 | 间接：原生 harness；间接：原生 harness/模板编译，平台按调用方 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/ios-deep-link-inbox-bootstrap.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-tools/DeepLinkInboxBootstrapIOSRunner.mm` |
| `test-tools/DeepLinkInboxBootstrapRunner.kt` | 137 | AndroidKeyStore are NOT run; host FDs are correctly owned/closed by NIO. */ | R110:18 引用；R267:243 导入/读取；R271:9 检查/清单 | 间接：原生 harness；间接：原生 harness/模板编译，平台按调用方 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 packages/tooling/tests/c05-android-inbox-journal-native.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-tools/DeepLinkInboxBootstrapRunner.kt` |
| `test-tools/DeepLinkInboxCryptoIOSRunner.mm` | 380 | 原生测试/模板实现；声明：UnreadableInboxKey | R133:28 引用 | 间接：原生 harness；间接：原生 harness/模板编译，平台按调用方 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/ios-deep-link-inbox-crypto.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-tools/DeepLinkInboxCryptoIOSRunner.mm` |
| `test-tools/DeepLinkInboxCryptoRunner.kt` | 83 | 验证：node-golden-open: | R111:19 引用 | 间接：原生 harness；间接：原生 harness/模板编译，平台按调用方 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/android-deep-link-inbox-crypto.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-tools/DeepLinkInboxCryptoRunner.kt` |
| `test-tools/DeepLinkInboxDefaultACLWriterIOSRunner.mm` | 32 | 原生测试/模板实现；声明：Fixture | R134:10 导入/读取 | 间接：原生 harness；间接：原生 harness/模板编译，平台按调用方 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/ios-deep-link-inbox-default-acl-writer.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-tools/DeepLinkInboxDefaultACLWriterIOSRunner.mm` |
| `test-tools/DeepLinkInboxFilesCrossTU.mm` | 12 | Independent TU: a header-local registry would miss this re-entry. | R135:14 引用 | 间接：原生 harness；间接：原生 harness/模板编译，平台按调用方 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/ios-deep-link-inbox-files.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-tools/DeepLinkInboxFilesCrossTU.mm` |
| `test-tools/DeepLinkInboxFilesIOSRunner.mm` | 1059 | 原生测试/模板实现；声明：Fixture, stat, stat | R135:14 引用 | 间接：原生 harness；间接：原生 harness/模板编译，平台按调用方 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/ios-deep-link-inbox-files.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-tools/DeepLinkInboxFilesIOSRunner.mm` |
| `test-tools/DeepLinkInboxFilesRunner.kt` | 235 | 验证：missing root inspect absent and lease fails without private create | R112:57 引用 | 间接：原生 harness；间接：原生 harness/模板编译，平台按调用方 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/android-deep-link-inbox-files.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-tools/DeepLinkInboxFilesRunner.kt` |
| `test-tools/DeepLinkInboxHeadIOSRunner.mm` | 383 | Hard guard: injected host runners must never reach the real Keychain. | R131:20 引用；R136:10 引用；R137:16 引用；R155:3 引用；R157:3 引用 | 间接：原生 harness；间接：原生 harness/模板编译，平台按调用方 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/ios-deep-link-inbox-journal.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-tools/DeepLinkInboxHeadIOSRunner.mm` |
| `test-tools/DeepLinkInboxJournalIOSRunner.mm` | 178 | Test-only cross-process plist codec. This never represents OS serialization. | R137:15 引用；文档 R091 | 间接：原生 harness；间接：原生 harness/模板编译，平台按调用方 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/ios-deep-link-inbox-journal.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-tools/DeepLinkInboxJournalIOSRunner.mm` |
| `test-tools/DeepLinkInboxKeyProviderIOSRunner.mm` | 494 | 原生测试/模板实现；声明：Model | R138:14 引用 | 间接：原生 harness；间接：原生 harness/模板编译，平台按调用方 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/ios-deep-link-inbox-key-provider.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-tools/DeepLinkInboxKeyProviderIOSRunner.mm` |
| `test-tools/DeepLinkInboxKeyProviderRunner.kt` | 139 | 原生测试/模板实现；声明：checkCase, rejects, bytes | R113:22 引用 | 间接：原生 harness；间接：原生 harness/模板编译，平台按调用方 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/android-deep-link-inbox-key-provider.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-tools/DeepLinkInboxKeyProviderRunner.kt` |
| `test-tools/DeepLinkInboxKeychainPolicyIOSCases.h` | 136 | Fail before any real SecItem or key generation call. These executable | R138:14 引用；R156:140 引用 | 间接：原生 harness；间接：原生 harness/模板编译，平台按调用方 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/ios-deep-link-inbox-key-provider.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-tools/DeepLinkInboxKeychainPolicyIOSCases.h` |
| `test-tools/DeepLinkInboxPreparedIOSRunner.mm` | 343 | 原生测试/模板实现；声明：UnreadablePreparedKey | R139:14 引用 | 间接：原生 harness；间接：原生 harness/模板编译，平台按调用方 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/ios-deep-link-inbox-prepared.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-tools/DeepLinkInboxPreparedIOSRunner.mm` |
| `test-tools/DeepLinkInboxStoreCodecIOSRunner.mm` | 15 | 原生测试/模板实现；声明： | R140:16 引用 | 间接：原生 harness；间接：原生 harness/模板编译，平台按调用方 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/ios-deep-link-inbox-store-codec.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-tools/DeepLinkInboxStoreCodecIOSRunner.mm` |
| `test-tools/DeepLinkInboxStoreCodecRunner.kt` | 22 | 原生测试/模板实现；声明：main | R114:41 调用 | 间接：原生 harness；间接：原生 harness/模板编译，平台按调用方 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/android-deep-link-inbox-store-codec.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-tools/DeepLinkInboxStoreCodecRunner.kt` |
| `test-tools/DeepLinkInboxStoreJournalIOSRunner.mm` | 29 | 原生测试/模板实现；声明： | R131:20 引用 | 间接：原生 harness；间接：原生 harness/模板编译，平台按调用方 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/deep-link-inbox-store-journal.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-tools/DeepLinkInboxStoreJournalIOSRunner.mm` |
| `test-tools/DeepLinkInboxStoreJournalRunner.kt` | 139 | 验证：actual-migration-two-cold-mode0 | R131:24 导入/读取 | 间接：原生 harness；间接：原生 harness/模板编译，平台按调用方 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/deep-link-inbox-store-journal.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-tools/DeepLinkInboxStoreJournalRunner.kt` |
| `test-tools/DeepLinkInboxStoreP1IOSRunner.mm` | 26 | 原生测试/模板实现；声明：PoisonKey | R141:27 导入/读取 | 间接：原生 harness；间接：原生 harness/模板编译，平台按调用方 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/ios-deep-link-inbox-store-p1.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-tools/DeepLinkInboxStoreP1IOSRunner.mm` |
| `test-tools/DeepLinkInboxStoreP1Runner.kt` | 30 | 原生测试/模板实现；声明：b, hex, PoisonKey | R115:27 导入/读取 | 间接：原生 harness；间接：原生 harness/模板编译，平台按调用方 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/android-deep-link-inbox-store-p1.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-tools/DeepLinkInboxStoreP1Runner.kt` |
| `test-tools/DeepLinkIngressIOSRunner.mm` | 759 | 原生测试/模板实现；声明： | R142:13 检查/清单 | 间接：原生 harness；间接：原生 harness/模板编译，平台按调用方 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/ios-deep-link-ingress-codec.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-tools/DeepLinkIngressIOSRunner.mm` |
| `test-tools/DeepLinkIngressRunner.kt` | 234 | 验证：empty ingress ledger valid roundtrip | R116:22 引用 | 间接：原生 harness；间接：原生 harness/模板编译，平台按调用方 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/android-deep-link-ingress-codec.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-tools/DeepLinkIngressRunner.kt` |
| `test-tools/EnrollmentGateModels.kt` | 27 | are compiled unchanged, except the sole native adapter constructor binding. */ | R107:391 引用 | 间接：原生 harness；间接：原生 harness/模板编译，平台按调用方 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/android-candidate-enrollment-gate.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-tools/EnrollmentGateModels.kt` |
| `test-tools/EnrollmentPublicationModels.kt` | 60 | are invoked. This does NOT execute Android Os or AndroidKeyStore. */ | R107:387 引用；R117:280 引用 | 间接：原生 harness；间接：原生 harness/模板编译，平台按调用方 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/android-enrollment-publication.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-tools/EnrollmentPublicationModels.kt` |
| `test-tools/RetainedCommitRunner.kt` | 73 | Test-native outer authority: real AES-GCM/readback and exact full source / | R125:68 引用 | 间接：原生 harness；间接：原生 harness/模板编译，平台按调用方 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/android-retained-commit.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-tools/RetainedCommitRunner.kt` |
| `test-tools/RetainedCompositeRunner.kt` | 126 | 原生测试/模板实现；声明：main, cutting, sync | R126:68 引用 | 间接：原生 harness；间接：原生 harness/模板编译，平台按调用方 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/android-retained-composite.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-tools/RetainedCompositeRunner.kt` |
| `test-tools/SessionAttachModels.kt` | 30 | 原生测试/模板实现；声明：typedAttachModel, guardRoot, read | R107:395 引用 | 间接：原生 harness；间接：原生 harness/模板编译，平台按调用方 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/android-candidate-enrollment-gate.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-tools/SessionAttachModels.kt` |
| `test-tools/SessionDeepLinkCommitP1IOSRunner.mm` | 16 | 原生测试/模板实现；声明：PoisonKey | R146:26 引用 | 间接：原生 harness；间接：原生 harness/模板编译，平台按调用方 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/session-deep-link-commit-p1.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-tools/SessionDeepLinkCommitP1IOSRunner.mm` |
| `test-tools/SessionDeepLinkCommitP1Runner.kt` | 11 | 原生测试/模板实现；声明：Poison, getAlgorithm, getFormat | R146:22 导入/读取 | 间接：原生 harness；间接：原生 harness/模板编译，平台按调用方 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/session-deep-link-commit-p1.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-tools/SessionDeepLinkCommitP1Runner.kt` |
| `test-tools/android-file-fd-probe.py` | 216 | Compile actual Android file adapters and byte-extracted image lock for ART. | R118:14 引用 | 间接：原生 harness；原生工具/设备路径线索：Android（具体分支由调用方选用） | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/android-file-descriptor-ownership.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-tools/android-file-fd-probe.py` |
| `test-tools/c05-inbox-bootstrap-v1.json` | 182 | 配置/测试向量，由所列消费者解析；键：formatVersion, note, aesKeyHex, authKeyHex | R113:26 引用；R162:5 引用 | 间接：原生 harness；无：文本/配置/向量，由消费者决定环境 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/android-deep-link-inbox-key-provider.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-tools/c05-inbox-bootstrap-v1.json` |
| `test-tools/c05-inbox-crypto-v1.json` | 774 | 配置/测试向量，由所列消费者解析；键：formatVersion, scope, keyHex, frame | R111:23 引用；R133:24 引用；R163:5 引用 | 间接：原生 harness；无：文本/配置/向量，由消费者决定环境 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/ios-deep-link-inbox-crypto.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-tools/c05-inbox-crypto-v1.json` |
| `test-tools/c05-inbox-store-v2-reference.mjs` | 514 | No provider, current, grant, bridge, IO, clock, randomness or keyed crypto is created. */ | R114:8 导入/读取 | 间接：原生 harness；无直接 SDK 执行；Node/Python 工具 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/android-deep-link-inbox-store-codec.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-tools/c05-inbox-store-v2-reference.mjs` |
| `test-tools/c05-inbox-store-v2.json` | 263145 | 跨平台 inbox store 编解码/非法输入共享黄金向量（大部分文本量来自此文件） | R114:10 引用；R140:17 导入/读取 | 间接：原生 harness；无：文本/配置/向量，由消费者决定环境 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/ios-deep-link-inbox-store-codec.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-tools/c05-inbox-store-v2.json` |
| `test-tools/c05-ingress-golden-v1-r2.json` | 696 | 配置/测试向量，由所列消费者解析；键：schemaVersion, purpose, syntheticOnly, notAuthority | R116:25 引用；R142:12 引用 | 间接：原生 harness；无：文本/配置/向量，由消费者决定环境 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/ios-deep-link-ingress-codec.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-tools/c05-ingress-golden-v1-r2.json` |
| `test-tools/c05-ios-inbox-bootstrap-v1.json` | 50 | 配置/测试向量，由所列消费者解析；键：formatVersion, note, aesKey, authKey | R138:14 引用 | 间接：原生 harness；无：文本/配置/向量，由消费者决定环境 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/ios-deep-link-inbox-key-provider.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-tools/c05-ios-inbox-bootstrap-v1.json` |
| `test-tools/c05-ios-inbox-head-v1.json` | 7014 | 配置/测试向量，由所列消费者解析；键：formatVersion, note, app, base | R131:22 引用；R136:15 引用；R137:25 导入/读取 | 间接：原生 harness；无：文本/配置/向量，由消费者决定环境 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/ios-deep-link-inbox-journal.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-tools/c05-ios-inbox-head-v1.json` |
| `test-tools/c05-ios-inbox-journal-reference.mjs` | 16 | 实现 classify, matrix 所列入口逻辑 | R137:17 引用 | 间接：原生 harness；无直接 SDK 执行；Node/Python 工具 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/ios-deep-link-inbox-journal.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-tools/c05-ios-inbox-journal-reference.mjs` |
| `test-tools/c05-ios-inbox-journal-v1.json` | 4614 | 配置/测试向量，由所列消费者解析；键：format, semantics, cases, head | R137:17 引用 | 间接：原生 harness；无：文本/配置/向量，由消费者决定环境 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/ios-deep-link-inbox-journal.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-tools/c05-ios-inbox-journal-v1.json` |
| `test-tools/c05-ios-inbox-prepared-reference.mjs` | 111 | runner, or prepared implementation. Fixed nonce exists only in this oracle. */ | R136:15 引用；R139:9 导入/读取；R164:4 导入/读取 | 间接：原生 harness；无直接 SDK 执行；Node/Python 工具 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/ios-deep-link-inbox-prepared.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-tools/c05-ios-inbox-prepared-reference.mjs` |
| `test-tools/c05-ios-inbox-prepared-v1.json` | 679 | 配置/测试向量，由所列消费者解析；键：formatVersion, publicSyntheticKeyOnly, keyHex, protocol | R139:14 引用；R158:107 引用 | 间接：原生 harness；无：文本/配置/向量，由消费者决定环境 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/ios-deep-link-inbox-prepared.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-tools/c05-ios-inbox-prepared-v1.json` |
| `test-tools/c05-s4-p1-commit-reference.mjs` | 41 | Node does not implement native acceptance/recovery semantics. */ | 无静态调用方 | 间接：原生 harness；无直接 SDK 执行；Node/Python 工具 | no | n/a | `archive` | 已归档（Git 历史，提交待定）；逐文件路径/文件名、npm/Jenkins、清单与目录读取已复核，无现存代码消费 | 未迁移（产品或历史归档） |
| `test-tools/c05-s4-p1-commit-vectors.json` | 4322 | 配置/测试向量，由所列消费者解析；键：schema, literalExpectations, nodeIsNativeOracle, cases | R146:12 导入/读取；R159:41 引用；R160:8 导入/读取 | 间接：原生 harness；无：文本/配置/向量，由消费者决定环境 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/session-deep-link-commit-p1.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-tools/c05-s4-p1-commit-vectors.json` |
| `test-tools/c05-s4-p1-files-cut-driver.py` | 46 | Host-only durable FILE MODEL around actual pure native Open/assess. This is | R146:34 导入/读取 | 间接：原生 harness；无直接 SDK 执行；Node/Python 工具 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/session-deep-link-commit-p1.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-tools/c05-s4-p1-files-cut-driver.py` |
| `test-tools/c05-s4-p1-v2-format-vectors.json` | 13390 | 配置/测试向量，由所列消费者解析；键：schema, note, keyHex, cases | R115:13 导入/读取；R141:13 导入/读取；R161:57 引用 | 间接：原生 harness；无：文本/配置/向量，由消费者决定环境 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/ios-deep-link-inbox-store-p1.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-tools/c05-s4-p1-v2-format-vectors.json` |
| `test-tools/c05-s4-p1-v2-reference.mjs` | 58 | semantic acceptance; literal contract expectations are stored in cases. */ | R115:9 导入/读取；R141:9 导入/读取 | 间接：原生 harness；无直接 SDK 执行；Node/Python 工具 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/ios-deep-link-inbox-store-p1.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-tools/c05-s4-p1-v2-reference.mjs` |
| `test-tools/candidate-commitment-reference.mjs` | 153 | key provider, bridge, SDK export, authentication check or production mint. | R130:10 引用；R151:13 引用；R152:21 引用；R165:9 引用 | 间接：原生 harness；无直接 SDK 执行；Node/Python 工具 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/candidate-commitment-reference.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-tools/candidate-commitment-reference.mjs` |
| `test-tools/disabled-candidate-gate.mjs` | 11 | Compile isolation for OLD primitive harnesses only. This is deliberately NOT | R106:7 导入/读取；R117:6 导入/读取；R121:7 导入/读取；R128:7 导入/读取 | 间接：原生 harness；无直接 SDK 执行；Node/Python 工具 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/android-session-v3-persistence.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-tools/disabled-candidate-gate.mjs` |
| `test-tools/generate-c05-inbox-bootstrap-v1.mjs` | 197 | 发布模板/支持资源，由所列消费边界使用 | R113:24 引用 | 间接：原生 harness；无直接 SDK 执行；Node/Python 工具 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/android-deep-link-inbox-key-provider.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-tools/generate-c05-inbox-bootstrap-v1.mjs` |
| `test-tools/generate-c05-inbox-crypto-v1.mjs` | 368 | Same byte contract for the future iOS implementation. Current Android must | R111:21 引用；R133:32 引用 | 间接：原生 harness；无直接 SDK 执行；Node/Python 工具 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/ios-deep-link-inbox-crypto.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-tools/generate-c05-inbox-crypto-v1.mjs` |
| `test-tools/generate-c05-ios-inbox-bootstrap-v1.mjs` | 20 | 发布模板/支持资源，由所列消费边界使用 | R138:14 引用 | 间接：原生 harness；无直接 SDK 执行；Node/Python 工具 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/ios-deep-link-inbox-key-provider.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-tools/generate-c05-ios-inbox-bootstrap-v1.mjs` |
| `test-tools/generate-c05-ios-inbox-head-v1.mjs` | 36 | Additional legal maximum and forbidden adjacency/same-version heads. | R136:15 引用 | 间接：原生 harness；无直接 SDK 执行；Node/Python 工具 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/ios-deep-link-inbox-head.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-tools/generate-c05-ios-inbox-head-v1.mjs` |
| `test-tools/generate-candidate-commitment-fixtures.mjs` | 187 | 实现 positive, negative 所列入口逻辑 | R151:14 引用；R152:22 引用 | 间接：原生 harness；无直接 SDK 执行；Node/Python 工具 | no | n/a | `merge` | 向量生成/维护策略并入共享工具入口；保留数据与再生能力 | `tests/native/mobile-host/test-tools/generate-candidate-commitment-fixtures.mjs` |
| `test-tools/generate-key-possession-v1-fixtures.mjs` | 267 | 实现 u32, text, canonical, positive 所列入口逻辑 | R144:37 引用；R153:13 引用 | 间接：原生 harness；无直接 SDK 执行；Node/Python 工具 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tests/native/mobile-host/key-possession-native.test.mjs 的已核对导入/读取链保留 | `tests/native/mobile-host/test-tools/generate-key-possession-v1-fixtures.mjs` |
| `test-tools/generate-session-payload-v3-fixtures.mjs` | 898 | or runtime inputs. Expected outcomes are reviewed fixtures, not a JS codec. */ | R154:17 引用 | 间接：原生 harness；无直接 SDK 执行；Node/Python 工具 | no | n/a | `merge` | 向量生成/维护策略并入共享工具入口；保留数据与再生能力 | `tests/native/mobile-host/test-tools/generate-session-payload-v3-fixtures.mjs` |

## `packages/foundation-native-metadata`

| 文件 | 行数 | 用途 | 调用方/引用证据 | 本机原生依赖 | 默认回归调度 | 默认环境结果 | 分类 | 去向依据/专项要求 | 迁移后路径 |
| --- | ---: | --- | --- | --- | --- | --- | --- | --- | --- |
| `ios-candidate-bound-publication.test.mjs` | 92 | No macro mapping in this independent actual iOS compile: production provider | R219:43 递归测试发现→ci/Jenkinsfile；R334:37 引用 | 是：opt-in 原生编译（FOUNDATION_IOS_CANDIDATE_PUBLICATION_TESTS） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；复用 tools/with-node24.sh node tests/consumers/native-consumer/run-session-native-regressions.mjs legacy；开关 FOUNDATION_IOS_CANDIDATE_PUBLICATION_TESTS；工具链 macOS/Xcode/clang | `tests/native/mobile-host/metadata/ios-candidate-bound-publication.test.mjs` |
| `ios-candidate-enrollment-formal.test.mjs` | 164 | Host-only SecItem provider model. Session Keychain calls retain the original | R219:43 递归测试发现→ci/Jenkinsfile；R334:42 引用 | 是：opt-in 原生编译（FOUNDATION_IOS_CANDIDATE_FORMAL_TESTS） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；复用 tools/with-node24.sh node tests/consumers/native-consumer/run-session-native-regressions.mjs legacy；开关 FOUNDATION_IOS_CANDIDATE_FORMAL_TESTS；工具链 macOS/Xcode/clang | `tests/native/mobile-host/metadata/ios-candidate-enrollment-formal.test.mjs` |
| `ios-candidate-enrollment-gate-tu.test.mjs` | 22 | 验证：complete production ${name}.mm iOS Simulator SDK ${arch} object compile (real Pods/React headers) | R219:43 递归测试发现→ci/Jenkinsfile；R334:44 引用 | 是：opt-in 原生编译（FOUNDATION_IOS_CANDIDATE_GATE_TU_TESTS） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；复用 tools/with-node24.sh node tests/consumers/native-consumer/run-session-native-regressions.mjs legacy；开关 FOUNDATION_IOS_CANDIDATE_GATE_TU_TESTS；工具链 macOS/Xcode/clang | `tests/native/mobile-host/metadata/ios-candidate-enrollment-gate-tu.test.mjs` |
| `ios-candidate-enrollment-gate.test.mjs` | 170 | Host-only SecItem provider model. Session Keychain calls retain the original | R219:43 递归测试发现→ci/Jenkinsfile；R334:35 引用 | 是：opt-in 原生编译（FOUNDATION_IOS_CANDIDATE_GATE_TESTS） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；复用 tools/with-node24.sh node tests/consumers/native-consumer/run-session-native-regressions.mjs legacy；开关 FOUNDATION_IOS_CANDIDATE_GATE_TESTS；工具链 macOS/Xcode/clang | `tests/native/mobile-host/metadata/ios-candidate-enrollment-gate.test.mjs` |
| `ios-candidate-enrollment-publication.test.mjs` | 144 | Host-only SecItem provider model. Session Keychain calls retain the original | R219:43 递归测试发现→ci/Jenkinsfile；R334:36 引用 | 是：opt-in 原生编译（FOUNDATION_IOS_CANDIDATE_ENROLLMENT_PUBLICATION_TESTS） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；复用 tools/with-node24.sh node tests/consumers/native-consumer/run-session-native-regressions.mjs legacy；开关 FOUNDATION_IOS_CANDIDATE_ENROLLMENT_PUBLICATION_TESTS；工具链 macOS/Xcode/clang | `tests/native/mobile-host/metadata/ios-candidate-enrollment-publication.test.mjs` |
| `ios-candidate-key-enrollment.test.mjs` | 81 | 实现 cmd, prepare, run, ok 所列入口逻辑 | R219:43 递归测试发现→ci/Jenkinsfile；R334:45 引用 | 是：opt-in 原生编译（FOUNDATION_IOS_CANDIDATE_ENROLLMENT_TESTS） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；复用 tools/with-node24.sh node tests/consumers/native-consumer/run-session-native-regressions.mjs legacy；开关 FOUNDATION_IOS_CANDIDATE_ENROLLMENT_TESTS；工具链 macOS/Xcode/clang | `tests/native/mobile-host/metadata/ios-candidate-key-enrollment.test.mjs` |
| `ios-candidate-key-provider.test.mjs` | 115 | No macro mapping in this independent actual iOS compile: production provider | R219:43 递归测试发现→ci/Jenkinsfile；R334:34 引用 | 是：opt-in 原生编译（FOUNDATION_IOS_CANDIDATE_PROVIDER_TESTS） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；复用 tools/with-node24.sh node tests/consumers/native-consumer/run-session-native-regressions.mjs legacy；开关 FOUNDATION_IOS_CANDIDATE_PROVIDER_TESTS；工具链 macOS/Xcode/clang | `tests/native/mobile-host/metadata/ios-candidate-key-provider.test.mjs` |
| `ios-candidate-retained-commit.test.mjs` | 82 | 实现 cmd, prepare, run, ok 所列入口逻辑 | R219:43 递归测试发现→ci/Jenkinsfile；R334:38 引用 | 是：opt-in 原生编译（FOUNDATION_IOS_CANDIDATE_RETAINED_TESTS） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；复用 tools/with-node24.sh node tests/consumers/native-consumer/run-session-native-regressions.mjs legacy；开关 FOUNDATION_IOS_CANDIDATE_RETAINED_TESTS；工具链 macOS/Xcode/clang | `tests/native/mobile-host/metadata/ios-candidate-retained-commit.test.mjs` |
| `ios-commit.test.mjs` | 610 | Test native installation producer for the actual extracted Image metadata functions. | R168:14 导入/读取；R169:14 导入/读取；R170:14 导入/读取；R171:14 导入/读取；R172:14 导入/读取；R173:14 导入/读取；R174:15 导入/读取；R175:14 导入/读取；R176:14 导入/读取；R177:14 导入/读取；R219:43 递归测试发现→ci/Jenkinsfile；R334:47 引用；文档 R084 | 是：opt-in 原生编译（FOUNDATION_IOS_METADATA_TESTS） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；复用 tools/with-node24.sh node tests/consumers/native-consumer/run-session-native-regressions.mjs legacy；开关 FOUNDATION_IOS_METADATA_TESTS；工具链 macOS/Xcode/clang | `tests/native/mobile-host/metadata/ios-commit.test.mjs` |
| `ios-native-recovery-reason.test.mjs` | 30 | 验证：actual production native presentation maps only fixed reasons and cannot leak supplied material or authorize retry | R219:43 递归测试发现→ci/Jenkinsfile | 是：opt-in 原生编译（FOUNDATION_IOS_RECOVERY_REASON_TESTS） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；开关 FOUNDATION_IOS_RECOVERY_REASON_TESTS；工具链 macOS/Xcode/clang | `tests/native/mobile-host/metadata/ios-native-recovery-reason.test.mjs` |
| `ios-network-legacy-composite.test.mjs` | 98 | 实现 command, prepare, run, ok 所列入口逻辑 | R219:43 递归测试发现→ci/Jenkinsfile；R334:46 引用 | 是：opt-in 原生编译（FOUNDATION_IOS_NETWORK_COMPOSITE_TESTS） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；复用 tools/with-node24.sh node tests/consumers/native-consumer/run-session-native-regressions.mjs legacy；开关 FOUNDATION_IOS_NETWORK_COMPOSITE_TESTS；工具链 macOS/Xcode/clang | `tests/native/mobile-host/metadata/ios-network-legacy-composite.test.mjs` |
| `ios-prepared-commit.test.mjs` | 60 | Compile the exact production Session helpers + both headers against the real | R219:43 递归测试发现→ci/Jenkinsfile；R334:40 引用 | 是：opt-in 原生编译（FOUNDATION_IOS_PREPARED_COMMIT_TESTS） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；复用 tools/with-node24.sh node tests/consumers/native-consumer/run-session-native-regressions.mjs legacy；开关 FOUNDATION_IOS_PREPARED_COMMIT_TESTS；工具链 macOS/Xcode/clang | `tests/native/mobile-host/metadata/ios-prepared-commit.test.mjs` |
| `ios-schema3-attach-caller.test.mjs` | 226 | Host-only SecItem provider model. Session Keychain calls retain the original | R219:43 递归测试发现→ci/Jenkinsfile；R334:39 引用 | 是：opt-in 原生编译（FOUNDATION_IOS_SCHEMA3_ATTACH_CALLER_TESTS） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；复用 tools/with-node24.sh node tests/consumers/native-consumer/run-session-native-regressions.mjs legacy；开关 FOUNDATION_IOS_SCHEMA3_ATTACH_CALLER_TESTS；工具链 macOS/Xcode/clang | `tests/native/mobile-host/metadata/ios-schema3-attach-caller.test.mjs` |
| `ios-schema3-attach.test.mjs` | 221 | Host-only SecItem provider model. Session Keychain calls retain the original | R219:43 递归测试发现→ci/Jenkinsfile；R334:43 引用 | 是：opt-in 原生编译（FOUNDATION_IOS_SCHEMA3_ATTACH_TESTS） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；复用 tools/with-node24.sh node tests/consumers/native-consumer/run-session-native-regressions.mjs legacy；开关 FOUNDATION_IOS_SCHEMA3_ATTACH_TESTS；工具链 macOS/Xcode/clang | `tests/native/mobile-host/metadata/ios-schema3-attach.test.mjs` |
| `ios-session-v3-persistence.test.mjs` | 75 | 实现 command, prepare, run, ok 所列入口逻辑 | R168:15 导入/读取；R169:15 导入/读取；R170:15 导入/读取；R171:15 导入/读取；R172:15 导入/读取；R175:15 导入/读取；R176:15 导入/读取；R219:43 递归测试发现→ci/Jenkinsfile；R334:41 引用 | 是：opt-in 原生编译（FOUNDATION_IOS_SESSION_V3_PERSISTENCE_TESTS） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；复用 tools/with-node24.sh node tests/consumers/native-consumer/run-session-native-regressions.mjs legacy；开关 FOUNDATION_IOS_SESSION_V3_PERSISTENCE_TESTS；工具链 macOS/Xcode/clang | `tests/native/mobile-host/metadata/ios-session-v3-persistence.test.mjs` |

## `packages/foundation-protocol-vectors`

| 文件 | 行数 | 用途 | 调用方/引用证据 | 本机原生依赖 | 默认回归调度 | 默认环境结果 | 分类 | 去向依据/专项要求 | 迁移后路径 |
| --- | ---: | --- | --- | --- | --- | --- | --- | --- | --- |
| `README.md` | 34 | 说明：模块协议共享向量 | 无静态调用方 | 无：文本/配置/向量，由消费者决定环境 | no | n/a | `merge` | 向量生成/维护策略并入共享工具入口；保留数据与再生能力 | `tests/contracts/protocol-vectors/README.md` |
| `fixtures/artifacts.json` | 385 | 配置/测试向量，由所列消费者解析；键：schemaVersion, scope, publicKey, artifacts | R184:26 引用；R185:13 导入/读取；R186:15 导入/读取；文档 R183 | 无：文本/配置/向量，由消费者决定环境 | no（辅助文件；随调用测试） | n/a | `ci-keep` | 随 tests/contracts/protocol-vectors/platform-publication.test.mjs 的已核对导入/读取链保留 | `tests/contracts/protocol-vectors/fixtures/artifacts.json` |
| `fixtures/cases.json` | 262 | 配置/测试向量，由所列消费者解析；键：schemaVersion, ranges, id, actual | R178:297 引用；R185:14 导入/读取；文档 R183 | 无：文本/配置/向量，由消费者决定环境 | no（辅助文件；随调用测试） | n/a | `ci-keep` | 随 tests/contracts/protocol-vectors/parity.test.mjs 的已核对导入/读取链保留 | `tests/contracts/protocol-vectors/fixtures/cases.json` |
| `generate.mjs` | 27 | Contract fixtures, not compiled RN artifacts or production trust material. | 无静态调用方；文档 R183 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `merge` | 向量生成/维护策略并入共享工具入口；保留数据与再生能力 | `tests/contracts/protocol-vectors/generate.mjs` |
| `parity.test.mjs` | 125 | 验证：canonical/${name}/${vector.id} | R103:90 测试 glob；R311:15 测试 glob；文档 R082,R183 | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 已调度；默认通过 | `tests/contracts/protocol-vectors/parity.test.mjs` |
| `platform-publication.test.mjs` | 211 | 验证：publication-policy/native-plan-pure-parity/${vector.id} | R103:90 测试 glob；R311:15 测试 glob；文档 R082,R183 | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 已调度；默认通过 | `tests/contracts/protocol-vectors/platform-publication.test.mjs` |

## `packages/tooling`

| 文件 | 行数 | 用途 | 调用方/引用证据 | 本机原生依赖 | 默认回归调度 | 默认环境结果 | 分类 | 去向依据/专项要求 |
| --- | ---: | --- | --- | --- | --- | --- | --- | --- |
| `accept-config-recovery.mjs` | 1035 | Explicit internal-host fault acceptance. ONLY the public pointer may be mutated. | R188:19 引用；R190:20 引用；R194:12 引用；R196:12 引用 | 是：opt-in 原生编译（FOUNDATION_IOS_SIMULATOR） | no | n/a | `merge` | 并入共享 runner/graph/build 实现，保留场景；第六批原型：委托共享 runner 行为等价但不减少代码，未合入（补丁见 artifacts/codex-batch6）。 |
| `accept-config-recovery.test.mjs` | 361 | 验证：valid evidence gates require the full observed transition | R219:43 递归测试发现→ci/Jenkinsfile；tools/delivery/test-patterns.json patterns | 原生工具/设备路径线索：Android（具体分支由调用方选用） | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `accept-config-replay.mjs` | 54 | Reversible internal-host fault: replace only the public sealed config file, | 无静态调用方 | 是：opt-in 原生编译（FOUNDATION_IOS_SIMULATOR） | no | n/a | `merge` | 并入共享 runner/graph/build 实现，保留场景 |
| `accept-host-connectivity.mjs` | 714 | State parser freezes a copy; retain exact original report for device evidence. | R189:9 引用；文档 R074 | 是：opt-in 原生编译（FOUNDATION_ADB,FOUNDATION_ANDROID_SERIAL） | no | n/a | `merge` | 并入共享 runner/graph/build 实现，保留场景；第六批原型：委托共享 runner 行为等价但不减少代码，未合入（补丁见 artifacts/codex-batch6）。 |
| `accept-host-connectivity.test.mjs` | 388 | 验证：default flags are read-only; iOS toggle, unknown/duplicate args and unsafe output reject | R219:43 递归测试发现→ci/Jenkinsfile；tools/delivery/test-patterns.json patterns | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `accept-host-lifecycle.mjs` | 60 | Internal-host evidence: real OS application launches and native events, without UI taps. | 无静态调用方 | 是：opt-in 原生编译（FOUNDATION_IOS_SIMULATOR） | no | n/a | `merge` | 并入共享 runner/graph/build 实现，保留场景 |
| `accept-host-upgrade.mjs` | 858 | 实现 parseArguments, decodeState, validateUpgradeReport, validateBaseline 所列入口逻辑 | R191:14 引用 | 是：opt-in 原生编译（FOUNDATION_ADB,FOUNDATION_ANDROID_SERIAL） | no | n/a | `merge` | 并入共享 runner/graph/build 实现，保留场景；第六批原型：委托共享 runner 行为等价但不减少代码，未合入（补丁见 artifacts/codex-batch6）。 |
| `accept-host-upgrade.test.mjs` | 748 | 验证：requires explicit OS effects, contained output, read-only observe and fresh since | R219:43 递归测试发现→ci/Jenkinsfile；tools/delivery/test-patterns.json patterns | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `accept-image-identity.mjs` | 23 | Offline pair validation only. Root exclusively owns install/launch/kill/export. | 无静态调用方 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `merge` | 并入共享 runner/graph/build 实现，保留场景 |
| `accept-managed-host.mjs` | 971 | Reject late blocked observations, a new boot/realm, and overwrites after capture. | R190:6 导入/读取；R191:2 导入/读取；R192:19 引用 | 是：opt-in 原生编译（FOUNDATION_ADB） | no | n/a | `merge` | 并入共享 runner/graph/build 实现，保留场景；第六批原型：委托共享 runner 行为等价但不减少代码，未合入（补丁见 artifacts/codex-batch6）。 |
| `accept-managed-host.test.mjs` | 605 | 验证：arguments require explicit platform/output, refuse traversal and unsupported options | R219:43 递归测试发现→ci/Jenkinsfile；tools/delivery/test-patterns.json patterns | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `accept-mobile-diagnostics.mjs` | 83 | First-party internal-host CLI: launches a diagnostic and reads its real native results. | R187:709 引用；文档 R068 | 是：opt-in 原生编译（FOUNDATION_IOS_SIMULATOR） | no | n/a | `merge` | 并入共享 runner/graph/build 实现，保留场景 |
| `accept-native-boot.mjs` | 80 | Controlled faults in an explicitly internal test host. Restores the original sealed ledger. | 无静态调用方；文档 R068 | 原生工具/设备路径线索：Android/iOS（具体分支由调用方选用） | no | n/a | `merge` | 并入共享 runner/graph/build 实现，保留场景 |
| `accept-release-cancellation.mjs` | 775 | Recheck the same report/window AFTER evidence writes, before immediate kill. | R190:14 引用；R195:11 引用 | 是：opt-in 原生编译（FOUNDATION_ADB,FOUNDATION_ANDROID_SERIAL） | no | n/a | `merge` | 并入共享 runner/graph/build 实现，保留场景；第六批原型：委托共享 runner 行为等价但不减少代码，未合入（补丁见 artifacts/codex-batch6）。 |
| `accept-release-cancellation.test.mjs` | 439 | 验证：all three real-schema cut validators and recovered exact A+B current state | R219:43 递归测试发现→ci/Jenkinsfile；tools/delivery/test-patterns.json patterns | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `accept-release-health.mjs` | 736 | Recheck the same report/window AFTER evidence writes, before immediate kill. | R197:11 引用 | 是：opt-in 原生编译（FOUNDATION_ADB,FOUNDATION_ANDROID_SERIAL） | no | n/a | `merge` | 并入共享 runner/graph/build 实现，保留场景；第六批原型：委托共享 runner 行为等价但不减少代码，未合入（补丁见 artifacts/codex-batch6）。 |
| `accept-release-health.test.mjs` | 360 | 验证：three cut positions validate genuine-shaped separate health domain and fresh cold ACK | R219:43 递归测试发现→ci/Jenkinsfile；tools/delivery/test-patterns.json patterns | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `build-modules.mjs` | 28 | 实现 buildModules 所列入口逻辑 | R103:72 npm/清单；R201:574 引用；R202:646 引用；R229:17 引用；R230:172 调用 | 原生工具/设备路径线索：设备/RN（具体分支由调用方选用） | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `check-module-manifests.mjs` | 26 | 实现 checkModuleManifests 所列入口逻辑 | R103:77 npm/清单；R229:18 引用 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `check-modules.mjs` | 15 | 发布模板/支持资源，由所列消费边界使用 | R103:74 npm/清单 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `ci-foundation.mjs` | 1167 | These locations are deliberately outside the source contract. Never open | R063:13 CI；R202:18 引用；R206:6 导入/读取；R207:8 导入/读取；R220:13 导入/读取 | 原生工具/设备路径线索：鸿蒙/设备/RN（具体分支由调用方选用） | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `ci-foundation.test.mjs` | 730 | 验证：signed fixture device protocol accepts exact scope and byte evidence | R219:43 递归测试发现→ci/Jenkinsfile；tools/delivery/test-patterns.json patterns | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `ci-ios-artifact-actual.test.mjs` | 242 | 验证：actual signed synthetic IPA checks final bytes, Info policy and MachO despite native.json claims | R219:43 递归测试发现→ci/Jenkinsfile | 是：opt-in 原生编译（FOUNDATION_CI_IOS_SIGNING_TESTS） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；开关 FOUNDATION_CI_IOS_SIGNING_TESTS；工具链 macOS/Xcode/clang |
| `ci-ios-artifact.mjs` | 380 | Deliberately limited IPA subset: classic ZIP, stored/deflate, one Payload/*.app, | R201:14 导入/读取；R202:8 导入/读取；R203:9 导入/读取；R205:11 引用 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `ci-ios-artifact.test.mjs` | 343 | 验证：classic stored/deflated IPA captures exact bytes into a new private root | R219:43 递归测试发现→ci/Jenkinsfile；tools/delivery/test-patterns.json patterns | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `ci-source-fonts.test.mjs` | 75 | 验证：authored rawfile font and license changes invalidate real source identity while generated artifacts do not | R219:43 递归测试发现→ci/Jenkinsfile；tools/delivery/test-patterns.json patterns | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `ci-source-scope.test.mjs` | 315 | 验证：${name}: real add/change/delete each invalidate source identity | R219:43 递归测试发现→ci/Jenkinsfile；tools/delivery/test-patterns.json patterns | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `compile-app-store-targets.mjs` | 244 | 实现 compileTargets, renderTargets, appStoreCatalogSha256, appStoreScope 所列入口逻辑 | R007 引用；R049:3 引用；R050:3 引用；R208:23 引用 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `compile-app-store-targets.test.mjs` | 495 | 验证：generator selects only exact full compiled tuple; cross app/binary/environment/channel refuses instead of silently empty | R219:43 递归测试发现→ci/Jenkinsfile；tools/delivery/test-patterns.json patterns | 是：opt-in 原生编译（FOUNDATION_APP_STORE_NATIVE_TESTS） | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `compile-host-acceptance.mjs` | 40 | 实现 compileHostAcceptance 所列入口逻辑 | R052:3 导入/读取；R208:266 引用；R223:19 导入/读取；R229:15 引用；R230:257 引用；R234:19 导入/读取；R235:21 导入/读取；R259:55 导入/读取；R260:32 引用 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `config-diagnostic-server.mjs` | 472 | ABI updates add immutable targets; a conflicting declaration is never silently replaced. | R210:12 引用 | 无直接 SDK 执行；Node/Python 工具 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 packages/tooling/config-diagnostic-server.test.mjs 的已核对导入/读取链保留 |
| `config-diagnostic-server.test.mjs` | 290 | 验证：actual installation ABI targets publish signed configs verified by real client; reader cannot mutate/audience mismatch rejects | R219:43 递归测试发现→ci/Jenkinsfile；tools/delivery/test-patterns.json patterns | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `create-module.mjs` | 70 | Copy only the reviewed sample; no remote downloads, auth or Host changes. | R103:71 npm/清单；R225:15 导入/读取；R230:9 导入/读取；R231:7 导入/读取；R266:7 导入/读取 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `create-project-pods.mjs` | 54 | 保留的 Pods 安装/兼容补丁流程入口（本批要求保留）；未检出当前自动调用方 | 无静态调用方 | 原生工具/设备路径线索：设备/RN（具体分支由调用方选用） | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `create-project-prepare.mjs` | 38 | Narrow compatibility patch for the exact locked Reanimated 4.2.2 CMake input. | R051:6 npm/清单；文档 R095 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `debug-diagnostic-server.mjs` | 25 | 发布模板/支持资源，由所列消费边界使用 | R103:80 npm/清单 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 现有工程脚本/CI 支撑入口；非测试结果，不冒称回归通过 |
| `diagnostic-server.mjs` | 73 | 发布模板/支持资源，由所列消费边界使用 | R103:78 npm/清单 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 现有工程脚本/CI 支撑入口；非测试结果，不冒称回归通过 |
| `federation-build-inputs.mjs` | 85 | Compatibility inputs for the existing module-acceptance host. This collector | R214:7 导入/读取；R229:6 导入/读取；R259:7 导入/读取；R261:5 导入/读取 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `federation-build-inputs.test.mjs` | 86 | 验证：installed public exports and exact executable closure bind actual bytes without a source fallback | R219:43 递归测试发现→ci/Jenkinsfile；R311:79 测试入口 | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 已调度；默认通过 |
| `federation-shared-compile.mjs` | 280 | Explicit integration tool: requires apps/mobile's installed Re.Pack toolchain. | R063:24 CI；文档 R076 | 原生工具/设备路径线索：设备/RN（具体分支由调用方选用） | no | n/a | `product` | 现有工程脚本/CI 支撑入口；非测试结果，不冒称回归通过 |
| `federation-shared.mjs` | 6 | Legacy workspace adapter; the published package is the single implementation. | R215:10 导入/读取；R216:10 引用；R229:17 引用；R230:111 引用；R259:55 导入/读取；R260:67 引用；R261:52 引用；R387:26 引用；R429:4 导入/读取；文档 R075,R076 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `federation-shared.test.mjs` | 96 | 验证：host provides pinned eager Core; remote consumes without a fallback and React/RN policy stays unchanged | R219:43 递归测试发现→ci/Jenkinsfile；R311:77 测试入口；文档 R076 | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 已调度；默认通过 |
| `fixtures/rn084-prebuilt-cache/LICENSE` | 21 | 所附 RN 修补 fixture 的许可声明 | 无静态调用方 | 无：文本/配置/向量，由消费者决定环境 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `fixtures/rn084-prebuilt-cache/React-Core-prebuilt.podspec.json` | 36 | 配置/测试向量，由所列消费者解析；键：name, version, summary, homepage | 无静态调用方 | 无：文本/配置/向量，由消费者决定环境 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `fixtures/rn084-prebuilt-cache/ReactNativeDependencies.podspec.json` | 29 | 配置/测试向量，由所列消费者解析；键：name, version, summary, description | 无静态调用方 | 无：文本/配置/向量，由消费者决定环境 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `fixtures/rn084-prebuilt-cache/replace-rncore-version.js` | 122 | Copyright (c) Meta Platforms, Inc. and affiliates. | R217:33 调用；R256:7 引用；文档 R095 | 原生工具/设备路径线索：设备/RN（具体分支由调用方选用） | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `fixtures/rn084-prebuilt-cache/replace_dependencies_version.js` | 140 | Copyright (c) Meta Platforms, Inc. and affiliates. | R218:26 调用；R256:146 引用；文档 R095 | 原生工具/设备路径线索：设备/RN（具体分支由调用方选用） | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `fixtures/rn084-swiftui/LICENSE` | 21 | 所附 RN 修补 fixture 的许可声明 | 无静态调用方 | 无：文本/配置/向量，由消费者决定环境 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `fixtures/rn084-swiftui/RCTSwiftUI.podspec` | 39 | 说明：Copyright (c) Meta Platforms, Inc. and affiliates. | R257:6 引用 | 无：文本/配置/向量，由消费者决定环境 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `fixtures/rn084-swiftui/RCTSwiftUIWrapper.podspec` | 38 | 说明：Copyright (c) Meta Platforms, Inc. and affiliates. | R257:16 引用 | 无：文本/配置/向量，由消费者决定环境 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `foundation-verification-plan.mjs` | 213 | 实现 discover, discoverFoundationNodeTests, foundationVerificationPlan, ciValidationPlan 所列入口逻辑 | R201:18 引用；R220:12 引用；R277:6 引用 | 无直接 SDK 执行；Node/Python 工具 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 packages/tooling/foundation-verification-plan.test.mjs 的已核对导入/读取链保留 |
| `foundation-verification-plan.test.mjs` | 301 | 验证：code-owned plan registers Node UI resources and each React/static suite exactly once; CI does not duplicate it | R219:43 递归测试发现→ci/Jenkinsfile；tools/delivery/test-patterns.json patterns | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `generate-installation-fixtures.mjs` | 35 | Diagnostic-only ephemeral signing key. Private key never leaves this process. | R103:85 npm/清单 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 现有工程脚本/CI 支撑入口；非测试结果，不冒称回归通过 |
| `generate-module-manifests.mjs` | 55 | The build lock already checks this parent chain; repeat before publishing. | R103:76 npm/清单；R229:18 引用；R230:239 调用 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `host-acceptance.mjs` | 68 | 实现 acceptanceEntry, selectHostEntry, readHostAcceptanceSnapshot, readHostAcceptance 所列入口逻辑 | R052:2 导入/读取；R208:265 引用；R209 导入/读取；R223:18 引用；R229:15 引用；R230:257 引用；R234:18 导入/读取；R259:4 导入/读取；R260:32 引用 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `host-acceptance.test.mjs` | 383 | 验证：exact disabled config has no acceptance; enabled is detached deeply frozen public policy | R219:43 递归测试发现→ci/Jenkinsfile；tools/delivery/test-patterns.json patterns | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 第二批已接默认；fixture 修复后单文件全部通过，原断言保留 |
| `host-module-declarations.mjs` | 61 | 实现 readHostModuleDeclarations 所列入口逻辑 | R052:8 导入/读取；R208:269 引用；R222:11 导入/读取；R225:14 导入/读取；R229:16 引用；R234:17 导入/读取；R259:5 导入/读取；R260:31 引用 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `host-module-declarations.test.mjs` | 219 | 验证：compiled root declares only A/B; a discovered new descriptor remains unapproved until explicit registration | R219:43 递归测试发现→ci/Jenkinsfile；tools/delivery/test-patterns.json patterns | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `ios-candidate-key-signing-actual.test.mjs` | 288 | 实现 run, plist, fixture 所列入口逻辑 | R219:43 递归测试发现→ci/Jenkinsfile | 是：opt-in 原生编译（FOUNDATION_IOS_CANDIDATE_SIGNING_TESTS） | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；开关 FOUNDATION_IOS_CANDIDATE_SIGNING_TESTS；工具链 macOS/Xcode/clang |
| `ios-candidate-key-signing-gate.mjs` | 440 | CI policy. A policy hash embedded before signing is not an artifact attestation. | R203:10 导入/读取；R204:11 引用；R205:12 导入/读取；R226:20 引用；R227:6 引用；R264:8 导入/读取；R322:566 引用；R336:236 引用；R383:331 引用；R386:104 引用；R390:96 引用；R419:19 导入/读取；R421:16 导入/读取；R422:7 导入/读取；R423:104 引用；R426:13 导入/读取；R427:6 导入/读取；R432:468 引用；R434:650 引用 | 原生工具/设备路径线索：iOS（具体分支由调用方选用） | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `ios-candidate-key-signing-gate.test.mjs` | 250 | 验证：signed simulator policy evidence requires actual signature, platform, explicit compiled policy and exact entitlements | R219:43 递归测试发现→ci/Jenkinsfile；tools/delivery/test-patterns.json patterns | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `jest.ui-host.config.cjs` | 12 | 发布模板/支持资源，由所列消费边界使用 | R219:97 引用；R220:60 引用 | 无直接 SDK 执行；Node/Python 工具 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 packages/tooling/foundation-verification-plan.test.mjs 的已核对导入/读取链保留 |
| `module-build-receipt.mjs` | 134 | Local build evidence, not a signature or a measured native runtime. Never stored in artifact inventory. | R198:5 导入/读取；R199:6 导入/读取；R221:7 导入/读取；R230:10 导入/读取；R234:20 导入/读取；R266:13 引用 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `module-build-receipt.test.mjs` | 305 | 验证：actual build CLI publishes exact input/output receipt outside artifact inventory and manifest derives buildId | R219:43 递归测试发现→ci/Jenkinsfile；文档 R076；tools/delivery/test-patterns.json patterns | 原生工具/设备路径线索：设备/RN（具体分支由调用方选用） | yes | pass | `ci-keep` | 第二批已接默认；fixture 修复后单文件全部通过，原断言保留 |
| `module-definitions.mjs` | 69 | 实现 projectRoot, MODULE_DEFINITION, plainPath, boundedFile 所列入口逻辑 | R052:9 导入/读取；R198:4 导入/读取；R199:5 导入/读取；R200:4 导入/读取；R208:249 引用；R211:6 导入/读取；R221:6 导入/读取；R222:10 导入/读取；R224:13 引用；R225:46 引用；R229:4 导入/读取；R230:103 引用；R231:8 导入/读取；R234:49 引用；R259:56 导入/读取；R260:30 引用 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `module-definitions.test.mjs` | 65 | 验证：actual CLI creates a third module with exact identity, local PNG and production selector inputs | R219:43 递归测试发现→ci/Jenkinsfile；tools/delivery/test-patterns.json patterns | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `module-host-acceptance-cli.mjs` | 106 | 实现 parseAcceptanceArguments, runAcceptanceCli 所列入口逻辑 | R234:45 引用；R235:18 导入/读取 | 无直接 SDK 执行；Node/Python 工具 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 packages/tooling/module-host-acceptance-lifecycle.test.mjs 的已核对导入/读取链保留 |
| `module-host-acceptance-files.mjs` | 223 | 实现 digest, exact, plain, ownedDirectory 所列入口逻辑 | R232:7 导入/读取；R233:11 引用；R234:39 引用；R235:19 导入/读取 | 无直接 SDK 执行；Node/Python 工具 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 packages/tooling/module-host-acceptance-lifecycle.test.mjs 的已核对导入/读取链保留 |
| `module-host-acceptance-files.test.mjs` | 168 | 验证：private canonical bytes reject duplicate/escaped keys/BOM/rounded numeric and weak/hardlinked secret items | R219:43 递归测试发现→ci/Jenkinsfile；tools/delivery/test-patterns.json patterns | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `module-host-acceptance-lifecycle.mjs` | 1210 | Schema validation uses a disposable software public point, never a stored or compiled trust key. | R232:6 引用；R235:15 引用 | 无直接 SDK 执行；Node/Python 工具 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 packages/tooling/module-host-acceptance-lifecycle.test.mjs 的已核对导入/读取链保留 |
| `module-host-acceptance-lifecycle.test.mjs` | 1272 | 验证：actual four listeners stay bound; public keys/ports frozen before build; private material never appears in public config | R219:43 递归测试发现→ci/Jenkinsfile；tools/delivery/test-patterns.json patterns | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 第二批已接默认；fixture 修复后单文件全部通过，原断言保留 |
| `module-host-existing-server.test.mjs` | 91 | 验证：${name}: actual bound unused listener keeps exact original address and service serves HTTP on it | R219:43 递归测试发现→ci/Jenkinsfile；tools/delivery/test-patterns.json patterns | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `module-server.mjs` | 29 | 发布模板/支持资源，由所列消费边界使用 | R103:73 npm/清单 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `native-network-errors.test.ts` | 35 | 验证：native terminal errors are preserved without retrying as connection failures | R219:43 递归测试发现→ci/Jenkinsfile；tools/delivery/test-patterns.json patterns | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `ops-age-archive.py` | 107 | Standard tar transport only. age owns all encryption/authentication. | R236:9 引用；R237:466 引用；R242:106 引用 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `ops-age-backup.mjs` | 556 | 实现 fileDigest, privateDirectory, executable, checkAbort 所列入口逻辑 | R237:105 引用；R239:28 引用；R242:107 引用；R245:5 导入/读取 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `ops-age-backup.test.mjs` | 698 | 验证：doctor actually checks pinned age, Python and no-clobber directory publication on this filesystem | R219:43 递归测试发现→ci/Jenkinsfile；R242:108 引用；R245:114 引用；R246:7 引用 | 无直接 SDK 执行；Node/Python 工具 | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；复用 tools/with-node24.sh node packages/tooling/ops-age-image/ci.mjs（镜像专项）；开关 FOUNDATION_OPS_AGE_TESTS,OPS_AGE_PYTHON_EXECUTABLE,OPS_AGE_TEST_ROOT,TMPDIR；工具链 Docker/Podman、age、Python、预置镜像输入 |
| `ops-age-fixture.mjs` | 492 | 实现 fixture, client, seed 所列入口逻辑 | R237:99 引用；R242:109 引用 | 无直接 SDK 执行；Node/Python 工具 | no（辅助文件；随调用测试） | n/a | `ci-keep` | 随 packages/tooling/ops-age-image/inputs.json 的已核对导入/读取链保留 |
| `ops-age-image/Dockerfile` | 28 | 说明：Install the verified compiled first-party packages normally. install-links | R243:198 检查/清单 | 无：文本/配置/向量，由消费者决定环境 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 packages/tooling/ops-age-image/ci.test.mjs 的已核对导入/读取链保留 |
| `ops-age-image/build-support.mjs` | 245 | 实现 hash, validateRelative, tree, walk 所列入口逻辑 | R239:4 调用；R240:8 导入/读取；R241:14 引用；R242:130 引用；R243:11 引用 | 无直接 SDK 执行；Node/Python 工具 | no（辅助文件；随调用测试） | n/a | `ci-keep` | 随 packages/tooling/ops-age-image/prepare.mjs 的已核对导入/读取链保留 |
| `ops-age-image/ci.mjs` | 722 | Cleanup controls must still collect the complete bounded inspect/kill receipt. | R241:24 引用 | 无直接 SDK 执行；Node/Python 工具 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 packages/tooling/ops-age-image/ci.test.mjs 的已核对导入/读取链保留 |
| `ops-age-image/ci.test.mjs` | 631 | 验证：mere CI invocation without explicit opt-in reaches no Docker, fetch or private output | R219:43 递归测试发现→ci/Jenkinsfile；tools/delivery/test-patterns.json patterns | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `ops-age-image/inputs.json` | 138 | 配置/测试向量，由所列消费者解析；键：schemaVersion, platform, baseImage, baseManifestDigest | R243:198 检查/清单 | 无：文本/配置/向量，由消费者决定环境 | no（辅助文件；随调用测试） | n/a | `ci-keep` | 随 packages/tooling/ops-age-image/prepare.mjs 的已核对导入/读取链保留 |
| `ops-age-image/prepare.mjs` | 251 | 实现 privateDir, selectedSource, stageSources, verifyAsset 所列入口逻辑 | R241:15 导入/读取；R244:8 导入/读取 | 无直接 SDK 执行；Node/Python 工具 | no（辅助文件；随调用测试） | n/a | `ci-keep` | 随 packages/tooling/ops-age-image/public-runtime.test.mjs 的已核对导入/读取链保留 |
| `ops-age-image/public-runtime.test.mjs` | 92 | 验证：ops compiled allowlist supports a physical offline npm install and real public service imports | R219:43 递归测试发现→ci/Jenkinsfile；R311:75 测试入口 | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 已调度；默认通过 |
| `ops-age-image/test-entrypoint.mjs` | 176 | 发布模板/支持资源，由所列消费边界使用 | R240:607 引用；R242:131 引用；R243:198 检查/清单 | 无直接 SDK 执行；Node/Python 工具 | no（辅助文件；随调用测试） | n/a | `ci-keep` | 随 packages/tooling/ops-age-image/inputs.json 的已核对导入/读取链保留 |
| `ops-age-optin.test.mjs` | 128 | 验证：default age suite explicitly skips 21 with every public FS/child initializer guarded | R219:43 递归测试发现→ci/Jenkinsfile；R242:110 引用；R245:115 引用；tools/delivery/test-patterns.json patterns | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `ops-check.mjs` | 102 | 实现 checkContainerPolicy, checkListeners, checkDaemonDeployment 所列入口逻辑 | R001:20 引用；R100:9 调用；R101:15 引用；R248:914 引用 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `ops-deployment.mjs` | 874 | 实现 services, digest, safe, json 所列入口逻辑 | R001:21 引用；R101:16 引用；R236:7 导入/读取；R237:101 引用；R238:13 引用；R242:111 引用；R247:5 导入/读取；R248:14 引用；R250:13 引用；R251:11 引用 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `ops-deployment.test.mjs` | 991 | 验证：five actual HTTP/SQLite services quiesce, coherent snapshot, isolated restore and durable reads | R219:43 递归测试发现→ci/Jenkinsfile；tools/delivery/test-patterns.json patterns | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `ops-health.mjs` | 49 | Validate the whole set before sending any request. Never probe arbitrary hosts. | R001:22 引用；R100:9 调用；R101:17 引用；R102:14 引用；R249:7 导入/读取 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `ops-health.test.mjs` | 59 | 验证：five local HTTP probes work with wildcard listeners and read only public health routes | R219:43 递归测试发现→ci/Jenkinsfile；tools/delivery/test-patterns.json patterns | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `ops-rotation.mjs` | 270 | 实现 evidence, atomic, rotateCandidate 所列入口逻辑 | R001:23 引用；R101:18 引用；R248:728 引用；R251:6 导入/读取 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `ops-supervisor.mjs` | 178 | Lease proves exclusive supervisor ownership before removing a stale socket. | R001:24 引用；R100:9 调用；R101:19 引用；R248:675 引用 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `patch-react-native-prebuilt-cache.mjs` | 55 | Validate BOTH files before changing either; unknown or partial edits fail closed. | R212:9 导入/读取；R213:7 导入/读取；R255:9 导入/读取；文档 R095 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `patch-react-native-swiftui.mjs` | 51 | Validate BOTH files before changing either; unknown or partial edits fail closed. | R212:8 导入/读取；R213:6 导入/读取；R254:7 导入/读取；文档 R095 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `patch-react-native-swiftui.test.mjs` | 63 | 验证：exact locked upstream fixtures apply only two reviewed hunks and repeat without writes | R219:43 递归测试发现→ci/Jenkinsfile；文档 R095；tools/delivery/test-patterns.json patterns | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `prebuilt-cache.test.mjs` | 73 | 验证：exact two locked official scripts patch idempotently and match reviewed output SHA | R219:43 递归测试发现→ci/Jenkinsfile；文档 R095；tools/delivery/test-patterns.json patterns | 原生工具/设备路径线索：设备/RN（具体分支由调用方选用） | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `react-native-084-prebuilt-cache.patch.json` | 385 | 配置/测试向量，由所列消费者解析；键：schemaVersion, reactNativeVersion, scope, patches | R252:8 导入/读取；R283:76 引用；文档 R095 | 无：文本/配置/向量，由消费者决定环境 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `react-native-084-swiftui.patch.json` | 26 | 配置/测试向量，由所列消费者解析；键：schemaVersion, reactNativeVersion, patches, path | R253:8 导入/读取；文档 R095 | 无：文本/配置/向量，由消费者决定环境 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `release-diagnostic-server.mjs` | 593 | Reject symlink ancestors as well: an apparently private final directory must not escape through a link. | R103:82 npm/清单；R258:23 导入/读取 | 无直接 SDK 执行；Node/Python 工具 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 packages/tooling/release-diagnostic-server.test.mjs 的已核对导入/读取链保留 |
| `release-diagnostic-server.test.mjs` | 487 | 验证：real HTTP/SQLite restart preserves key/artifacts/channel and dynamically provisions scoped fresh clients | R219:43 递归测试发现→ci/Jenkinsfile；tools/delivery/test-patterns.json patterns | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `replay-release-health-storage.mjs` | 166 | Deliberate host-fixture MAC: device secrets are never exported, and original raw evidence is untouched. | 无静态调用方 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `archive` | 已归档（Git 历史，提交待定）；逐文件路径/文件名、npm/Jenkins、清单与目录读取已复核，无现存代码消费 |
| `runtime-baseline.mjs` | 109 | Conservative authored source/configuration binding across variants. This is | R208:24 导入/读取；R209:2 导入/读取；R229:5 导入/读取；R230:11 导入/读取；R234:51 引用；R260:8 导入/读取；R261:51 引用 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `runtime-baseline.test.mjs` | 158 | 验证：unverified Harmony runtime cannot get Android baseline | R219:43 递归测试发现→ci/Jenkinsfile；文档 R076；tools/delivery/test-patterns.json patterns | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `runtime-fixture-inputs.mjs` | 85 | Test-only source fixture expansion; no native caches or installed dependencies. | R208 导入/读取；R214:8 导入/读取；R223 导入/读取；R230 导入/读取；R235:10 导入/读取；R260 导入/读取；R262:8 导入/读取；R266:8 导入/读取 | 无直接 SDK 执行；Node/Python 工具 | no（辅助文件；随调用测试） | n/a | `ci-keep` | 随 packages/tooling/runtime-fixture-inputs.test.mjs 的已核对导入/读取链保留 |
| `runtime-fixture-inputs.test.mjs` | 63 | 验证：controlled fixture executes canonical compiled Core identity without authored source | R219:43 递归测试发现→ci/Jenkinsfile；R311:76 测试入口 | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 已调度；默认通过 |
| `session-network-report.mjs` | 151 | 实现 SESSION_NETWORK_CHECKS, validateSessionNetworkReport 所列入口逻辑 | R193:5 导入/读取；R263:6 引用 | 无直接 SDK 执行；Node/Python 工具 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 packages/tooling/session-network-report.test.mjs 的已核对导入/读取链保留 |
| `session-network-report.test.mjs` | 122 | 验证：accepts complete Android anonymous generation zero and iOS revision-one timelines; restart generations are relative | R219:43 递归测试发现→ci/Jenkinsfile；tools/delivery/test-patterns.json patterns | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `session-network.test.ts` | 107 | 验证：real session adapter merges refresh across parallel HTTP requests | R219:43 递归测试发现→ci/Jenkinsfile；tools/delivery/test-patterns.json patterns | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `sign-ios-simulator.mjs` | 148 | Revalidate even for programmatic callers: these are local Simulator builds. | R103:86 npm/清单；R265:6 引用；R389:289 引用；文档 R369 | 原生工具/设备路径线索：iOS（具体分支由调用方选用） | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `sign-ios-simulator.test.mjs` | 66 | 验证：local Simulator plan retains the prior Release identity and pins Production closed | R064:11 CI；R103:94 npm/清单；R219:43 递归测试发现→ci/Jenkinsfile；R311:42 测试入口 | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 已调度；默认通过 |
| `test-tools/module-host-acceptance-fixture.mjs` | 165 | Real generated source bytes, reduced fixture inventory; never a substitute fingerprint in production. | R235:9 导入/读取 | 间接：原生 harness；原生工具/设备路径线索：设备/RN（具体分支由调用方选用） | no（辅助文件；随调用测试） | n/a | `adopt` | 随 packages/tooling/module-host-acceptance-lifecycle.test.mjs 的已核对导入/读取链保留 |
| `tests/android-native-sources.mjs` | 144 | Existing host calls retain the compatibility type name, with no second object. | R105:5 检查/清单；R106:6 检查/清单；R107:5 检查/清单；R110 导入/读取；R112:5 检查/清单；R117:5 检查/清单；R119 导入/读取；R120:5 检查/清单；R121:6 检查/清单；R122:5 检查/清单；R123:5 检查/清单；R124:5 检查/清单；R125:5 检查/清单；R126:5 检查/清单；R128:6 检查/清单；R182:43 检查/清单；R273 导入/读取 | 无直接 SDK 执行；Node/Python 工具 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 packages/tooling/tests/c05-android-inbox-prepared-native-runner.mjs 的已核对导入/读取链保留 |
| `tests/c05-android-inbox-head-native-runner.mjs` | 250 | KeyStore and Android fd metadata are modeled. No ART/OS rollback claim. */ | R268:6 导入/读取；R270:6 导入/读取；R271:9 检查/清单 | 无直接 SDK 执行；Node/Python 工具 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 packages/tooling/tests/c05-android-inbox-journal-native.test.mjs 的已核对导入/读取链保留 |
| `tests/c05-android-inbox-head-native.test.mjs` | 15 | 验证：independent namespace oracle/golden exact regeneration and quota arithmetic | R219:43 递归测试发现→ci/Jenkinsfile | 无直接 SDK 执行；Node/Python 工具 | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；开关 FOUNDATION_ANDROID_INBOX_HEAD_TESTS；工具链 JDK17/Kotlin、Android SDK |
| `tests/c05-android-inbox-head-reference.mjs` | 35 | 实现 classifyMask, buildVectors, fixture 所列入口逻辑 | R268:7 导入/读取 | 无直接 SDK 执行；Node/Python 工具 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 packages/tooling/tests/c05-android-inbox-head-native.test.mjs 的已核对导入/读取链保留 |
| `tests/c05-android-inbox-journal-native-runner.mjs` | 120 | 实现 SOURCES, environment, command, nativeResult 所列入口逻辑 | R271:6 导入/读取 | 无直接 SDK 执行；Node/Python 工具 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 packages/tooling/tests/c05-android-inbox-journal-native.test.mjs 的已核对导入/读取链保留 |
| `tests/c05-android-inbox-journal-native.test.mjs` | 15 | 验证：independent journal state oracle and exact golden regeneration | R219:43 递归测试发现→ci/Jenkinsfile | 无直接 SDK 执行；Node/Python 工具 | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；开关 FOUNDATION_ANDROID_INBOX_JOURNAL_TESTS；工具链 JDK17/Kotlin、Android SDK |
| `tests/c05-android-inbox-journal-reference.mjs` | 18 | 实现 classify, buildVectors, fixture 所列入口逻辑 | R271:7 导入/读取 | 无直接 SDK 执行；Node/Python 工具 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 packages/tooling/tests/c05-android-inbox-journal-native.test.mjs 的已核对导入/读取链保留 |
| `tests/c05-android-inbox-prepared-native-runner.mjs` | 118 | 验证：independent-body-codec-roundtrip: | R267:7 导入/读取；R271:9 检查/清单；R274:6 导入/读取 | 是：opt-in 原生编译（FOUNDATION_ANDROID_INBOX_PREPARED_ARTIFACTS,FOUNDATION_KOTLIN_MAVEN_CACHE） | no（辅助文件；随调用测试） | n/a | `adopt` | 随 packages/tooling/tests/c05-android-inbox-prepared-native.test.mjs 的已核对导入/读取链保留 |
| `tests/c05-android-inbox-prepared-native.test.mjs` | 36 | 验证：independent reference exact regeneration, public synthetic AES opens and real ledger maxima | R219:43 递归测试发现→ci/Jenkinsfile | 无直接 SDK 执行；Node/Python 工具 | no | all-skipped | `adopt` | 新增 npm 专项（拟 verification:native:contracts）；开关 FOUNDATION_ANDROID_INBOX_PREPARED_TESTS；工具链 JDK17/Kotlin、Android SDK |
| `tests/c05-android-inbox-prepared-reference.mjs` | 111 | runner, or prepared implementation. Fixed nonce exists only in this oracle. */ | R274:7 导入/读取 | 无直接 SDK 执行；Node/Python 工具 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 packages/tooling/tests/c05-android-inbox-prepared-native.test.mjs 的已核对导入/读取链保留 |
| `tests/fixtures/c05-inbox-head-v1-vectors.json` | 2112 | 配置/测试向量，由所列消费者解析；键：formatVersion, note, scope, appId | R267:247 引用；R269:30 引用 | 无：文本/配置/向量，由消费者决定环境 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `tests/fixtures/c05-inbox-journal-v1-vectors.json` | 5198 | 配置/测试向量，由所列消费者解析；键：formatVersion, nativeImports, states, head | R270:118 引用；R271:9 检查/清单；R272:17 引用 | 无：文本/配置/向量，由消费者决定环境 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `tests/fixtures/c05-inbox-prepared-v1-vectors.json` | 679 | 配置/测试向量，由所列消费者解析；键：formatVersion, publicSyntheticKeyOnly, keyHex, protocol | R267:250 引用；R270:120 引用；R273:117 引用；R274:9 引用；R275:107 引用 | 无：文本/配置/向量，由消费者决定环境 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `transfer-diagnostic-server.mjs` | 244 | 实现 createTransferDiagnosticServer 所列入口逻辑 | 无静态调用方 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `archive` | 已归档（Git 历史，提交待定）；逐文件路径/文件名、npm/Jenkins、清单与目录读取已复核，无现存代码消费 |
| `ui-host.renderer.cjs` | 173 | 验证：ready internal entry forwards only public Host appInfo through the typed route | R228:7 引用 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `merge` | 未纳入192文件实测的 renderer/构建辅助；并入受调度 renderer 专项，须保留场景后退出旧入口 |
| `upgrade-diagnostic-server.mjs` | 468 | 实现 diagnosticCatalog, privateDirectory, privateRead, secret 所列入口逻辑 | R276:19 引用 | 无直接 SDK 执行；Node/Python 工具 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 packages/tooling/upgrade-diagnostic-server.test.mjs 的已核对导入/读取链保留 |
| `upgrade-diagnostic-server.test.mjs` | 164 | 验证：dedicated upgrade diagnostic preserves trusted key/history across restart, scoped reader only, candidate catalog only | R219:43 递归测试发现→ci/Jenkinsfile；tools/delivery/test-patterns.json patterns | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `url-runtime.test.mjs` | 49 | 验证：actual RN 0.84 baseline cannot parse custom-scheme hostname | R219:43 递归测试发现→ci/Jenkinsfile；tools/delivery/test-patterns.json patterns | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `verify-foundation.mjs` | 28 | 发布模板/支持资源，由所列消费边界使用 | R103:75 npm/清单；R219:144 引用；R220:69 引用 | 无直接 SDK 执行；Node/Python 工具 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 packages/tooling/foundation-verification-plan.test.mjs 的已核对导入/读取链保留 |

## `tools/artifacts-retention`

| 文件 | 行数 | 用途 | 调用方/引用证据 | 本机原生依赖 | 默认回归调度 | 默认环境结果 | 分类 | 去向依据/专项要求 |
| --- | ---: | --- | --- | --- | --- | --- | --- | --- |
| `policy.json` | 123 | 配置/测试向量，由所列消费者解析；键：schemaVersion, root, suffixes, protectedPrefixes | R280:19 引用；文档 R002 | 无：文本/配置/向量，由消费者决定环境 | no（辅助文件；随调用测试） | n/a | `ci-keep` | 随 tools/artifacts-retention/retain.py 的已核对导入/读取链保留 |
| `retain.py` | 477 | Reviewed content deduplication, confined to delivery archives in one root. | R063:19 CI；R066:14 CI；R281:10 引用；文档 R002 | 无直接 SDK 执行；Node/Python 工具 | no（辅助文件；随调用测试） | n/a | `ci-keep` | 随 tools/artifacts-retention/test_retain.py 的已核对导入/读取链保留 |
| `test_retain.py` | 181 | 实现 setUp, file, test_preserves_every_path_and_byte_and_deduplicates_real_inodes, test_stale_plan_fails_before_any_target_is_replaced 所列入口逻辑 | package.json scripts.delivery:retention:test（unittest discover） | 无直接 SDK 执行；Node/Python 工具 | npm run delivery:retention:test | pass | `ci-keep` | 已调度；默认通过 |

## `tools/delivery`

| 文件 | 行数 | 用途 | 调用方/引用证据 | 本机原生依赖 | 默认回归调度 | 默认环境结果 | 分类 | 去向依据/专项要求 |
| --- | ---: | --- | --- | --- | --- | --- | --- | --- |
| `archive-immutability.test.mjs` | 53 | 验证：publishing an identical archive preserves the existing inode and shared evidence | R311:4 测试 glob | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 已调度；默认通过 |
| `audit-foundation.mjs` | 145 | 实现 files, auditFoundation 所列入口逻辑 | R103:62 npm/清单 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `bom.mjs` | 484 | commas are allowed; expressions, calls, spreads and duplicate keys are not. | R098:3 调用；R103:103 npm/清单；R285:11 引用；R291:4 导入/读取；文档 R003,R069 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `bom.test.mjs` | 244 | 验证：BOM regenerates deterministically from all41 actual manifests without altering products | R311:4 测试 glob；文档 R069 | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 已调度；默认通过 |
| `boot-fixtures.mjs` | 160 | 验证：installed Boot resolves one physical release-contracts and error identity | R287:13 引用；R294:19 引用 | 无直接 SDK 执行；Node/Python 工具 | no（辅助文件；随调用测试） | n/a | `ci-keep` | 随 tools/delivery/consumer-smoke.mjs 的已核对导入/读取链保留 |
| `boot-fixtures.test.mjs` | 133 | 验证：Boot activates only with both new packages and preserves old graph support | R311:4 测试 glob | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 已调度；默认通过 |
| `build-packages.mjs` | 326 | Only explicitly catalogued sibling imports may become package dependencies. | R103:63 npm/清单；R286:5 导入/读取；R289:4 导入/读取；R291:5 导入/读取；R292:12 导入/读取；R294:7 导入/读取；R298:8 导入/读取；R299:6 导入/读取；R300:8 导入/读取；R302:11 引用；R305:7 导入/读取；R307:5 导入/读取；R350:10 导入/读取 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `build-tool-boundary.mjs` | 160 | Contextual peer loading is additionally checked by the installed-tool tests. | R290:6 导入/读取；R291:9 导入/读取 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `build-tool-boundary.test.mjs` | 126 | 验证：build tools baseline complete explicit declarations including CommonJS plugin types | R311:4 测试 glob | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 已调度；默认通过 |
| `catalog.mjs` | 89 | Imports from node --input-type=module - have argv[1] === "-". | R283:3 导入/读取；R284:5 导入/读取；R285:12 导入/读取；R286:4 导入/读取；R288:5 导入/读取；R291:6 导入/读取；R293:5 导入/读取；R294:6 导入/读取；R296:4 导入/读取；R298:7 导入/读取；R300:7 导入/读取；R301:6 导入/读取；R303:4 导入/读取；R304:5 导入/读取；R305:5 导入/读取；R306:4 导入/读取；R307:4 导入/读取；R309:4 导入/读取；R313:6 导入/读取；R350:8 导入/读取；R360:14 导入/读取；文档 R080 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `check-packages.mjs` | 198 | Index export line. Native implementation files remain separately registered. */ | R103:64 npm/清单；R298:9 导入/读取；R304:6 导入/读取；R305:6 导入/读取；文档 R089 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `consumer-config-upgrade.test.mjs` | 163 | 验证：Config rewrite changes module addresses, preserving assertions and nonimport literals | R311:4 测试 glob | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 已调度；默认通过 |
| `consumer-native-check.mjs` | 24 | 实现 checkNativeConsumerProfile 所列入口逻辑 | R103:87 npm/清单 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 现有工程脚本/CI 支撑入口；非测试结果，不冒称回归通过 |
| `consumer-smoke.mjs` | 827 | 验证：installed Session entries retain public Core and error identities | R103:66 npm/清单；R292:11 引用；R295:11 引用；R313:10 引用；R345:7 导入/读取；R346:8 导入/读取；R348:8 导入/读取；文档 R090,R096 | 无直接 SDK 执行；Node/Python 工具 | no（辅助文件；随调用测试） | n/a | `ci-keep` | 随 tests/consumers/native-consumer/verify-federation.mjs 的已核对导入/读取链保留 |
| `consumer-supplied.test.mjs` | 163 | 验证：supplied receipts validate frozen identity and never invoke pack/rebuild | R311:4 测试 glob | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 已调度；默认通过 |
| `core-public-boundary.mjs` | 147 | Repository regression guard for trusted authored consumers. This checks | R291:8 导入/读取；R297:9 引用 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `core-public-boundary.test.mjs` | 122 | 验证：Core public boundary rejects literal private source/dist references across module syntaxes | R311:4 测试 glob | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 已调度；默认通过 |
| `delivery.test.mjs` | 339 | 验证：public native re-exports cannot bypass API baselines through an Index file | R311:4 测试 glob | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 已调度；默认通过 |
| `dependency-subpaths.test.mjs` | 114 | 验证：dependency aliases expose explicit public declarations, without wildcard source access | R311:4 测试 glob | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 已调度；默认通过 |
| `external-dependencies.test.mjs` | 111 | 验证：pinned third-party dependency builds against its real declaration and remains external at runtime | R311:4 测试 glob | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 已调度；默认通过 |
| `image-consumer-check.mjs` | 245 | 验证：installed native bindings fail closed when module or identity capability is absent | R103:93 npm/清单 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 现有工程脚本/CI 支撑入口；非测试结果，不冒称回归通过 |
| `multi-source.test.mjs` | 145 | 验证：closed multi-file package compiles, removes stale outputs and executes without source imports | R311:4 测试 glob | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 已调度；默认通过 |
| `native-bridge-contract.mjs` | 395 | This is an intentionally narrow source-declaration parser, not an ObjC compiler. | R291:15 引用；R304:12 引用；文档 R083 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `native-bridge-contract.test.mjs` | 354 | 验证：main package check rejects an actual Files remap change missing from the old header baseline | R311:4 测试 glob；文档 R083 | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 已调度；默认通过 |
| `pack-packages.mjs` | 228 | that may be hard-linked to another retained verification artifact. */ | R063:37 CI；R066:15 CI；R103:69 npm/清单；R282:6 导入/读取；R293:3 导入/读取；R294:5 导入/读取；R298:10 导入/读取；R301:5 导入/读取；R314:10 引用；R350:9 导入/读取；文档 R316 | 原生工具/设备路径线索：鸿蒙/设备/RN（具体分支由调用方选用） | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `run-tests.mjs` | 158 | silently dropping a moved suite; overlapping patterns run each file once. */ | R103:65 npm/清单；R312:6 导入/读取；文档 R096 | 无直接 SDK 执行；Node/Python 工具 | no（辅助文件；随调用测试） | n/a | `ci-keep` | 随 tools/delivery/test-runner.test.mjs 的已核对导入/读取链保留 |
| `session-fixtures.mjs` | 88 | NativeSession/credential stores in these tests are explicit JS test ports. | R294:11 引用；R308:6 引用 | 无直接 SDK 执行；Node/Python 工具 | no（辅助文件；随调用测试） | n/a | `ci-keep` | 随 tools/delivery/consumer-smoke.mjs 的已核对导入/读取链保留 |
| `session-fixtures.test.mjs` | 46 | 验证：Session regression transformation changes imports, preserving test ports and bodies | R311:4 测试 glob | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 已调度；默认通过 |
| `session-public-boundary.mjs` | 184 | Boot and platform entry files are runtime roots outside src/. Only inspect | R291:10 导入/读取；R310:9 引用 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `session-public-boundary.test.mjs` | 141 | 验证：Session public entries accept their reviewed subpaths and reject private exports | R311:4 测试 glob | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 已调度；默认通过 |
| `test-patterns.json` | 177 | 配置/测试向量，由所列消费者解析；键：schemaVersion, patterns | R306:11 引用；文档 R096 | 无：文本/配置/向量，由消费者决定环境 | no（辅助文件；随调用测试） | n/a | `ci-keep` | 随 tools/delivery/run-tests.mjs 的已核对导入/读取链保留 |
| `test-runner.test.mjs` | 177 | 验证：regression registry rejects disappeared suites and escaped inputs, and deduplicates overlapping globs | R311:4 测试 glob | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 已调度；默认通过 |
| `upgrade-consumer-check.mjs` | 368 | Never compiles product sources, packs candidates, invokes native builds or devices. | R103:98 npm/清单；文档 R096 | 原生工具/设备路径线索：设备/RN（具体分支由调用方选用） | no | n/a | `product` | 现有工程脚本/CI 支撑入口；非测试结果，不冒称回归通过 |
| `vendor-publication.test.mjs` | 150 | 验证：source-vendor publication verifies actual pinned bytes and fails changed content | R311:4 测试 glob | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 已调度；默认通过 |
| `versioned-documents.mjs` | 156 | Validate only explicitly registered, shipped current-install/identity sections. | R291:7 导入/读取；R315:10 引用 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `versioned-documents.test.mjs` | 286 | 验证：five current delivery sections follow individual manifest versions and exact peers | R311:4 测试 glob | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 已调度；默认通过 |

## `tools/native-consumer`

| 文件 | 行数 | 用途 | 调用方/引用证据 | 本机原生依赖 | 默认回归调度 | 默认环境结果 | 分类 | 去向依据/专项要求 | 迁移后路径 |
| --- | ---: | --- | --- | --- | --- | --- | --- | --- | --- |
| `ACCEPTANCE.md` | 56 | 说明：Federation consumer acceptance tooling | 无静态调用方 | 无：文本/配置/向量，由消费者决定环境 | no | n/a | `merge` | 消费者验收/支持材料并入统一消费者专项；当前不满足 ci-keep 调度门槛 | `tests/consumers/native-consumer/ACCEPTANCE.md` |
| `CHANGELOG.md` | 55 | 说明：Changelog | R333 发布 files | 无：文本/配置/向量，由消费者决定环境 | no | n/a | `product` | 交付或构建必需，保留公开边界 | 保留原位（产品或运维入口） |
| `NATIVE-ACCEPTANCE.md` | 82 | 说明：Federation native consumer build acceptance | 无静态调用方 | 无：文本/配置/向量，由消费者决定环境 | no | n/a | `merge` | 消费者验收/支持材料并入统一消费者专项；当前不满足 ci-keep 调度门槛 | `tests/consumers/native-consumer/NATIVE-ACCEPTANCE.md` |
| `README.md` | 210 | 说明：Independent native consumer | R333 发布 files；文档 R004,R070,R077,R078,R079,R081,R090,R092 | 无：文本/配置/向量，由消费者决定环境 | no | n/a | `product` | 交付或构建必需，保留公开边界 | 保留原位（产品或运维入口） |
| `base-templates.mjs` | 787 | closed; adopting an existing app requires its real ModuleStorage adapter. */ | R329:6 导入/读取；R333 发布 files | 原生工具/设备路径线索：Android/鸿蒙/设备/RN（具体分支由调用方选用） | no | n/a | `product` | 交付或构建必需，保留公开边界 | 保留原位（产品或运维入口） |
| `boot-consumer-tools.test.mjs` | 36 | 验证：actual consumer observer accepts FQ/import-short registration and excludes comments, strings and unbound short names | R311:7 测试 glob | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 已调度；默认通过 | `tests/consumers/native-consumer/boot-consumer-tools.test.mjs` |
| `boot-fixture/FoundationFreshBootPolicy.h` | 6 | Owned no-Session test-consumer policy, never a main-host enrollment authority. | R321 导入/读取；R322:434 检查/清单；R323:8 fixture 目录/编译输入；R324:41 导入/读取 | 间接：原生 harness；间接：原生 harness/模板编译，平台按调用方 | no（辅助文件；随调用测试） | n/a | `ci-keep` | 随 tests/consumers/native-consumer/boot-swift-startup.test.mjs 的已核对导入/读取链保留 | `tests/consumers/native-consumer/boot-fixture/FoundationFreshBootPolicy.h` |
| `boot-fixture/FoundationFreshBootPolicy.kt` | 67 | This app has no Session capability. Any retained Session footprint rejects. | R322:359 引用；R323:75 引用 | 间接：原生 harness；间接：原生 harness/模板编译，平台按调用方 | no（辅助文件；随调用测试） | n/a | `ci-keep` | 随 tests/consumers/native-consumer/boot-policy.test.mjs 的已核对导入/读取链保留 | `tests/consumers/native-consumer/boot-fixture/FoundationFreshBootPolicy.kt` |
| `boot-fixture/FoundationFreshBootPolicy.mm` | 75 | Only the OS-provided container base may resolve its system path aliases. | R322:435 检查/清单；R323:118 引用 | 间接：原生 harness；间接：原生 harness/模板编译，平台按调用方 | no（辅助文件；随调用测试） | n/a | `ci-keep` | 随 tests/consumers/native-consumer/boot-policy.test.mjs 的已核对导入/读取链保留 | `tests/consumers/native-consumer/boot-fixture/FoundationFreshBootPolicy.mm` |
| `boot-fixture/android-ports/Context.kt` | 4 | 原生测试/模板实现；声明：Context | R323:8 fixture 目录/编译输入 | 间接：原生 harness；间接：原生 harness/模板编译，平台按调用方 | no（辅助文件；随调用测试） | n/a | `ci-keep` | 随 tests/consumers/native-consumer/boot-policy.test.mjs 的已核对导入/读取链保留 | `tests/consumers/native-consumer/boot-fixture/android-ports/Context.kt` |
| `boot-fixture/android-ports/Contract.kt` | 25 | 原生测试/模板实现；声明：main, blocked | R323:8 fixture 目录/编译输入 | 间接：原生 harness；间接：原生 harness/模板编译，平台按调用方 | no（辅助文件；随调用测试） | n/a | `ci-keep` | 随 tests/consumers/native-consumer/boot-policy.test.mjs 的已核对导入/读取链保留 | `tests/consumers/native-consumer/boot-fixture/android-ports/Contract.kt` |
| `boot-fixture/android-ports/Os.kt` | 27 | This is not an Android OS/KeyStore execution or an atomic-race proof. */ | R323:8 fixture 目录/编译输入 | 间接：原生 harness；间接：原生 harness/模板编译，平台按调用方 | no（辅助文件；随调用测试） | n/a | `ci-keep` | 随 tests/consumers/native-consumer/boot-policy.test.mjs 的已核对导入/读取链保留 | `tests/consumers/native-consumer/boot-fixture/android-ports/Os.kt` |
| `boot-fixture/android-ports/Process.kt` | 4 | 原生测试/模板实现；声明：myUid | R323:8 fixture 目录/编译输入 | 间接：原生 harness；间接：原生 harness/模板编译，平台按调用方 | no（辅助文件；随调用测试） | n/a | `ci-keep` | 随 tests/consumers/native-consumer/boot-policy.test.mjs 的已核对导入/读取链保留 | `tests/consumers/native-consumer/boot-fixture/android-ports/Process.kt` |
| `boot-fixture/ios-policy-harness.mm` | 39 | Included after the actual consumer policy in one native Foundation translation unit. | R323:122 导入/读取 | 间接：原生 harness；间接：原生 harness/模板编译，平台按调用方 | no（辅助文件；随调用测试） | n/a | `ci-keep` | 随 tests/consumers/native-consumer/boot-policy.test.mjs 的已核对导入/读取链保留 | `tests/consumers/native-consumer/boot-fixture/ios-policy-harness.mm` |
| `boot-installed-consumer.py` | 626 | Build the frozen NativeBoot package in an owned physical npm thin consumer. | R320:7 引用；R324:51 引用 | 原生工具/设备路径线索：Android/iOS/设备/RN（具体分支由调用方选用） | no（辅助文件；随调用测试） | n/a | `ci-keep` | 随 tests/consumers/native-consumer/boot-swift-startup.test.mjs 的已核对导入/读取链保留 | `tests/consumers/native-consumer/boot-installed-consumer.py` |
| `boot-policy.test.mjs` | 143 | 验证：fresh-only Kotlin policy compiles against actual Android SDK and rejects retained roots/aliases with controlled OS ports | R311:7 测试 glob | 是：opt-in 原生编译（FOUNDATION_BOOT_CONSUMER_PORTS） | yes | all-skipped | `ci-keep` | 已调度 opt-in；默认全跳过，不代表原生通过 | `tests/consumers/native-consumer/boot-policy.test.mjs` |
| `boot-swift-startup.test.mjs` | 84 | 验证：actual Simulator Swift SDK imports actual Boot public header and fail-closed startup (RN protocol type port only) | R311:7 测试 glob | 是：opt-in 原生编译（FOUNDATION_BOOT_CONSUMER_PORTS） | yes | all-skipped | `ci-keep` | 已调度 opt-in；默认全跳过，不代表原生通过 | `tests/consumers/native-consumer/boot-swift-startup.test.mjs` |
| `federation-templates.mjs` | 81 | 实现 applyFederationFiles 所列入口逻辑 | R319:5 导入/读取；R329:7 导入/读取；R333 发布 files | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 交付或构建必需，保留公开边界 | 保留原位（产品或运维入口） |
| `foundation-harmony-templates.mjs` | 243 | Immutable native environment; there is no JS configuration setter. | R319:4 导入/读取；R333 发布 files | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 交付或构建必需，保留公开边界 | 保留原位（产品或运维入口） |
| `foundation-module-storage.test.mjs` | 160 | 验证：generated Android ModuleStorage native IO port: | R311:7 测试 glob | 是：opt-in 原生编译（FOUNDATION_BOOT_CONSUMER_PORTS,FOUNDATION_NATIVE_TEST_JDK） | yes | all-skipped | `ci-keep` | 已调度 opt-in；默认全跳过，不代表原生通过 | `tests/consumers/native-consumer/foundation-module-storage.test.mjs` |
| `foundation-profiles.test.mjs` | 688 | 验证：Foundation registry mode composes exact public build dependencies and one native registration per platform | R311:7 测试 glob | 原生工具/设备路径线索：鸿蒙/设备/RN（具体分支由调用方选用） | yes | pass | `ci-keep` | 已调度；默认通过 | `tests/consumers/native-consumer/foundation-profiles.test.mjs` |
| `generate.mjs` | 595 | Subscribe before reading real window state; an unknown state never grants admission. | R327:7 导入/读取；R328:9 导入/读取；R330:7 导入/读取；R333 发布 files；R351:7 导入/读取；文档 R073,R080,R318 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 交付或构建必需，保留公开边界 | 保留原位（产品或运维入口） |
| `generate.test.mjs` | 651 | 验证：two identity shells contain registration and installed package references without core implementation | R311:7 测试 glob；文档 R318 | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 已调度；默认通过 | `tests/consumers/native-consumer/generate.test.mjs` |
| `installed-cli.test.mjs` | 366 | 验证：packed generator installs without workspace links and its actual npm bin creates both identities | R311:7 测试 glob；文档 R318 | 原生工具/设备路径线索：设备/RN（具体分支由调用方选用） | yes | pass | `ci-keep` | 已调度；默认通过 | `tests/consumers/native-consumer/installed-cli.test.mjs` |
| `ios-scene-wiring.test.mjs` | 100 | 验证：generated single-scene plist and actual PBX Sources wire the SceneDelegate for both identities | R311:7 测试 glob；文档 R318 | 原生工具/设备路径线索：设备/RN（具体分支由调用方选用） | yes | pass | `ci-keep` | 已调度；默认通过 | `tests/consumers/native-consumer/ios-scene-wiring.test.mjs` |
| `module-storage-fixture/Context.kt` | 4 | 原生测试/模板实现；声明：Context | R327:10 fixture 目录/编译输入 | 间接：原生 harness；间接：原生 harness/模板编译，平台按调用方 | no（辅助文件；随调用测试） | n/a | `ci-keep` | 随 tests/consumers/native-consumer/foundation-module-storage.test.mjs 的已核对导入/读取链保留 | `tests/consumers/native-consumer/module-storage-fixture/Context.kt` |
| `module-storage-fixture/Contract.kt` | 74 | 原生测试/模板实现；声明：main, blocked, directory | R327:10 fixture 目录/编译输入 | 间接：原生 harness；间接：原生 harness/模板编译，平台按调用方 | no（辅助文件；随调用测试） | n/a | `ci-keep` | 随 tests/consumers/native-consumer/foundation-module-storage.test.mjs 的已核对导入/读取链保留 | `tests/consumers/native-consumer/module-storage-fixture/Contract.kt` |
| `module-storage-fixture/Os.kt` | 30 | not a cached named path; lstat uses real NOFOLLOW unix filesystem metadata. */ | R327:10 fixture 目录/编译输入 | 间接：原生 harness；间接：原生 harness/模板编译，平台按调用方 | no（辅助文件；随调用测试） | n/a | `ci-keep` | 随 tests/consumers/native-consumer/foundation-module-storage.test.mjs 的已核对导入/读取链保留 | `tests/consumers/native-consumer/module-storage-fixture/Os.kt` |
| `module-storage-fixture/SessionModuleStoragePort.kt` | 7 | 原生测试/模板实现；声明：SessionModuleStoragePort, validateEmptyLegacyInventory | R327:91 引用 | 间接：原生 harness；间接：原生 harness/模板编译，平台按调用方 | no（辅助文件；随调用测试） | n/a | `ci-keep` | 随 tests/consumers/native-consumer/foundation-module-storage.test.mjs 的已核对导入/读取链保留 | `tests/consumers/native-consumer/module-storage-fixture/SessionModuleStoragePort.kt` |
| `module-storage-fixture/SystemClock.kt` | 3 | 原生测试/模板实现；声明：elapsedRealtime | R327:10 fixture 目录/编译输入 | 间接：原生 harness；间接：原生 harness/模板编译，平台按调用方 | no（辅助文件；随调用测试） | n/a | `ci-keep` | 随 tests/consumers/native-consumer/foundation-module-storage.test.mjs 的已核对导入/读取链保留 | `tests/consumers/native-consumer/module-storage-fixture/SystemClock.kt` |
| `module-storage-fixture/stat.c` | 20 | 原生测试/模板实现；声明：stat | R327:116 引用 | 间接：原生 harness；间接：原生 harness/模板编译，平台按调用方 | no（辅助文件；随调用测试） | n/a | `ci-keep` | 随 tests/consumers/native-consumer/foundation-module-storage.test.mjs 的已核对导入/读取链保留 | `tests/consumers/native-consumer/module-storage-fixture/stat.c` |
| `native-templates.mjs` | 289 | 实现 androidFiles, iosFiles, pbx 所列入口逻辑 | R319:6 导入/读取；R329:5 导入/读取；R332:7 导入/读取；R333 发布 files；R363:8 导入/读取 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 交付或构建必需，保留公开边界 | 保留原位（产品或运维入口） |
| `package.json` | 61 | 发布包入口、版本、依赖及 files 白名单 | R098:338 引用 | 无：文本/配置/向量，由消费者决定环境 | no | n/a | `product` | 交付或构建必需，保留公开边界 | 保留原位（产品或运维入口） |
| `reuse-rn-binary-downloads.mjs` | 84 | 发布模板/支持资源，由所列消费边界使用 | R322:144 引用；R336:150 引用；文档 R317 | 无直接 SDK 执行；Node/Python 工具 | no（辅助文件；随调用测试） | n/a | `ci-keep` | 随 tests/consumers/native-consumer/boot-installed-consumer.py 的已核对导入/读取链保留 | `tests/consumers/native-consumer/reuse-rn-binary-downloads.mjs` |
| `run-session-native-regressions.mjs` | 119 | Portable invocation of the preserved native harnesses. Requires Node24, | 无静态调用方；文档 R096 | 原生工具/设备路径线索：iOS（具体分支由调用方选用） | no | n/a | `merge` | 消费者验收/支持材料并入统一消费者专项；当前不满足 ci-keep 调度门槛 | `tests/consumers/native-consumer/run-session-native-regressions.mjs` |
| `runtime-fixture/App.tsx` | 88 | 实现 App 所列入口逻辑 | 无静态调用方 | 是：运行需已安装 RN 原生宿主；文件本身不构建 | no | n/a | `merge` | 消费者验收/支持材料并入统一消费者专项；当前不满足 ci-keep 调度门槛 | `tests/consumers/native-consumer/runtime-fixture/App.tsx` |
| `runtime-fixture/README.md` | 7 | 说明：Connectivity JS patch device fixture | 无静态调用方 | 无：文本/配置/向量，由消费者决定环境 | no | n/a | `merge` | 消费者验收/支持材料并入统一消费者专项；当前不满足 ci-keep 调度门槛 | `tests/consumers/native-consumer/runtime-fixture/README.md` |
| `runtime-fixture/scenarios.ts` | 134 | 实现 check, adapter, runScenarios 所列入口逻辑 | 无静态调用方 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `merge` | 消费者验收/支持材料并入统一消费者专项；当前不满足 ci-keep 调度门槛 | `tests/consumers/native-consumer/runtime-fixture/scenarios.ts` |
| `session-installed-runtime.py` | 346 | Build a physical installed Session testhost; OS execution is a separate step. | 无静态调用方 | 原生工具/设备路径线索：Android/设备/RN（具体分支由调用方选用） | no | n/a | `merge` | 并入共享 runner/graph/build 实现，保留场景 | `tests/consumers/native-consumer/session-installed-runtime.py` |
| `session-ios-installed-runtime.py` | 294 | Build iOS in the same physical41 archive Session consumer, no OS actions. | 无静态调用方 | 原生工具/设备路径线索：iOS（具体分支由调用方选用） | no | n/a | `merge` | 并入共享 runner/graph/build 实现，保留场景 | `tests/consumers/native-consumer/session-ios-installed-runtime.py` |
| `session-runtime-fixture/SessionRuntimeHost.h` | 4 | 原生测试/模板实现；声明：SessionRuntimeInitialization | R336:51 引用；R337 导入/读取 | 间接：原生 harness/模板编译，平台按调用方 | no | n/a | `merge` | 消费者验收/支持材料并入统一消费者专项；当前不满足 ci-keep 调度门槛 | `tests/consumers/native-consumer/session-runtime-fixture/SessionRuntimeHost.h` |
| `session-runtime-fixture/SessionRuntimeHost.kt` | 60 | 原生测试/模板实现；声明：SessionRuntimeHost, getName, checkFixtureAuthorization | R335:224 检查/清单 | 间接：原生 harness/模板编译，平台按调用方 | no | n/a | `merge` | 消费者验收/支持材料并入统一消费者专项；当前不满足 ci-keep 调度门槛 | `tests/consumers/native-consumer/session-runtime-fixture/SessionRuntimeHost.kt` |
| `session-runtime-fixture/SessionRuntimeHost.mm` | 179 | Test-only comparison inside the real native Session HTTP gate. No bearer | R336:52 引用；R353:48 引用；文档 R352 | 间接：原生 harness/模板编译，平台按调用方 | no | n/a | `merge` | 消费者验收/支持材料并入统一消费者专项；当前不满足 ci-keep 调度门槛 | `tests/consumers/native-consumer/session-runtime-fixture/SessionRuntimeHost.mm` |
| `session-runtime-fixture/auth-restoration-probe.js` | 226 | The fixed synthetic value is passed only to the actual native execute. It | R335:238 引用；R379:67 引用；R423:49 引用 | 是：运行需已安装 RN 原生宿主；文件本身不构建 | no | n/a | `merge` | 消费者验收/支持材料并入统一消费者专项；当前不满足 ci-keep 调度门槛 | `tests/consumers/native-consumer/session-runtime-fixture/auth-restoration-probe.js` |
| `session-runtime-fixture/session-probe.js` | 231 | A cold launch reattaches preserved current ledger. Complete every transaction | R335:235 引用；R336:53 引用；R379:65 引用；R415:782 引用；R423:49 引用 | 是：运行需已安装 RN 原生宿主；文件本身不构建 | no | n/a | `merge` | 消费者验收/支持材料并入统一消费者专项；当前不满足 ci-keep 调度门槛 | `tests/consumers/native-consumer/session-runtime-fixture/session-probe.js` |
| `session-upgrade-generator.py` | 268 | Install a new frozen CLI and apply only its emitted Android inventory adapter. | 无静态调用方 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `merge` | 消费者验收/支持材料并入统一消费者专项；当前不满足 ci-keep 调度门槛 | `tests/consumers/native-consumer/session-upgrade-generator.py` |
| `templates/App.tsx` | 45 | 实现 App 所列入口逻辑 | R329 模板目录消费（逐项见 files）；R333 发布 files；R343:11 引用 | 生成阶段无需；宿主运行/构建按平台 | no | n/a | `product` | 交付或构建必需，保留公开边界 | 保留原位（产品或运维入口） |
| `templates/babel.config.cjs` | 1 | 发布模板/支持资源，由所列消费边界使用 | R319:603 引用；R329 模板目录消费（逐项见 files）；R333 发布 files；R344:149 引用；R376:350 引用；R377:248 引用；R378:237 引用；R386:172 引用；R415:774 引用 | 生成阶段无需；宿主运行/构建按平台 | no | n/a | `product` | 交付或构建必需，保留公开边界 | 保留原位（产品或运维入口） |
| `templates/consumer.ts` | 17 | 实现 connect, validate 所列入口逻辑 | R294:366 引用；R301:174 引用；R313:289 检查/清单；R319:614 引用；R328:161 引用；R329 模板目录消费（逐项见 files）；R333 发布 files；R343:11 引用；R351:50 引用 | 生成阶段无需；宿主运行/构建按平台 | no | n/a | `product` | 交付或构建必需，保留公开边界 | 保留原位（产品或运维入口） |
| `templates/contract.mjs` | 58 | 验证：installed package observes mock snapshot, increasing events and disposal | R329 模板目录消费（逐项见 files）；R333 发布 files | 生成阶段无需；宿主运行/构建按平台 | no | n/a | `product` | 交付或构建必需，保留公开边界 | 保留原位（产品或运维入口） |
| `templates/federation/README.md` | 38 | 说明：Optional Federation profile | R329 模板目录消费（逐项见 files）；R333 发布 files | 生成阶段无需；宿主运行/构建按平台 | no | n/a | `product` | 交付或构建必需，保留公开边界 | 保留原位（产品或运维入口） |
| `templates/federation/bundle-remote.mjs` | 54 | 发布模板/支持资源，由所列消费边界使用 | R319:594 调用；R325:31 引用；R329 模板目录消费（逐项见 files）；R331:162 引用；R333 发布 files；R394:281 引用；R395:282 引用 | 生成阶段无需；宿主运行/构建按平台 | no | n/a | `product` | 交付或构建必需，保留公开边界 | 保留原位（产品或运维入口） |
| `templates/federation/host.js` | 55 | 实现 FederationConsumer, load 所列入口逻辑 | R319:743 引用；R325:29 引用；R328:166 引用；R329 模板目录消费（逐项见 files）；R330:207 引用；R331:160 引用；R333 发布 files；R344:147 引用；R394:256 引用；R395:273 引用 | 生成阶段无需；宿主运行/构建按平台 | no | n/a | `product` | 交付或构建必需，保留公开边界 | 保留原位（产品或运维入口） |
| `templates/federation/remote.js` | 8 | 实现 foundationModuleIdentity, createScope 所列入口逻辑 | R325:19 引用；R329 模板目录消费（逐项见 files）；R330:214 引用；R331:161 引用；R333 发布 files；R344:148 引用；R394:257 引用；R395:274 引用 | 生成阶段无需；宿主运行/构建按平台 | no | n/a | `product` | 交付或构建必需，保留公开边界 | 保留原位（产品或运维入口） |
| `templates/federation/rspack.config.mjs` | 46 | 发布模板/支持资源，由所列消费边界使用 | R329 模板目录消费（逐项见 files）；R333 发布 files；R338:36 引用 | 生成阶段无需；宿主运行/构建按平台 | no | n/a | `product` | 交付或构建必需，保留公开边界 | 保留原位（产品或运维入口） |
| `templates/foundation/federation-host.js` | 95 | Do not initialize the remote loader until actual native attach succeeded. | R319:746 引用；R329 模板目录消费（逐项见 files）；R333 发布 files | 生成阶段无需；宿主运行/构建按平台 | no | n/a | `product` | 交付或构建必需，保留公开边界 | 保留原位（产品或运维入口） |
| `templates/harmony/AppScope/app.json5` | 10 | 配置/测试向量，由所列消费者解析；键： | R329 模板目录消费（逐项见 files）；R333 发布 files | 生成阶段无需；宿主运行/构建按平台 | no | n/a | `product` | 交付或构建必需，保留公开边界 | 保留原位（产品或运维入口） |
| `templates/harmony/AppScope/resources/base/element/string.json` | 8 | 配置/测试向量，由所列消费者解析；键：string, name, value | R329 模板目录消费（逐项见 files）；R333 发布 files | 生成阶段无需；宿主运行/构建按平台 | no | n/a | `product` | 交付或构建必需，保留公开边界 | 保留原位（产品或运维入口） |
| `templates/harmony/AppScope/resources/base/media/app_icon.svg` | 1 | 发布模板/支持资源，由所列消费边界使用 | R329 模板目录消费（逐项见 files）；R333 发布 files；R380:186 检查/清单；R396:250 检查/清单；R398:175 检查/清单；R402:345 检查/清单；R404:316 检查/清单；R408:351 检查/清单；R409:361 检查/清单；R415:359 检查/清单 | 生成阶段无需；宿主运行/构建按平台 | no | n/a | `product` | 交付或构建必需，保留公开边界 | 保留原位（产品或运维入口） |
| `templates/harmony/README.md` | 38 | 说明：__APP_NAME__ Harmony thin shell | R329 模板目录消费（逐项见 files）；R333 发布 files | 生成阶段无需；宿主运行/构建按平台 | no | n/a | `product` | 交付或构建必需，保留公开边界 | 保留原位（产品或运维入口） |
| `templates/harmony/build-profile.json5` | 37 | 配置/测试向量，由所列消费者解析；键： | R329 模板目录消费（逐项见 files）；R333 发布 files | 生成阶段无需；宿主运行/构建按平台 | no | n/a | `product` | 交付或构建必需，保留公开边界 | 保留原位（产品或运维入口） |
| `templates/harmony/entry/build-profile.json5` | 16 | 配置/测试向量，由所列消费者解析；键： | R329 模板目录消费（逐项见 files）；R333 发布 files | 生成阶段无需；宿主运行/构建按平台 | no | n/a | `product` | 交付或构建必需，保留公开边界 | 保留原位（产品或运维入口） |
| `templates/harmony/entry/hvigorfile.ts` | 1 | 发布模板/支持资源，由所列消费边界使用 | R329 模板目录消费（逐项见 files）；R333 发布 files | 生成阶段无需；宿主运行/构建按平台 | no | n/a | `product` | 交付或构建必需，保留公开边界 | 保留原位（产品或运维入口） |
| `templates/harmony/entry/oh-package.json5` | 6 | 配置/测试向量，由所列消费者解析；键： | R329 模板目录消费（逐项见 files）；R333 发布 files | 生成阶段无需；宿主运行/构建按平台 | no | n/a | `product` | 交付或构建必需，保留公开边界 | 保留原位（产品或运维入口） |
| `templates/harmony/entry/src/main/cpp/CMakeLists.txt` | 10 | 发布模板/支持资源，由所列消费边界使用 | R329 模板目录消费（逐项见 files）；R333 发布 files；R340:5 引用 | 生成阶段无需；宿主运行/构建按平台 | no | n/a | `product` | 交付或构建必需，保留公开边界 | 保留原位（产品或运维入口） |
| `templates/harmony/entry/src/main/cpp/PackageProvider.cpp` | 5 | 原生测试/模板实现；声明： | R329 模板目录消费（逐项见 files）；R333 发布 files；文档 R341 | 生成阶段无需；宿主运行/构建按平台 | no | n/a | `product` | 交付或构建必需，保留公开边界 | 保留原位（产品或运维入口） |
| `templates/harmony/entry/src/main/ets/PackageProvider.ets` | 5 | 原生测试/模板实现；声明： | R329 模板目录消费（逐项见 files）；R333 发布 files | 生成阶段无需；宿主运行/构建按平台 | no | n/a | `product` | 交付或构建必需，保留公开边界 | 保留原位（产品或运维入口） |
| `templates/harmony/entry/src/main/ets/entryability/EntryAbility.ets` | 4 | 原生测试/模板实现；声明：EntryAbility | R326:181 引用；R328:501 引用；R329 模板目录消费（逐项见 files）；R330:391 引用；R331:190 引用；R333 发布 files；R342:18 引用；R396:376 引用；R410:156 引用；R411:156 引用；R412:156 引用；R413:174 引用 | 生成阶段无需；宿主运行/构建按平台 | no | n/a | `product` | 交付或构建必需，保留公开边界 | 保留原位（产品或运维入口） |
| `templates/harmony/entry/src/main/ets/pages/Index.ets` | 19 | 原生测试/模板实现；声明：Index | R329 模板目录消费（逐项见 files）；R333 发布 files；文档 R097 | 生成阶段无需；宿主运行/构建按平台 | no | n/a | `product` | 交付或构建必需，保留公开边界 | 保留原位（产品或运维入口） |
| `templates/harmony/entry/src/main/module.json5` | 33 | 配置/测试向量，由所列消费者解析；键： | R329 模板目录消费（逐项见 files）；R333 发布 files | 生成阶段无需；宿主运行/构建按平台 | no | n/a | `product` | 交付或构建必需，保留公开边界 | 保留原位（产品或运维入口） |
| `templates/harmony/entry/src/main/resources/base/element/color.json` | 8 | 配置/测试向量，由所列消费者解析；键：color, name, value | R329 模板目录消费（逐项见 files）；R333 发布 files | 生成阶段无需；宿主运行/构建按平台 | no | n/a | `product` | 交付或构建必需，保留公开边界 | 保留原位（产品或运维入口） |
| `templates/harmony/entry/src/main/resources/base/profile/main_pages.json` | 3 | 配置/测试向量，由所列消费者解析；键：src | R329 模板目录消费（逐项见 files）；R333 发布 files | 生成阶段无需；宿主运行/构建按平台 | no | n/a | `product` | 交付或构建必需，保留公开边界 | 保留原位（产品或运维入口） |
| `templates/harmony/entry/src/main/resources/rawfile/.gitkeep` | 0 | 保留生成宿主 rawfile 空目录 | R329 模板目录消费（逐项见 files）；R333 发布 files | 生成阶段无需；宿主运行/构建按平台 | no | n/a | `product` | 交付或构建必需，保留公开边界 | 保留原位（产品或运维入口） |
| `templates/harmony/hvigor/hvigor-config.json5` | 4 | 配置/测试向量，由所列消费者解析；键： | R329 模板目录消费（逐项见 files）；R333 发布 files | 生成阶段无需；宿主运行/构建按平台 | no | n/a | `product` | 交付或构建必需，保留公开边界 | 保留原位（产品或运维入口） |
| `templates/harmony/hvigorfile.ts` | 1 | 发布模板/支持资源，由所列消费边界使用 | R329 模板目录消费（逐项见 files）；R333 发布 files | 生成阶段无需；宿主运行/构建按平台 | no | n/a | `product` | 交付或构建必需，保留公开边界 | 保留原位（产品或运维入口） |
| `templates/harmony/oh-package.json5` | 14 | 配置/测试向量，由所列消费者解析；键：@rnoh/react-native-openharmony, @foundation/connectivity, @rnoh/react-native-openharmony | R329 模板目录消费（逐项见 files）；R333 发布 files；文档 R339 | 生成阶段无需；宿主运行/构建按平台 | no | n/a | `product` | 交付或构建必需，保留公开边界 | 保留原位（产品或运维入口） |
| `templates/metro.config.cjs` | 2 | 发布模板/支持资源，由所列消费边界使用 | R329 模板目录消费（逐项见 files）；R333 发布 files | 生成阶段无需；宿主运行/构建按平台 | no | n/a | `product` | 交付或构建必需，保留公开边界 | 保留原位（产品或运维入口） |
| `templates/tsconfig.json` | 12 | 配置/测试向量，由所列消费者解析；键：compilerOptions, strict, noEmit, target | R329 模板目录消费（逐项见 files）；R333 发布 files | 生成阶段无需；宿主运行/构建按平台 | no | n/a | `product` | 交付或构建必需，保留公开边界 | 保留原位（产品或运维入口） |
| `verify-federation-android-release.mjs` | 337 | 实现 frozenArchives, publishedMembers, regularFiles, verifyAndroidRelease 所列入口逻辑 | 无静态调用方；文档 R317 | 原生工具/设备路径线索：Android/设备/RN（具体分支由调用方选用） | no | n/a | `merge` | 消费者验收/支持材料并入统一消费者专项；当前不满足 ci-keep 调度门槛 | `tests/consumers/native-consumer/verify-federation-android-release.mjs` |
| `verify-federation-native-postflight.mjs` | 252 | 实现 assertNativeStats, verifyNativePostflight, visit 所列入口逻辑 | R347:60 引用；文档 R317 | 无直接 SDK 执行；Node/Python 工具 | no（辅助文件；随调用测试） | n/a | `ci-keep` | 随 tests/consumers/native-consumer/verify-federation-native.test.mjs 的已核对导入/读取链保留 | `tests/consumers/native-consumer/verify-federation-native-postflight.mjs` |
| `verify-federation-native.mjs` | 756 | 实现 files, dexClasses, exactInstalled, assertNativeStats 所列入口逻辑 | R347:3 导入/读取；文档 R317 | 原生工具/设备路径线索：Android/iOS/设备/RN（具体分支由调用方选用） | no（辅助文件；随调用测试） | n/a | `ci-keep` | 随 tests/consumers/native-consumer/verify-federation-native.test.mjs 的已核对导入/读取链保留 | `tests/consumers/native-consumer/verify-federation-native.mjs` |
| `verify-federation-native.test.mjs` | 99 | 验证：actual autolinker fully-qualified constructors count as unique registrations | R311:7 测试 glob | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 已调度；默认通过 | `tests/consumers/native-consumer/verify-federation-native.test.mjs` |
| `verify-federation.mjs` | 588 | This script is acceptance tooling and intentionally absent from the CLI's files list. | R063:38 CI；R349:8 导入/读取；文档 R075,R316 | 原生工具/设备路径线索：设备/RN（具体分支由调用方选用） | no（辅助文件；随调用测试） | n/a | `ci-keep` | 随 tests/consumers/native-consumer/verify-federation.test.mjs 的已核对导入/读取链保留 | `tests/consumers/native-consumer/verify-federation.mjs` |
| `verify-federation.test.mjs` | 130 | 验证：acceptance refuses existing evidence without reading a ledger | R311:7 测试 glob；文档 R316 | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 已调度；默认通过 | `tests/consumers/native-consumer/verify-federation.test.mjs` |
| `verify-foundation-installed.mjs` | 627 | The private diagnostic caller is an explicit test fixture, not a published SDK. | 无静态调用方 | 原生工具/设备路径线索：设备/RN（具体分支由调用方选用） | no | n/a | `merge` | 消费者验收/支持材料并入统一消费者专项；当前不满足 ci-keep 调度门槛 | `tests/consumers/native-consumer/verify-foundation-installed.mjs` |
| `verify-installed.mjs` | 183 | Separate contract profile avoids installing duplicate RN/native toolchains just for a JS test. | R293:4 导入/读取；文档 R318 | 原生工具/设备路径线索：设备/RN（具体分支由调用方选用） | no | n/a | `merge` | 消费者验收/支持材料并入统一消费者专项；当前不满足 ci-keep 调度门槛 | `tests/consumers/native-consumer/verify-installed.mjs` |

## `tools/registry`

| 文件 | 行数 | 用途 | 调用方/引用证据 | 本机原生依赖 | 默认回归调度 | 默认环境结果 | 分类 | 去向依据/专项要求 | 迁移后路径 |
| --- | ---: | --- | --- | --- | --- | --- | --- | --- | --- |
| `config.mjs` | 30 | 实现 service, prepare 所列入口逻辑 | R356:5 导入/读取；R357:3 导入/读取；R359:10 导入/读取；R360:8 导入/读取 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 交付或构建必需，保留公开边界 | 保留原位（产品或运维入口） |
| `node-consumers.mjs` | 339 | 实现 parseConsumerProfile, nodeConsumerPlan, nodeConsumerProbe, verifyNodeConsumerLock 所列入口逻辑 | R355:14 引用；R360:13 引用 | 无直接 SDK 执行；Node/Python 工具 | no（辅助文件；随调用测试） | n/a | `ci-keep` | 随 tests/consumers/registry/node-consumers.test.mjs 的已核对导入/读取链保留 | `tests/consumers/registry/node-consumers.mjs` |
| `node-consumers.test.mjs` | 494 | 验证：CLI profiles are explicit, mutually exclusive and reject trailing ignored flags | R065:11 测试 glob；R311:14 测试 glob | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 已调度；默认通过 | `tests/consumers/registry/node-consumers.test.mjs` |
| `provision.mjs` | 25 | Credentials enter via stdin, never argv, source files or logs. | 无静态调用方；文档 R085 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 交付或构建必需，保留公开边界 | 保留原位（产品或运维入口） |
| `start.mjs` | 24 | 发布模板/支持资源，由所列消费边界使用 | R278 引用；R279:13 npm/清单 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 交付或构建必需，保留公开边界 | 保留原位（产品或运维入口） |
| `test-state.mjs` | 36 | 实现 identity, createTestState, reuseTestState 所列入口逻辑 | R358:6 导入/读取；R359:11 导入/读取；R360:9 导入/读取 | 无直接 SDK 执行；Node/Python 工具 | no（辅助文件；随调用测试） | n/a | `ci-keep` | 随 tests/consumers/registry/test-state.test.mjs 的已核对导入/读取链保留 | `tests/consumers/registry/test-state.mjs` |
| `test-state.test.mjs` | 54 | 验证：ordinary provisioned registry cannot be reused or have auth modified | R065:11 测试 glob；R311:14 测试 glob | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 已调度；默认通过 | `tests/consumers/registry/test-state.test.mjs` |
| `upgrade.mjs` | 376 | Registry upgrade of the public JS capability; native build/runtime is a separate gate. | R103:89 npm/清单；文档 R085,R097 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 现有工程脚本/CI 支撑入口；非测试结果，不冒称回归通过 | `tests/consumers/registry/upgrade.mjs` |
| `verify.mjs` | 405 | Log status and public errors only. Successful authentication body contains a token. | R065:14 CI；R103:88 npm/清单；R354:13 引用；R355:465 引用；文档 R085 | 无直接 SDK 执行；Node/Python 工具 | no（辅助文件；随调用测试） | n/a | `ci-keep` | 随 tests/consumers/registry/node-consumers.test.mjs 的已核对导入/读取链保留 | `tests/consumers/registry/verify.mjs` |

## `tools/release-boundary`

| 文件 | 行数 | 用途 | 调用方/引用证据 | 本机原生依赖 | 默认回归调度 | 默认环境结果 | 分类 | 去向依据/专项要求 |
| --- | ---: | --- | --- | --- | --- | --- | --- | --- |
| `android-production.test.mjs` | 363 | 验证：production source closure cannot import scanner, CameraX or ZXing implementations | R103:91 测试 glob；R311:19 测试入口 | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 已调度；默认通过 |
| `config-upgrade-host.test.mjs` | 133 | 验证：public Config entries share Error identity and preserve provider classification | R103:91 测试 glob；R311:74 测试入口 | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 已调度；默认通过 |
| `fixtures/ios-scene/MainHarness.swift` | 259 | Healthy boot: prepare native authority before JS; duplicate/stale callbacks do | R363:111 引用 | 间接：原生 harness/模板编译，平台按调用方 | no（辅助文件；随调用测试） | n/a | `ci-keep` | 随 tools/release-boundary/ios-scene.test.mjs 的已核对导入/读取链保留 |
| `fixtures/ios-scene/README.md` | 9 | 说明：UIScene 控制流回归 | 随 tools/release-boundary/ios-scene.test.mjs 的已核对导入/读取链保留；原清单未识别此相对/计算路径 | 无：文本/配置/向量，由消费者决定环境 | no（辅助文件；随调用测试） | n/a | `ci-keep` | 随 tools/release-boundary/ios-scene.test.mjs 的已核对导入/读取链保留 |
| `fixtures/ios-scene/TemplateHarness.swift` | 65 | 原生测试/模板实现；声明：require | R363:90 引用 | 间接：原生 harness/模板编译，平台按调用方 | no（辅助文件；随调用测试） | n/a | `ci-keep` | 随 tools/release-boundary/ios-scene.test.mjs 的已核对导入/读取链保留 |
| `fixtures/ios-scene/UIKitReactPorts.swift` | 132 | Host-only control-flow ports. These intentionally do not simulate UIKit, RN, | R363:44 引用；文档 R361 | 间接：原生 harness/模板编译，平台按调用方 | no（辅助文件；随调用测试） | n/a | `ci-keep` | 随 tools/release-boundary/ios-scene.test.mjs 的已核对导入/读取链保留 |
| `harmony-production.test.mjs` | 226 | 验证：production refuses debug modes, environment flags, CLI overrides and modified source switches | R103:91 测试 glob；R311:20 测试入口 | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 已调度；默认通过 |
| `harmony-runtime-inventory.test.mjs` | 604 | 验证：actual legacy identity survives HAR generated create/mutate/delete with fixed authored inputs | R103:91 测试 glob；R311:54 测试入口 | 原生工具/设备路径线索：鸿蒙/设备/RN（具体分支由调用方选用） | yes | pass | `ci-keep` | 已调度；默认通过 |
| `harmony-transport-policy.test.mjs` | 89 | 验证：host policy shim forwards to the single native HTTP implementation | R103:91 测试 glob；R311:24 测试入口 | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 已调度；默认通过 |
| `inventory.py` | 166 | Read-only, bounded source signals and archive member inventory; never certifies release safety. | R365:8 引用；文档 R087 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 交付或构建必需，保留公开边界 |
| `ios-production-bundle.test.mjs` | 81 | 验证：production wrapper locks RN CLI command config and bundle name after environment loading | R103:91 测试 glob；R311:23 测试入口 | 原生工具/设备路径线索：设备/RN（具体分支由调用方选用） | yes | pass | `ci-keep` | 已调度；默认通过 |
| `ios-production.test.mjs` | 178 | 验证：production gate rejects command-line internal flag and bundling/entry overrides | R064:11 CI；R103:91 测试 glob | 无直接 SDK 执行；Node/Python 工具 | npm run boundary:test / npm run delivery:ios-scene-test | pass | `ci-keep` | 已调度；默认通过 |
| `ios-scene.test.mjs` | 244 | 验证：actual generated Swift thin shell preserves one scene owner and one RN root under reconnect/discard | R064:11 CI；R103:91 测试 glob；文档 R361,R369 | 原生工具/设备路径线索：iOS/设备/RN（具体分支由调用方选用） | npm run boundary:test / npm run delivery:ios-scene-test | pass | `ci-keep` | 已调度；默认通过 |
| `ios-transport-policy.test.mjs` | 67 | 验证：actual macOS SDK transport predicate/${production ? | R103:91 测试 glob | 原生工具/设备路径线索：iOS（具体分支由调用方选用） | npm run boundary:test | pass | `ci-keep` | 已调度；默认通过 |
| `js-graph.test.mjs` | 131 | 验证：source graph gate refuses internal controllers even when production entry also exists | R103:91 测试 glob；R311:22 测试入口 | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 已调度；默认通过 |
| `lifecycle-library.test.mjs` | 161 | 验证：actual Lifecycle coordinator fences subscription replay during resource disposal | R103:91 测试 glob；R294:505 引用；R311:45 测试入口 | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 已调度；默认通过 |
| `permissions-library.test.mjs` | 145 | 验证：permission cancellation snapshots the owner before deferred native dispatch | R103:91 测试 glob；R294:498 引用；R311:58 测试入口 | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 已调度；默认通过 |
| `production-config.test.mjs` | 81 | 验证：production configuration requires approved HTTPS and actual platform runtime identity | R103:91 测试 glob；R311:21 测试入口 | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 已调度；默认通过 |
| `security-harmony-codec.test.mjs` | 148 | 验证：actual Harmony credential read preserves NUL/Unicode and wipes offset plaintext (${mutate ? | R103:91 测试 glob；R311:52 测试入口 | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 已调度；默认通过 |
| `security-ios-bom.test.mjs` | 222 | 验证：actual iOS Security preserves BOM through all wire strings and UTF8 reads without weakening frame rejection | R067:11 CI；R103:91 测试 glob | 是：opt-in 原生编译（FOUNDATION_SECURITY_BOM_SOURCE） | npm run boundary:test / npm run delivery:security-ios-test | pass | `ci-keep` | 已调度；默认通过 |
| `security-library.test.mjs` | 154 | 验证：generic secure-store preserves native namespace policy and caller identity | R103:91 测试 glob；R294:502 引用；R311:49 测试入口 | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 已调度；默认通过 |
| `test_inventory.py` | 59 | 实现 test_unsafe_names_are_reported_without_extraction_or_content_exposure, test_unflagged_compiled_code_does_not_claim_absence, test_missi 所列入口逻辑 | 无静态调用方；文档 R087；tools/delivery/test-patterns.json pythonPatterns | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `verify-js-graph.mjs` | 95 | 实现 verifyProductionGraph 所列入口逻辑 | R006:70 引用；R180:64 调用；R364:3 导入/读取；R385:84 引用；R389:93 引用；R435:89 引用；文档 R088 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `product` | 交付或构建必需，保留公开边界 |

## `tools/runtime-acceptance`

| 文件 | 行数 | 用途 | 调用方/引用证据 | 本机原生依赖 | 默认回归调度 | 默认环境结果 | 分类 | 去向依据/专项要求 |
| --- | ---: | --- | --- | --- | --- | --- | --- | --- |
| `APP-STORE.md` | 28 | 说明：NativeAppStore 外部消费者构建 | 无静态调用方；文档 R072 | 无：文本/配置/向量，由消费者决定环境 | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `CORE_FEDERATION.md` | 64 | 说明：Core Federation RN/Hermes acceptance | 无静态调用方 | 无：文本/配置/向量，由消费者决定环境 | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `IOS_APP_INFO.md` | 15 | 说明：AppInfo real RN upgrade acceptance | 无静态调用方 | 无：文本/配置/向量，由消费者决定环境 | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `IOS_SCENE.md` | 138 | 说明：Main iOS scene acceptance | 无静态调用方；文档 R078 | 无：文本/配置/向量，由消费者决定环境 | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `IOS_SCENE_CONSUMER.md` | 44 | 说明：独立 iOS 薄壳场景运行验收 | 无静态调用方；文档 R078 | 无：文本/配置/向量，由消费者决定环境 | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `LIFECYCLE.md` | 138 | 说明：Native Lifecycle installed-package runtime acceptance | 无静态调用方；文档 R079,R373 | 无：文本/配置/向量，由消费者决定环境 | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `PERMISSIONS.md` | 80 | 说明：Permissions 运行验收 | 无静态调用方；文档 R086,R373 | 无：文本/配置/向量，由消费者决定环境 | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `README.md` | 133 | 说明：AppInfo real RN runtime acceptance | 无静态调用方；文档 R071 | 无：文本/配置/向量，由消费者决定环境 | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `SECURITY.md` | 119 | 说明：Security：实体安装与原生版本升级验收 | 无静态调用方；文档 R094,R373 | 无：文本/配置/向量，由消费者决定环境 | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `android-app-info-boundaries.test.py` | 71 | Fast, device-free guards for the runtime tool; native acceptance is separate. | 无静态调用方；文档 R373；tools/delivery/test-patterns.json pythonPatterns | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `android-app-info.py` | 606 | Real Android/RN AppInfo probe. Only the explicit disposable consumer is touched. | R375:10 引用；R378:413 引用；文档 R373 | 是：Android/设备/RN 工具/设备 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tools/runtime-acceptance/android-app-info-boundaries.test.py 的已核对导入/读取链保留 |
| `android-app-store-default.py` | 423 | Frozen default AppStore APK only: real RN bridge E_UNAVAILABLE, first/cold process. | 无静态调用方 | 是：Android/设备/RN 工具/设备 | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `android-permissions.py` | 497 | Real installed-archive Permissions consumer, test-only Metro UI and OS captures. | 无静态调用方；文档 R372 | 是：Android/设备/RN 工具/设备 | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `android-session-runtime.py` | 640 | Actual Android RN Session testhost execution; never clears application data. | 无静态调用方 | 是：Android/设备/RN 工具/设备 | no | n/a | `merge` | 并入共享 runner/graph/build 实现，保留场景 |
| `app-info-probe.js` | 126 | 实现 registerAppInfoProbe, emit, Probe, read 所列入口逻辑 | R376:175 引用；文档 R373 | 是：运行需已安装 RN 原生宿主；文件本身不构建 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tools/runtime-acceptance/android-app-info.py 的已核对导入/读取链保留 |
| `app-info-upgrade-probe.js` | 67 | Acceptance fixture: use the identical built bundle with both native binaries. | R428:18 引用 | 是：运行需已安装 RN 原生宿主；文件本身不构建 | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `app-store-harmony-consumer.py` | 558 | Binary-HAR external fixture for the archived NativeAppStore package; no main/HAP runtime. | R381:53 引用；R382:566 引用 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `app-store-harmony-followup.py` | 380 | Narrow H consumer continuation after R1 actual builds/collector filename failure. | 无静态调用方；文档 R366 | 原生工具/设备路径线索：鸿蒙（具体分支由调用方选用） | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `app-store-installed-consumer.py` | 617 | Frozen npm archives to external native AppStore consumers. No devices/main builds. | 无静态调用方；文档 R366 | 是：Android/iOS/鸿蒙/设备/RN 工具/设备 | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `boot-native-probe.js` | 416 | Test-only actual RN bridge client. It neither implements nor edits a ledger. | R383:100 引用；R386:100 引用 | 是：运行需已安装 RN 原生宿主；文件本身不构建 | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `boot-native-runtime.py` | 811 | Actual OS Boot probe in newly created dedicated instances only. | R384:12 引用；R386:102 引用 | 是：Android/iOS 工具/设备 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tools/runtime-acceptance/boot-native-tools.test.mjs 的已核对导入/读取链保留 |
| `boot-native-tools.test.mjs` | 88 | 验证：Boot runtime driver refuses device work without explicit execute | 无静态调用方；tools/delivery/test-patterns.json patterns | 原生工具/设备路径线索：Android（具体分支由调用方选用） | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `boot-public-graphs.py` | 410 | Compile six actual public Boot JS host graphs; no native/OS/receipt mutation. | 无静态调用方 | 原生工具/设备路径线索：鸿蒙/设备/RN（具体分支由调用方选用） | no | n/a | `merge` | 并入共享 runner/graph/build 实现，保留场景 |
| `build-boot-native-probes.py` | 298 | Prepare immutable test JS and identity-preserving Simulator app copies; no OS. | 无静态调用方 | 原生工具/设备路径线索：设备/RN（具体分支由调用方选用） | no | n/a | `merge` | 并入共享 runner/graph/build 实现，保留场景 |
| `build-core-federation.py` | 190 | Compile test-only real MF host/remotes using the production shared policy. | 无静态调用方；文档 R367,R373 | 原生工具/设备路径线索：设备/RN（具体分支由调用方选用） | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `build-ios-app-info-probes.py` | 228 | Build test-only real RN hosts from a prior source ref and installed-Pod .a. | R418:38 引用；文档 R368 | 原生工具/设备路径线索：iOS/设备/RN（具体分支由调用方选用） | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tools/runtime-acceptance/ios-app-info-tools.test.mjs 的已核对导入/读取链保留 |
| `build-mobile-config-upgrade.py` | 379 | Main A/I build and exact public Config/Upgrade map acceptance. No device actions. | 无静态调用方 | 原生工具/设备路径线索：Android/鸿蒙（具体分支由调用方选用） | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `build_boot_probe_support.py` | 145 | Pure observer/identity gates shared by the Boot test driver and tests. | R383:101 引用；R386:103 引用 | 是：Android 工具/设备 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tools/runtime-acceptance/boot-native-runtime.py 的已核对导入/读取链保留 |
| `cleanup-federation-native.py` | 299 | Precisely retire this acceptance's receipt-owned temporary workspace after offline closure. | 无静态调用方 | 是：Android/iOS 工具/设备 | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `core-federation-host.js` | 394 | Existing synchronous RN logger; no ErrorUtils interception or recovery. | R387:22 引用；R429:55 引用 | 是：运行需已安装 RN 原生宿主；文件本身不构建 | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `core-federation-log.test.py` | 80 | 实现 test_plain_unicode_and_json_escape_are_not_double_decoded, test_actual_runtime012_message_encoding, test_no_guess_for_mixed_or_illegal 所列入口逻辑 | 无静态调用方；tools/delivery/test-patterns.json pythonPatterns | 无直接 SDK 执行；Node/Python 工具 | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `core-federation-remote.js` | 33 | 实现 createScope, isScope, isError, disposedError 所列入口逻辑 | R387:23 引用；R429:55 引用 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `core-federation-runtime.py` | 909 | Run actual Federation test bundles on owned Android/iOS RN/Hermes hosts. | 无静态调用方；文档 R367,R373 | 是：Android/iOS 工具/设备 | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `core-public-graphs.py` | 398 | Build real JS-only Core graphs without changing rawfiles or signed artifacts. | 无静态调用方 | 原生工具/设备路径线索：鸿蒙/设备/RN（具体分支由调用方选用） | no | n/a | `merge` | 并入共享 runner/graph/build 实现，保留场景 |
| `core_federation_log.py` | 74 | Parse RN records with reversible macOS compact-log backslash encoding only. | R390:94 引用；R436:249 引用 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `create-federation-ios-ui-runner.rb` | 61 | 说明：Only creates an empty temporary engineering directory. The caller owns cleanup. | R395:38 引用 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `merge` | 并入共享 runner/graph/build 实现，保留场景 |
| `create-ios-scene-ui-runner.rb` | 61 | 说明：Only creates an empty temporary engineering directory. The caller owns cleanup. | 无静态调用方；文档 R369 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `merge` | 并入共享 runner/graph/build 实现，保留场景 |
| `create-permissions-ios-ui-runner.rb` | 61 | 说明：Only creates an empty temporary engineering directory. The caller owns cleanup. | R425:42 引用 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `merge` | 并入共享 runner/graph/build 实现，保留场景 |
| `federation-delivery-graphs.py` | 382 | Build six real mobile Re.Pack JS graphs through the current private host adapter. | R385:14 引用；R435:15 引用 | 原生工具/设备路径线索：设备/RN（具体分支由调用方选用） | no | n/a | `merge` | 并入共享 runner/graph/build 实现，保留场景 |
| `federation-http-observer.cjs` | 62 | Acceptance-only passive HTTP response observation. It does not replace a loader. | R394:38 引用 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `merge` | 并入共享 runner/graph/build 实现，保留场景 |
| `federation-native-android.py` | 509 | Original generated Federation thin-shell runtime. No JS replacement or native rebuild. | 无静态调用方 | 是：Android/设备/RN 工具/设备 | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `federation-native-http.py` | 83 | Offline identity audit for passively recorded original Repack HTTP responses. | 无静态调用方 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `merge` | 并入共享 runner/graph/build 实现，保留场景 |
| `federation-native-ios-ui.swift` | 37 | Drives the unmodified, installed CLI-generated application. No app API mocks. | R391:9 引用；R395:37 引用 | 间接：原生 harness/模板编译，平台按调用方 | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `federation-native-ios.py` | 477 | Original generated Release Hermes apps; simulator-only signing, real XCTest buttons. | 无静态调用方 | 是：iOS 工具/设备 | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `harmony-app-info.py` | 361 | Run the archived binary-HAR AppInfo consumer on the dedicated owned emulator. | 无静态调用方；文档 R373 | 是：鸿蒙 工具/设备 | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `harmony-boot-build.py` | 627 | Test-only fixed-binary Boot HAR consumer and captured old-source comparator. No device. | 无静态调用方 | 原生工具/设备路径线索：鸿蒙/设备/RN（具体分支由调用方选用） | no | n/a | `merge` | 并入共享 runner/graph/build 实现，保留场景 |
| `harmony-boot-probe.js` | 292 | Clear only an acknowledged journal through the existing scoped-release protocol. | R396:510 引用；R397:194 引用 | 是：运行需已安装 RN 原生宿主；文件本身不构建 | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `harmony-boot-runtime.py` | 451 | Owned-emulator real RN/HUKS Boot first/cold and same-install old source -> fixed HAR. | 无静态调用方 | 是：鸿蒙 工具/设备 | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `harmony-lifecycle-build.py` | 250 | Build an external Lifecycle HAR from the exact final npm archive; shared SDK/cache only. | 无静态调用方 | 原生工具/设备路径线索：鸿蒙/设备/RN（具体分支由调用方选用） | no | n/a | `merge` | 并入共享 runner/graph/build 实现，保留场景 |
| `harmony-lifecycle-consumer.py` | 9 | 已主动拒绝执行的退休原型入口，仅提示改用 final 脚本 | 无静态调用方 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `archive` | 已归档（Git 历史，提交待定）；逐文件路径/文件名、npm/Jenkins、清单与目录读取已复核，无现存代码消费 |
| `harmony-lifecycle-final.py` | 372 | Fresh physical npm consumer from frozen .3 CLI and binary Lifecycle HAR. | R399:4 引用 | 原生工具/设备路径线索：鸿蒙/设备/RN（具体分支由调用方选用） | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `harmony-lifecycle-runtime.py` | 471 | Real OS/RN Lifecycle runtime for the frozen .3 generated Harmony thin host. | 无静态调用方 | 是：鸿蒙 工具/设备 | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `harmony-permissions-build.py` | 643 | Test-only physical npm -> HAR -> binary-HAR thin-host build; no device/signing. | 无静态调用方 | 原生工具/设备路径线索：鸿蒙/设备/RN（具体分支由调用方选用） | no | n/a | `merge` | 并入共享 runner/graph/build 实现，保留场景 |
| `harmony-permissions.py` | 533 | Run only frozen default Permissions status and process cold start on owned API23. | 无静态调用方；文档 R372 | 是：鸿蒙 工具/设备 | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `harmony-security-bom-diagnostic.py` | 371 | Native-only BOM codec diagnostic; original Security HAR remains byte exact. | 无静态调用方 | 是：鸿蒙/设备/RN 工具/设备 | no | n/a | `archive` | 已归档（Git 历史，提交待定）；逐文件路径/文件名、npm/Jenkins、清单与目录读取已复核，无现存代码消费 |
| `harmony-security-build.py` | 855 | Physical final npm -> HAR -> binary-only CLI thin shell Security acceptance. | R403:118 引用；R405:118 引用；R406:84 引用；R407:114 引用 | 原生工具/设备路径线索：鸿蒙/设备/RN（具体分支由调用方选用） | no | n/a | `merge` | 并入共享 runner/graph/build 实现，保留场景 |
| `harmony-security-codec-diagnostic.py` | 365 | Native-only codec/read adapter diagnostic; original Security HAR remains byte exact. | 无静态调用方 | 是：鸿蒙/设备/RN 工具/设备 | no | n/a | `archive` | 已归档（Git 历史，提交待定）；逐文件路径/文件名、npm/Jenkins、清单与目录读取已复核，无现存代码消费 |
| `harmony-security-diagnostic.py` | 302 | JS-only diagnostics of captured old native Security, known test values only. | 无静态调用方 | 是：鸿蒙/设备/RN 工具/设备 | no | n/a | `archive` | 已归档（Git 历史，提交待定）；逐文件路径/文件名、npm/Jenkins、清单与目录读取已复核，无现存代码消费 |
| `harmony-security-runtime.py` | 458 | Run captured-old -> final binary HAR -> old HUKS same-install compatibility. | 无静态调用方 | 是：鸿蒙 工具/设备 | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `harmony-security-upgrade-build.py` | 769 | Versioned .0 -> .1 Security acceptance build from installed final archives. | R410:120 引用；R411:120 引用；R412:120 引用；R414:114 引用；文档 R374 | 原生工具/设备路径线索：鸿蒙/设备/RN（具体分支由调用方选用） | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `harmony-security-upgrade-phase.py` | 796 | Versioned .0 -> a frozen repaired Security version from installed archives. | R413:121 引用 | 原生工具/设备路径线索：鸿蒙/设备/RN（具体分支由调用方选用） | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `harmony-security-upgrade-probe.js` | 114 | Versioned Harmony NUL defect observations. Strict common-method acceptance | R408:631 引用；R409:642 引用；R410:337 引用；R411:338 引用；R412:340 引用；R413:372 引用；R414:174 引用 | 是：运行需已安装 RN 原生宿主；文件本身不构建 | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `harmony-security-upgrade-runtime-r3.py` | 691 | Run actual published .0 -> .1 -> .0 known-defect -> .1 Security upgrade. | 无静态调用方 | 是：鸿蒙/设备/RN 工具/设备 | no | n/a | `archive` | 已归档（Git 历史，提交待定）；逐文件路径/文件名、npm/Jenkins、清单与目录读取已复核，无现存代码消费 |
| `harmony-security-upgrade-runtime-r4.py` | 692 | Run actual published .0 -> .1 -> .0 known-defect -> .1 Security upgrade. | 无静态调用方 | 是：鸿蒙/设备/RN 工具/设备 | no | n/a | `archive` | 已归档（Git 历史，提交待定）；逐文件路径/文件名、npm/Jenkins、清单与目录读取已复核，无现存代码消费 |
| `harmony-security-upgrade-runtime-r5.py` | 694 | Run actual published .0 -> .1 -> .0 known-defect -> .1 Security upgrade. | 无静态调用方 | 是：鸿蒙/设备/RN 工具/设备 | no | n/a | `archive` | 已归档（Git 历史，提交待定）；逐文件路径/文件名、npm/Jenkins、清单与目录读取已复核，无现存代码消费 |
| `harmony-security-upgrade-runtime-r6.py` | 752 | Run actual published .0 -> repaired -> .0 known-defect -> repaired upgrade. | 无静态调用方；文档 R374 | 是：鸿蒙/设备/RN 工具/设备 | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `harmony-security-upgrade-runtime.py` | 522 | Run actual published .0 -> .1 -> .0 known-defect -> .1 Security upgrade. | 无静态调用方 | 是：鸿蒙 工具/设备 | no | n/a | `archive` | 已归档（Git 历史，提交待定）；逐文件路径/文件名、npm/Jenkins、清单与目录读取已复核，无现存代码消费 |
| `harmony-session-build.py` | 845 | Test-only physical npm -> official static HAR -> generated CLI HAP -> probe HAP. | 无静态调用方 | 原生工具/设备路径线索：鸿蒙/设备/RN（具体分支由调用方选用） | no | n/a | `merge` | 并入共享 runner/graph/build 实现，保留场景 |
| `harmony-session-probe.js` | 335 | bridges. The authentication backend is an explicit fixture, never production. */ | R415:781 引用 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `harmony-session-runtime.py` | 344 | Real RN/HUKS Session first/cold on owned API23 emulator; explicit fixture auth. | 无静态调用方 | 是：鸿蒙 工具/设备 | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `history/harmony-lifecycle-consumer-prerelease.py.txt` | 66 | Use installed frozen .2 CLI and binary HAR, archive distinct original/probe HAPs. | 无静态调用方 | 无：文本/配置/向量，由消费者决定环境 | no | n/a | `archive` | 已归档（Git 历史，提交待定）；逐文件路径/文件名、npm/Jenkins、清单与目录读取已复核，无现存代码消费 |
| `history/harmony-lifecycle-runtime-r3b.py` | 112 | Real OS/RN Lifecycle runtime for the frozen .3 generated Harmony thin host. | 无静态调用方 | 是：鸿蒙 工具/设备 | no | n/a | `archive` | 已归档（Git 历史，提交待定）；逐文件路径/文件名、npm/Jenkins、清单与目录读取已复核，无现存代码消费 |
| `ios-app-info-host.mm` | 23 | Test-only minimal RN host: no Foundation Boot/session/debug implementations. | R388:118 引用 | 间接：原生 harness/模板编译，平台按调用方 | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tools/runtime-acceptance/build-ios-app-info-probes.py 的已核对导入/读取链保留 |
| `ios-app-info-tools.test.mjs` | 103 | 验证：AppInfo acceptance preflight refuses unsafe output and mismatched applications before simulator actions | 无静态调用方；tools/delivery/test-patterns.json patterns | 原生工具/设备路径线索：iOS（具体分支由调用方选用） | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `ios-app-info-upgrade.mjs` | 283 | Explicit existing simulator only. Never erase, uninstall or alter Boot state. | R418:83 引用；文档 R368 | 原生工具/设备路径线索：iOS（具体分支由调用方选用） | no（辅助文件；随调用测试） | n/a | `adopt` | 随 tools/runtime-acceptance/ios-app-info-tools.test.mjs 的已核对导入/读取链保留 |
| `ios-main-scene-probe.js` | 148 | Test-only evidence through the existing controlled Files API. Release RN | R419:130 引用；R430:18 引用；文档 R369 | 是：运行需已安装 RN 原生宿主；文件本身不构建 | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `ios-main-scene-run.mjs` | 364 | Test-only existing simulator driver. Never erases, uninstalls or writes native | 无静态调用方；文档 R369 | 原生工具/设备路径线索：iOS（具体分支由调用方选用） | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `ios-scene-consumer.py` | 181 | Run generated, unmodified Release consumers on explicitly owned iOS simulators. | 无静态调用方；文档 R370 | 是：iOS 工具/设备 | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `ios-scene-native-faults.mjs` | 177 | Exercise only the existing trusted internal -FoundationBootFault gate. | 无静态调用方；文档 R369 | 原生工具/设备路径线索：iOS（具体分支由调用方选用） | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `ios-scene-observations.py` | 73 | Post-process archived screenshot OCR; never rewrites original runtime evidence. | 无静态调用方；文档 R370 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `ios-scene-state.test.mjs` | 90 | 验证：actual production Swift scene admission handles one owner, recovery before attachment, retained reconnect and stale retries | 无静态调用方；文档 R369；tools/delivery/test-patterns.json patterns | 原生工具/设备路径线索：iOS（具体分支由调用方选用） | yes | pass | `ci-keep` | 第二批已接默认；默认连续三轮通过；子用例原有opt-in条件保留 |
| `ios-scene-ui-tests.swift` | 78 | Runs in a separate XCTest UI runner against the explicitly installed main host. | R392:9 引用；R431:46 引用 | 间接：原生 harness/模板编译，平台按调用方 | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `ios-scene-url-request.mjs` | 86 | 发布模板/支持资源，由所列消费边界使用 | 无静态调用方；文档 R369 | 原生工具/设备路径线索：iOS（具体分支由调用方选用） | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `ios-screen-ocr.swift` | 25 | Read-only OCR of a saved simulator screenshot; no application instrumentation. | R420:27 引用；文档 R370 | 间接：原生 harness/模板编译，平台按调用方 | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `ios-session-runtime.py` | 523 | Real iOS signed simulator Session bridge execution with JS-only test entry. | 无静态调用方 | 是：iOS/设备/RN 工具/设备 | no | n/a | `merge` | 并入共享 runner/graph/build 实现，保留场景 |
| `lifecycle-probe.js` | 190 | Test-only entry, bundled from an independently installed consumer workspace. | R400:78 引用；R401:160 引用；R417:60 调用；R424:42 引用；文档 R371,R416 | 是：运行需已安装 RN 原生宿主；文件本身不构建 | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `lifecycle-runtime.py` | 604 | Real RN/Hermes Lifecycle SDK probe on explicitly owned test applications. | 无静态调用方；文档 R371 | 是：Android/iOS/设备/RN 工具/设备 | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `permissions-ios-runtime.py` | 538 | Owned Simulator actual RN/SDK Permissions runtime. No native rebuild or TCC reset. | 无静态调用方；文档 R372 | 是：iOS/设备/RN 工具/设备 | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `permissions-ios-ui.swift` | 115 | A separate XCTest runner drives the owned app. No permission APIs are mocked. | R393:9 引用；R425:41 引用 | 间接：原生 harness/模板编译，平台按调用方 | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `permissions-probe.js` | 217 | Test-only RN UI. Outside every package publication allowlist. | R378:60 引用；R425:43 引用；文档 R372 | 是：运行需已安装 RN 原生宿主；文件本身不构建 | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `prepare-boot-ios.mjs` | 161 | Simulator-only test-JS copy. Never alters a published/native source or app. | R386:101 引用 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `merge` | 并入共享 runner/graph/build 实现，保留场景 |
| `prepare-core-federation-ios.mjs` | 146 | 实现 run, files, walk, nativeText 所列入口逻辑 | R390:95 引用 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `merge` | 并入共享 runner/graph/build 实现，保留场景 |
| `rspack.app-info.mjs` | 43 | Test-only bundle; never a Production application entry or release config. | 无静态调用方；文档 R368 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `rspack.core-federation.mjs` | 109 | Explicit runtime acceptance configuration; never imported by a product build. | R387:21 引用 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `rspack.main-scene.mjs` | 43 | Test-only bundle; never a Production application entry or release config. | R419:131 引用；文档 R369 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `run-ios-scene-ui.mjs` | 149 | 发布模板/支持资源，由所列消费边界使用 | 无静态调用方；文档 R369 | 原生工具/设备路径线索：iOS（具体分支由调用方选用） | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `security-build.py` | 657 | Build installed-package RN thin shell and exact pre-extraction native controls. | 无静态调用方；文档 R374 | 是：Android/iOS/设备/RN 工具/设备 | no | n/a | `merge` | 并入共享 runner/graph/build 实现，保留场景 |
| `security-probe-harmony-derivation.mjs` | 144 | Test-only audit: the Harmony copy changes only the approved symlink setup limit. | R413:366 引用 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `security-probe.harmony-limited.js` | 463 | H-only derived test copy of shared06ff43e...: one explicit OS fixture setup limit. | R413:132 引用；R433:24 引用 | 是：运行需已安装 RN 原生宿主；文件本身不构建 | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `security-probe.js` | 442 | Test-only RN entry. All storage/crypto operations call the actual native bridge. | R404:724 引用；R407:167 引用；R408:633 引用；R409:647 引用；R410:330 引用；R411:331 引用；R412:333 引用；R413:359 引用；R414:167 引用；R433:20 引用；R434:87 引用；文档 R374 | 是：运行需已安装 RN 原生宿主；文件本身不构建 | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `security-runtime.py` | 904 | Real RN/Hermes Security bridge and same-identity old/new native persistence. | R395:39 引用；R425:75 引用；文档 R374 | 是：Android/iOS/设备/RN 工具/设备 | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `security-store-diagnostic.js` | 107 | Test-only actual final-native wire + OS secure-store string diagnostic. | 无静态调用方 | 是：运行需已安装 RN 原生宿主；文件本身不构建 | no | n/a | `archive` | 已归档（Git 历史，提交待定）；逐文件路径/文件名、npm/Jenkins、清单与目录读取已复核，无现存代码消费 |
| `security-string-diagnostic.js` | 96 | Independent test-only raw bridge diagnostic. Does not relax shared acceptance. | 无静态调用方 | 是：运行需已安装 RN 原生宿主；文件本身不构建 | no | n/a | `archive` | 已归档（Git 历史，提交待定）；逐文件路径/文件名、npm/Jenkins、清单与目录读取已复核，无现存代码消费 |
| `security-upgrade-observer.js` | 158 | Test-only published .0 transport observer. Uses actual raw native methods; | R434:105 引用 | 是：运行需已安装 RN 原生宿主；文件本身不构建 | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `session-public-graphs.py` | 222 | Compile real internal/Production hosts after public Session/Storage migration. | 无静态调用方 | 原生工具/设备路径线索：设备/RN（具体分支由调用方选用） | no | n/a | `merge` | 并入共享 runner/graph/build 实现，保留场景 |
| `session_auth_runtime.py` | 46 | Shared assertions for actual two-process Session authentication observations. | R379:64 引用；R423:61 引用 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |
| `verify-core-federation-ios.py` | 297 | Offline verification of actual iOS OS records; never runs or patches an app. | 无静态调用方 | 无直接 SDK 执行；Node/Python 工具 | no | n/a | `merge` | 手工 runtime/build/探针流程并入受调度平台场景 runner；未列为已通过 CI |

## 附录 B：调用方路径索引

编号用于压缩逐文件表，不省略不同调用方；定位行以本批工作区为准。表中“引用”不能自动等价为执行；文档索引亦不参与运行调用判定。

| 编号 | 文件 |
| --- | --- |
| R001 | `.dockerignore` |
| R002 | `CLAUDE.md` |
| R003 | `CONTRIBUTING.md` |
| R004 | `README.md` |
| R005 | `apps/harmony/README.md` |
| R006 | `apps/harmony/build-production.sh` |
| R007 | `apps/harmony/harmony/entry/src/main/ets/foundation/FoundationAppStoreTargets.ets` |
| R008 | `apps/harmony/harmony/entry/src/test/app-info-lock.test.cjs` |
| R009 | `apps/harmony/harmony/entry/src/test/credential-store.test.cjs` |
| R010 | `apps/harmony/harmony/entry/src/test/files-lock.test.cjs` |
| R011 | `apps/harmony/harmony/entry/src/test/harmony-build-assets.test.cjs` |
| R012 | `apps/harmony/harmony/entry/src/test/harmony-http-library.test.cjs` |
| R013 | `apps/harmony/harmony/entry/src/test/harmony-image-library.test.cjs` |
| R014 | `apps/harmony/harmony/entry/src/test/harmony-resources.test.cjs` |
| R015 | `apps/harmony/harmony/entry/src/test/native-app-info-library.test.cjs` |
| R016 | `apps/harmony/harmony/entry/src/test/native-files-library.test.cjs` |
| R017 | `apps/harmony/harmony/entry/src/test/native-lifecycle-library.test.cjs` |
| R018 | `apps/harmony/harmony/entry/src/test/native-permissions-library.test.cjs` |
| R019 | `apps/harmony/harmony/entry/src/test/native-security-library.test.cjs` |
| R020 | `apps/harmony/harmony/entry/src/test/release-control.test.cjs` |
| R021 | `apps/harmony/harmony/entry/src/test/release-execution.test.cjs` |
| R022 | `apps/harmony/harmony/entry/src/test/release-native-plan.test.cjs` |
| R023 | `apps/harmony/harmony/entry/src/test/release-preparation.test.cjs` |
| R024 | `apps/harmony/harmony/entry/src/test/release-signed-content.test.cjs` |
| R025 | `apps/harmony/harmony/entry/src/test/security-digest.test.cjs` |
| R026 | `apps/harmony/package.json` |
| R027 | `apps/harmony/tooling/build-module-assets.cjs` |
| R028 | `apps/harmony/tooling/build-modules.sh` |
| R029 | `apps/harmony/tooling/build-release-modules.cjs` |
| R030 | `apps/harmony/tooling/debug-fixture.test.cjs` |
| R031 | `apps/harmony/tooling/generate-debug-fixture.cjs` |
| R032 | `apps/harmony/tooling/module-resources.jest.cjs` |
| R033 | `apps/harmony/tooling/native-boot-library.test.cjs` |
| R034 | `apps/harmony/tooling/native-debug-identity.test.cjs` |
| R035 | `apps/harmony/tooling/native-diagnostics.jest.cjs` |
| R036 | `apps/harmony/tooling/native-image-identity.test.cjs` |
| R037 | `apps/harmony/tooling/native-security-library.test.cjs` |
| R038 | `apps/harmony/tooling/native-session-bootstrap.test.mjs` |
| R039 | `apps/harmony/tooling/native-session-library.test.cjs` |
| R040 | `apps/harmony/tooling/release-execution.test.cjs` |
| R041 | `apps/harmony/tooling/runtime-baseline-fixture.cjs` |
| R042 | `apps/harmony/tooling/runtime-baseline-inventory.test.cjs` |
| R043 | `apps/harmony/tooling/runtime-baseline.cjs` |
| R044 | `apps/harmony/tooling/runtime-baseline.test.cjs` |
| R045 | `apps/harmony/tooling/test-release-render-host.sh` |
| R046 | `apps/harmony/tooling/verify-backup-policy.test.py` |
| R047 | `apps/harmony/tooling/verify-debug-fixture.cjs` |
| R048 | `apps/harmony/tooling/verify-resource-hap.py` |
| R049 | `apps/mobile/android/app/src/internal/java/com/boilerplate/FoundationAppStoreTargets.kt` |
| R050 | `apps/mobile/ios/Boilerplate/FoundationAppStoreTargets.h` |
| R051 | `apps/mobile/package.json` |
| R052 | `apps/mobile/rspack.config.mjs` |
| R053 | `apps/mobile/scripts/debug-host.renderer.cjs` |
| R054 | `apps/mobile/scripts/jest.debug-host.config.cjs` |
| R055 | `apps/mobile/scripts/jest.host-acceptance.config.cjs` |
| R056 | `apps/mobile/scripts/jest.host-bootstrap.config.cjs` |
| R057 | `apps/mobile/scripts/jest.host-module-admission.config.cjs` |
| R058 | `apps/mobile/scripts/jest.managed-session-observer.config.cjs` |
| R059 | `apps/mobile/scripts/jest.module-routing.config.cjs` |
| R060 | `apps/mobile/scripts/jest.production-entry.config.cjs` |
| R061 | `apps/mobile/scripts/tsconfig.host-session.json` |
| R062 | `apps/mobile/scripts/tsconfig.release-admission-review.json` |
| R063 | `ci/Jenkinsfile` |
| R064 | `ci/Jenkinsfile.ios-scene` |
| R065 | `ci/Jenkinsfile.package-registry` |
| R066 | `ci/Jenkinsfile.sdk-delivery` |
| R067 | `ci/Jenkinsfile.security` |
| R068 | `docs/development-progress.md` |
| R069 | `docs/foundation-v2/BOM.md` |
| R070 | `docs/foundation-v2/README.md` |
| R071 | `docs/foundation-v2/app-info-integration.md` |
| R072 | `docs/foundation-v2/app-store-integration.md` |
| R073 | `docs/foundation-v2/connectivity-integration.md` |
| R074 | `docs/foundation-v2/consumer-acceptance.md` |
| R075 | `docs/foundation-v2/federation-build-integration.md` |
| R076 | `docs/foundation-v2/federation-core.md` |
| R077 | `docs/foundation-v2/implementation-delivery.md` |
| R078 | `docs/foundation-v2/ios-scene-migration.md` |
| R079 | `docs/foundation-v2/lifecycle-integration.md` |
| R080 | `docs/foundation-v2/maintenance-inventory.md` |
| R081 | `docs/foundation-v2/migration-plan.md` |
| R082 | `docs/foundation-v2/module-protocol-parity.md` |
| R083 | `docs/foundation-v2/native-bridge-contract.md` |
| R084 | `docs/foundation-v2/native-image-integration.md` |
| R085 | `docs/foundation-v2/package-registry.md` |
| R086 | `docs/foundation-v2/permissions-integration.md` |
| R087 | `docs/foundation-v2/product-debug-boundary.md` |
| R088 | `docs/foundation-v2/production-builds.md` |
| R089 | `docs/foundation-v2/public-contracts.md` |
| R090 | `docs/foundation-v2/quick-start.md` |
| R091 | `docs/foundation-v2/reliability-risk-matrix.md` |
| R092 | `docs/foundation-v2/remediation-status.md` |
| R093 | `docs/foundation-v2/runtime-identity.md` |
| R094 | `docs/foundation-v2/security-integration.md` |
| R095 | `docs/foundation-v2/support-and-patches.md` |
| R096 | `docs/foundation-v2/testing-report.md` |
| R097 | `docs/foundation-v2/upgrade-and-troubleshooting.md` |
| R098 | `foundation.bom.json` |
| R099 | `foundation.packages.json` |
| R100 | `ops/Dockerfile` |
| R101 | `ops/Dockerfile.dockerignore` |
| R102 | `ops/compose.yaml` |
| R103 | `package.json` |
| R104 | `packages/foundation-module-policy/jest.config.cjs` |
| R105 | `tests/native/mobile-host/android-candidate-composite-stage.test.mjs` |
| R106 | `tests/native/mobile-host/android-candidate-enrollment-builder.test.mjs` |
| R107 | `tests/native/mobile-host/android-candidate-enrollment-gate.test.mjs` |
| R108 | `tests/native/mobile-host/android-candidate-enrollment-records.test.mjs` |
| R109 | `tests/native/mobile-host/android-candidate-key-provider.test.mjs` |
| R110 | `tests/native/mobile-host/android-deep-link-inbox-bootstrap.test.mjs` |
| R111 | `tests/native/mobile-host/android-deep-link-inbox-crypto.test.mjs` |
| R112 | `tests/native/mobile-host/android-deep-link-inbox-files.test.mjs` |
| R113 | `tests/native/mobile-host/android-deep-link-inbox-key-provider.test.mjs` |
| R114 | `tests/native/mobile-host/android-deep-link-inbox-store-codec.test.mjs` |
| R115 | `tests/native/mobile-host/android-deep-link-inbox-store-p1.test.mjs` |
| R116 | `tests/native/mobile-host/android-deep-link-ingress-codec.test.mjs` |
| R117 | `tests/native/mobile-host/android-enrollment-publication.test.mjs` |
| R118 | `tests/native/mobile-host/android-file-descriptor-ownership.test.mjs` |
| R119 | `tests/native/mobile-host/android-identity.test.mjs` |
| R120 | `tests/native/mobile-host/android-lifecycle-v3-policy.test.mjs` |
| R121 | `tests/native/mobile-host/android-metadata-adapters.test.mjs` |
| R122 | `tests/native/mobile-host/android-network-legacy-composite.test.mjs` |
| R123 | `tests/native/mobile-host/android-prepared-commit.test.mjs` |
| R124 | `tests/native/mobile-host/android-recoverable-commit.test.mjs` |
| R125 | `tests/native/mobile-host/android-retained-commit.test.mjs` |
| R126 | `tests/native/mobile-host/android-retained-composite.test.mjs` |
| R127 | `tests/native/mobile-host/android-schema3-attach.test.mjs` |
| R128 | `tests/native/mobile-host/android-session-v3-persistence.test.mjs` |
| R129 | `tests/native/mobile-host/candidate-commitment-native.test.mjs` |
| R130 | `tests/native/mobile-host/candidate-commitment-reference.test.mjs` |
| R131 | `tests/native/mobile-host/deep-link-inbox-store-journal.test.mjs` |
| R132 | `tests/native/mobile-host/ios-deep-link-inbox-bootstrap.test.mjs` |
| R133 | `tests/native/mobile-host/ios-deep-link-inbox-crypto.test.mjs` |
| R134 | `tests/native/mobile-host/ios-deep-link-inbox-default-acl-writer.test.mjs` |
| R135 | `tests/native/mobile-host/ios-deep-link-inbox-files.test.mjs` |
| R136 | `tests/native/mobile-host/ios-deep-link-inbox-head.test.mjs` |
| R137 | `tests/native/mobile-host/ios-deep-link-inbox-journal.test.mjs` |
| R138 | `tests/native/mobile-host/ios-deep-link-inbox-key-provider.test.mjs` |
| R139 | `tests/native/mobile-host/ios-deep-link-inbox-prepared.test.mjs` |
| R140 | `tests/native/mobile-host/ios-deep-link-inbox-store-codec.test.mjs` |
| R141 | `tests/native/mobile-host/ios-deep-link-inbox-store-p1.test.mjs` |
| R142 | `tests/native/mobile-host/ios-deep-link-ingress-codec.test.mjs` |
| R143 | `tests/native/mobile-host/ios-lifecycle-policy.test.mjs` |
| R144 | `tests/native/mobile-host/key-possession-native.test.mjs` |
| R145 | `packages/foundation-native-debug/package.json` |
| R146 | `tests/native/mobile-host/session-deep-link-commit-p1.test.mjs` |
| R147 | `tests/native/mobile-host/session-payload-native.test.mjs` |
| R148 | `packages/foundation-native-debug/test-cases/android-candidate-key-provider-source-r2.json` |
| R149 | `packages/foundation-native-debug/test-cases/android-candidate-key-provider-source-r3.json` |
| R150 | `packages/foundation-native-debug/test-cases/android-candidate-key-provider-source.json` |
| R151 | `packages/foundation-native-debug/test-cases/candidate-commitment-native-source.json` |
| R152 | `packages/foundation-native-debug/test-cases/candidate-commitment-reference-source.json` |
| R153 | `packages/foundation-native-debug/test-cases/key-possession-native-source.json` |
| R154 | `packages/foundation-native-debug/test-cases/session-payload-native-source.json` |
| R155 | `tests/native/mobile-host/test-tools/DeepLinkInboxJournalIOSRunner.mm` |
| R156 | `tests/native/mobile-host/test-tools/DeepLinkInboxKeyProviderIOSRunner.mm` |
| R157 | `tests/native/mobile-host/test-tools/DeepLinkInboxStoreJournalIOSRunner.mm` |
| R158 | `tests/native/mobile-host/test-tools/c05-ios-inbox-prepared-reference.mjs` |
| R159 | `packages/foundation-native-debug/test-tools/c05-s4-p1-commit-reference.mjs` |
| R160 | `tests/native/mobile-host/test-tools/c05-s4-p1-files-cut-driver.py` |
| R161 | `tests/native/mobile-host/test-tools/c05-s4-p1-v2-reference.mjs` |
| R162 | `tests/native/mobile-host/test-tools/generate-c05-inbox-bootstrap-v1.mjs` |
| R163 | `tests/native/mobile-host/test-tools/generate-c05-inbox-crypto-v1.mjs` |
| R164 | `tests/native/mobile-host/test-tools/generate-c05-ios-inbox-head-v1.mjs` |
| R165 | `tests/native/mobile-host/test-tools/generate-candidate-commitment-fixtures.mjs` |
| R166 | `tests/native/mobile-host/test-tools/generate-key-possession-v1-fixtures.mjs` |
| R167 | `tests/native/mobile-host/test-tools/generate-session-payload-v3-fixtures.mjs` |
| R168 | `tests/native/mobile-host/metadata/ios-candidate-enrollment-formal.test.mjs` |
| R169 | `tests/native/mobile-host/metadata/ios-candidate-enrollment-gate.test.mjs` |
| R170 | `tests/native/mobile-host/metadata/ios-candidate-enrollment-publication.test.mjs` |
| R171 | `tests/native/mobile-host/metadata/ios-candidate-key-enrollment.test.mjs` |
| R172 | `tests/native/mobile-host/metadata/ios-candidate-retained-commit.test.mjs` |
| R173 | `tests/native/mobile-host/metadata/ios-network-legacy-composite.test.mjs` |
| R174 | `tests/native/mobile-host/metadata/ios-prepared-commit.test.mjs` |
| R175 | `tests/native/mobile-host/metadata/ios-schema3-attach-caller.test.mjs` |
| R176 | `tests/native/mobile-host/metadata/ios-schema3-attach.test.mjs` |
| R177 | `tests/native/mobile-host/metadata/ios-session-v3-persistence.test.mjs` |
| R178 | `packages/foundation-native-network/native-fenced.test.mjs` |
| R179 | `packages/foundation-native-permissions/harmony/README.md` |
| R180 | `packages/foundation-native-permissions/tests/inspect-products.py` |
| R181 | `packages/foundation-native-session/tests/android-full-owner.test.mjs` |
| R182 | `packages/foundation-native-session/tests/run-native-harnesses.mjs` |
| R183 | `tests/contracts/protocol-vectors/README.md` |
| R184 | `tests/contracts/protocol-vectors/generate.mjs` |
| R185 | `tests/contracts/protocol-vectors/parity.test.mjs` |
| R186 | `tests/contracts/protocol-vectors/platform-publication.test.mjs` |
| R187 | `packages/tooling/accept-config-recovery.mjs` |
| R188 | `packages/tooling/accept-config-recovery.test.mjs` |
| R189 | `packages/tooling/accept-host-connectivity.test.mjs` |
| R190 | `packages/tooling/accept-host-upgrade.mjs` |
| R191 | `packages/tooling/accept-host-upgrade.test.mjs` |
| R192 | `packages/tooling/accept-managed-host.test.mjs` |
| R193 | `packages/tooling/accept-mobile-diagnostics.mjs` |
| R194 | `packages/tooling/accept-release-cancellation.mjs` |
| R195 | `packages/tooling/accept-release-cancellation.test.mjs` |
| R196 | `packages/tooling/accept-release-health.mjs` |
| R197 | `packages/tooling/accept-release-health.test.mjs` |
| R198 | `packages/tooling/build-modules.mjs` |
| R199 | `packages/tooling/check-module-manifests.mjs` |
| R200 | `packages/tooling/check-modules.mjs` |
| R201 | `packages/tooling/ci-foundation.mjs` |
| R202 | `packages/tooling/ci-foundation.test.mjs` |
| R203 | `packages/tooling/ci-ios-artifact-actual.test.mjs` |
| R204 | `packages/tooling/ci-ios-artifact.mjs` |
| R205 | `packages/tooling/ci-ios-artifact.test.mjs` |
| R206 | `packages/tooling/ci-source-fonts.test.mjs` |
| R207 | `packages/tooling/ci-source-scope.test.mjs` |
| R208 | `packages/tooling/compile-app-store-targets.test.mjs` |
| R209 | `packages/tooling/compile-host-acceptance.mjs` |
| R210 | `packages/tooling/config-diagnostic-server.test.mjs` |
| R211 | `packages/tooling/create-module.mjs` |
| R212 | `packages/tooling/create-project-pods.mjs` |
| R213 | `packages/tooling/create-project-prepare.mjs` |
| R214 | `packages/tooling/federation-build-inputs.test.mjs` |
| R215 | `packages/tooling/federation-shared-compile.mjs` |
| R216 | `packages/tooling/federation-shared.test.mjs` |
| R217 | `packages/tooling/fixtures/rn084-prebuilt-cache/React-Core-prebuilt.podspec.json` |
| R218 | `packages/tooling/fixtures/rn084-prebuilt-cache/ReactNativeDependencies.podspec.json` |
| R219 | `packages/tooling/foundation-verification-plan.mjs` |
| R220 | `packages/tooling/foundation-verification-plan.test.mjs` |
| R221 | `packages/tooling/generate-module-manifests.mjs` |
| R222 | `packages/tooling/host-acceptance.mjs` |
| R223 | `packages/tooling/host-acceptance.test.mjs` |
| R224 | `packages/tooling/host-module-declarations.mjs` |
| R225 | `packages/tooling/host-module-declarations.test.mjs` |
| R226 | `packages/tooling/ios-candidate-key-signing-actual.test.mjs` |
| R227 | `packages/tooling/ios-candidate-key-signing-gate.test.mjs` |
| R228 | `packages/tooling/jest.ui-host.config.cjs` |
| R229 | `packages/tooling/module-build-receipt.mjs` |
| R230 | `packages/tooling/module-build-receipt.test.mjs` |
| R231 | `packages/tooling/module-definitions.test.mjs` |
| R232 | `packages/tooling/module-host-acceptance-cli.mjs` |
| R233 | `packages/tooling/module-host-acceptance-files.test.mjs` |
| R234 | `packages/tooling/module-host-acceptance-lifecycle.mjs` |
| R235 | `packages/tooling/module-host-acceptance-lifecycle.test.mjs` |
| R236 | `packages/tooling/ops-age-backup.mjs` |
| R237 | `packages/tooling/ops-age-backup.test.mjs` |
| R238 | `packages/tooling/ops-age-fixture.mjs` |
| R239 | `packages/tooling/ops-age-image/Dockerfile` |
| R240 | `packages/tooling/ops-age-image/ci.mjs` |
| R241 | `packages/tooling/ops-age-image/ci.test.mjs` |
| R242 | `packages/tooling/ops-age-image/inputs.json` |
| R243 | `packages/tooling/ops-age-image/prepare.mjs` |
| R244 | `packages/tooling/ops-age-image/public-runtime.test.mjs` |
| R245 | `packages/tooling/ops-age-image/test-entrypoint.mjs` |
| R246 | `packages/tooling/ops-age-optin.test.mjs` |
| R247 | `packages/tooling/ops-check.mjs` |
| R248 | `packages/tooling/ops-deployment.test.mjs` |
| R249 | `packages/tooling/ops-health.test.mjs` |
| R250 | `packages/tooling/ops-rotation.mjs` |
| R251 | `packages/tooling/ops-supervisor.mjs` |
| R252 | `packages/tooling/patch-react-native-prebuilt-cache.mjs` |
| R253 | `packages/tooling/patch-react-native-swiftui.mjs` |
| R254 | `packages/tooling/patch-react-native-swiftui.test.mjs` |
| R255 | `packages/tooling/prebuilt-cache.test.mjs` |
| R256 | `packages/tooling/react-native-084-prebuilt-cache.patch.json` |
| R257 | `packages/tooling/react-native-084-swiftui.patch.json` |
| R258 | `packages/tooling/release-diagnostic-server.test.mjs` |
| R259 | `packages/tooling/runtime-baseline.mjs` |
| R260 | `packages/tooling/runtime-baseline.test.mjs` |
| R261 | `packages/tooling/runtime-fixture-inputs.mjs` |
| R262 | `packages/tooling/runtime-fixture-inputs.test.mjs` |
| R263 | `packages/tooling/session-network-report.test.mjs` |
| R264 | `packages/tooling/sign-ios-simulator.mjs` |
| R265 | `packages/tooling/sign-ios-simulator.test.mjs` |
| R266 | `packages/tooling/test-tools/module-host-acceptance-fixture.mjs` |
| R267 | `packages/tooling/tests/c05-android-inbox-head-native-runner.mjs` |
| R268 | `packages/tooling/tests/c05-android-inbox-head-native.test.mjs` |
| R269 | `packages/tooling/tests/c05-android-inbox-head-reference.mjs` |
| R270 | `packages/tooling/tests/c05-android-inbox-journal-native-runner.mjs` |
| R271 | `packages/tooling/tests/c05-android-inbox-journal-native.test.mjs` |
| R272 | `packages/tooling/tests/c05-android-inbox-journal-reference.mjs` |
| R273 | `packages/tooling/tests/c05-android-inbox-prepared-native-runner.mjs` |
| R274 | `packages/tooling/tests/c05-android-inbox-prepared-native.test.mjs` |
| R275 | `packages/tooling/tests/c05-android-inbox-prepared-reference.mjs` |
| R276 | `packages/tooling/upgrade-diagnostic-server.test.mjs` |
| R277 | `packages/tooling/verify-foundation.mjs` |
| R278 | `services/package-registry/config.yaml` |
| R279 | `services/package-registry/package.json` |
| R280 | `tools/artifacts-retention/retain.py` |
| R281 | `tools/artifacts-retention/test_retain.py` |
| R282 | `tools/delivery/archive-immutability.test.mjs` |
| R283 | `tools/delivery/audit-foundation.mjs` |
| R284 | `tools/delivery/bom.mjs` |
| R285 | `tools/delivery/bom.test.mjs` |
| R286 | `tools/delivery/boot-fixtures.mjs` |
| R287 | `tools/delivery/boot-fixtures.test.mjs` |
| R288 | `tools/delivery/build-packages.mjs` |
| R289 | `tools/delivery/build-tool-boundary.mjs` |
| R290 | `tools/delivery/build-tool-boundary.test.mjs` |
| R291 | `tools/delivery/check-packages.mjs` |
| R292 | `tools/delivery/consumer-config-upgrade.test.mjs` |
| R293 | `tools/delivery/consumer-native-check.mjs` |
| R294 | `tools/delivery/consumer-smoke.mjs` |
| R295 | `tools/delivery/consumer-supplied.test.mjs` |
| R296 | `tools/delivery/core-public-boundary.mjs` |
| R297 | `tools/delivery/core-public-boundary.test.mjs` |
| R298 | `tools/delivery/delivery.test.mjs` |
| R299 | `tools/delivery/dependency-subpaths.test.mjs` |
| R300 | `tools/delivery/external-dependencies.test.mjs` |
| R301 | `tools/delivery/image-consumer-check.mjs` |
| R302 | `tools/delivery/multi-source.test.mjs` |
| R303 | `tools/delivery/native-bridge-contract.mjs` |
| R304 | `tools/delivery/native-bridge-contract.test.mjs` |
| R305 | `tools/delivery/pack-packages.mjs` |
| R306 | `tools/delivery/run-tests.mjs` |
| R307 | `tools/delivery/session-fixtures.mjs` |
| R308 | `tools/delivery/session-fixtures.test.mjs` |
| R309 | `tools/delivery/session-public-boundary.mjs` |
| R310 | `tools/delivery/session-public-boundary.test.mjs` |
| R311 | `tools/delivery/test-patterns.json` |
| R312 | `tools/delivery/test-runner.test.mjs` |
| R313 | `tools/delivery/upgrade-consumer-check.mjs` |
| R314 | `tools/delivery/vendor-publication.test.mjs` |
| R315 | `tools/delivery/versioned-documents.test.mjs` |
| R316 | `tests/consumers/native-consumer/ACCEPTANCE.md` |
| R317 | `tests/consumers/native-consumer/NATIVE-ACCEPTANCE.md` |
| R318 | `tools/native-consumer/README.md` |
| R319 | `tools/native-consumer/base-templates.mjs` |
| R320 | `tests/consumers/native-consumer/boot-consumer-tools.test.mjs` |
| R321 | `tests/consumers/native-consumer/boot-fixture/FoundationFreshBootPolicy.mm` |
| R322 | `tests/consumers/native-consumer/boot-installed-consumer.py` |
| R323 | `tests/consumers/native-consumer/boot-policy.test.mjs` |
| R324 | `tests/consumers/native-consumer/boot-swift-startup.test.mjs` |
| R325 | `tools/native-consumer/federation-templates.mjs` |
| R326 | `tools/native-consumer/foundation-harmony-templates.mjs` |
| R327 | `tests/consumers/native-consumer/foundation-module-storage.test.mjs` |
| R328 | `tests/consumers/native-consumer/foundation-profiles.test.mjs` |
| R329 | `tools/native-consumer/generate.mjs` |
| R330 | `tests/consumers/native-consumer/generate.test.mjs` |
| R331 | `tests/consumers/native-consumer/installed-cli.test.mjs` |
| R332 | `tests/consumers/native-consumer/ios-scene-wiring.test.mjs` |
| R333 | `tools/native-consumer/package.json` |
| R334 | `tests/consumers/native-consumer/run-session-native-regressions.mjs` |
| R335 | `tests/consumers/native-consumer/session-installed-runtime.py` |
| R336 | `tests/consumers/native-consumer/session-ios-installed-runtime.py` |
| R337 | `tests/consumers/native-consumer/session-runtime-fixture/SessionRuntimeHost.mm` |
| R338 | `tools/native-consumer/templates/federation/bundle-remote.mjs` |
| R339 | `tools/native-consumer/templates/harmony/README.md` |
| R340 | `tools/native-consumer/templates/harmony/entry/build-profile.json5` |
| R341 | `tools/native-consumer/templates/harmony/entry/src/main/cpp/CMakeLists.txt` |
| R342 | `tools/native-consumer/templates/harmony/entry/src/main/module.json5` |
| R343 | `tools/native-consumer/templates/tsconfig.json` |
| R344 | `tests/consumers/native-consumer/verify-federation-android-release.mjs` |
| R345 | `tests/consumers/native-consumer/verify-federation-native-postflight.mjs` |
| R346 | `tests/consumers/native-consumer/verify-federation-native.mjs` |
| R347 | `tests/consumers/native-consumer/verify-federation-native.test.mjs` |
| R348 | `tests/consumers/native-consumer/verify-federation.mjs` |
| R349 | `tests/consumers/native-consumer/verify-federation.test.mjs` |
| R350 | `tests/consumers/native-consumer/verify-foundation-installed.mjs` |
| R351 | `tests/consumers/native-consumer/verify-installed.mjs` |
| R352 | `tools/native-format/README.md` |
| R353 | `tools/native-format/files.json` |
| R354 | `tests/consumers/registry/node-consumers.mjs` |
| R355 | `tests/consumers/registry/node-consumers.test.mjs` |
| R356 | `tools/registry/provision.mjs` |
| R357 | `tools/registry/start.mjs` |
| R358 | `tests/consumers/registry/test-state.test.mjs` |
| R359 | `tests/consumers/registry/upgrade.mjs` |
| R360 | `tests/consumers/registry/verify.mjs` |
| R361 | `tools/release-boundary/fixtures/ios-scene/README.md` |
| R362 | `tools/release-boundary/harmony-runtime-inventory.test.mjs` |
| R363 | `tools/release-boundary/ios-scene.test.mjs` |
| R364 | `tools/release-boundary/js-graph.test.mjs` |
| R365 | `tools/release-boundary/test_inventory.py` |
| R366 | `tools/runtime-acceptance/APP-STORE.md` |
| R367 | `tools/runtime-acceptance/CORE_FEDERATION.md` |
| R368 | `tools/runtime-acceptance/IOS_APP_INFO.md` |
| R369 | `tools/runtime-acceptance/IOS_SCENE.md` |
| R370 | `tools/runtime-acceptance/IOS_SCENE_CONSUMER.md` |
| R371 | `tools/runtime-acceptance/LIFECYCLE.md` |
| R372 | `tools/runtime-acceptance/PERMISSIONS.md` |
| R373 | `tools/runtime-acceptance/README.md` |
| R374 | `tools/runtime-acceptance/SECURITY.md` |
| R375 | `tools/runtime-acceptance/android-app-info-boundaries.test.py` |
| R376 | `tools/runtime-acceptance/android-app-info.py` |
| R377 | `tools/runtime-acceptance/android-app-store-default.py` |
| R378 | `tools/runtime-acceptance/android-permissions.py` |
| R379 | `tools/runtime-acceptance/android-session-runtime.py` |
| R380 | `tools/runtime-acceptance/app-store-harmony-consumer.py` |
| R381 | `tools/runtime-acceptance/app-store-harmony-followup.py` |
| R382 | `tools/runtime-acceptance/app-store-installed-consumer.py` |
| R383 | `tools/runtime-acceptance/boot-native-runtime.py` |
| R384 | `tools/runtime-acceptance/boot-native-tools.test.mjs` |
| R385 | `tools/runtime-acceptance/boot-public-graphs.py` |
| R386 | `tools/runtime-acceptance/build-boot-native-probes.py` |
| R387 | `tools/runtime-acceptance/build-core-federation.py` |
| R388 | `tools/runtime-acceptance/build-ios-app-info-probes.py` |
| R389 | `tools/runtime-acceptance/build-mobile-config-upgrade.py` |
| R390 | `tools/runtime-acceptance/core-federation-runtime.py` |
| R391 | `tools/runtime-acceptance/create-federation-ios-ui-runner.rb` |
| R392 | `tools/runtime-acceptance/create-ios-scene-ui-runner.rb` |
| R393 | `tools/runtime-acceptance/create-permissions-ios-ui-runner.rb` |
| R394 | `tools/runtime-acceptance/federation-native-android.py` |
| R395 | `tools/runtime-acceptance/federation-native-ios.py` |
| R396 | `tools/runtime-acceptance/harmony-boot-build.py` |
| R397 | `tools/runtime-acceptance/harmony-boot-runtime.py` |
| R398 | `tools/runtime-acceptance/harmony-lifecycle-build.py` |
| R399 | `tools/runtime-acceptance/harmony-lifecycle-consumer.py` |
| R400 | `tools/runtime-acceptance/harmony-lifecycle-final.py` |
| R401 | `tools/runtime-acceptance/harmony-lifecycle-runtime.py` |
| R402 | `tools/runtime-acceptance/harmony-permissions-build.py` |
| R403 | `tools/runtime-acceptance/harmony-security-bom-diagnostic.py` |
| R404 | `tools/runtime-acceptance/harmony-security-build.py` |
| R405 | `tools/runtime-acceptance/harmony-security-codec-diagnostic.py` |
| R406 | `tools/runtime-acceptance/harmony-security-diagnostic.py` |
| R407 | `tools/runtime-acceptance/harmony-security-runtime.py` |
| R408 | `tools/runtime-acceptance/harmony-security-upgrade-build.py` |
| R409 | `tools/runtime-acceptance/harmony-security-upgrade-phase.py` |
| R410 | `tools/runtime-acceptance/harmony-security-upgrade-runtime-r3.py` |
| R411 | `tools/runtime-acceptance/harmony-security-upgrade-runtime-r4.py` |
| R412 | `tools/runtime-acceptance/harmony-security-upgrade-runtime-r5.py` |
| R413 | `tools/runtime-acceptance/harmony-security-upgrade-runtime-r6.py` |
| R414 | `tools/runtime-acceptance/harmony-security-upgrade-runtime.py` |
| R415 | `tools/runtime-acceptance/harmony-session-build.py` |
| R416 | `tools/runtime-acceptance/history/harmony-lifecycle-consumer-prerelease.py.txt` |
| R417 | `tools/runtime-acceptance/history/harmony-lifecycle-runtime-r3b.py` |
| R418 | `tools/runtime-acceptance/ios-app-info-tools.test.mjs` |
| R419 | `tools/runtime-acceptance/ios-main-scene-run.mjs` |
| R420 | `tools/runtime-acceptance/ios-scene-consumer.py` |
| R421 | `tools/runtime-acceptance/ios-scene-native-faults.mjs` |
| R422 | `tools/runtime-acceptance/ios-scene-url-request.mjs` |
| R423 | `tools/runtime-acceptance/ios-session-runtime.py` |
| R424 | `tools/runtime-acceptance/lifecycle-runtime.py` |
| R425 | `tools/runtime-acceptance/permissions-ios-runtime.py` |
| R426 | `tools/runtime-acceptance/prepare-boot-ios.mjs` |
| R427 | `tools/runtime-acceptance/prepare-core-federation-ios.mjs` |
| R428 | `tools/runtime-acceptance/rspack.app-info.mjs` |
| R429 | `tools/runtime-acceptance/rspack.core-federation.mjs` |
| R430 | `tools/runtime-acceptance/rspack.main-scene.mjs` |
| R431 | `tools/runtime-acceptance/run-ios-scene-ui.mjs` |
| R432 | `tools/runtime-acceptance/security-build.py` |
| R433 | `tools/runtime-acceptance/security-probe-harmony-derivation.mjs` |
| R434 | `tools/runtime-acceptance/security-runtime.py` |
| R435 | `tools/runtime-acceptance/session-public-graphs.py` |
| R436 | `tools/runtime-acceptance/verify-core-federation-ios.py` |
