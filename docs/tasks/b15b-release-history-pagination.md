# B15b C26 发布历史分页（独立工作包）

范围为 `services/release-api` 四种历史列表、必要SQLite索引，以及 `apps/release-console` 的实际列表和选择器。Root已review合同：保留默认每次最多500行和原数组字段，增加真实 cursor，不改CAS/幂等/签名/发布校验/RBAC。移动端、CI、Harmony、Root现有服务/数据库不在本片范围。

合同详见 [release-api README](../../services/release-api/README.md#完整历史分页)：uploads/artifacts/releases 按 created+id倒序，history按generation倒序；limit1–500、SQL limit+1；rowid/member/generation高水位；独立持久HMAC key、固定scope+actor+limit+最后键、30分钟TTL、严格有界解析及常量时间验证。每页当前鉴权先于cursor解析，上传SQL owner过滤保留。坏游标400、过期410，其他路径仍拒query。成员边界稳定，值字段非事务快照；无外部直接改库或VACUUM活跃游标保证。

控制台每页100；上传、制品、发布卡片、草稿制品checkbox、共享对比基线、渠道已发布目标和完整历史回滚目标全部接入。共享基线避免每张卡片复制全部选项造成平方DOM。所有筛选只称已加载记录筛选。切页/应用/环境/凭证时dispose+abort，旧handler、旧响应和旧nextCursor不进入新源；本轮TTL过期清旧页并提供重读。初次/后续失败可重试当前页；同页重复事件合并、记录去重、重复/缺失分页元数据拒绝，不把未知末页当完成。select显式aria-label用于真实浏览器准确识别。

## 验收清单

- [x] 随机端口、私有临时SQLite中，经真实签名manifest→HTTP upload/file/complete→合法draft构建505条历史；staging simulator attest只服务合成fixture，不充当移动端/真机门禁。
- [x] 四种列表505条全量集合/稳定顺序/无重复遗漏；固定同毫秒、遍历中新插入、新环境import均覆盖。默认500返回仍可继续翻页。
- [x] app/env/route/channel/actor/limit绑定、撤销/权限收窄、重启key不变、到期、重复/未知query、HMAC篡改和已签畸形字段均为有界4xx。
- [x] 实际console DOM+HTTP proxy遍历505条：checkbox保留、旧制品实际创建草稿、原窗口外发布用于实际diff，渠道generation1旧回滚目标可选；浏览/选择不调用publish/promote/rollback。
- [x] DOM故障覆盖同页失败同cursor重试、双事件、重复记录/游标、TTL清空、缺失分页元数据不能伪报末页，以及切环境迟到响应与已分离旧控制不发新请求。
- [x] 实际Chrome：505发布卡片/505基线选项；完整505渠道发布/指针历史；rollback选项从1到2并可选第1代目标；切production后列表与两个选择器均为空。截图与DOM观察在 `artifacts/p1-batch15b-release-pagination-browser/`。仅本次随机端口隔离服务；退出后已关闭tab、服务及临时库。
- [ ] Root独立复核当前最终源码、回归及归档，尚不把C26整项标为完整运维套件验收。

可复跑：`node --test services/release-api/pagination.test.mjs apps/release-console/pagination.test.mjs services/release-api/service.test.mjs services/release-api/service-s3.test.mjs services/release-api/s3-store.test.mjs apps/release-console/console.test.mjs apps/release-console/management.test.mjs`。每个真实服务fixture自动使用listen(0)和mkdtemp，不启动/重置默认Root端口或SQLite。旧37项和新增分页行为单独计数；原始失败日志保留，最终通过数以本轮final日志为准。

本轮最终源码回归日志 `artifacts/p1-batch15b-release-pagination-all-r2-final.log`：**47 tests / 47 pass / 0 fail / 0 skipped**（旧37项、后端分页5项、console分页5项）。首次fixture把宿主专属sdkVersion/osApi误塞入manifest，被真实validator拒绝；修正fixture后通过。早期DOM等待草稿重载时误读暂不存在按钮，已修正等待条件。这两类原始失败日志保留，不算生产已通过证据。

最终Chrome再次使用当前源码和独立随机端口57199复核同一505条工作流；`final-session.json` 记录实际服务五个runtime源SHA并在结束后核对仍与当前源一致，closed=true。`final-observations.json`、`final-releases-505.jpg`、`final-channel-history-505.jpg`、`final-environment-cleared.jpg` 为最终证据。此前54868首轮浏览器证据保留作历史，不能混作最终源码hash证明。两轮服务和临时库均已精确清理，HMAC secret未输出或归档。

本片没有服务端全历史全文检索、跨环境制品import UI、原生符号化、生产部署、自动promotion或新的OTA协议；没有用后台分页完成代替移动端会话/设备验收。
