# PlayletStore MVP UI/UX 设计规范（DESIGN_SPEC）

| 文档属性 | 内容 |
| --- | --- |
| 产品名称 | PlayletStore（短剧内容商店 MVP） |
| 规范版本 | v1.0.0（Stage 2 Design Freeze） |
| 关联文档 | [PRD.md](./PRD.md) · [ARCHITECTURE.md](./ARCHITECTURE.md) · [prototype.html](./prototype.html) |
| 适用平台 | Android / iOS / HarmonyOS（React Native `@foundation/ui` 三端统一设计系统） |
| 设计语言 | **Editorial Cinema Light（轻盈影院编辑风）** — 亮色高对比阅读基底 + 珊瑚红戏剧主色 + 香槟金黑曜石 VIP 尊享体系 |

---

## 1. 设计理念与视觉方向

PlayletStore 面向高频碎片化追剧场景，同时承载三端基座能力压测使命。UI 视觉遵循以下四大原则：

1. **海报优先、界面退让（Content-First）**：剧场主画布采用清爽暖灰白（`#F7F8FA`）与纯白卡片（`#FFFFFF`），让高饱和度短剧海报成为绝对视觉焦点；影院沉浸区（P2 播放器、P5 VIP 会场、P4 VIP 私密画廊）局部引入深邃黑曜石（`#14151A`）形成明暗节奏。
2. **双轨色彩语义（Drama Coral × VIP Gold）**：
   - **珊瑚红（`#FF3B5C`）**：主 CTA、追剧高亮、播放进度、热门标识。
   - **香槟金（`#D99B26` / `#F5B731`）**：VIP 身份徽标、VIP 选集角标、VIP 活动会场与私密画廊专属视觉语言。
3. **三端触控与安全区规范（Mobile Ergonomics）**：
   - 所有可交互元素触控热区 **≥ 44×44 dp/pt**；
   - 严格适配三端顶部状态栏（Status Bar / SafeAreaTop）与底部手势指示条（Home Indicator / SafeAreaBottom）；
   - 仅使用系统无衬线字体栈与等宽字体栈，确保零外部字体加载阻塞，守护 Android/iOS ≤ 600ms、HarmonyOS ≤ 1000ms 冷启动红线。
4. **状态可观测与安全边界显性化**：弱网横幅、匿名拦截、切号零串号、远程模块验签/回滚、Session Lite 脱敏快照均有清晰统一的语义色与视觉组件承载。

---

## 2. Design Tokens（设计令牌）

### 2.1 色彩系统（Color Tokens）

| Token 名称 | Hex / Value | 用途说明 |
| --- | --- | --- |
| `color.bg.canvas` | `#F7F8FA` | 页面默认底色（P1/P4/P6） |
| `color.bg.surface` | `#FFFFFF` | 卡片、输入框、底部导航栏、弹窗背景 |
| `color.bg.subtle` | `#EEF0F4` | 次级容器底色、搜索框、骨架屏底色、未选中标签 |
| `color.bg.cinema` | `#121318` | 模拟播放器背景、VIP 活动头图与私密画廊深色容器 |
| `color.bg.cinemaElevated` | `#1E2028` | 深色容器内卡片与浮层背景 |
| `color.text.primary` | `#111318` | 主标题、剧名、核心数据 |
| `color.text.secondary` | `#525866` | 副标题、简介正文、常规说明 |
| `color.text.tertiary` | `#8C93A3` | 辅助信息、时间戳、占位文字、未激活 Tab |
| `color.text.inverse` | `#FFFFFF` | 深色/主色按钮及影院区主文字 |
| `color.brand.primary` | `#FF3B5C` | 主操作按钮、激活 Tab、追剧高亮、播放进度条 |
| `color.brand.primaryPressed` | `#E02849` | 主按钮按下态 |
| `color.brand.primarySoft` | `#FFF0F3` | 主色浅底（已追剧轻标签、高亮提示底） |
| `color.vip.gold` | `#D99B26` | VIP 文字与图标强调色（浅色背景合规对比度） |
| `color.vip.goldBright` | `#F5C451` | VIP 深色背景高亮金（徽标文字、边框） |
| `color.vip.surface` | `#FFF8E6` | VIP 浅色提示卡片背景 |
| `color.vip.darkBg` | `#1B1712` | VIP 尊享黑金卡片背景 |
| `color.semantic.success` | `#12B76A` | 在线状态、已授权 `granted`、OTLP 上报成功、验签通过 |
| `color.semantic.successSoft` | `#ECFDF3` | 成功标签浅底 |
| `color.semantic.warning` | `#F79009` | 弱网提示、自动回滚通知、权限未申请 `denied` |
| `color.semantic.warningSoft` | `#FFFAEB` | 警告横幅与标签浅底 |
| `color.semantic.danger` | `#F04438` | 断网、验签拦截、权限永久拒绝 `blocked`、退出登录、强制升级 |
| `color.semantic.dangerSoft` | `#FEF3F2` | 错误横幅与标签浅底 |
| `color.semantic.info` | `#2E90FA` | 诊断标签、远程配置版本号、DeepLink 提示 |
| `color.border.hairline` | `#E6E8EE` | 卡片描边、分割线（`StyleSheet.hairlineWidth` 或 `1`） |
| `color.overlay.scrim` | `rgba(17, 19, 24, 0.56)` | 模态弹窗与大图预览背景遮罩 |

