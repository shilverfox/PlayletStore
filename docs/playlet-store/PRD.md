# PlayletStore MVP 产品需求文档（PRD）

| 文档属性 | 内容 |
| --- | --- |
| 产品名称 | PlayletStore（短剧内容商店 MVP） |
| 文档版本 | v1.0.0（MVP Scope Freeze） |
| 适用平台 | Android / iOS / HarmonyOS（React Native 三端统一基座 `@foundation/*`） |
| 文档状态 | 评审定稿（供架构师冻结 API/技术契约与工程团队端到端实现） |

---

## 1. 产品概述与目标 / 非目标（Scope & Non-Goals）

### 1.1 产品定位与双重目标

**PlayletStore** 是一款面向移动端的商业短剧内容商店 MVP，基于自研三端（Android / iOS / HarmonyOS）React Native 基座（`@foundation/*`）构建。本项目承载明确的**双重目标**：

1. **业务交付目标**：端到端交付一款体验完整、交互流畅、可在 Android / iOS / HarmonyOS 三端真实运行的短剧内容商店 MVP，覆盖“剧场发现 → 剧集详情与追剧 → 登录与多账号隔离 → VIP 动态活动会场 → 系统设置与诊断”的完整闭环。
2. **基座压测目标**：通过真实商业业务场景，全量验证基座 8 大核心能力域（启动引导、Session Lite Protocol 4 会话与安全、网络与弱网连接、作用域加密存储、受控私有图片、路由与 DeepLink、远程模块动态发布运行时、权限/配置/升级/可观测性），在真实三端联调中暴露并收敛基座摩擦点。

### 1.2 MVP 范围：5 大核心模块 / 6 个核心页面

为确保工程团队在三端高质量按期交付，MVP 严格锁定 **5 大功能模块、6 个核心页面**，零范围蔓延：

| 模块编号 | 模块名称 | 对应页面（共 6 页） | 导航承载方式 | 核心验证的基座能力域 |
| --- | --- | --- | --- | --- |
| **M1** | 剧场首页（Theater Feed） | **P1：剧场首页** | 底部 Tab 1（默认首页） | Boot、Network/Ky、Connectivity、Controlled Image（公开图）、UI Paging |
| **M2** | 剧集详情与追剧互动（Playlet Detail） | **P2：剧集详情页** | Stack Push / 外部 DeepLink 直达 | Routing & DeepLink（冷/热启动）、Scoped Storage、Session 匿名拦截 |
| **M3** | 账号登录、多账号切换与个人中心 | **P3：登录页**<br>**P4：个人中心页** | P3：Modal/Push 拦截页<br>P4：底部 Tab 3 | Session Lite Protocol 4、401 静默刷新、Scoped Storage 隔离、Controlled Image（私密图鉴权与切号清理） |
| **M4** | VIP 活动会场远程动态模块 | **P5：VIP 活动会场页** | 底部 Tab 2（远程模块容器） | Release Runtime、Re.Pack Federation、验签/降级/回滚 |
| **M5** | 设置、权限与可观测诊断中心 | **P6：设置与诊断中心页** | 底部 Tab 4（或个人中心右上角直达 + Tab 4 入口） | Permissions、Config、App Upgrade、Connectivity、Observability（OTLP）、App Info |

> **导航架构定稿**：底部主导航固定 4 个 Tab：**剧场（P1）**、**VIP 会场（P5）**、**我的（P4）**、**设置（P6）**；栈内独立页面 2 个：**剧集详情（P2）**、**登录页（P3）**。总计 6 个核心页面。

### 1.3 明确的非目标（Non-Goals）

以下能力明确排除在 MVP 之外，严禁在开发过程中私自引入：

- **不做真实音视频流转码、HLS/DASH 解码与 DRM 版权加密播放**：剧集详情页采用“模拟播放器预览区”（展示封面、剧集进度条、模拟播放/暂停计时器与切集状态），以验证进度持久化与选集状态机。
- **不做真实第三方支付清算（Apple IAP / 支付宝 / 微信支付 / 华为支付）**：VIP 权益、专属剧单与活动领取均通过本地真实 Mock 后端服务闭环。
- **不做复杂社交互动系统**：不涉及实时弹幕、即时通讯（IM）、关注粉丝流、内容审核后台。
- **不做多语言国际化（i18n）与全量暗黑模式切换**：MVP 统一使用简体中文与 `@foundation/ui` 默认主题 Token。
- **不做后台运营 CMS**：剧集数据、远程配置、升级策略、远程模块 Manifest 均由本地 Mock Server 提供可控的静态/可切换测试数据。

---

## 2. 核心用户角色与状态机

### 2.1 用户角色与预置测试账号

| 角色类型 | 会话态标识 | 预置测试账号 | 权益与隔离属性 |
| --- | --- | --- | --- |
| **匿名访客** | `anonymous` | 无（未登录态） | 可浏览公开剧场流、搜索筛选、查看剧集详情与免费集试看；触发收藏、追剧、查看 VIP 私有海报时拦截并跳转登录页。 |
| **登录用户 A（VIP）** | `authenticated` | 用户名：`alice`<br>密码：`playlet123`<br>角色：`vip` | 拥有 VIP 会员身份；可解锁全部 VIP 集预览、查看 VIP 专属私密封面画廊（需私有图片令牌鉴权）；拥有独立加密隔离的追剧列表、观看进度与个人偏好。 |
| **登录用户 B（普通）** | `authenticated` | 用户名：`bob`<br>密码：`playlet123`<br>角色：`standard` | 普通登录用户（非 VIP）；可独立追剧/收藏并保存自己的观看进度；访问 VIP 专属集或 VIP 私密画廊时提示权益不足（或展示专属受限态），且与 `alice` 的所有本地缓存/存储/图片令牌 100% 物理隔离。 |

### 2.2 全局会话与启动状态机

