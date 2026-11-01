# Changelog

## 0.1.0-next.2

- Add an optional fourth markHealthy options argument containing signal. Keep full inventory verification and recheck cancellation before persisting health; existing three-argument calls remain valid.

## 开发中（未发布）

- 增加 Debug／Release 共享的 native-script-router 子入口，适配 Re.Pack AsyncSeriesBailHook；精确文件所有权、退役和未知受控文件拒绝由一个 dispatcher 处理，避免前一个独立 hook 截断后一个。

## 0.1.0-next.0

将现有完整实现改为公开版本依赖与显式子入口；保留原安装、恢复和发布算法。
