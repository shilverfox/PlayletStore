# Federation 的 Core 共享合同

本合同用于 Android／iOS 的 Repack module-acceptance 构建。Harmony 继续使用 Metro owner 去重；移动端 Production 的独立入口不因此获得动态模块支持或 Production runtime 身份认证。

| 项目                     | 宿主           | 远程模块                         |
| ------------------------ | -------------- | -------------------------------- |
| Core 版本                | `0.1.0-next.0` | 精确要求同版本                   |
| 提供实现                 | 宿主提供       | `import: false`，无本地 fallback |
| singleton／strictVersion | 均为 true      | 均为 true                        |
| eager                    | true           | false                            |

React／React Native 的已有共享策略保持原值。构建工具实际解析公开 `@foundation/core` 入口，并核对其所属包的名称和版本；不接受仅声明版本而实际解析另一个包。

当前 R27 实现为 `@foundation/federation-build@0.1.0-next.3`，主 [Rspack 配置](../../apps/mobile/rspack.config.mjs) 委托公开工厂；[旧共享入口](../../packages/tooling/federation-shared.mjs) 仅兼容转发。薄壳生成器当前为 `.37`；原 `.5` 首次增加显式可选 Federation 模式，使用真实安装依赖，见[独立接入指南](federation-build-integration.md)。工具交付、JS 编译与设备验收分别记录；本页原生探针仍是第 22 批的执行截点。

## 拒绝与恢复

`singleton` 单独使用不会保证版本拒绝。实际 MF 2.9.1 在不严格检查时可能告警后继续使用已选版本；缺少宿主 provider 而存在本地 fallback 时，也可能使用另一份实现。因此必须同时保留上表中的 provider、版本和 fallback 约束。

原始 `loadRemote` 不能被假定为总是通过 Promise rejection 报错。实际 RN 中的版本冲突可能经过错误钩子后返回空值，并进入 RN 全局错误处理；这种情况下需要替换 JS realm／重启。不得把任意空值当作已验证的版本拒绝，也不得把错误 UI 等同于无损恢复。

正常产品路径应先执行签名清单、runtimeId、basePackageFingerprint 和依赖准入，再交给 ScriptManager 执行；不能直接用未经准入的远程地址试探 MF。现有 ReleaseHost／DebugHost 还检查返回模块及其身份，fallback 页面或空返回值不能作为健康确认。本批的直接 MF 负例刻意检查底层行为，不替代完整授权、健康确认或回退验收。

共享策略与实际 fallback 插件字节均已进入构建身份、共享指纹和模块收据。策略变化必须重建模块和签名清单；旧收据校验失败不会重写为新输入。Node／portable 安装器专项使用仍有效的旧签名，验证更换共享合同后在下载前拒绝，初始为空的激活指针未改变；该测试不替代设备发布流程。

## 可复跑验证

Node 24 下，纯配置测试只需根工作区依赖及已构建的公开 Core：

```sh
node --test packages/tooling/federation-shared.test.mjs
node --test packages/tooling/runtime-baseline.test.mjs packages/tooling/module-build-receipt.test.mjs
```

第二条默认仅授予 portable／fixture 资格；实际移动工具链输入断言通过 `npm run delivery:native -- --suite packages/tooling/runtime-baseline.test.mjs` 显式执行，并需正常生成 Android／iOS 输入。实际容器编译另需 `apps/mobile` 已锁定的 Repack 工具链，输出目录必须使用新的绝对路径：

```sh
node packages/tooling/federation-shared-compile.mjs --output /absolute/new-directory
```

该工具运行真正的 Repack／Rspack Node 容器，验证构造器、错误身份及版本冲突；它关闭 Node fixture 不适用的默认原生 runtime 插件，不作为 RN／Hermes／ScriptManager 证据。设备探针与证据范围另见 [整改看板](remediation-status.md)。SDK CI 运行纯配置测试，三端工具链 CI 增加独立编译门禁；配置变更不等于远端 runner 已部署或执行。

历史失败、当前输入及实际产物见 [本批验收](../../artifacts/foundation-v2/core-federation/verification.json)。
