# C07 / C10 环境与会话共享核心

状态：首批纯 TS 实现及故障测试完成，未完成原生安全存储、环境切换 UI 或三端运行验收。

## 环境 API

`validateEnvironmentConfig(input, policy)` 严格允许 environmentId/endpoints 字段。policy 是随宿主构建的可信配置，包含 mode、releaseEnvironmentId 和 allowed（环境→具名端点）。发行模式固定环境和完整端点集合，要求 HTTPS；所有模式禁止 URL 用户密码、query、fragment，未知字段拒绝。内部模式也只能使用预先列入 allowed 的端点。返回深冻结公开配置，不接收凭证字段。此校验不能证明调用方构建 policy 的真实性，不能替代发行门禁。

`validateAppInfo(input)` 检查 appId/hostVersion/buildId/runtimeId/platform/systemVersion/apiVersion/language/timeZone/screen/capabilities；platform 接受 android/ios/harmony。平台信息由原生 adapter 提供，本实现未采集任何真实设备信息。`namespace(environment,module,account)` 返回无歧义存储键，并非可直接使用的文件路径。

## 会话 API

- `new SessionManager({id,store,cleanup,refresh,refreshTimeoutMs})`。id 由宿主保证环境/实例唯一。
- `snapshot()` 返回 `{generation,accountId,status}`，不包含凭证；status 为 anonymous/transitioning/authenticated/error。
- `scope` 为当前 ModuleScope；`isCurrent(generation)` 必须代次匹配且 authenticated；`getAuthorization():string|null` 同步返回当前 Bearer 值，仅供 transport 使用，禁止日志输出。
- `switchAccount(accountId,{accessToken})` / `logout()` 即刻增加代次、使旧 scope 失效、清除内存授权，然后串行执行 cleanup 与凭证存储清理。清理出错仍尝试清除凭证，状态 error，不激活账户。重复操作按串行队列收敛到最新代次。
- `refresh():Promise<Credentials>` 按当前会话合并请求，独立超时；一个网络请求取消不取消共享刷新。当前会话刷新失败（含超时）在拒绝前清内存授权、增加 generation、置 error 并取消账户 scope，使其他未完成请求失效；必须 switchAccount 显式恢复，不能继续使用旧令牌。随后尽力串行清除持久凭证，通过代次检查避免误清新账号；清理异常交给可选 onCleanupError，错误不伪造成成功。已发出请求的存储写入串行于后续清理，旧刷新完成后不能覆盖新账户最终状态。
- `CredentialStore` 仅为 `{write(accountId,credentials):Promise<void>,clear():Promise<void>}` 注入接口，无默认磁盘实现，不宣称安全存储已交付。

网络 adapter 捕获 `generation`、`scope.signal`、`getAuthorization()`，将 signal 合并到账户请求。刷新后及返回成功前检查 isCurrent。network 独立类型接口，不互相依赖包；主 agent 负责应用注入。

## 验证

Node24 13 项测试通过；严格 TypeScript 检查通过；Prettier 已格式化。

```sh
node --test packages/foundation-environment/environment.test.ts packages/foundation-session/session.test.ts
node apps/mobile/node_modules/typescript/bin/tsc --noEmit --strict --target ES2022 --module nodenext --moduleResolution nodenext --allowImportingTsExtensions --lib ES2022,DOM --skipLibCheck packages/foundation-environment/src/index.ts packages/foundation-session/src/index.ts
```

覆盖发行环境/端点固定、敏感配置拒绝、冻结/命名空间隔离、三端信息 schema、账户切换/退出释放、刷新单 flight 失败失效与显式恢复、忽略取消的迟到刷新、清理失败、刷新超时及正在写入时切换账户、失败取消其他请求、迟到失败不影响新账号及账户标识空白拒绝。

## 待补齐

- Keychain/Keystore/鸿蒙安全存储、加载与重启恢复、失效恢复；此处没有 read/restore API。
- 环境切换协调器及网络/Query/图片/调试清理 adapter、状态事件订阅和 UI；此处 cleanup 注入测试适配。
- Store 必须串行可完成，真实适配要支持超时/事务或有界中断；任意永不完成的 store promise 会阻塞后续切换，不能直接当作原生可靠性验收。
- 当前 token 类型只表示访问令牌；业务 refresh token 的安全持久化由认证 provider 自行约定。
- 原生设备信息/能力探测、安装标识和三端真机验证仍未完成。

## Review 修订

已修正刷新失败仍沿用旧授权的问题；失败后 getAuthorization 为 null，isCurrent 为 false，旧账户 signal 取消。switchAccount 拒绝账户 ID 首尾空白以避免同一账户产生不同身份键。13 项测试及严格 tsc 复测通过；已通知网络 agent 账户取消可能先于 refresh rejection 到达，请求只能返回一次取消终态。
