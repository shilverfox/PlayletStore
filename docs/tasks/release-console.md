# C26 管理前端首批交付

实现目录 `apps/release-console/`，原生 Web ESM/HTML/CSS，零运行依赖；测试专用 linkedom 0.18.12。独占目录内包含 UI、API client、同源静态/反代 server、Dockerfile、部署 README 和测试。不修改 release-api 或根配置。

实际API合同读取来源：`services/release-api/README.md` 和冻结 service源码；测试发现artifact路径要求保留 `sha256:` 冒号（`%3A`不匹配服务route），已在UI调用处按合同保留。

已交付应用/环境、内存登录、模块注册、签名envelope与完整二进制File上传、制品及门禁attest、表单式发布组合创建、validate/diff/publish、渠道generation/灰度/停止/历史回滚/健康表格、权限与审计读取。不是JSON textarea API壳。动态API文字使用textContent，风险动作显示具体作用域/发布/代次并等待dialog确认。

安全边界：Bearer不写Web Storage/cookie/URL；scope变更和logout取消在途，旧结果拒绝；凭证不出现在DOM诊断。代理只允许固定上游origin与/v1或health路径，防止协议相对URL携带Authorization绕到别的host；静态文件固定白名单，不暴露package/source test。写入无自动重试，渠道采用服务端CAS；403/409明确显示。

`node --test apps/release-console/console.test.mjs` 4项测试通过（包含真实HTTP链路）：DOM注入防护、scope取消、文件预检、真实release-api+SQLite+P256签名+HTTP反代整条发布/灰度/停止/回滚流程。fixture为合成JS，不表示移动宿主已执行。

主agent可运行：`RELEASE_UPSTREAM=http://127.0.0.1:9500 node apps/release-console/server.mjs`，默认 http://127.0.0.1:9600。浏览器需现有合法Bearer；bootstrap具有所有权限但生产应使用最小权限环境凭证。静态页面不会提供默认测试token或自动写入服务。

待主验收真实浏览器：登录/退出、三环境切换、目录选择与错误大小、reader拒绝、modal取消不发请求、发布diff可读性、渠道CAS冲突、页面小屏/键盘可用性。Docker未实构。更多明确剩余路径见 [README](../../apps/release-console/README.md)，特别是应用/凭证管理、晋级与source-map UI、断点恢复和分页，不宣称C26全部完成。

## 实际浏览器反馈修复

主agent IAB 发现 Window.fetch 接收者绑定错误导致登录 Illegal invocation。已将默认 transport 显式绑定 globalThis，注入 transport 以无实例接收者包装；新增 this-sensitive 浏览器语义回归，明确要求 this===globalThis，避免 Node fetch 宽松行为掩盖问题。完整 console 测试现 **5项通过**。主agent继续 reload 真实浏览器验收；此修复未扩展其他页面范围。

第二轮IAB发现403后内容仍loading、切到有权环境后残留旧错误。已将页面加载收敛到generation保护的终态渲染：403显示明确错误和重试，成功替换内容并更新当前scope成功状态，迟到旧scope错误不触碰新页面。新增DOM回归覆盖完整失败/重试/成功/晚到403；console总计 **6项通过**，API schema未变。

## 第七批：应用与凭证管理补齐（2026-10-13）

本批独占变更限于 `apps/release-console/**` 与本报告，没有修改后端、root、native或其他任务文件。根据实际冻结API实现可review页面：

- 新增“应用”页面，bootstrap在零应用服务可登录并创建首次应用，无需先通过其他工具调用API。全局注册确认明确bootstrap权限，普通环境reader实际被后端403拒绝；注册后选中新应用，可刷新外部新增的可访问应用。
- 新增“环境凭证”页面，按当前app/environment读取、签发和撤销。四角色、TTL单位/数值、角色内permissions子集，默认reader，CI可只选upload。确认列出作用域/角色/权限/TTL，issuer权限上限仍由后端裁决；页面按钮可见不等于授权。
- 一次性token仅在闭包内存，返回对象副本的token立即清空，不呈现于DOM或诊断。复制由用户显式点击Clipboard API（HTTPS/受信localhost），可手动清除；切应用/环境、导航、当前页刷新、logout/pagehide清除。撤销刚创建凭证同时清除它的一次性token。列表刷新失败不会丢弃唯一token，也不会重新POST签发；用户主动复制的系统剪贴板不由页面擦除。
- 上传失败呈现已知uploadId和重试说明，pending可读取逐文件状态；重新选择相同签名envelope/完整目录后跳过已完成文件并继续，文件已齐可重试complete。取消先读当前status/文件writing状态，确认后DELETE；cancelled/verifying/complete不显示取消或重试按钮。没有单文件Range续传，也不会自动重复结果不明的任务。
- 模块/制品/发布页面列出当前返回数量与API边界。冻结模块列表无分页合同，制品/发布上限500无cursor/offset，不伪造分页；审计继续使用真实afterSequence/limit分页。真正制品/发布完整历史分页仍需后端扩展。

登录Bearer仍只保留ReleaseClient私有字段；logout清空当前app与scope显示、登录框、modal和内容，取消在途请求。运行中的旧generation错误不会覆写新scope/新登录状态，迟到issued token由client epoch拒绝。提交期间禁用重复按钮及scope选择；退出仍可取消请求，已经到后端的请求可能已提交，要查列表核对。

2026-10-13，锁定Node **24.19.0**：

```sh
/Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node \
  --test apps/release-console/*.test.mjs
```

结果 **12 tests / 12 pass / 0 fail / 0 skipped**。原6项保留；新增 `management.test.mjs` 6项（4项实际release-api+SQLite+HTTP代理驱动DOM）：空服务应用创建/取消与文本注入、credential作用域/TTL/permissions及秘密清理/撤销、reader权限拒绝、pending状态/受控取消、迟到secret与scope race、upload retry协议。Clipboard为测试注入mock，DOM由linkedom驱动；它们不是原生浏览器或移动设备证据。

主agent实际浏览器验收入口不变：控制台 `http://127.0.0.1:9600`，启动命令与部署说明见README。重点复核“应用”“环境凭证”的表单/确认modal、空服务初始化、角色/TTL与permissions、Clipboard权限成功/拒绝、切scope/退出清空、reader拒绝、pending上传状态/继续/重试/取消、窄屏与键盘可用性。后端已冻结，不提供默认token或未经用户确认的写操作。

本批代码已交付待主agent浏览器验收；真实TLS/容器、跨环境import、source-map UI、完整审计比较、后端分页及其他C26完整标准尚未全部覆盖，仍不能将C26整项标完成。此前段落中的应用/凭证UI和已有uploadId恢复缺口已由本批补齐。