```mermaid
stateDiagram-v2
    [*] --> Uninitialized
    Uninitialized --> Booting: App 冷启动 (@foundation/boot)
    Booting --> Anonymous: 本地无有效会话 / 会话恢复失败
    Booting --> Authenticated: Session Lite 恢复有效会话 (alice/bob)

    Anonymous --> LoggingIn: 触发登录 (主动点击或受限操作拦截)
    LoggingIn --> Authenticated: 登录成功 (写入加密凭据 + 激活作用域)
    LoggingIn --> Anonymous: 取消登录 / 登录失败

    Authenticated --> RefreshingToken: 业务请求返回 401 (accessToken 过期)
    RefreshingToken --> Authenticated: refreshToken 静默刷新成功并重放原请求
    RefreshingToken --> Anonymous: refreshToken 失效 (清理会话并引导重新登录)

    Authenticated --> SwitchingAccount: 触发一键切换账号 (如 alice -> bob)
    SwitchingAccount --> Authenticated: 旧作用域清理完成 + 新账号登录激活 (零串号)
    SwitchingAccount --> Anonymous: 切号登录失败 (旧账号已清理，安全回落匿名态)

    Authenticated --> LoggingOut: 触发退出登录
    LoggingOut --> Anonymous: 销毁凭据 + 清理用户作用域存储与私有图片缓存
```

### 2.3 角色权限与行为边界矩阵

| 能力 / 操作 | 匿名访客 (`anonymous`) | 普通用户 (`bob`) | VIP 用户 (`alice`) |
| --- | --- | --- | --- |
| 浏览剧场首页、分类筛选、关键词搜索 | 允许 | 允许 | 允许 |
| 查看剧集详情 & 免费集（1–5 集）模拟播放 | 允许（进度仅内存态，不写账号库） | 允许（进度持久化至 `bob` 作用域） | 允许（进度持久化至 `alice` 作用域） |
| 播放 VIP 剧集（6–20 集） | 拦截 → 引导登录（P3） | 提示“VIP 专享，前往 VIP 会场” | 允许（进度持久化至 `alice` 作用域） |
| 追剧 / 收藏剧集 | 拦截 → 引导登录（P3），登录成功后自动续做或回跳详情页 | 允许（写入服务端 + `bob` 本地隔离缓存） | 允许（写入服务端 + `alice` 本地隔离缓存） |
| 查看 VIP 专属私密封面画廊 | 隐藏或引导登录 | 展示“仅限 VIP 查看”引导态 | 通过 `@foundation/image` 受控鉴权加载并展示 |
| 访问 VIP 活动会场远程模块（P5） | 允许浏览活动说明，领取操作引导登录 | 允许浏览，展示开通/体验入口 | 允许浏览并展示已激活 VIP 权益与专属剧单 |
| 设置、权限测试、升级检查、OTLP 诊断上报 | 允许 | 允许（诊断快照附带脱敏 `userId`） | 允许（诊断快照附带脱敏 `userId`） |

### 2.4 跨状态关键业务规则

1. **匿名拦截与登录回跳（Pending Intent）**：匿名用户在 P2 点击“追剧/收藏”或点击 VIP 集时，路由跳转至 P3 登录页并携带 `redirectRoute` 与可选 `pendingAction`；登录成功后自动返回原详情页并刷新权限态（若为追剧动作则自动完成追剧状态同步）。
2. **401 并发请求防雪崩刷新**：多个接口同时返回 `401 TOKEN_EXPIRED` 时，由 `@foundation/session` + `@foundation/network` 协调仅发起**一次** `POST /auth/refresh`；刷新成功后挂起队列自动携带新 `accessToken` 重放；若 `refreshToken` 亦过期，则统一登出回落 `anonymous` 并弹出“登录状态已过期，请重新登录”提示。
3. **切号原子隔离（Zero Cross-Account Leakage）**：从 `alice` 切换至 `bob`（或退出登录）时，必须在界面渲染新账号数据前完成：① 取消旧账号在途网络任务；② 切换/清理旧账号在 `@foundation/scoped-storage` 中的作用域句柄；③ 吊销并清理旧账号在 `@foundation/image` 中的私有图片访问令牌与受控缓存；④ 重置内存中的个人中心/追剧状态。

---

## 3. 5 大核心功能模块与验收标准（AC）

### 3.1 M1：剧场首页（Theater Feed — P1）

#### User Stories
- **US-M1-01**：作为访客或登录用户，我希望打开 App 后能快速看到精选 Banner、短剧分类 Tab 和剧集卡片列表，以便浏览最新热门短剧。
- **US-M1-02**：作为用户，我希望按分类（全部 / 都市 / 悬疑 / 古装 / 科幻）切换和按关键词搜索短剧，并支持下拉刷新与上拉加载更多。
- **US-M1-03**：作为弱网或离线环境下的用户，我希望清晰看到网络断开提示横幅，并在网络恢复后一键重试恢复内容，而不是陷入无限白屏或报错崩溃。

#### 页面结构与交互规范
1. **顶部搜索栏**：支持输入关键词实时/回车检索（防抖 300ms），支持一键清空返回默认流。
2. **弱网/断网状态横幅**：监听 `@foundation/connectivity`，当设备处于 `offline` 时在顶部搜索栏下方常驻黄色/红色提示条（“当前网络不可用，请检查网络连接” + “重试”按钮）；恢复 `online` 后自动隐藏并允许刷新。
3. **推荐 Banner 轮播区**：展示 3 张精选剧集横幅海报（公开受控图 `@foundation/image`），点击直达对应 P2 剧集详情页；在非“全部”分类或搜索态下收起以突出列表。
4. **分类 Tab 栏**：固定 5 个分类：`全部`、`都市`、`悬疑`、`古装`、`科幻`。切换 Tab 时重置分页并展示骨架屏。
5. **剧集卡片流（双列网格或高信息密度单列卡片）**：
   - 每张卡片展示：公开封面图（带占位图与加载失败兜底）、剧名、分类标签、总集数（如“全 20 集”）、VIP 角标（如有 VIP 集）、播放热度值。
   - 首次加载展示骨架屏（Skeleton）；支持下拉刷新（Pull-to-Refresh）与上拉分页加载（每页 `pageSize = 10`，底部展示“加载中 / 已全部加载 / 加载失败点击重试”）。