### 2.2 字体与排版（Typography Tokens）

| Token 名称 | Font Size | Line Height | Font Weight | 典型使用场景 |
| --- | --- | --- | --- | --- |
| `typography.display` | `24px` | `32px` | `700` | P3 登录主标题、P5 活动会场主标 |
| `typography.h1` | `20px` | `28px` | `700` | 导航栏大标题、P2 剧集详情主剧名 |
| `typography.h2` | `17px` | `24px` | `600` | 区块标题（选集列表、我的追剧、诊断卡片标题） |
| `typography.h3` | `15px` | `22px` | `600` | 剧集卡片标题、列表项主文案、主按钮文字 |
| `typography.body` | `14px` | `20px` | `400` | 剧集简介、弹窗说明、常规表单输入 |
| `typography.caption` | `12px` | `16px` | `500` | 剧集副标题、热度/集数元数据、状态徽章 |
| `typography.micro` | `10px` | `14px` | `600` | 底部 Tab 标签、VIP 角标、选集小标签 |
| `typography.mono` | `12px` | `18px` | `500` | DeepLink URI、`traceId`、`Session Lite` 快照、`SHA-256` |

### 2.3 间距、圆角与阴影（Spacing / Radii / Elevation）

| 类别 | Token | 数值 | 用途说明 |
| --- | --- | --- | --- |
| **Spacing** | `space.xs` / `sm` / `md` / `lg` / `xl` / `2xl` | `4` / `8` / `12` / `16` / `20` / `24` px | 4px 基准栅格；页面左右安全边距固定 `16px`，卡片内边距 `12px–16px`，双列网格间距 `12px` |
| **Radii** | `radius.sm` / `md` / `lg` / `xl` / `pill` | `6` / `10` / `14` / `18` / `9999` px | 选集格子 `8–10px`、剧集卡片 `12–14px`、大横幅与弹窗 `16–18px`、胶囊按钮与标签 `9999px` |
| **Elevation** | `shadow.card` | `0 2px 10px rgba(17,19,24,0.06)` (Android `elevation: 2`) | 常规白色业务卡片 |
| **Elevation** | `shadow.floating` | `0 8px 24px rgba(17,19,24,0.14)` (Android `elevation: 6`) | 模态弹窗、悬浮 Toast、VIP 精选横幅 |

### 2.4 React Native / `@foundation/ui` 可直接复用 Token 定义（TypeScript）

