# @foundation/app-upgrade · B12/C30

独立可信宿主升级策略与React引导，复用现有ConfigClient P256/scope/TTL/revision/integrity/secure floor；对模块加载只提供可接线的准入与有界任务合同，没有修改正式Host或提供原生商店实现。

## 生产接口

`createAppUpgradeClient(options)`：现有ConfigOptions的scope/trustedKeyIds/digest/verifier/integrity/store/transport/now/timeout/signal，加编译catalog、`expectedHostAppId`、真实NativeAppInfo的host `{appId,platform,hostVersion,buildId}`及可选openAppStore/deferMs/openTimeoutMs/entryTimeoutMs。固定声明由包生成，不能从服务动态学习允许字段。

逻辑scope.appId与真实package/bundle ID可能不同；expectedHostAppId必须宿主编译值，不能从远端补全。hostVersion接收合法1/1.0/1.0.0规范化，buildId接收规范十进制安全整数字符串。非数字build/版本标签/错误AppInfo必须由host稳定失败UI+恢复入口兜底，不降级忽略build。

持久scopeKey为SHA256(canonical `{domain:'foundation-app-upgrade-v1',scope,declarationSha256}`)，与C29即使相同scope/声明也不同；服务signed declaration digest保持普通SHA256不改P256协议。生产store可复用NativeConfigStore实现，但必须独立adapter实例，以及 **app-upgrade-enrollment-v1/app-upgrade-watermark-v1** 安全provider namespace，key仍绑定完整scopeKey+AppInfo.installationId；不要复用或清除C29的secure记录。ConfigIntegrity同样使用升级隔离namespace，逐次验旧seal与原签名。memory/test HMAC不算原生安全持久证据。

接口返回：`scopeKey/snapshot/subscribe/refresh/recoverTrusted/canEnterModules/runModuleEntry/open/cancelOpening/defer/dismiss/dispose`。

| 状态        | 模块准入与界面                                                                   |
| ----------- | -------------------------------------------------------------------------------- |
| current     | 当前真实host版本与build均满足建议；准入                                          |
| optional    | 满足最低但任一建议较新；准入，建议可延期/本次取消                                |
| mandatory   | 任一最低版本/build未满足；业务入口阻断，不能通过取消/延期放行                    |
| unavailable | 无可信策略、签名/声明/作用域/乱序/TTL/存储异常；业务阻断，重试与内置恢复保持可达 |
| disposed    | scope/owner结束；取消owned工作，不可复活                                         |

离线且未过期的最后可信cache仍逐次P256+seal+floor复验，minimum继续阻断；过期/缺坏文件/合法旧文件replay仍阻断，不从默认值恢复下载。`recoverTrusted()`只显式联网复验配置，沿用secure floor-first CAS合同，低revision/缺enrollment或floor绝不重建。服务旧备份不能解除mandatory。恢复为**更高有效revision**且明确降低最低版本是合法新政策，不回退持久revision。

推荐延期默认1小时（1ms—24h），只在当前客户端会话/同revision有效；取消本次提醒同样会话内保持，较高revision重新展示。没有自动系统弹窗、没有持久化无签名“已升级/已兼容”标志；冷启动新会话可再次建议，不承诺跨重启的用户偏好保存。页面只是受控inline引导，host应复用唯一owner/client，不能每个render创建新client。

`runModuleEntry(work,signal?)`在调用及物理派发前/后同步检查完整信任状态，单次派发无自动bundle retry；expiry/新revision/dispose中止signal并拒绝迟到结果。默认15s（1..60s），最多8个未物理settle的任务，逻辑timeout不能腾出物理quota。资源与实际SDK票据取消仍由host负责；本函数不能撤销已执行的顶层JS/已healthy ticket，也不是实际React mount gate。

## HTTP 与打开能力

`createUpgradeTransport({endpoint,credentialProvider,request,allowLoopbackHttp?})`使用固定编译HTTPS endpoint，internal明确选项才允许loopback HTTP。每次请求注入当前有限TTL安全credential；scope决定路径，bearer只在header，不返回/UI/log/URI。request注入现有跨端network adapter，数据仍由ConfigClient验P256。API命名路径参照 [自部署服务](../../services/app-upgrade-api/README.md)。