#### 业务规则与边界场景
- **BR-M1-01**：公开封面图必须经 `@foundation/image` 加载并声明 `public` 策略，禁止绕过基座图片组件使用裸 `Image` 加载受控域资源。
- **Edge-M1-01（冷启动离线）**：冷启动时设备无网，首屏不崩溃，展示断网横幅与空态重试卡片；恢复网络点击“重试”后正常拉取首屏数据。
- **Edge-M1-02（分页中途断网）**：第 1 页已渲染，上拉加载第 2 页失败时，保留第 1 页内容并在列表底部展示“加载失败，点击重试”。
- **Edge-M1-03（搜索无结果）**：展示清晰的空态提示与“清空搜索”按钮。

#### 验收标准（AC）
- **AC-M1-01**：冷启动进入 P1，首次数据加载期间可见骨架屏，数据返回后正确渲染 Banner、5 个分类 Tab 及至少 10 条剧集卡片。
- **AC-M1-02**：切换任意分类 Tab 或输入有效关键词，列表数据按对应条件准确刷新；下拉刷新与上拉翻页（至少 2 页）均工作正常且无重复条目。
- **AC-M1-03**：开启飞行模式（或断开网络）后，2 秒内页面顶部出现离线横幅；恢复网络后横幅消失，点击重试或下拉刷新可成功加载剧集列表。
- **AC-M1-04**：所有公开封面图均正常渲染；当单张图片 URL 404 时展示统一兜底占位图，不影响列表滚动。

---

### 3.2 M2：剧集详情与追剧互动（Playlet Detail — P2）

#### User Stories
- **US-M2-01**：作为用户，我希望查看短剧的完整简介、选集列表（1–20 集）并区分免费集与 VIP 集，以便决定是否追剧。
- **US-M2-02**：作为登录用户，我希望在模拟播放器预览区切换剧集并自动记录观看进度，下次再进入或杀进程重启后仍能续播到上次的集数与秒数。
- **US-M2-03**：作为用户，我希望通过外部链接（DeepLink）无论 App 处于后台（热启动）还是未启动（冷启动），都能直接打开指定短剧的指定集数。

#### 页面结构与交互规范
1. **模拟播放器预览区（顶部 16:9 区域）**：
   - 展示当前选定集数的剧照封面、当前集标题（如“第 3 集：暗夜重逢”）、模拟播放进度条（00:00 / 01:30）、播放/暂停切换按钮、快进 15 秒按钮。
   - 点击播放后前端定时器每秒递增进度；暂停、切集或离开页面时，若为登录态则将 `{ playletId, episode, positionSec, updatedAt }` 持久化至当前用户作用域的 `@foundation/scoped-storage`。
   - 若用户选中 VIP 集（6–20 集）：匿名态弹出登录拦截引导；普通用户（`bob`）在播放区展示遮罩“VIP 专享剧集，前往 VIP 会场解锁”；VIP 用户（`alice`）正常模拟播放。
2. **剧集信息与操作栏**：
   - 展示剧名、评分、分类、更新状态、简介（支持展开/收起）。
   - **追剧/收藏按钮**：点击切换已追剧/未追剧状态，调用后端接口并同步本地用户作用域缓存；匿名点击时拦截跳转 P3 登录页。
   - **分享/复制 DeepLink 按钮**：生成当前剧集与集数的标准 DeepLink（如 `playletstore://playlet/pl-1001?episode=3`），便于 QA 与用户自测 DeepLink 跳转。
3. **选集网格（1–20 集）**：
   - 1–5 集标记为免费；6–20 集右上角显示 `VIP` 徽标；当前播放集高亮边框；已看过进度的集数显示“上次看到 XX:XX”提示。

#### 外部 DeepLink 规范（冷/热启动直达）
- **标准 URI 格式**：`playletstore://playlet/<playletId>?episode=<n>`（`episode` 可选，默认 1；超出 `1..totalEpisodes` 范围时自动钳位至 1 并给轻提示）。
- **冷启动路径**：App 未启动时由系统通过 DeepLink 唤起 → Native 侧（Android/iOS 经 `@foundation/native-deeplink` 加密收件箱持久化；HarmonyOS 经 Ability `Want` URI 传入）暂存 → `@foundation/boot` 与 Session 初始化完成后，由 `@foundation/routing` 消费并直达 P2，选中指定 `episode`。
- **热启动路径**：App 在前台或后台运行时接收 DeepLink → 直接导航/更新栈顶至 P2 并切换到目标 `playletId` 与 `episode`。

#### 业务规则与边界场景
- **BR-M2-01**：观看进度仅对 `authenticated` 用户持久化到 `@foundation/scoped-storage`（按 `userId` 作用域隔离）；匿名用户的进度仅保留在当前页面内存，退出页面即销毁。
- **Edge-M2-01（冷启动 DeepLink 指向不存在的 `playletId`）**：P2 展示“该剧集已下架或不存在”友好空态页，提供“返回剧场首页”按钮，不闪退。
- **Edge-M2-02（冷启动 DeepLink 指向 VIP 集且当前为匿名态）**：正常落地 P2 并定位至该集，播放区显示“登录查看 VIP 剧集”拦截卡片，点击登录完成并回跳后按账号权益决定解锁或提示升级。
- **Edge-M2-03（收藏接口请求期间断网）**：按钮禁用防连点，接口失败后回滚 UI 状态并弹出 Toast 提示“网络异常，收藏失败”。