```ts
export const playletTokens = {
  color: {
    bgCanvas: '#F7F8FA',
    bgSurface: '#FFFFFF',
    bgSubtle: '#EEF0F4',
    bgCinema: '#121318',
    bgCinemaElevated: '#1E2028',
    textPrimary: '#111318',
    textSecondary: '#525866',
    textTertiary: '#8C93A3',
    textInverse: '#FFFFFF',
    brandPrimary: '#FF3B5C',
    brandPrimaryPressed: '#E02849',
    brandPrimarySoft: '#FFF0F3',
    vipGold: '#D99B26',
    vipGoldBright: '#F5C451',
    vipSurface: '#FFF8E6',
    vipDarkBg: '#1B1712',
    success: '#12B76A',
    successSoft: '#ECFDF3',
    warning: '#F79009',
    warningSoft: '#FFFAEB',
    danger: '#F04438',
    dangerSoft: '#FEF3F2',
    info: '#2E90FA',
    infoSoft: '#EFF8FF',
    borderHairline: '#E6E8EE',
    overlayScrim: 'rgba(17, 19, 24, 0.56)',
  },
  spacing: {
    xs: 4,
    sm: 8,
    md: 12,
    lg: 16,
    xl: 20,
    xxl: 24,
  },
  radius: {
    sm: 6,
    md: 10,
    lg: 14,
    xl: 18,
    pill: 9999,
  },
  typography: {
    display: { fontSize: 24, lineHeight: 32, fontWeight: '700' as const },
    h1: { fontSize: 20, lineHeight: 28, fontWeight: '700' as const },
    h2: { fontSize: 17, lineHeight: 24, fontWeight: '600' as const },
    h3: { fontSize: 15, lineHeight: 22, fontWeight: '600' as const },
    body: { fontSize: 14, lineHeight: 20, fontWeight: '400' as const },
    caption: { fontSize: 12, lineHeight: 16, fontWeight: '500' as const },
    micro: { fontSize: 10, lineHeight: 14, fontWeight: '600' as const },
    mono: { fontSize: 12, lineHeight: 18, fontWeight: '500' as const, fontFamily: 'Menlo' },
  },
  touchTargetMin: 44,
  tabBarHeight: 58,
  playerAspectRatio: 16 / 9,
} as const;
```

---

## 3. 导航架构与信息拓扑（Navigation Architecture）

```mermaid
flowchart LR
    subgraph Tabs["底部主导航（4 个固定 Tab）"]
        T1["Tab 1: 剧场 (P1)"]
        T2["Tab 2: VIP会场 (P5 Remote)"]
        T3["Tab 3: 我的 (P4)"]
        T4["Tab 4: 设置 (P6)"]
    end

    subgraph Stack["栈内 / 拦截页面（2 个独立页）"]
        P2["P2: 剧集详情与模拟播放器"]
        P3["P3: 登录页 (Modal/Push)"]
    end

    DL["外部 DeepLink<br/>playletstore://playlet/:id?episode=n"]

    T1 -- "点击 Banner / 卡片" --> P2
    T2 -- "点击 VIP 精选剧单" --> P2
    T3 -- "点击我的追剧" --> P2
    T3 -- "匿名点击登录" --> P3
    T2 -- "匿名领取权益" --> P3
    P2 -- "匿名收藏 / 点击 VIP 集<br/>(携带 PendingIntent)" --> P3
    P3 -- "登录成功自动回跳并续做" --> P2
    DL -- "冷/热启动直达" --> P2
```

### 导航规范要点
- **底部 Tab 栏**：固定高度 `58px + SafeAreaBottom`，白底 + `1px` 顶部分割线；图标 `22×22px`，激活态使用 `brandPrimary`（VIP 会场激活态可使用 `vipGold` 突出尊享感），未激活使用 `textTertiary`。
- **栈内页（P2 / P3）**：隐藏底部 Tab 栏；左上角返回按钮热区固定 `44×44px`。
- **Pending Intent 路由闭环**：P2 触发匿名拦截跳转 P3 时，路由参数携带 `{ redirectRoute: 'PlayletDetail', params: { playletId, episode }, pendingAction: 'favorite' | 'watch_vip' }`；登录成功后立即 pop 回 P2 并自动执行 `pendingAction`。

---

## 4. 6 个核心页面逐屏 UI/UX 规格

### 4.1 P1：剧场首页（Theater Feed — Tab 1）

