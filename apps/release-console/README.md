# Foundation release console

零运行时依赖 Web ESM 管理前端，同源 `/api` 反代 `services/release-api` contract v1。Bearer 只在 JavaScript 私有字段中保留；输入后立即清空密码框，不写 local/sessionStorage、cookie 或 URL。退出/切换 scope 取消请求，迟到结果拒绝。

## 运行

```sh
# Node 24；无需安装依赖即可启动
RELEASE_UPSTREAM=http://127.0.0.1:9500 node apps/release-console/server.mjs
# 默认浏览器入口 http://127.0.0.1:9600
# 测试才需要 devDependency linkedom
npm ci --prefix apps/release-console --ignore-scripts
node --test apps/release-console/*.test.mjs
```

`HOST` / `PORT` 配置控制台监听，默认127.0.0.1:9600；`RELEASE_UPSTREAM`必须仅origin、无凭证/query/path。网页 API 基路径由 index.html 的 `meta[name=foundation-api]` 提供，默认 `/api`，只能同源相对路径。内置 Node server 同时提供静态文件白名单和streaming反代，不缓存、不记录Authorization/请求body，仅转发合同所需headers。阻止协议相对URL跳转到任意上游；没有开放代理。

部署可用内置服务，也可把 HTML/CSS/ESM 放到团队静态站点并由现有反向代理把 `/api/` 去前缀后转发release-api。必须使用HTTPS（localhost调试例外），保留二进制Content-Length及X-Artifact-Path，配置上传大小/超时，禁止记录敏感头和响应体。推荐保留提供的CSP self-only、frame-ancestors none、no-store、no-referrer。没有CDN脚本、商业依赖或Service Worker离线缓存。

Dockerfile从仓库根构建：`docker build -f apps/release-console/Dockerfile -t foundation-release-console .`；非root，默认upstream为http://release-api:9500，需要同Docker网络配置。当前未实构容器。

## 已实现工作流

1. 凭证登录 → 读取可访问应用 → development/staging/production选择。首次空服务允许bootstrap登录后进入“应用”页创建应用；应用ID/名称确认后执行全局注册，普通环境凭证无法创建。可刷新可访问应用列表，选中新建应用。未授权接口403明确提示，不猜测当前角色。API没有当前token自省，因此页面按钮可见不表示有权限。
2. 模块目录与不可变注册（先弹出具体app/env/module确认）。
3. 上传完整已签名envelope JSON（≤1MiB）并选择制品目录。展示module/version/platform/build/runtime/文件SHA清单，先匹配路径与大小，再逐个File作为fetch body发送；浏览器生成Content-Length，不把bundle读成Base64或拼成大ArrayBuffer。每文件完成进度、最后complete全目录校验。目录选择需要webkitdirectory兼容浏览器（Chromium等）。失败显示uploadId（若服务已返回）与明确重试路径；已有pending上传可读取逐文件状态，用相同envelope/完整目录继续未完成文件，或文件已齐时重试complete。取消会先读取最新状态再确认，writing/verifying/complete拒绝取消。刷新后需重新选择本地文件；不支持单文件Range断点续传，不自动重放结果不明的请求。
4. 制品卡片、门禁读取、passed/failed、simulator/device、证据引用与对应buildId attest。production要求device由服务端裁决；选择device不是设备验收证据。
5. 按平台/模块勾选制品，用显式SDK版本、OS API、能力字段创建不可变发布草稿。默认值只是可编辑起点，必须按真实宿主修改；没有推断其他平台已经可用。兼容字段runtime/engine/base fingerprint来自制品。服务端负责完整依赖及签名/门禁复验。
6. 发布表、平台/模块清单、validate、基线diff表、发布确认。publish前客户端先validate，服务端publish仍再次验证。
7. 指定渠道读取current/previous/baseline/generation/rollout/stopped、健康自报统计和历史。推广、调整比例、停止、历史回滚均展示确切app/env/release/generation/百分比并等待modal确认；提交CAS值，409提示刷新不自动重试。
8. “环境凭证”页按当前app/environment读取、签发和撤销凭证。角色支持reader/publisher/client/admin（默认reader），可收窄permissions，例如CI只选upload；TTL按小时/分钟/天填写，服务上限365天。确认显示准确作用域、角色、权限和TTL；服务端拒绝超出issuer权限。撤销已存在凭证立即阻断后端新调用和对应download grant。
9. 签发成功后一次性token只在闭包内存，页面只显示credentialId/作用域/过期时间，不把明文放入DOM、诊断、URL或Web Storage。用户点击“复制一次性 token”才调用Clipboard API（HTTPS或受信localhost），可手动清除。切换应用/环境、导航、刷新当前页、logout/pagehide都清除；列表刷新失败保留本次token，提示先复制再重试列表。刷新列表不重新签发；签发失败结果可能已提交时要先核对列表，不能盲目重复创建。用户主动复制后的系统剪贴板由用户管理，页面不承诺擦除。
10. 上传/制品/发布/渠道指针历史使用真实 limit/cursor 每页100条，加载更多、单页失败重试、重新读取、末页与已加载数量可见；同一页重复事件合并，重复记录去重、重复游标拒绝。创建草稿的制品checkbox、页面共享对比基线、渠道已发布目标及历史回滚目标均随各自历史源分页扩展，保留合法已选项；切页面/应用/环境/凭证或退出时取消旧页请求、清空页数据和游标，旧响应不合并。30分钟游标到期清空旧页并提示重新读取。筛选明确仅作用于已加载项，不是全历史搜索。所有select具有显式可访问标签。
11. “权限与审计”保留授权读取和真实afterSequence分页审计；模块目录仍无分页API，不把其他列表补齐算模块目录分页。

风险操作提交期间禁用重复点击和scope选择。用户退出仍会取消操作；已到服务端的请求可能已提交，需重新登录后查状态再决定，不自动重放不可确定结果。

## 测试与尚未覆盖

2026-10-13 锁定Node **24.19.0** 执行 `node --test apps/release-console/*.test.mjs`，**12 tests / 12 pass / 0 fail / 0 skipped**。原6项覆盖安全DOM、fetch receiver、scope/迟到结果、403终态与上传预检，以及**真正release-api进程内实例+SQLite磁盘+签名制品+HTTP代理**发布/灰度/停止/回滚闭环。新增6项中4项通过真实服务+HTTP代理驱动linkedom表单/按钮，覆盖空应用bootstrap创建、确认取消、文本注入、角色/TTL/权限子集/credential scope、一次性token不入DOM和主动copy、切应用/环境/logout/pagehide秘密清理、撤销后服务拒绝旧token、reader拒绝、上传状态与受控取消；另1项DOM故障注入验证late issued token拒绝/请求abort，1项API客户端故障注入验证失败uploadId、跳过完成文件继续上传、文件不齐拒绝complete与错误artifact拒绝重试。合成fixture不是移动端实际加载/真机门禁证据。

上述12项是历史批次证据。本轮新增真实HTTP/SQLite超过500条、控制台DOM完整分页及实际Chrome验收，见 [C26分页记录](../../docs/tasks/b15b-release-history-pagination.md)。Chrome隔离临时服务确认505条发布/基线选项、第1代历史回滚目标可达、环境切换清空旧选项；不自动发布或推广。DOM故障注入仍单独验证迟到响应、失败/重试和TTL，不能用截图代替这些行为。文件选择/Clipboard权限、跨环境artifact import UI、source-map上传/下载UI、完整审计before/after比较、生产TLS/容器仍未在本片验收。本页面不配置S3凭证或存储管理面；发布API的S3 provider是服务配置。不能把本片标为完整运维管理套件。