#### 验收标准（AC）
- **AC-M2-01**：从 P1 点击任意剧集进入 P2，正确展示简介、1–20 集选集列表（1–5 免费、6–20 标 VIP）及模拟播放器预览区。
- **AC-M2-02**：以 `alice` 登录并在某剧第 8 集播放至 `00:30`，强杀 App 重启后再次进入该剧，自动定位第 8 集并恢复至 `00:30`；切换为 `bob` 后进入同一剧集，不显示 `alice` 的第 8 集观看进度。
- **AC-M2-03**：匿名状态下点击“追剧/收藏”，成功拦截并跳转 P3 登录页；完成登录后自动返回 P2 且该剧变为“已追剧”状态。
- **AC-M2-04**：在 Android、iOS、HarmonyOS 三端分别执行冷启动与热启动外部 DeepLink `playletstore://playlet/pl-1001?episode=4`，均能准确直达 P2 并高亮选中第 4 集，且无重复消费（切回后台再切回前台不会重复跳转）。

---

### 3.3 M3：账号登录、多账号切换与个人中心（Account & Profile — P3 & P4）

#### User Stories
- **US-M3-01**：作为用户，我希望通过账号密码或“测试账号快捷填充”快速登录（`alice` / `bob`），并在登录态过期（401）时无感自动刷新令牌继续使用。
- **US-M3-02**：作为 VIP 用户，我希望在个人中心查看自己的追剧列表、观看历史以及 VIP 专属私密封面画廊。
- **US-M3-03**：作为多账号测试/真实用户，我希望能够一键切换账号或退出登录，并确保旧账号的收藏缓存、观看进度和私密图片令牌被彻底隔离与清理，绝不出现串号泄漏。

#### 页面结构与交互规范
1. **P3：登录页**：
   - 账号输入框、密码输入框、“登录”主按钮。
   - **测试快捷入口区（MVP 联调便利设计）**：提供两个一键填入/快捷登录按钮：`快捷登录 Alice (VIP)`、`快捷登录 Bob (普通)`，降低三端 QA 验证成本，同时保留手动输入验证错误密码（401/400）的表单路径。
   - 错误提示区：展示账号密码错误或网络异常提示。
2. **P4：个人中心页**：
   - **未登录态（`anonymous`）**：展示访客占位头像、“登录以同步追剧与 VIP 权益”卡片及“立即登录”按钮；不展示任何历史用户的追剧列表或私密画廊。
   - **已登录态（`authenticated`）**：
     - **用户头部卡片**：头像、用户名、用户 ID、身份徽标（`VIP 会员` / `普通会员`）。
     - **快捷操作栏**：`一键切换账号`（若当前为 `alice` 则切换至 `bob`，反之亦然，支持二次确认弹窗）、`模拟 Token 过期并触发刷新`（用于验收 401 自动静默刷新闭环）、`退出登录`。
     - **我的追剧列表**：展示当前账号已收藏/追剧的短剧卡片（含上次观看至第几集），点击直达 P2；支持左滑/按钮取消追剧。
     - **VIP 专属私密封面画廊**：
       - 使用 `@foundation/image` 受控私有图片模式加载需要会话鉴权的私密高清海报（后端校验私有图片令牌/会话身份，无有效鉴权返回 401/403）。
       - `alice`（VIP）可见 4 张受控私密海报并支持点击预览大图；`bob`（普通用户）看到锁定态卡片“升级 VIP 解锁私密海报画廊”及前往 P5 按钮。

#### 业务规则与边界场景
- **BR-M3-01（Session Lite Protocol 4）**：登录凭据必须经 `@foundation/session`（Session Lite）+ `@foundation/security`（Android Keystore / iOS Keychain / HarmonyOS HUKS）加密持久化，严禁明文写入 AsyncStorage 或日志。
- **BR-M3-02（401 静默刷新）**：点击“模拟 Token 过期并触发刷新”或真实 `accessToken` 过期后，发起受保护接口请求（如 `GET /me/favorites`）收到 `401`，基座拦截器自动调用 `POST /auth/refresh` 换取新令牌并无感重放原请求，用户无须重新登录；页面给出轻提示或诊断记录证明刷新发生。
- **BR-M3-03（切号/登出彻底清理）**：切换账号或退出登录时，必须触发 Session 生命周期清理钩子：
  - 销毁旧账号 Session 凭据与内存状态；
  - 隔离/清理旧账号 `@foundation/scoped-storage` 作用域访问权（新账号无法读到旧账号任何 key）；
  - 清理旧账号 `@foundation/image` 受控私有图片令牌与内存/磁盘私有缓存。
- **Edge-M3-01（Refresh Token 亦失效）**：当 `POST /auth/refresh` 返回 `401 REFRESH_EXPIRED` 时，自动中止重放、执行完整登出清理、回落 `anonymous` 并弹出提示引导重新登录。
- **Edge-M3-02（切号过程中断网）**：若切换账号发起新登录请求失败，旧账号已处于清理/退出态，App 安全回落至 `anonymous` 并提示网络错误，绝不回退展示旧账号敏感数据。

#### 验收标准（AC）
- **AC-M3-01**：分别使用 `alice` 与 `bob` 登录，重启 App 后均能通过 Session Lite 自动恢复对应登录态，无需重新输入密码。
- **AC-M3-02**：在 `alice` 态下触发 Token 过期测试（模拟 `accessToken` 失效），随后拉取追剧列表或刷新个人中心，系统自动完成一次静默刷新并成功返回数据，全程不跳转登录页。
- **AC-M3-03（核心安全验收 — 零串号）**：
  1. `alice` 登录 → 收藏剧集 A、观看剧集 A 至第 10 集 `00:45`、成功加载并展示 VIP 专属私密封面画廊。
  2. 点击“一键切换账号”切换至 `bob`。
  3. 验证 `bob` 的追剧列表中**绝不出现** `alice` 的剧集 A；进入剧集 A 详情页**绝不出现**第 10 集 `00:45` 的进度；VIP 私密画廊**绝不闪现** `alice` 的私有海报且旧私有图片令牌已被吊销/失效。
