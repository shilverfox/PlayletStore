# H19：鸿蒙正式模块运行准入与健康提交

状态：待实现及验收，2026-10-18。H17 是发布准备，H18 是原生 realm 与模块执行；以下能力没有被前两片的主机测试或 HAP 构建覆盖，仍属于完整交付要求。

- [ ] 原生从现有 `HostLifecycle` 取得真实前后台状态；在 claim、开始执行、每个 await 后及资源返回前重新检查，后台或失效 owner 不得获得新的执行/资源能力。
- [ ] 真实 background/inactive、页面关闭、配置撤销在原生立即撤权，等待物理下载、bundle 执行与资源任务收敛后，完成 Boot journal 和 shared policy cancellation 对账；不能仅依赖 JS AppState 监听。
- [ ] 后台期间禁止创建新的可执行 bootstrap；前台恢复按明确策略重新取得新 owner/epoch，不复用已撤销实例或过期 ticket。关闭中的异步创建和 Boot 查询不能在返回后启动 JS。
- [ ] 接入实际签名 config/policy 的有效期、revision、防降级及并发准入；拒绝过程保留未知提交与恢复证据。
- [ ] 原生核验真实当前 owner、release、generation、mounted-ready 与单调时钟窗口后，才进入健康提交；必须同时硬化现有 FoundationBoot.markRelease(healthy:boolean)/prepareReleaseHealth，不能只给 H18 新 consumer 禁止快捷口。
- [ ] Boot 健康 journal、shared 状态提交及 ACK 在崩溃切点后准确重放；部分成功不能提前报告 healthy。
- [ ] 健康/失败 outbox 与自部署服务联调，真实超时、断网、重复回执、服务器拒绝和冷启动重试有界且幂等。
- [ ] 在独立鸿蒙设备实际执行两模块与依赖顺序、图片/字体显示、前后台撤权、恢复、冷启动与健康计数；SDK 编译、host doubles 和模拟器软件密钥保护等级分别陈述。

H18 R1 的 Root 独立反例证明：等待 Boot 状态时关闭 realm，旧实现仍会启动一次 base JS；该版不准合入，R2 修复与独立验收进行中。[反例及审核结论](../../artifacts/p1-harmony-h18-root-validation-r1/review-outcome.json)。

现有 API23 模拟器已在线，H17 首次恢复页的问题已由独立诊断包定位到不存在密钥的查询语义；修复已通过独立诊断包首次/冷启动，尚需主工程同源整合与验收。窗口创建前 IPC 生命周期超时是另一个观察到的问题，不能因密钥查询修复就宣布它已解决。