- **核心目标**：高效率发现短剧内容，验证 Boot、分页列表、受控公开图（`@foundation/image`）与离线连通性横幅（`@foundation/connectivity`）。
- **垂直布局结构**：
  1. **顶部品牌与搜索栏（固定吸顶）**：左侧极简品牌标识 `PlayletStore` + 右侧当前身份小胶囊（匿名显示“未登录”，登录显示 `Alice VIP` / `Bob`）；下方为圆角 `pill` 搜索框（高度 `40px`，防抖 `300ms`，输入有内容时右侧显示一键清空 `×` 按钮）。
  2. **离线状态横幅（条件渲染，位于搜索栏正下方）**：`@foundation/connectivity` 为 `offline` 时平滑展开，浅红/琥珀底色（`dangerSoft`），左侧断网图标 + “当前网络不可用，请检查网络连接”，右侧 `重试` 胶囊按钮（最小高 `32px`、热区 `44px`）。
  3. **精选推荐 Banner 轮播区**：仅在 `category === 'all'` 且无搜索词时展示；高度 `156px`，圆角 `14px`，左右 `16px` 边距，包含 3 张精选海报、左下角渐变蒙层剧名与一句话卖点、右下角圆点指示器；点击直达 P2。
  4. **分类筛选 Tab 栏**：横向固定 5 项：`全部`、`都市`、`悬疑`、`古装`、`科幻`。选中项使用珊瑚红胶囊底 + 白字；切换时重置分页并展示双列骨架屏。
  5. **双列剧集网格（2-Column Grid）**：
     - 列间距 `12px`，卡片圆角 `12px`，白底 + 轻微阴影；
     - **封面图区域（3:4 竖版比例）**：经 `@foundation/image` (`policy="public"`) 加载；左上角分类微标，右上角 VIP 金标（`vipOnly` 时显示），左下角渐变底部叠加 `全 20 集` 与 `★ 9.4`；图片 404 时显示统一暗灰剧场兜底占位图。
     - **信息区**：剧名（单行省略，`h3`）、副标题（单行省略，`caption`）、底部热度值（如 `🔥 9.8万`）。
  6. **分页底栏**：展示“加载更多”/加载中动效/“已展示全部短剧”/“加载失败，点击重试”。

### 4.2 P2：剧集详情与模拟播放器（Playlet Detail — Stack Push / DeepLink）

- **核心目标**：沉浸式剧集预览、选集切换、按用户隔离持久化观看进度（`@foundation/scoped-storage`）、匿名收藏拦截与 DeepLink 分享验证。
- **垂直布局结构**：
  1. **顶部沉浸式导航栏（深色影院底）**：左侧返回按钮、中间剧名、右侧 `复制 DeepLink` 图标按钮（点击复制 `playletstore://playlet/<id>?episode=<n>` 并弹出 Toast）。
  2. **16:9 模拟播放器预览区（`bgCinema`）**：
     - 展示当前集剧照封面与顶部半透明集标题（如 `第 3 集：暗夜重逢`）；
     - **可播放态（1–5 免费集，或 `alice` 访问 6–20 VIP 集）**：居中大播放/暂停按钮（`52×52px` 毛玻璃圆钮），底部播放控制栏含进度条（珊瑚红已播轨）、时间显示 `00:24 / 01:30` 与 `+15s` 快进按钮；播放时每秒递增，暂停/切集/离开自动按当前 `userId` 写入 `watch_progress:<playletId>`（匿名仅内存态）。
     - **匿名访问 VIP 集（6–20 集）**：深色毛玻璃拦截层 + 金锁图标 + “登录查看 VIP 专属剧集” + `立即登录` 主按钮（携带 `PendingIntent` 跳 P3）。
     - **普通用户（`bob`）访问 VIP 集**：黑金遮罩 + “VIP 专享剧集，升级会员解锁全 20 集” + `前往 VIP 会场` 金色胶囊按钮（切 Tab 2）。
  3. **剧集信息与互动操作区（白色卡片）**：
     - 剧名 + 评分金星 + 分类标签 + 更新状态（`已完结 · 全 20 集`）；
     - 简介正文（默认 2 行省略，右侧“展开/收起”切换）；
     - **双操作按钮栏**：左侧主按钮 `追剧 / 已追剧`（未追剧为珊瑚红描边/实心，已追剧为 `brandPrimarySoft` + 勾号；匿名点击拦截跳 P3，登录后自动完成追剧）；右侧次按钮 `分享 DeepLink`。
  4. **选集网格（1–20 集，5 列 × 4 行）**：
     - 单元格高 `48px`，圆角 `10px`；
     - 1–5 集左上/右上标 `免费` 浅绿微标（或简洁数字）；6–20 集右上角固定 `VIP` 香槟金角标；
     - 当前播放集：珊瑚红 `2px` 边框 + `brandPrimarySoft` 背景 + 播放波形小图标；
     - 已保存进度的集数下方显示微标（如 `00:30`），明确可视化进度持久化与切号隔离效果。