- **AC-M3-04**：点击“退出登录”后，个人中心立即切回访客态，本地受控私有图片缓存与活跃凭据已清理；杀进程重启后仍处于 `anonymous` 态。

---

### 3.4 M4：VIP 活动会场远程动态模块（VIP Campaign Remote Module — P5）

#### User Stories
- **US-M4-01**：作为业务运营/产品，我希望 VIP 活动会场作为独立远程 RN 模块动态下发与更新，以便在不发宿主新版本的前提下迭代活动页。
- **US-M4-02**：作为用户，我希望切换到“VIP 会场”Tab 时流畅加载活动内容并查看限时 VIP 专属剧单；若网络异常或远程包校验失败，我希望看到清晰的降级提示与重试/回滚能力，而非整个 App 崩溃。

#### 页面结构与交互规范
1. **宿主容器层（Host Shell Container）**：
   - 挂载在底部 Tab 2，负责通过 `@foundation/release-runtime` + `Re.Pack` 拉取远程模块 Manifest、校验产物完整性与签名、执行脚本加载并渲染远程导出的根组件 `VipCampaignScreen`。
   - 加载中展示统一骨架屏与模块版本加载状态指示（如“正在校验并加载 VIP 会场模块…”）。
2. **远程模块业务内容（`VipCampaignScreen`）**：
   - **限时活动头图与倒计时**：展示当前活动主题（如“暑期短剧 VIP 狂欢季”）与远程模块当前生效版本号（如 `vip-campaign@1.0.0`）。
   - **VIP 专属剧单推荐**：展示 3–5 部 VIP 精选短剧卡片，点击通过宿主注入的路由能力跳转至宿主 P2 剧集详情页。
   - **模拟权益领取/状态区**：`alice` 显示“您已是尊贵 VIP，已解锁全部活动剧单”；`bob` 显示“立即体验活动权益（Mock 提示）”；匿名态点击跳转 P3 登录。
3. **异常降级与回滚 UI（宿主页兜底）**：
   - 当远程模块**下载失败（离线/超时）**、**验签/SHA-256 校验失败**或**运行时渲染异常（ErrorBoundary 捕获）**时：
     - 宿主捕获错误并上报诊断事件（`@foundation/observability`）；
     - 展示优雅降级卡片：明确区分失败原因（网络不可用 / 安全校验未通过已拦截 / 模块异常已回滚至安全状态），提供“重新加载”按钮与“返回剧场首页”按钮；
     - 若本地存在上一个已验证健康版本（Last Known Good），`@foundation/release-runtime` 按健康提交/回滚策略自动回滚并在页面顶部提示“新版本校验异常，已自动回滚至稳定版本 vX.Y.Z”。

#### 业务规则与边界场景
- **BR-M4-01**：远程模块必须通过 `@foundation/federation-build`（Re.Pack）构建独立产物，并经 `@foundation/release-runtime` + `@foundation/release-contracts` 完成 Manifest 校验与签名/哈希验证，严禁加载未验签的远程脚本。
- **BR-M4-02**：远程模块与宿主共享 React / React Native / `@foundation/ui` / 宿主路由桥接契约，不得破坏宿主全局 Session 隔离。
- **Edge-M4-01（模拟篡改包 / 验签失败）**：Mock Server 提供开关返回被篡改的远程包哈希或非法签名，宿主必须拒绝执行并在 2 秒内呈现安全降级/回滚提示。
- **Edge-M4-02（首次离线访问 P5）**：本地无已安装远程包且处于离线态，展示离线降级卡片，恢复网络点击重试后成功下载并渲染。

#### 验收标准（AC）
- **AC-M4-01**：在线状态下切入 Tab 2，宿主经 `@foundation/release-runtime` 成功校验并加载远程 `vip-campaign` 模块，页面正确渲染活动头图、模块版本号与 VIP 专属剧单，点击剧单卡片可正常跳转至宿主 P2 详情页。
- **AC-M4-02**：开启 Mock Server 的“验签失败/包损坏”测试开关后刷新或重新加载，宿主准确拦截非法包，不发生白屏或 Crash，展示降级提示或自动回滚至上一健康版本。
- **AC-M4-03**：关闭网络首次进入 Tab 2，展示离线降级态与重试按钮；恢复网络点击重试后成功加载远程模块。

---

### 3.5 M5：设置、权限与可观测诊断中心（Settings & Diagnostics — P6）

#### User Stories
- **US-M5-01**：作为用户，我希望在设置页便捷申请和管理相机（扫码）/相册等系统权限，在被拒绝后能一键跳转系统设置页重新开启。
- **US-M5-02**：作为用户与 QA，我希望手动触发远程配置拉取与版本升级检查，验证强制/可选升级弹窗及应用商店跳转链路。
- **US-M5-03**：作为研发与排障人员，我希望在诊断中心实时查看当前网络状态、三端运行时信息与 Session Lite 状态快照，并支持一键上报结构化诊断日志到 OTLP 后端。

#### 页面结构与交互规范
1. **系统权限演示区（`@foundation/permissions`）**：
   - 提供两个典型权限项：**相机权限（用于扫码直达短剧）**、**相册权限（用于保存海报）**。
   - 每项实时展示当前权限状态（`granted` / `denied` / `blocked` / `unavailable`）与操作按钮：
     - 未授权时点击“申请权限”拉起系统原生权限弹窗；
     - 被永久拒绝（`blocked`）时按钮变为“前往系统设置”，点击调用基座能力拉起 OS 应用设置页，返回 App 后自动刷新最新权限状态。
