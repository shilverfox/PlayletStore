# 独立 iOS 薄壳场景运行验收

`ios-scene-consumer.py` 面向通过已安装 `@foundation/native-consumer`
生成、经正常 CocoaPods 集成和 Release simulator 构建的原样消费者。它不注入 JS、
不改 app 或签名策略，也不启动 Metro。

```sh
python3 tools/runtime-acceptance/ios-scene-consumer.py \
  --evidence artifacts/foundation-v2/ios-scene/consumer
```

运行前由构建验收准备以下 JSON：

- `external-inputs.json`：实际安装包、SHA256、独立消费者身份。
- `products.json`：app 路径、内嵌 bundle SHA256、产物清单。
- `owned-simulators.json`：仅本次明确创建的 `FoundationSceneConsumer_*`
  设备，带 `createdByThisTask: true`，运行前应已关闭。

当前 runner 限定两个测试身份 `org.example.sceneconsumera` 与
`org.example.sceneconsumerb`。它先核对 bundle 字节，然后启动指定设备，正常安装 app，
记录初次启动、通过系统设置 app 切到后台后回前台、terminate 后冷启动的截图与 PID。
`ios-screen-ocr.swift` 使用 Vision 对截图做只读 OCR，以辅助核对真实
Connectivity 状态、realm 与序号；截图是原始证据，OCR 不等于桥内部埋点。
前后台应保持 PID/realm，冷启动应更换 PID/realm。报告在执行开始保存 runner/helper
源文件哈希，后续工具修改不能算作此前已执行。

`finally` 仅关闭输入中本次创建的设备，保留模拟器数据。临时 Swift 可执行文件自动删除。
外部 npm 工程及其默认 DerivedData 由构建验收负责人在归档产品之后另行删除。
此脚本不删除它们，也不清理共享缓存。

本运行范围不含 URL（模板不注册 URL scheme）、自然场景断开/重连、网络切换和卸载升级。
场景的 attach/detach/discard/stale 回调契约由真实生成 Swift 的独立行为测试覆盖；
不能把该端口测试描述为 OS 自然触发的设备场景。

本轮 Vision 对 `realmId` 的 `I` 会识别为 `l`，并将 UUID 换行，偶尔将十六进制
`0` 识别为 `O`。使用独立后处理工具核对完整 UUID，保留原始 OCR 和 runner 报告：

```sh
python3 tools/runtime-acceptance/ios-scene-observations.py \
  --evidence artifacts/foundation-v2/ios-scene/consumer
```

归一仅限已定位的字段名/UUID 十六进制内容；比较全部 12 个可见状态的 realm 与 PID。
该后处理不重新运行应用，不改写截图，也不将后处理源哈希冒充原 runner 的执行输入。