### 4.3 P3：登录页（Login — Modal / Push Intercept）

- **核心目标**：验证 Session Lite Protocol 4 登录凭证托管、错误密码处理、快捷测试登录与匿名拦截回跳闭环。
- **布局结构**：
  1. 顶部关闭/返回栏（`44×44px` 热区）。
  2. **拦截上下文提示条（条件渲染）**：若由 P2 匿名拦截跳转而来，顶部展示暖色提示条（如“登录后自动为您追剧《暗夜追凶》并解锁更多权益”）。
  3. **品牌头图区**：珊瑚红渐变徽标 + `欢迎来到 PlayletStore` + 副标题“登录后同步追剧列表、观看进度与 VIP 专属权益”。
  4. **登录表单**：
     - 账号输入框（`username`，高度 `48px`，圆角 `12px`）；
     - 密码输入框（`password`，掩码输入，支持明文显隐切换）；
     - 错误提示区（仅在 401/网络异常时出现红色提示条）；
     - 主登录按钮（全宽 `48px`，珊瑚红，提交态带 Loading 指示器）。
  5. **QA 联调测试快捷登录区（虚线分组卡片）**：
     - 标题：`测试账号一键登录（密码 playlet123）`；
     - 两个高辨识度按钮：`快捷登录 Alice (VIP 会员)`（黑金描边样式）与 `快捷登录 Bob (普通会员)`（标准灰白描边样式）。

### 4.4 P4：个人中心与 VIP 私密画廊（Profile & Private Gallery — Tab 3）

- **核心目标**：验证多账号切换原子隔离（Zero Cross-Account Leakage）、401 静默刷新闭环与 `@foundation/image` 受控私有图片鉴权。
- **状态 A：匿名访客态（`anonymous`）**：
  - 居中访客欢迎卡片：灰色占位头像 + “登录 PlayletStore” + “同步您的追剧列表、观看进度与 VIP 专属私密画廊” + 全宽珊瑚红 `立即登录` 按钮。
  - **安全铁律**：严禁渲染任何历史用户的追剧列表或私密画廊占位残影。
- **状态 B：已登录态（`authenticated`）**：
  1. **用户身份头卡**：
     - `alice` 使用黑金渐变尊享卡（`vipDarkBg` + 金色边框 + `VIP 会员 · 有效期至 2027-12-31`）；
     - `bob` 使用清爽白卡 + `普通会员` 灰蓝徽标；
     - 展示头像、昵称、`userId`（`u_alice` / `u_bob`）。
  2. **多账号与会话测试快捷栏（3 个清晰操作按钮）**：
     - `一键切换账号`（`alice` → 切换至 `bob`，反之亦然；点击弹出二次确认弹窗，确认后原子清理旧作用域与私有图缓存并激活新账号）；
     - `模拟 401 刷新`（调用模拟 Token 过期并触发静默刷新，展示成功 Toast 与刷新记录）；
     - `退出登录`（红色描边，清理会话并立即切回匿名态）。
  3. **我的追剧列表（严格按账号隔离）**：
     - 横向或纵向剧集卡片，展示封面、剧名、上次看到 `第 X 集 XX:XX`、右侧 `取消追剧` 按钮；点击卡片直达 P2；空态展示“还没有追剧，去剧场逛逛”。
  4. **VIP 专属私密封面画廊（`@foundation/image` 受控私有模式）**：
     - **`alice`（VIP）**：2×2 暗金质感画廊网格，展示 4 张需私有令牌鉴权的典藏剧照海报，角标 `受控私有图 · 已鉴权`，点击支持全屏大图预览弹窗；
     - **`bob`（普通用户）**：展示锁定态黑金卡片（锁图标 + “VIP 专属私密封面画廊” + “当前账号为普通会员，升级 VIP 即可解锁 4 张幕后典藏高清海报” + `前往 VIP 会场` 按钮），**绝不闪现**任何 `alice` 私有图。