2. **远程配置与版本升级区（`@foundation/config` + `@foundation/app-upgrade`）**：
   - 展示当前拉取的远程配置摘要（如 `theaterBannerEnabled`、`vipCampaignEnabled`、`configVersion`）与“刷新远程配置”按钮。
   - 提供“检查版本更新”按钮：调用升级策略接口，依据返回策略弹出升级弹窗（支持展示版本号、更新日志、**可选更新（稍后再说/立即更新）**与**强制更新（仅立即更新，不可关闭）**两种模式）；点击“立即更新”触发 `@foundation/app-upgrade` / `@foundation/native-app-store` 跳转应用市场（或 Mock 回调反馈）。
3. **实时网络状态卡片（`@foundation/connectivity`）**：
   - 实时订阅并展示当前网络连通性（在线/离线）、网络类型（Wi-Fi / Cellular / None）及最近状态变更时间戳。
4. **运行时与 Session Lite 快照卡片（`@foundation/app-info` + `@foundation/session`）**：
   - 展示：Platform（Android / iOS / HarmonyOS）、App Version、Build Number、Bundle ID、Environment（Dev/Mock）。
   - 展示脱敏的 **Session Lite 状态快照**：当前认证态（`anonymous` / `authenticated`）、`userId`（匿名显示 `none`）、当前作用域代数/Epoch（切号后应单调递增或变更）、Token 存在态（仅显示布尔值 `hasAccessToken: true/false`，**严禁展示明文 Token**）。
5. **一键可观测诊断上报（`@foundation/observability`）**：
   - 提供“一键上报诊断日志（OTLP）”按钮，触发采集运行时上下文、近期错误/事件队列与诊断包，推送至本地 Mock OTLP Collector 端点（`POST /v1/logs` 或约定 OTLP HTTP 端点）。
   - 上报过程展示 loading，完成后返回 `traceId` / `reportId` 与 HTTP 状态反馈；同时提供“触发一条测试 JS 异常”按钮以验证异常自动捕获与上报链路。

#### 业务规则与边界场景
- **BR-M5-01（隐私与脱敏红线）**：诊断中心展示与 OTLP 上报的所有载荷严禁包含明文密码、`accessToken`、`refreshToken` 或私有图片原始鉴权令牌。
- **Edge-M5-01（离线触发升级检查或 OTLP 上报）**：离线点击“检查更新”提示网络不可用；离线点击“上报诊断日志”时写入本地诊断队列/给出明确失败反馈，不阻塞 UI。
- **Edge-M5-02（从系统设置页返回自动同步权限）**：利用 `@foundation/lifecycle` 前后台切回事件，用户从 OS 设置页修改权限返回 P6 时自动重查权限状态并刷新 UI。

#### 验收标准（AC）
- **AC-M5-01**：在三端分别测试相机/相册权限的“首次允许”、“拒绝”、“永久拒绝后点击前往系统设置并在设置中开启后返回 App 自动刷新为 `granted`”完整链路。
- **AC-M5-02**：点击“刷新远程配置”成功更新配置版本号与开关值；点击“检查版本更新”可分别触发并验证可选更新弹窗（可关闭）与强制更新弹窗（不可关闭，点击跳转商店）。
- **AC-M5-03**：切换设备 Wi-Fi/蜂窝/飞行模式，网络状态卡片在 2 秒内实时准确更新。
- **AC-M5-04**：Runtime 与 Session Lite 快照准确显示当前平台、版本号及脱敏会话状态；切号后快照中的 `userId` 与作用域标识同步变更且全程无明文 Token 露出。
- **AC-M5-05**：点击“一键上报诊断日志”，Mock OTLP 后端成功接收到结构化诊断日志载荷，前端展示上报成功及对应 `reportId`/`traceId`。

---

## 4. 基座能力验证矩阵（Foundation Coverage Matrix）

本矩阵将 PlayletStore 5 大业务模块与基座 8 大核心能力域、具体 `@foundation/*` 包及三端必测项一一绑定，作为研发集成与 QA 验收的基线清单：

| 基座能力域 | 关联模块 | 涉及 `@foundation/*` 包（JS & Native） | Android 必测项 | iOS 必测项 | HarmonyOS 必测项 |
| --- | --- | --- | --- | --- | --- |
| **1. 启动引导与生命周期** | M1, M2, M5 | `@foundation/boot`, `@foundation/native-boot`, `@foundation/lifecycle`, `@foundation/native-lifecycle`, `@foundation/app-info`, `@foundation/native-app-info` | 冷启动 ≤ 600ms；Boot Ledger 健康记录；前后台切换触发权限重查 | 冷启动 ≤ 600ms；Boot 阶段完成初始化；前后台切换事件准确回调 | Release 模拟器冷启动 ≤ 1000ms；Harmony Boot 与 Lifecycle ArkTS 桥接正常 |
| **2. 会话与安全（Session Lite Protocol 4）** | M2, M3, M5 | `@foundation/session`, `@foundation/native-session`, `@foundation/security`, `@foundation/native-security` | Keystore 加密存储；冷启恢复；401 并发防重放静默刷新；切号零串号 | Keychain 加密存储；冷启恢复；401 静默刷新；切号零串号 | HUKS 加密存储；Session Lite ArkTS 实现冷启恢复、401 刷新与切号隔离 |
| **3. 网络与连通性** | M1, M2, M3, M5 | `@foundation/network`（Ky）, `@foundation/native-network`, `@foundation/native-http`, `@foundation/connectivity` | 剧场流分页、超时重试、401 拦截；飞行模式 2s 内触发离线横幅 | 同 Android；ATS/本地 Mock HTTP 白名单策略正常；网络状态订阅准确 | Harmony Native HTTP（curl/MbedTLS）请求与取消在途任务正常；Connectivity 订阅准确 |
| **4. 作用域加密存储** | M2, M3 | `@foundation/scoped-storage`, `@foundation/native-storage`, `@foundation/files`, `@foundation/native-files` | 观看进度/追剧缓存按 `userId` 加密落盘；切号后 `bob` 无法读取 `alice` 任何数据 | 同 Android；Recoverable Commit 原子写入，杀进程重启不丢进度 | ArkTS 文件与作用域隔离存储读写一致；切号清理后零残留 |
| **5. 受控图片（公开/私密）** | M1, M2, M3 | `@foundation/image`, `@foundation/native-image` | 公开封面流畅加载与兜底；VIP 私密图带鉴权加载；切号/登出清理私有图缓存与令牌 | 同 Android；私有图加载不落明文公开缓存；切号后旧令牌立即失效 | Harmony `FoundationImageView` 渲染公开/私密图；`ImageTokenRegistry` 切号吊销生效 |
| **6. 路由与 DeepLink** | M2, M3, M4 | `@foundation/routing`, `@foundation/native-deeplink`（Android/iOS） | `adb shell am start` 冷/热启动 `playletstore://playlet/pl-1001?episode=4` 直达 P2，经 Native Inbox 持久化且仅消费一次 | `xcrun simctl openurl` 冷/热启动直达 P2，经 Native Inbox 持久化且仅消费一次 | 通过 `aa start` / Ability `Want` URI 传入 `@foundation/routing` 协调器，冷/热启动直达 P2 且不重复消费 |
| **7. 远程模块发布运行时** | M4 | `@foundation/release-runtime`, `@foundation/release-contracts`, `@foundation/module-runtime`, `@foundation/module-contracts`, `@foundation/module-policy`, `@foundation/federation-build` | Re.Pack 产物加载与验签；篡改包拦截降级；健康版本回滚 | 同 Android；iOS 平台独立 bundle 产物加载、验签与降级回滚 | Harmony 平台独立产物加载、验签失败安全拦截与降级 UI 闭环 |
| **8. 权限、配置、升级与可观测性** | M5 | `@foundation/permissions`, `@foundation/native-permissions`, `@foundation/config`, `@foundation/app-upgrade`, `@foundation/native-app-store`, `@foundation/observability`, `@foundation/native-observability` | 相机/相册权限全状态 + 跳设置页；Config/Upgrade 弹窗；一键 OTLP 上报成功 | 同 Android；iOS 权限文案与设置页跳转；Upgrade 商店拉起；OTLP 上报成功 | Harmony 权限弹窗与设置页引导；Config/Upgrade 闭环；ArkTS 诊断采集与 OTLP 上报成功 |

