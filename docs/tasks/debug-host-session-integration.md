# DebugHost 与 HostSession.debugRuntime 接线

本包接入真实业务调用链，保留完整 C05/C10/C23 待验收范围，不把源码或主机测试称作设备完成。

- [x] managed DebugHost 使用 `session.resources()` 的 identity、identityKey、captureFence、signal，复用同一 `session.debugRuntime` 实例与 controller cleanup map。没有另建 provider。
- [x] 使用统一 `createHostModuleAdmission`；business/internal-tools 需要 ready 的真实受管 Session，producer 不创建 Remote；仅明确 diagnostic-services 可保留原受控诊断分支。
- [x] createController、beforeCreateStage、beforeCreateRepair 都取同一 runtime。NativeModuleStorage 使用第三参数 hooks，stage/repair ID 为 debug-v2-\*；会话登记早于 artifact HTTP，stage 登记早于 mkdir，执行登记早于 bind/loadRemote。
- [x] 扫码、session HTTP、download、handoff 使用同一外层真实 owner。managed 不创建 debug-host SecureStore、不读写全局 pending-link/digest、不调用 raw clearDebugNamespace。
- [x] identity abort 立即撤销实际 owner、download/transport，并让共享 provider 等待同一个 controller 的 install mutation barrier；调用方另将已发出的 launch cancellation/health write 纳入 cleanup barrier。旧身份 Remote 按 live identityKey/status 从 render guard 移除。
- [x] native E_RESTART_REQUIRED 通过共享 controller 映射为 reload-required，在 UI 保留 restart-required/fresh-realm 恢复状态。普通退出要求实际 native reload；accepted 只表示等待新 realm，不成为 Session cleanup ACK。
- [x] 需要重载切换模块时先验证 session、计算 native digest，再 registerHandoff，然后发 native reload。正常 accepted reload/unmount 保留交接。下一 ready 身份只经 native consumeHandoff 自动消费一次，重新验证返回 session 与交接 session/module/expiry 一致。
- [x] 明确 native reload 拒绝或用户显式退出，才调用第 11 方法 clearHandoff；只发送身份/fence/owner/session/namespace/digest。未确认 clear 继续显示 pending 并禁止新 open，允许显式退出重试；不借 restore/fail/logout 清交接，不变更账号。
- [x] managed OS initialURL 保留在可见输入框，显示待确认入口，不自动重放。前台扫码/粘贴继续自动处理；原生 restore handoff 自动消费并运行。
- [ ] C05 原生 cold delivery token/确认消费/去重协议尚未完成。因此本包不声明完整自动 cold deeplink；当前可见待确认方式保留链接并防止 RN reload 无限重开。

## 实际检查

```sh
node apps/mobile/node_modules/jest/bin/jest.js --config apps/mobile/scripts/jest.debug-host.config.cjs --runInBand --silent
```

14/14 React caller 测试通过。实际运行 DebugHost、共享 durable debug provider、DebugSessionController、NativeModuleStorage stage hook、PolicyRemoteFrame；native IO、installer 字节安装和 federation runtime 以受控 fake 隔离。覆盖同实例/同 owner、hook 顺序、consume once、OS URL 可见保留、正常 reload/unmount 保留 handoff、明确拒绝 clear、未知 clear pending 禁 open、identity/install/health-write barrier、producer/缺 Session 拒绝、refresh revision 不重建 controller、显式退出不改账号、same-realm restart 拒绝不执行 Remote。

新增 iOS clear 第 11 方法见 `native-debug-identity-ios.md`：21/21 生产 header/真实 FS/flock 模型及 Debug/Session/Network 三份 SDK 对象编译通过。TypeScript 与 DebugHost 单文件 ESLint/Prettier 通过。

## 下一批门禁

- [ ] Root 新 A/I/H 整包构建、真实扫码→下载→运行→退出/重载、Session 切换、五域 cleanup ACK、handoff/clear 断点恢复。
- [ ] iOS/Android 新二进制真实 native task 取消、Keychain/Keystore/anchor 写结果未知，不以主机 FS/spy 替代。
- [ ] 发行变体、真机及鸿蒙受管调用链。未操作设备、服务或 fixtures。
