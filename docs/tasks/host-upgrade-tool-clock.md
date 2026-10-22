# Host upgrade 验收工具时间域修复

范围：`packages/tooling/accept-host-upgrade.mjs` 及其独立测试。复用 `accept-managed-host.mjs` 的 `observationClockSample`，未修改 App、native、fixtures，未操作设备或服务。

- [x] 非 observe：显式 stop 后、launch 前实际采样 Android `adb shell date +%s%3N`；iOS Simulator 明确使用同主机的 epoch 时钟。Android 格式不支持或不是13位毫秒会严格失败。
- [x] `startedAtHost` 独立保存主机 epoch；`observationStartedAtNative` 作为 observedAt 阈值。轮询及截图后的 now 均来自新的原生时间采样。此升级报告未携带认证 expiresAt，不引入虚构认证验证。
- [x] 超时使用实际适配的 `performance.now()` 单调时钟；兼容测试注入 monotonicNow 或 now。保存 hostBefore/After、nativeEpoch、往返耗时、偏移与漂移区间，不使用容许 skew。删除旧未来5秒宽松比较，报告必须不晚于当前采样原生时间。
- [x] `--mode observe --since <epoch-ms>` 的 since **明确属于原生观察时间域**：Android 是设备 epoch 毫秒，iOS Simulator 为主机 epoch 毫秒；不转换时区或把 host 时间默认为 Android 时间。只读 observe 不 stop、不 launch。
- [x] 原 baseline、native/shared history/healthy ACK、服务增量、Android AX 模块门禁全部保留。截图后重新采样时钟、重新读取并校验报告，拒绝 report/ledger 变化，再次验证原 native/shared/server 门禁。截图前失败可重试；截图后的证据变化严格终止。
- [x] 时间采样倒退或跨域立即拒绝；失败摘要携带已采集 clockEvidence。
- [x] 升级工具16/16测试通过，共享 managed 工具18/18回归通过，总34/34。新增设备慢676ms、旧报告、主机域未来报告、时间回退、截图期间报告/ledger/clock变化、observe since域和单调超时负例。
- [ ] 总控在全新目录实际重跑 Android 升级验收。原失败目录保持原样，不用工具测试冒充设备结果。

```sh
node --test packages/tooling/accept-host-upgrade.test.mjs packages/tooling/accept-managed-host.test.mjs
FOUNDATION_ANDROID_SERIAL=emulator-5556 node packages/tooling/accept-host-upgrade.mjs --platform android --mode compatible --output artifacts/p1-batch14-upgrade-compatible-android-clock-r1 --launch upgrade --stop-before yes
```

命令仅供总控在已授权的当前基线与服务状态下运行；本次交付未启动、恢复或调整任何运行服务。
