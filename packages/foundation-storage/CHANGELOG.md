# Changelog

## 0.1.0-next.0

- 将现有完整 ScopedStorage 根接口以编译后的 ESM 和 TypeScript 声明交付。
- 将旧 canonicalJson 的相同函数体封装在包内，消除运行时对私有 module-runtime 的依赖；不改变摘要输入、已有数据或清理协议。
- 保留私有 Node 文件测试适配器；不发布 NodeModuleStorage、测试、源码或 `/node` 入口。
