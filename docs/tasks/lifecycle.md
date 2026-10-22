# B9-01 / C04 生命周期

2026-10-14。新增 FoundationLifecycle 原生模块、共享 LifecycleCoordinator；不改宿主入口或既有网络/图片/启动账本。Harmony adapter 尚缺，保留既有v3基线。

协议：`getSnapshot({protocolVersion:1})`；NativeEventEmitter 事件名 `FoundationLifecycle`。snapshot/event严格字段 schemaVersion=1、processId、realmId、sequence、appState(foreground/background/inactive)、event(snapshot/foreground/background/inactive/lowMemory/reload)、timestamp(epoch ms)。processId是进程内随机标识；realmId是native module实例标识，新RN实例改变，同实例不变；两者不持久化且不是安装ID。sequence实例内单调递增，快照不递增，事件丢失可产生间隔。错误 E_UNSUPPORTED/E_DISPOSED。没有后台无限执行承诺。

Android实际注册 LifecycleEventListener 和 application ComponentCallbacks2：resume foreground；pause/destroy inactive（跳到本应用原生Activity不误判整个应用background）；TRIM_MEMORY_UI_HIDDEN background；OS低内存及trim压力发lowMemory。同时在Application注册ActivityLifecycleCallbacks，所有原生Activity的resume恢复foreground，started/stopped身份集合判断最后可见Activity停止为background，配置变化不误发background；不要求修改AppDelegate/MainApplication入口。多窗口焦点inactive与进程可见性仍须设备矩阵核对。iOS观察UIApplication active/inactive/background和memory-warning通知，并在main queue串行发事件。销毁卸载原生监听；reload事件只是teardown尽力通知，旧JS realm可能已经不可执行，安全释放必须同时由宿主显式dispose与native资源invalidate兜底。

共享 coordinator 先订阅后snapshot，最多暂存256事件，初始化失败/缓冲溢出failclosed释放订阅。每实例start单flight单订阅；固定process/realm身份，丢弃旧实例及重复/倒序事件；非法schema释放scope并停止订阅。事件时间只展示，不当排序依据。快照序号以前的瞬时lowMemory不重放。宿主必须每realm创建一个coordinator，卸载调用dispose；不把此类设计成跨realm全局单例。

`createScope({moduleId,sessionId},pageId)`复用真实ModuleScope，组合身份去重；模块、页面可见性由调用方setVisible独立控制，不与app state混为一谈。register(release,{background?,lowMemory?,hidden?})默认仅scope/reload/dispose释放，显式策略触发一次。正在background或hidden时登记对应资源立即释放。A dispose不影响B；单资源异常不阻止兄弟释放。释放后资源需调用方重新登记，不自动重启请求/图像或重放副作用。用户隐私会话/账户切换策略不在此provider内自行执行。

验收：5项共享契约/故障测试，覆盖单订阅、旧realm、重复事件、A/B隔离、页面visibility、资源异常、reload/late event、snapshot竞态、初始化失败和lowMemory opt-in；严格TS通过。Android compileReleaseKotlin通过；iOS按实际Xcode SDK/header编译参数clang语法检查通过（异步invalidate内super调用有编译器静态分析warning，非编译失败）。日志/tmp/foundation-lifecycle-android.log与/tmp/foundation-lifecycle-ios-syntax.log。尚未PBX注册/设备运行，不将注入测试当OS事件验收。

Root接线：MainApplication注册FoundationLifecyclePackage；PBX新增FoundationLifecycle.mm；每realm创建`new NativeEventEmitter(NativeModules.FoundationLifecycle)`供coordinator，宿主启动start、卸载dispose；模块页面登记scope、实际Network/Image任务登记清理回调。设备矩阵应覆盖应用前后台/通知遮挡/相机原生页/低内存/realm重载/模块A卸载B继续、旧事件与资源数归零。多Activity/旋转和多窗口实际OS门禁仍待设备验收。

## Host观察入口补齐

`subscribe(listener)`返回幂等unsubscribe，复用coordinator唯一native订阅。已启动时立即回放当前state，启动快照与通过身份/序号/schema验证的新事件推送 `{kind:'state',state}`。异常listener隔离；嵌套dispose不会在terminal之后再向其他listener推送旧state。dispose后新subscribe只立即收到终态，不保留listener。

终态为独立JS观察记录 `{kind:'terminal',reason}`，reason为disposed/invalid-event/buffer-overflow/startup-failed/reload；不是伪造的native事件，不携带伪sequence。dispose清空observers和resources。原生快照失败会通知startup-failed并使start拒绝；非法事件通知invalid-event。当前getter仍是最后成功native状态，Host必须同时观察terminal，不能用最后state推断coordinator存活。

缓冲中的低内存等事件若sequence不大于已取得snapshot，按协议丢弃，不回放瞬时事件，因此不代表对应资源释放策略已执行。需要启动期保守清缓存的调用方应安排显式初始化任务。新增observer/reentrant/terminal回归后共享测试8项通过，严格TS通过；此次仅共享包变更，未更改native源。

## B9收口修复

补3项先失败后通过的回归：start前登记background资源且初始快照为background；addListener同步抛错释放已登记scope并发布startup-failed；100个策略资源释放后ModuleScope内部资源集合回到原水位。修前日志/tmp/lifecycle-red.log对应3失败，修后/tmp/lifecycle-green.log共11通过，严格TS通过。策略释放改由ModuleScope.add返回wrapper统一执行并移除闭包。订阅安装过程中同步回调导致关闭时也清除刚返回的订阅。

iOS改为std::atomic_bool同步closed fence，invalidate进入即置位；已排队snapshot拒绝、通知不发新事件。main线程立即移除通知并调用super.invalidate，其他线程将清理派至main；实际RCTEventEmitter.invalidate只需停止观察及清零监听计数，已按其源码接线。此路径不再尝试在销毁时发送reload事件；该事件无法保证旧realm接收，调用方仍必须显式dispose。新clang语法检查退出0且无先前missing-super警告；替代上文早期异步closed的限制。

Android初始快照结合真实ActivityManager.getMyMemoryState与RN lifecycle：已RESUMED为foreground；进程前台/可见但未RESUMED为inactive，其余为background，解决后台lazy provider初始化误报inactive。后台前台服务不代表可见UI，不提升foreground。Android Kotlin实际重新编译成功；原生运行/多窗口/队列竞态验收仍由root进行，此次没有新增设备通过声明。

## Root 第九批运行验收

A/I已真实注册/链接并在BootHost建立唯一宿主coordinator。两端100次真实OS前后台往返各200转换，同进程/realm且native序号递增；未用注入事件代替OS回调。真实后台取消30秒native请求，native cancel accepted=1/E_CANCELLED；Android实际RUNNING_LOW也取消新任务。A dispose/hidden仅取消A网络/图片，B成功。此处A/B是独立诊断scope，不是两个业务bundle的完整资源整合。iOS低内存、全局reload/原生页/业务模块矩阵仍待。11项共享回归与独立运行证据见[第九批主验收](../development-progress.md#第九批分工与验收)。
