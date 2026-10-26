# 鸿蒙独立模拟器与应用运行验收

2026-10-24 环境复核：已按用户同意协议、下载独立镜像的授权核对现有下载，无需重复下载。原下载清单中的 15 个文件（合计 4,752,025,937 字节）逐项 SHA256 与大小全部匹配；独立实例 `Foundation_H18_API23_R1` 的配置仍存在。本轮仅检查文件，没有启动、安装或修改设备，也没有取得新的应用运行结论。[本轮复核记录](../../artifacts/p1-harmony-image-revalidation-20261024/validation.json)。Xcode 本轮 `-checkFirstLaunchStatus` 返回 0；此前初始化结果见 [原始记录](../../artifacts/p1-batch15b-xcode-firstlaunch-r1/report.json)。

当前鸿蒙完整模块验收仍未完成：B2b/B2c 已有同源双 ABI 构建及产物验收，当前包设备运行尚待；后续原生健康生产、Boot 提交和失败 outbox 的范围见 [B2d 待办](harmony-h19-b2d-native-health.md)。下文按历史批次保留，不将既有模拟器或诊断包结论扩大为当前整套基座通过。

接续当前状态（2026-10-18）：官方独立 API23/aarch64 镜像已下载并运行，协议授权和旧环境保留记录见下文。Root R6 当前同源双 ABI HAP 实际通过首次/冷启动、RN/图片字体、网络、Files/元数据、HUKS 0/1KiB/64KiB 及超限拒绝、OS 锁竞争和同进程前后台恢复；原 WRITE_0 与锁竞争失败已修复复验。AppInfo实际读取/冷持久化、私有策略HUKS专项、正式模块与H19 B/C仍待，见[R6验收](harmony-app-info-lock-root-validation.md)。下文早期诊断按当时范围保留。

日期：2026-10-18。用户已明确同意 Huawei HarmonyOS SDK 协议并授权下载独立镜像。

- [x] 官方下载器成功下载 Phone 系统镜像；独立镜像目录位于 `/Users/lee/.cache/foundation-harmony-owned/images`。15 个镜像文件共 4,752,025,937 字节，逐项 SHA256 已记录。
- [x] 创建独立实例 `Foundation_H18_API23_R1`，UUID `282134de-9624-4404-bf69-92bb50b81eff`；原四个实例的配置 SHA 在创建前后保持一致。
- [x] 独立设备 `127.0.0.1:12084` 已连接，实际读取 API23、aarch64、系统软件 `6.1.0.115(SP11DEVC00E115R4P11)`。项目编译 SDK 为 API24，兼容性按实际运行逐项验证。
- [x] 已验收的 H17 unsigned 双 ABI HAP 通过官方正常安装命令安装成功；未修改系统签名验证策略。
- [x] 首次启动实际显示原生恢复页，截图和前台 Ability 记录已保存。
- [x] 首次恢复页已由独立诊断包定位到 HUKS 不存在密钥的查询语义；修正候选后，新诊断包首次/保留数据冷启动均进入可读 RN 页面，图片与字体实际显示。[修复与证据边界](harmony-huks-existence-root-validation.md)。
- [ ] 主工程 H18 R2 同源构建/合入与正式多模块执行仍待验收，诊断包成功不等于主工程当前包已修复。
- [ ] 同一安装冷启动出现 `LIFECYCLE_TIMEOUT`，实际 PID7899 被系统终止；日志另有 worker 导入 UI 扫码依赖时的 ReferenceError，是否为主因仍需独立定位。
- [ ] H18 最终候选验收、设备模块执行、资源显示、H19 健康提交与正式发布仍待完成。

原生恢复页只证明页面可运行，没有证明 RN、HUKS 完整持久化或正式发布可用。当前独立实例与应用数据保留，不操作原有四个实例。

[镜像核验](../../artifacts/p1-harmony-image-download-root-r1/download-validation.json) · [实例创建](../../artifacts/p1-harmony-owned-instance-root-r1/creation-validation.json) · [安装与设备参数](../../artifacts/p1-harmony-owned-runtime-root-r1/validation.json) · [冷启动记录](../../artifacts/p1-harmony-owned-runtime-root-r1/cold-start-receipt.json) · [首次截图](../../artifacts/p1-harmony-owned-runtime-root-r1/h17-first-start.jpeg)。
