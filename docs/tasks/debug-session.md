# C20/C23 调试会话控制器

已交付纯 TS DebugSessionController；扫码与粘贴统一调用 open(link)。相机、原生界面、RN 重载实现与三端真机尚未验收。

## 接口及流程

`packages/foundation-debug/src/debug-controller.ts` 导出 DebugSessionController、DebugControllerOptions、DebugControllerError。

- `open(link):Promise<Readonly<DebugState>>`：宿主调试开关→链接解析→可信 session origin→获取并验证 session→可信 artifact origin→下载 signed envelope→核对 moduleId 与 entryRoute→调用 ModuleInstaller.install(...,{debugSessionId,signal})→执行注入的 execute。
- `snapshot()` 只返回 generation/status/sessionId/moduleId/expiresAt/errorCode，不含链接、查询 token、制品 URL 或底层错误。错误统一稳定 code，不把 fetch 抛出的 URL/凭证写入日志或 cause。
- `close(reason?)` 立即取消所属 scope、清除定时器，再清理 debug namespace；如果曾尝试执行 JS，必须调用注入 reload 恢复正式运行环境。重复 close 合并，清理失败仍尝试 reload，错误明确返回。
- 相同链接进行中复用同一 Promise，已活跃的相同链接直接返回状态；同 sessionId 的相同描述不重复安装。已执行代码后切换其他 session 返回 reload-required，不假装删除缓存就能卸载 JS。
- session 到期自动关闭/取消与清理；owner scope 释放也关闭。generation 拒绝迟到结果，过期/关闭后的 install 若仍返回，清理其 debug namespace。安装与清理由控制器队列串行，避免晚清理删除新安装。

必要注入：

```ts
new DebugSessionController({
  host: { appId, platform, runtimeId, sdkVersion, enabled },
  trustedSessionOrigins: ['https://debug.example'],
  trustedArtifactOrigins: ['https://artifacts.example'],
  owner: moduleScope,
  fetchJson: async (url, signal) => {
    const result = await fetch(url, { signal, redirect: 'error' });
    if (!result.ok) throw new Error('request failed');
    return { url: result.url, value: await result.json() };
  },
  artifactBaseUrl: (session, manifest) => resolveTrustedArtifactDirectory(session, manifest),
  install: (...args) => installer.install(...args),
  execute: async ({ session, namespace, manifest, signal }) => { /* 本地绑定、路由、实际模块健康 */ },
  cleanup: async namespace => { /* 只清该debug会话指针/缓存 */ },
  reload: async reason => { /* 清会话映射后真实RN重载，失败必须reject */ },
});
```

HTTP 仅当内部宿主显式 allowHttp 才允许。origin 列表必须是纯 origin、构建可信配置。fetchJson 必须主动禁止重定向，控制器还检查返回 URL 完全一致；事后检查不能撤回适配器已经错误转发的敏感请求。artifactBaseUrl 独立注入，兼容 envelope 服务与制品 CDN 分离，输出仍经过可信 artifact origin 检查。

## 测试

9 项新增测试通过：并发/活跃去重、关闭释放/重载、发行禁用、非可信 origin、迟到取消、module/route 校验、错误脱敏、到期关闭、换 session 要求 reload、重复关闭/owner 退出、重定向拒绝，以及真实 HTTP 集成。

真实集成启动仓库 `services/debug-api/service.mjs`（SQLite 会话存储），通过授权 POST 创建会话，再由控制器获取 session、下载 P256 签名清单、ModuleInstaller 真实 HTTP 流下载并验证、磁盘 debug namespace 安装与 beginLaunch。正式 release 指针保持空；测试不执行 RN JS，execute 仅确认本地入口，cleanup/reload 使用测试 adapter。

```sh
node --test packages/foundation-debug/debug-controller.test.ts packages/foundation-debug/debug-controller-http.test.ts
node apps/mobile/node_modules/typescript/bin/tsc --noEmit --strict --target ES2022 --module nodenext --moduleResolution nodenext --allowImportingTsExtensions --lib ES2022,DOM --skipLibCheck --typeRoots apps/mobile/node_modules/@types --types node packages/foundation-debug/src/debug-controller.ts
```

## 待集成/验收

- 相机扫码权限与真机入口、粘贴 UI、进度/重新加载/清缓存按钮及原生导航。
- Native cleanup 与 RN reload；执行器不得把加载兜底视为健康。
- 控制器第一版只执行 bundle 模式，dev-server 返回 dev-server-not-supported；本地连接、Fast Refresh 另需实现。
- 未持久化未正常结束的调试会话选择/恢复标记；进程重启恢复入口及启动清理由宿主补齐。
- 自建服务 revoke 在下一次读取会话时生效；活跃会话没有后台轮询撤销，当前依据本地 expiresAt 到期关闭。
- 信任 provider 与文件绑定需继续三端集成；本轮共享测试不代表相机、RN 执行或鸿蒙通过。