### 4.5 P5：VIP 活动会场远程动态模块（VIP Campaign Remote Module — Tab 2）

- **核心目标**：验证 `@foundation/release-runtime` + `Re.Pack` 远程模块拉取、SHA-256/签名校验、异常拦截降级与自动回滚（Last Known Good）。
- **宿主外壳容器（Host Shell Header）**：
  - 顶部紧凑模块状态胶囊条：显示远程模块标识 `vip-campaign`、当前生效版本号（如 `v1.0.0` 或 `v0.9.8`）、校验状态徽标（绿点 `验签通过` / 橙点 `已自动回滚` / 红点 `安全拦截`）。
- **4 种完整状态 UI**：
  1. **加载中（Loading）**：骨架屏 + 顶部提示“正在通过 Release Runtime 校验并加载远程模块…”。
  2. **正常渲染态（`Loaded v1.0.0`）**：
     - **限时活动黑金头图**：活动主题“暑期短剧 VIP 狂欢季”、实时跳动倒计时（`02天 14:35:08`）、模块版本角标；
     - **当前账号权益状态条**：`alice` 显示“尊贵 VIP 已激活，全部限定剧单已解锁”；`bob` 显示“普通会员可限时体验活动剧单（Mock 领取）”；匿名显示“登录后领取 VIP 狂欢权益”按钮（点击跳 P3）；
     - **VIP 专属剧单推荐**：3–4 部精选剧集横排/列表卡，点击通过宿主注入的路由桥接直达 P2。
  3. **篡改包 / 验签拦截态（`Tampered Hash Blocked`）**：
     - 全页居中安全盾牌拦截卡片（`dangerSoft` 图标底），主标题“安全校验未通过，已拦截远程模块”，副标题展示具体错误码（如 `ERR_SHA256_MISMATCH / INVALID_SIGNATURE`）与已上报 OTLP 提示；提供 `重新加载` 与 `返回剧场首页` 双按钮。
  4. **自动回滚态（`Auto-Rollback v0.9.8`）**：
     - 顶部常驻琥珀色回滚提示横幅：“新版本 v1.0.1 校验异常，已自动回滚至稳定版本 v0.9.8”，下方正常渲染 `v0.9.8` 稳定版活动内容，确保业务零中断。
  5. **首次离线降级态（`Offline`）**：
     - 断网云朵图标 + “当前处于离线状态，无法拉取远程活动模块” + `网络恢复后重试` 按钮。

### 4.6 P6：设置与诊断中心（Settings & Diagnostics — Tab 4）

- **核心目标**：一站式验证权限管理、远程配置、版本升级（可选/强制）、实时网络连通性、Runtime & Session Lite 脱敏快照以及一键 OTLP 日志上报。
- **分组卡片布局（自上而下 5 张高信息密度白卡）**：
  1. **系统权限演示卡（`@foundation/permissions`）**：
     - 两行独立权限项：**相机权限**（副标题：扫码直达短剧）、**相册权限**（副标题：保存高清海报）；
     - 右侧展示彩色状态徽标（`granted` 绿 / `denied` 橙 / `blocked` 红）+ 操作按钮（未授权显示 `申请权限`；`blocked` 显示 `前往系统设置`，返回后通过 `@foundation/lifecycle` 自动重查刷新）。
  2. **远程配置与版本升级卡（`@foundation/config` + `@foundation/app-upgrade`）**：
     - 展示当前 `configVersion`（等宽字体）、开关摘要（`theaterBannerEnabled`、`vipCampaignEnabled`、`maxPageSize`）+ `刷新远程配置` 按钮；
     - 分割线下方为 `检查版本更新` 按钮，点击按服务端策略弹出：
       - **可选更新弹窗**：展示新版本号、更新日志、`稍后再说`（关闭） + `立即更新`（跳应用商店）；
       - **强制更新弹窗**：红色安全角标、不可点击遮罩关闭、无取消按钮，仅保留全宽 `立即更新` 按钮。
  3. **实时网络状态卡（`@foundation/connectivity`）**：
     - 绿色/红色呼吸状态点 + `在线 / 离线` 文案、网络类型（`Wi-Fi` / `Cellular` / `None`）及最近变更时间戳。
  4. **运行时与 Session Lite 脱敏快照卡（`@foundation/app-info` + `@foundation/session`）**：
     - Key-Value 等宽排版：Platform、App Version / Build、Bundle ID、Env；
     - **Session Lite Protocol 4 快照区**（浅灰代码块风格）：`status`（`anonymous` / `authenticated`）、`accountId`（`none` / `u_alice` / `u_bob`）、`generation (Epoch)`（切号单调递增，如 `#3`）、`hasAccessToken`（仅布尔值 `true` / `false`），底部标注安全声明 `🔒 零明文 Token 露出`。
  5. **可观测性诊断上报卡（`@foundation/observability`）**：
     - 主按钮 `一键上报诊断日志（OTLP）`（点击 Loading → 返回 `reportId` 与 `traceId` 等宽回执卡片）；
     - 次按钮 `触发测试 JS 异常`（验证 Error 自动捕获并写入上报队列）。

