# B15b Android 文件描述符所有权修复

本片修复文件读取、迁移文件写入和图片账本锁的 fd 泄漏。Android 公共 `FileInputStream(FileDescriptor)` / `FileOutputStream(FileDescriptor)` 不拥有传入的 OS fd；stream/channel 的关闭不能代替创建它的 `Os.open` 所有者关闭。此前 candidate provider 的真实 ART 探针已确认这一行为，本片再验证这三个实际调用位置。

- `FoundationCommitAndroidFiles.openRegularRead` 返回拥有该描述符关闭责任的私有 FileInputStream 子类。关闭先释放 stream/channel，再关闭 OS fd；重复关闭及 channel 先关闭均幂等，构造失败仍由原 catch 关闭。
- `FoundationNetworkLegacyFiles.writeExclusiveSynced` 在 stream 作用域外使用 `finally Os.close(fd)`，包括写入或同步异常。
- `FoundationImageIdentityLedger.exclusive` 在 OS 文件锁及 stream 释放之后，由 `finally` 关闭 OS fd；保留原锁等待、嵌套作用域与异常传播。

未改变文件格式、路径规则、锁顺序、容量、密钥或授权协议。旧三个源文件先归档于 `artifacts/p1-batch15b-android-file-fd-r1-source/`，不修改此前冻结验收。

## 实际验证

实际 API34 ART/system Android 类、shell UID2000、自有 UUID 目录，旧版本和新版本分别执行下列操作，各 100 次；每类另先预热 5 次。两个文件 adapter 使用完整原生源文件；图片验证按字节抽取实际 `exclusive` 方法及其 root/depth 字段上下文，并非完整图片账本或 React 图片页面运行。

| 操作 | 旧版 fd 增量 | 新版 fd 增量 |
| --- | ---: | ---: |
| 正常读取后关闭 | 100 | 0 |
| channel 先关闭，再重复关闭 stream | 100 | 0 |
| 读取作用域内抛异常 | 100 | 0 |
| exclusive 写入及 fsync | 100 | 0 |
| 图片锁正常返回及嵌套调用 | 100 | 0 |
| 图片锁作用域抛异常 | 100 | 0 |
| 拒绝目录作为普通文件读取 | 0 | 0 |
| 拒绝符号链接读取 | 0 | 0 |

每一项同时核对全进程 fd 和自有目录 fd，结果一致。旧版累计泄漏 600 个描述符，随该独立探针进程退出释放。新版没有增长。实际 SDK 编译、D8 产物与推送字节 hash 相同，源文件前后 hash 不变，精确自有远端目录已清理。

仓库测试默认跳过 native 工具链依赖，显式运行 SDK 回归：

```sh
FOUNDATION_ANDROID_FILE_FD_TESTS=1 node --test \
  packages/foundation-native-debug/android-file-descriptor-ownership.test.mjs
```

额外指定 `FOUNDATION_ANDROID_FILE_FD_SERIAL` 才运行隔离模拟器 ART 探针；它不安装 APK、不调用系统 KeyStore、不读写正式 App 数据。保留本地证据可设置 `FOUNDATION_ANDROID_FILE_FD_OUTPUT` 为一个尚不存在的目录。历史旧版对照通过 Python 工具的显式 `--baseline` 指向上述归档另行执行，不依赖仓库测试默认存在历史 artifacts。

工具最初的 SDK 目录发现、抽取 harness 缺 import 和 D8 Java 环境配置失败保留在独立 artifacts；这些发生于实际探针运行之前，修正工具后才取得本片通过结果，没有放宽产品代码验证条件。

证据：[ART 结果](../../artifacts/p1-batch15b-android-file-fd-art-r4/report.json)、[准确源码/二进制映射](../../artifacts/p1-batch15b-android-file-fd-art-r4/source-and-binary.json)、[仓库 SDK 回归日志](../../artifacts/p1-batch15b-root-android-file-fd-test.log)。本片未构建或安装新的完整 App，不能作为正式 Host、普通 App UID、物理设备、完整图片模块或 B15b 生产入主验收。
