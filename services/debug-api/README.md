# 自部署调试会话服务（C21 部分实现）

Node 24 + SQLite，独立运行，不依赖托管服务。通过 [node-qrcode](https://github.com/soldair/node-qrcode) 生成 SVG/PNG；测试使用 [jsQR](https://github.com/cozmo/jsQR) 从实际返回的 PNG 像素解码，证明链接不是图片占位。两依赖固定版本并记录 lockfile。

```sh
npm ci --prefix services/debug-api
```

复制 hosts.example.json 到私有配置目录，填写本次宿主实际 appId/platform/runtimeId/SDK 版本、允许的制品服务 origin。三个平台分别注册。HTTPS 为默认；局域网开发需要显式 allowHttp:true，原生下载目前仅接受 localhost HTTP 或 HTTPS，不能把“服务接受地址”视为设备已可达。DEBUG_ADMIN_TOKEN 从私有环境注入（至少32字符），不写入配置或源码。

```sh
DEBUG_HOSTS_FILE=/absolute/private/hosts.json DEBUG_DATA_DIR=/absolute/private/debug-data npm run debug:serve
```

默认监听 127.0.0.1:9300；需要容器或代理时设置 BIND_HOST。Dockerfile 使用仓库根目录为 build context；/data 挂载持久卷且预先给予容器 node 用户写权限，/config 挂载只读私有 hosts.json。Docker 清单已提供，但本机无 daemon，尚未实际容器部署。对外放置 HTTPS 反向代理并关闭带 token URL 的 access log；应用自身不记录请求 URL/凭证。

API：POST /v1/sessions（管理员 bearer，JSON），GET /v1/sessions（管理员，最多200条无 token 摘要），DELETE /v1/sessions/{id}（管理员，幂等撤销），GET /v1/sessions/{id}?token=...（扫描客户端）。创建输入为共享 DebugSession 的业务字段，不接受 schemaVersion/sessionId/expiresAt，另含 ttlMs（1秒至配置上限）。返回 session、短期URL、foundation-debug link、二维码SVG/PNG。服务只允许显式宿主和 origin，不抓取或执行传入地址。bundle 模式要求 artifactManifestUrl 指向带发布签名的 envelope，模块 buildId 位于其中的 manifest；dev-server 模式单独使用 devServerUrl。

```sh
DEBUG_API_ORIGIN=https://debug.your-internal-domain.example node services/debug-api/create-session.mjs /absolute/session-input.json /absolute/private/session-qr
```

CLI 读取已有 DEBUG_ADMIN_TOKEN，输出权限600的JSON/SVG/PNG，控制台不打印 token。二维码持有者可读取该会话直到过期/撤销；数据库仅保存 token SHA256，开启WAL、FULL同步。重启保持有效/撤销状态。期限只由服务生成；客户端仍独立校验 app/platform/runtime/SDK、签名与完整性，不信二维码提供的公钥。列表无URL和token。当前为单管理员，细分RBAC/审计/限流/过期清理/HA仍归 C28/C35。

测试：根目录 `npm run foundation:verify` 包含真实HTTP创建/撤销/过期、数据库重启持久化、未知宿主/origin/重复token/大JSON拒绝及PNG扫描。相机扫码、移动端会话下载运行、dev-server连接/重载、调试退出由 C20/C22/C23 接入后再做端到端验收；本服务测试不替代这些任务。