---

## 5. 全链路异常与边界状态矩阵（Edge-State Matrix）

| 场景编号 | 触发条件 | 表现形式（UI 规范） | 恢复 / 退出路径 |
| --- | --- | --- | --- |
| **E1 骨架屏加载** | P1 首屏加载 / 切换分类 / P5 远程模块加载 | 与真实内容几何尺寸 1:1 对齐的脉冲微光灰块（`bgSubtle`），禁止全屏菊花阻塞导航栏 | 数据返回后平滑淡入真实视图 |
| **E2 离线横幅** | `@foundation/connectivity` 切换为 `offline` | P1 搜索栏下方展开红色/琥珀色离线横幅；P6 网络卡实时变红；P5 无缓存时展示离线降级卡片 | 恢复在线自动隐藏横幅，点击“重试”重新拉取 |
| **E3 搜索无结果 / 404 剧集** | P1 关键词无匹配；DeepLink 指向不存在 `playletId` | 居中轻量插画图标 + 清晰中文说明 + 主按钮（`清空搜索` / `返回剧场首页`） | 点击按钮重置筛选或返回 P1 |
| **E4 图片 404 兜底** | 公开封面返回 404（如 `missing.png`） | 保持原容器宽高比，渲染深灰渐变影院图标占位图，不引发列表抖动 | 自动兜底，不影响卡片点击 |
| **E5 匿名拦截与回跳** | 匿名用户在 P2 点击收藏或 VIP 集 | 跳转 P3 登录页并展示顶部上下文提示条；记录 `PendingIntent` | 登录成功后自动 pop 回 P2 并自动完成收藏/刷新 VIP 播放权限 |
| **E6 切号零串号** | P4 触发 `alice` ↔ `bob` 切换或退出登录 | 弹窗确认 → 原子清理旧作用域、旧私有图缓存与在途请求 → Epoch 递增 → 渲染新账号视图 | 切号失败时安全回落 `anonymous`，绝不回显旧账号数据 |
| **E7 401 静默刷新与失效** | 业务接口返回 `401 TOKEN_EXPIRED` | 并发仅发一次刷新并重放原请求，用户无感（可弹轻量诊断 Toast）；若 `REFRESH_EXPIRED` 则登出并弹窗提示 | 刷新成功无感继续；彻底失效引导跳转 P3 重新登录 |
| **E8 权限永久拒绝** | 系统权限状态为 `blocked` | 按钮文案与语义色切换为 `前往系统设置`；点击拉起 OS 设置页 | 用户切回 App 时监听 `@foundation/lifecycle` 自动重查刷新为 `granted` |
| **E9 可选 vs 强制升级** | P6 检查更新返回升级策略 | 可选更新提供 `稍后再说` + `立即更新`；强制更新禁用遮罩点击与返回键，仅展示 `立即更新` | 点击 `立即更新` 调用 `@foundation/native-app-store` 跳转商店 |