> **平台差异备忘**：`@foundation/native-deeplink` 当前面向 `android` 与 `ios` 提供加密持久化收件箱；HarmonyOS 端由宿主 Ability `onCreate`/`onNewWant` 接收 `Want.uri` 并转发至 `@foundation/routing` 统一消费，对外向业务层暴露一致的 DeepLink 路由行为。

---

## 5. 非功能指标与性能红线

### 5.1 性能红线（Release 验收口径）

| 指标项 | Android 红线 | iOS 红线 | HarmonyOS 红线 | 测量口径说明 |
| --- | --- | --- | --- | --- |
| **冷启动至首屏可交互（TTI）** | **≤ 600ms** | **≤ 600ms** | **≤ 1000ms**（Release 模拟器口径） | 从进程启动（Native Main/Application 入口）至 P1 剧场首页骨架屏或首屏框架渲染完成并响应触摸事件。 |
| **页面转场与列表帧率** | ≥ 55 FPS | ≥ 55 FPS | ≥ 50 FPS | P1 剧场流快速上下滑动、Tab 切换及 P1→P2 跳转无明显卡顿掉帧。 |
| **切号与登出清理耗时** | ≤ 300ms | ≤ 300ms | ≤ 500ms | 从触发切换/登出至旧作用域与私有图片缓存清理完毕并渲染目标态。 |

### 5.2 安全与数据隔离红线

1. **切号零串号（100% 物理/作用域隔离）**：
   - 内存态、磁盘 `scoped-storage`、受控图片令牌与缓存、在途网络请求四维必须 100% 隔离。
   - 任何跨账号数据泄露（哪怕仅闪现 1 帧旧账号私密图或旧追剧列表）均视为 **P0 阻断缺陷**。
2. **零明文凭据泄漏**：
   - `accessToken`、`refreshToken`、用户密码不得出现在控制台日志、OTLP 诊断包或非加密存储文件中。
3. **远程模块安全校验不可绕过**：
   - Release 模式下，远程模块 Manifest 签名或产物哈希校验失败时必须拒绝执行，不允许“跳过校验继续加载”。

### 5.3 离线容错与三端一致性

1. **全链路离线容错**：任意页面在无网环境下均不得 Crash 或无限转圈；须给出清晰离线反馈与恢复重试路径。
2. **三端一致体验**：Android / iOS / HarmonyOS 的 6 个核心页面功能、状态机流转、错误文案、DeepLink URI 协议及 Mock API 行为 100% 对齐，仅在系统原生弹窗（权限弹窗、系统设置、应用商店跳转）遵循各 OS 原生交互规范。

---

## 6. 核心数据实体与后端接口需求清单

本节为架构师冻结 REST / Mock Server API 契约与 TypeScript Schema 提供输入依据。

### 6.1 核心数据实体模型