`createNativeAppStoreOpener(binding?,compiledCatalog)`：缺方法返回undefined，controller显示`upgrade-native-unsupported`，没有普通Linking隐式降级。冻结native请求：

```ts
binding.openAppStore({
  protocolVersion: 1,
  appId,
  binaryAppId,
  environment,
  platform,
  channel,
  targetId,
  uri, // 全部来自精确匹配编译catalog
}); // => {schemaVersion:1,opened:true,platform,channel,targetId}
```

原生必须再对自身platform/package与编译allowlist逐字段比对，使用对应OS打开发行渠道接口，OS实际接受请求才ack；拒绝/unsupported稳定码。`opened:true`只表示OS接受请求，不证明页面可达、下载完成、已安装、host满足最低版本。controller不会因此重新开启禁止的模块。默认打开10s（1..60s）、最多1物理操作；取消不能撤销已发生OS副作用，但迟到ack不能显示成功或改变准入。失败允许用户重试/recovery；raw native/provider错误被脱敏。

`<UpgradeGuide client={client} onRecovery={hostBuiltInRecovery}/>`使用稳定external-store snapshot，真实按钮处理打开/取消/延期/检查，显示稳定错误，不自动打开或自动下载。mandatory无取消政策按钮，打开能力缺失有明确文案；所有阻断状态保留内置恢复按钮。Guide不是宿主升级事务负责人，不markHealthy。

渠道原始文档核验2026-10-14：[Android官方Google Play](https://developer.android.com/distribute/marketing-tools/linking-to-google-play.html)确认HTTPS listing及指定Play package；[Apple QA1629](https://developer.apple.com/library/archive/qa/qa1629/_index.html)确认UIApplication/SKStoreProductViewController与官方HTTPS listing。当前public allowlist只采用这些精确格式，iOS storeID与bundle对应关系由可信发行配置明确维护。Harmony官方store-productview页面本轮正文不可读，公开scheme没有加入；内部静态HTTPS可登记，仍等待实际原生能力/设备渠道验收。

## Root 接线任务

1. 宿主完整scope/session owner创建唯一upgrade client，真实AppInfo不可用时先安全阻断；独立NativeSecurity namespace+NativeConfigStore，不污染C29 floor。dispose旧账户/环境owner，新scope再初始化。
2. Release/static/debug/installation入口在metadata/bundle fetch前检查upgrade准入，组合A+B整体阻断，不能下载失败后无限重试。加载中subscribe禁止新入口并取消owned下载/安装票据；每次异步setState、真实render/onReady/healthy仍与已有module-policy gate及票据负责人同步复核。
3. running policy变化需要真实unmount、owned resource cleanup与fresh realm指引；不能声称已经卸载顶层JS。host-recovery及安全页不走业务module gate，错误/离线也可达。
4. 注册真正A/I/H native openAppStore allowlist/能力，验证OS拒绝与缺失商店、目标正确与错误渠道、取消、offline、外链失败后仍closed、真实升级后二次AppInfo检查。当前包与模拟Host测试均不算设备已打开。

## 验证

```sh
NODE24 --test packages/foundation-app-upgrade/upgrade.test.ts services/app-upgrade-api/service.test.mjs
NODE24 apps/mobile/node_modules/jest/bin/jest.js --config packages/foundation-app-upgrade/jest.config.cjs --runInBand --silent
NODE24 apps/mobile/node_modules/typescript/bin/tsc -p packages/foundation-app-upgrade/tsconfig.tests.json
NODE24 apps/mobile/node_modules/typescript/bin/tsc -p packages/foundation-app-upgrade/tsconfig.react.json
# cwd packages/foundation-app-upgrade
NODE24 ../../apps/mobile/node_modules/eslint/bin/eslint.js src
```

NODE24为 `/Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node`。23 Node（15共享，8服务/主机FS）+4 React caller通过，严格TS/typechecked ESLint/React hooks与Prettier检查。主机TestFiles是真实FS/POSIX flock，但secure provider是独立测试HMAC；不冒称NativeSecurity/设备高水位。B12来源未接Host/native/主verifier，B11APK/App不包含本实现。
