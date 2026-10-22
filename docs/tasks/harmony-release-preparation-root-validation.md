# 鸿蒙正式发布准备：H17 Root 验收

日期：2026-10-18。H17 R2 的 11 个作者路径已精确合入，6 个修改前文件保留。此项实现签名组合下载准备与离线缓存复验；正式模块执行、挂载健康和设备验收继续由 H18/H19 完成。

- [x] Root 独立核验 50 个公开文件、48 个归档成员、539 个可移植源码、11 项 Root before/after。
- [x] 全新私有目录解包，无 node_modules，实际运行 51/51：发布准备 30、CI 输入范围 11、验证计划 10；严格 TypeScript 通过。
- [x] 校验实际 80,267,541 字节 unsigned HAP，SHA `edba6426bd374ff15a82bae1bc5b82bd075abf2443e310cedf7eb90ae08d0cf8`；主 JS、base/A/B、release 配置与构建源码一致，原生 ELF 同时包含 arm64 与 x86_64。
- [x] Root 对 HAP 内实际 Metro JS 做 AST 解析，唯一 release 策略对象与源 JSON 和 raw 配置一致；正式 release、内部 debug 均默认关闭，backup 禁止。
- [x] Root 实际重算完整运行时 baseline，报告 digest 与冻结构建证据一致；两个 CI 文件不属于运行时构建输入，R2 的 CI 修订不借用旧 CI 回执。
- [x] release 配置已纳入 CI 的显式单文件身份。真实 add/change/delete、symlink 拒绝与敏感邻居不读取回归通过。
- [x] 合入后本地 CI r16：974 输入前后及回执一致，Node 1002 pass / 686 skip / 0 fail，React 96/31/8/25/8/4，类型与 lint 通过。
- [ ] H18：实际原生 fresh realm、正式 Metro 两个独立模块执行、资源归属及实例退出。
- [ ] H19：真实 config/policy、mounted ready、健康 journal、恢复与持久上报。
- [ ] 鸿蒙签名安装、HUKS、网络、图片字体、冷启动和完整 OTA 设备矩阵。

服务复用 shared ReleaseRuntime、签名校验、原生下载和文件存储；凭证按 scope/audience 校验，工厂在首次 await 前捕获依赖，取消/退出等待已登记原生任务完成。准备 API 不导出 launch/healthy，executionReady 恒为 false。enrollment 能拒绝已知缺失或不一致，不证明防止旧合法快照回放。主机 P256/FS 测试不作为 HUKS 设备证据；本次 Root 核验既有实际 HAP，没有声称 Root 重新执行 native build。

[Root 验收](../../artifacts/p1-harmony-h17-root-validation-r1/validation.json) · [独立测试](../../artifacts/p1-harmony-h17-root-validation-r1/portable-51-tests.log) · [交付归档](../../artifacts/p1-harmony-h17-development-r2/HANDOFF.md)。
