# @foundation/scoped-storage

非敏感业务数据的作用域存储 SDK。保留现有模块与账号索引、epoch、CAS、迁移、备份恢复和持久化身份清理协议；宿主注入文件、跨进程锁、摘要和随机 ID 能力。凭证必须使用原生 Session／安全存储，不能放进本包。

<!-- foundation-current-packages:start -->

```sh
npm install --save-exact @foundation/scoped-storage@0.1.0-next.0
```

<!-- foundation-current-packages:end -->

先配置团队私有 npm 源。该坐标不表示公共 npm 已发布此版本。

V2 公开入口 `@foundation/scoped-storage` 提供完整 `ScopedStorage`、`StorageError`、作用域、schema、原生绑定和清理协议类型。包使用编译后的 ESM 与声明；内部 canonical 编码不作为可替换的公开配置。`src/node.ts` 是原有私有测试适配器，依赖 NodeModuleStorage／Python 文件锁，从未通过 manifest 导出，本版本也不提供 `/node` 或源码入口。

```ts
import {
  ScopedStorage,
  type Options,
  type Json,
} from "@foundation/scoped-storage";

export async function openPreferences(options: Options<Record<string, Json>>) {
  return ScopedStorage.open(options);
}
```

V3 使用独立入口 `@foundation/scoped-storage/v3`，提供 `createScopedStorageV3`、`ScopedStorageV3` 与结构型 Current／原生事务类型。它直接调用原生 lease、read、CAS write、inspect，业务 schema、迁移与备份保留在受控 JSON envelope 内；不调用上述 V2 文件／锁接口。接入、结果不确定时的处理和兼容边界见 [V3 接入指南](./V3.md)。V2 实现、编码和公开根入口保持原有行为。

`options.binding` 必须实现真实 `acquireModuleLock`／`releaseModuleLock`、`readText`、`writeTextAtomic`、`listChildren`；所有参与者遵守同一锁域。原子写与锁的系统保证由宿主负责，SDK 不把普通内存锁提升成跨进程能力。`digest` 返回小写 SHA-256；`schema.dataClassification` 固定为 `non-sensitive`。本包不添加默认文件系统或安全存储降级。

账号清理通过 `prepareSessionIdentity` 固定原始身份对应的 `transactionId`／`expectedEpoch`，再由 `lookupSessionIdentity` 和 `clearAccountTransaction` 重试同一事务。不得用新账号当前 epoch 或 `clearAccount` 代替持久化目标。已完成的旧事务不能清理新 epoch；缺少身份映射、账号索引、受信原生能力或未知持久化结果继续拒绝。

V2 入口的包化仅将唯一的私有 module-runtime canonical 编码依赖移到包内。函数体、对象键排序、数组次序、数字与字符串序列化、摘要输入及现有 envelope/account 索引格式保持。旧 module-runtime 编码器不变；不引入 JCS 或新的数据迁移。本包不交付三端原生 Files、锁、Session 或 Boot 实现，也不为任意宿主签发 ABI／运行时兼容身份。

仓库内回归使用 Node 24：

```sh
node --test packages/foundation-storage/storage.test.ts packages/foundation-storage/canonical.test.ts packages/foundation-storage/v3.test.ts
```

测试中的 Node 文件适配器使用宿主文件系统和 Python `fcntl`，支持当前 Linux／macOS 测试环境；这不是移动设备运行验收。