| 实体名 | 核心字段 | 归属/存储说明 |
| --- | --- | --- |
| `Playlet` | `id`, `title`, `subtitle`, `category` (`urban`/`suspense`/`costume`/`scifi`), `coverUrl`（公开图）, `bannerUrl?`, `totalEpisodes` (固定 20), `freeEpisodes` (固定 5), `vipOnly`, `rating`, `hotScore`, `description` | Mock 后端下发，公开可读 |
| `Episode` | `playletId`, `episodeNumber` (1..20), `title`, `durationSec` (如 90), `isVip`, `previewImageUrl` | 随剧集详情下发 |
| `UserProfile` | `userId`, `username` (`alice`/`bob`), `nickname`, `avatarUrl`, `tier` (`standard`/`vip`), `vipExpireAt?` | 登录及 `/me/profile` 返回 |
| `AuthSession` | `accessToken`, `refreshToken`, `expiresInSec`, `user: UserProfile` | 交由 `@foundation/session` 加密托管 |
| `WatchProgress` | `playletId`, `episodeNumber`, `positionSec`, `updatedAt` | 持久化至 `@foundation/scoped-storage`（按 `userId` 隔离） |
| `FavoriteItem` | `playletId`, `createdAt`, `playlet: Playlet` | 服务端持久化 + 本地用户作用域缓存 |
| `PrivatePoster` | `id`, `title`, `imageUrl`（受控私有图端点）, `playletId`, `requiredTier` (`vip`) | 需有效会话与私有图鉴权令牌 |
| `VipCampaignManifest` | `moduleName` (`vip-campaign`), `version`, `platform`, `bundleUrl`, `sha256`, `signature`, `minHostVersion` | 供 `@foundation/release-runtime` 校验加载 |
| `RemoteConfigPayload` | `configVersion`, `features: { theaterBannerEnabled, vipCampaignEnabled, maxPageSize }`, `updatedAt` | 供 `@foundation/config` 消费 |
| `AppUpgradePolicy` | `latestVersion`, `minSupportedVersion`, `forceUpgrade`, `releaseNotes`, `storeUrl` | 供 `@foundation/app-upgrade` 消费 |

### 6.2 后端与 Mock Server 接口需求清单

#### A. 公开内容接口（匿名 & 登录均可访问）
| 接口 | Method & Path | 说明与关键参数 |
| --- | --- | --- |
| 剧场首页聚合/列表 | `GET /api/v1/playlets` | Query: `category?`, `keyword?`, `page=1`, `pageSize=10`。返回 `banners[]`（首页第一页）、`items[]`、`hasMore`、`total`。 |
| 剧集详情与选集 | `GET /api/v1/playlets/:id` | 返回 `playlet` 详情、`episodes[1..20]`；若携带有效登录态，一并返回当前用户的 `isFavorited`。不存在返回 `404`。 |
| 公开封面图静态服务 | `GET /assets/public/:filename` | 公开剧集封面与 Banner 图（支持测试 404 兜底）。 |

#### B. 认证与用户隔离接口（Session Lite Protocol 4）
| 接口 | Method & Path | 说明与关键参数 |
| --- | --- | --- |
| 账号密码登录 | `POST /api/v1/auth/login` | Body: `{ username, password }`。预置 `alice`（VIP）与 `bob`（standard），密码均为 `playlet123`。返回 `AuthSession`。 |
| 刷新令牌 | `POST /api/v1/auth/refresh` | Body: `{ refreshToken }`。返回新的 `accessToken` 与 `refreshToken`；失效返回 `401 REFRESH_EXPIRED`。 |
| 退出登录 | `POST /api/v1/auth/logout` | Header: `Authorization: Bearer <accessToken>`。服务端吊销当前会话与私有图片令牌。 |
| 获取个人资料 | `GET /api/v1/me/profile` | 需鉴权。返回当前 `UserProfile`。 |
| 获取我的追剧列表 | `GET /api/v1/me/favorites` | 需鉴权。严格按 Token 对应 `userId` 返回其专属 `FavoriteItem[]`。 |
| 追剧 / 取消追剧 | `POST /api/v1/me/favorites/:playletId`<br>`DELETE /api/v1/me/favorites/:playletId` | 需鉴权。操作当前登录用户的收藏状态，幂等返回最新状态。 |
| 获取 VIP 私密画廊元数据 | `GET /api/v1/me/vip-posters` | 需鉴权。`alice`（VIP）返回 `PrivatePoster[]`；`bob` 返回 `403 VIP_REQUIRED`。 |
| 受控私有图片加载 | `GET /assets/private/:filename` | **强鉴权**：校验基座受控图片请求头/令牌，且仅允许 VIP 有效会话访问；未授权或切号后旧令牌访问返回 `401`/`403`。 |

#### C. 远程模块、配置、升级与可观测性接口
| 接口 | Method & Path | 说明与关键参数 |
| --- | --- | --- |
| VIP 远程模块 Manifest | `GET /api/v1/releases/vip-campaign/manifest` | Query: `platform` (`android`/`ios`/`harmony`), `hostVersion`。返回 `VipCampaignManifest`（含签名与哈希）。 |
| VIP 远程模块产物下载 | `GET /releases/vip-campaign/:platform/:version/:file` | 下发对应平台的 Re.Pack 远程 bundle 产物。 |
| 远程配置拉取 | `GET /api/v1/config` | Query: `platform`, `appVersion`。返回 `RemoteConfigPayload`。 |
| 版本升级检查 | `GET /api/v1/upgrade/check` | Query: `platform`, `currentVersion`。返回 `AppUpgradePolicy`。 |
| OTLP 诊断日志接收 | `POST /v1/logs`（或 `/api/v1/observability/otlp`） | 接收 `@foundation/observability` 上报的 OTLP JSON 诊断包，返回 `200 OK` 及 `{ reportId, receivedCount }`。 |

#### D. QA / 压测可控测试开关（Mock Server 辅助端点）
为支持三端自动化与手工压测，Mock Server 需支持通过请求头或控制端点触发以下异常场景：
1. **模拟 AccessToken 过期**：`POST /api/v1/test/expire-access-token`（使当前 `accessToken` 立即失效，下一次受保护请求返回 `401 TOKEN_EXPIRED` 以验证自动静默刷新）。
2. **模拟 RefreshToken 过期**：`POST /api/v1/test/expire-refresh-token`（验证刷新失败后安全登出回落 `anonymous`）。
3. **模拟远程模块验签失败/篡改**：`POST /api/v1/test/campaign-mode`（支持切换 `normal` / `tampered_hash` / `invalid_signature`，验证 `@foundation/release-runtime` 拦截与回滚）。
4. **模拟升级策略切换**：`POST /api/v1/test/upgrade-mode`（支持切换 `none` / `optional` / `force`，验证可选与强制升级弹窗）。
