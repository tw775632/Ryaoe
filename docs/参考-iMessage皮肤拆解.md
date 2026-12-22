# 参考拆解：仿 iMessage ios27（by 栗子）

> 来源：`C:\Users\30845\Desktop\仿iMessage ios27by栗子.docx`（约 43KB，全文为一篇覆盖式 CSS，含 894 处 `!important`）。
> 用途：逐块对照 Ryaoe 现有四层样式（tokens / base / components / pages），判断哪些手法可借、哪些不适用。**仅分析，本文档不代表任何改动已落地。**

拆解前提：原文是一层**外挂覆盖皮肤**——拿不到宿主源码，只能靠 `#chat-room-screen` 前缀 + `!important` 硬压别人的 DOM，并用 `:has()`、`[style*="url("]` 反向嗅探状态。Ryaoe 自己拥有源码与 token 体系，所以「手法」可借，「实现方式」大多不可借。

评分说明：**5** = 直接照搬就很好；**4** = 改造后很适合我们；**3** = 有可取细节但整体别抄；**2** = 只值得记一笔；**1** = 完全不用看。

---

## A. 顶栏与标题区

| 板块 | 我们现状（文件 / 选择器 / 实际数值） | 分 | 结论 | 原因 |
|---|---|---|---|---|
| A1 顶栏整体：`position:absolute` 高 158、全透明、`pointer-events:none` + 子元素 `auto` | `#chatHeader`（[pages.css](../css/pages.css#L392-L405)）：flex 行、`background: var(--bar-bg)` = `#F2F2F7`、`border-bottom: 1px solid #EEE`、padding `calc(8px+safe-top) 10px 8px` | 2 | 放弃 | 透明悬浮顶栏要求消息区自己垫 168px 上边距，与 `#app` 纵向 flex + `--app-height` 键盘适配冲突 |
| A2 返回键胶囊：72×38 / 圆角 22 / `::before` 用 border 画 chevron / 隐藏自带 svg | `#backHomeBtn` + `.iconOnlyBtn`（[base.css](../css/base.css#L76-L84)）40×40 透明底 + `.btnIcon data-icon="arrow-left"`，由 icons.js 注入 | 3 | 仅记录 | 「伪元素画箭头」省资源，但会绕过我们的 `hydrateIcons` 与图标自检；胶囊外形依赖 A1 |
| A3 未读角标：`::after { content:"157" }` 黑底白字 20 高 | 无对应结构（`#chatTitleDots` 是「正在输入」三点，不是未读数） | 2 | 放弃 | 文案写进 CSS `content` 不可维护；且我们没有未读计数模型 |
| A4 中央 64px 头像 + 名字胶囊：`title-container::before` 圆形头像、`.title` 28 高 / 圆角 15 / 右侧下拉箭头 | `#chatHeader` 只有 `#chatTitle`（[pages.css](../css/pages.css#L416-L427)）14px / `#333` / 单行省略；头像只在详情页 `#userAvatarBtn` | 3 | 仅记录 | iMessage 辨识度最高的头部，但要改 HTML 结构 + 顶栏上浮，属产品级改动 |
| A5 隐形热区：`#char-status-btn` 88×90 `opacity:0` 叠在头像上、`#peek-btn` `opacity:0` | peer 头像 `.msgAvatar` 36×36（[pages.css](../css/pages.css#L989-L994)），双击触发拍一拍（[chat-render.js](../js/features/chat/chat-render.js#L91-L93)） | 3 | 改造后采用 | 借「用绝对层/伪元素扩热区，不放大可视元素」；不借 `opacity:0` 且无 `aria` 的隐藏法 |
| A6 相机键：40 圆球，图标用 data-uri 替换 `background-image`，并 `display:none` 掉自带 svg | `#chatMoreBtn` 40×40 圆 / 白底 / `data-icon="more-horizontal"`（[pages.css](../css/pages.css#L354-L366)） | 3 | 仅记录 | 我们换色靠 `currentColor` 图标体系，不靠替换图片 |
| A7 右上按钮组 `gap: 6px` | `#chatHeader` `gap: var(--ui-gap)` = 8px | 2 | 仅记录 | 1px 级差异，无收益 |

## B. 气泡与消息

| 板块 | 我们现状 | 分 | 结论 | 原因 |
|---|---|---|---|---|
| B1 气泡本体：padding `8px 14px` / 圆角 **22** / max-width 76% / 字号 `calc(15px*--app-font-scale)` / lh 1.42 / 无边框无阴影 | `.msgBubble`（[pages.css](../css/pages.css#L1041-L1053)）：padding `8px 10px`、圆角 `--msg-radius` = **8px**、字号 15 / lh 1.4、上限由 `--msg-max-width` = `calc(100% - (36+8)*2)` 控制 | 3 | 仅记录 | 22px 圆角会与气泡下方 4px 的引用框、碎片卡内 4px 图角打架；且我们气泡带 1px 描边体系 |
| B2 气泡配色：我方 `#3b93f7`、对方 `#e5e6eb` 实心 | `--msg-bubble-user: var(--color-accent)` = `#007AFF` + 白字；`--msg-bubble-peer: var(--surface)` = `#FFF` + `#111` + `1px #EEE`（[tokens.css](../css/tokens.css#L104-L109)） | 2 | 放弃 | 单一强调色已定 `#007AFF`，比 `#3b93f7` 更接近系统蓝；对方气泡我们走白底而非浅灰 |
| B3 小尾巴：组末气泡 `::after` 用 data-uri svg，`rotate ±16deg`、`bottom:-5px`，只挂 `:not(:has(+ 同侧))` | 无尾巴 | 4 | 改造后采用 | iMessage 骨架，可零 JS 用 `.msgItemUser:not(:has(+ .msgItemUser))` 实现；但 8px 圆角下尾巴要缩到约 9px，且不能压住 1px 描边 |
| B4 连发与跨组间距：默认 `margin-bottom:4px`，换人 `margin-top:14px` | `#messages .msgRow`（[pages.css](../css/pages.css#L926-L934)）恒定 `margin: 10px 0` | 5 | 采用 | 纯相邻选择器、零风险、观感提升最大；注意 `.msgRow` 在 `.msgItem` 内部，须写 `.msgItemUser + .msgItemUser .msgRow` |
| B5 气泡内文字：字号乘 `--app-font-scale`、lh 1.42、白字叠加 `-webkit-text-fill-color` + 双层 `text-shadow` | `#messages` 15px / lh 1.4（[pages.css](../css/pages.css#L918-L924)）；无缩放变量；无 text-shadow | 3 | 仅记录 | 字号缩放有长期价值但会牵动全站 token；text-shadow 只在半透明底上才需要 |
| B6 时间戳：透明无底 / 10px / `#8e8e93` | `.msgTime`（[pages.css](../css/pages.css#L957-L971)）11px + 半透明白底 `rgba(255,255,255,.85)` + `0.5px` 描边 + 6px 圆角 | 2 | 放弃 | 我们主动加底衬是因为用户可换壁纸，去掉会在背景图上糊成一团 |
| B7 末尾「未读」标记：最后一条 sent 加 `padding-bottom:18` + `::after { content:"未读" }` | 无对应结构 | 3 | 仅记录 | 样式成本极低，但判定「peer 尚未回复」要在 JS 里做，且文案不该写在 CSS |
| B8 系统提示：透明灰字 + 首条上方「iMessage 信息 / 已加密」徽标（svg 内嵌 `<text>`） | `.msgPat` / `.msgFragmentGone` / `.msgCallToast`（[components.css](../css/components.css#L317-L348)）+ `.msgDay` 日期分隔 | 3 | 仅记录 | 「已加密」这类系统徽标值得仿，但要用真 DOM + 现有 svg，不能把文字塞进 svg |
| B9 隐藏两侧小头像 | `.msgAvatar` 36×36 圆角 4，常显；peer 头像双击是拍一拍入口 | 1 | 放弃 | 会同时丢掉功能入口与「谁说的」视觉归属 |
| B10 消息区整体内边距：`padding:168px 14px 78px` + `scroll-behavior:smooth` | `#messages` padding `0 var(--msg-page-pad)` = 左右 10px | 1 | 放弃 | 上下 168/78 是给悬浮顶底栏让位，我们顶底栏本就在流内 |

## C. 引用、媒体与卡片

| 板块 | 我们现状 | 分 | 结论 | 原因 |
|---|---|---|---|---|
| C1 引用气泡：绝对定位到气泡**上方** `top:-31px`、55% 白毛玻璃、max-width 175、右侧一个 17×22 手绘弯箭头 | `.msgQuote`（[pages.css](../css/pages.css#L1183-L1219)）在气泡**下方**、`--quote-bg` 淡灰叠白、`1px var(--fill-strong)`、圆角 4、字号 11.25、最多 2 行 | 3 | 仅记录 | 弯箭头是亮点，但依赖「引用在上」的绝对定位；我们放下面是为了不挡时间戳 |
| C2 语音声纹条：38 高 / 圆角 20、用 `order` 重排「播放键→声纹→时长」，声纹是 17 根竖线 svg | 无对应结构（`#recordBtn` 是占位未实现，[index.html](../index.html#L69-L70)） | 3 | 仅记录 | 将来做语音条时，svg 竖线比实时波形便宜；但 `order` 重排要改 DOM 顺序 |
| C3 语音转文字框（与声纹条左对齐、半透明主题色底） | 无对应结构 | 1 | 放弃 | 没有语音转写数据，样式无从挂靠 |
| C4 图片尺寸分级：表情 84px、照片/AI 图 242px，靠 `:has(img[src*="pollinations"])` 嗅探来源 | `.msgSticker img` 固定 `--sticker-size` 120px；`.msgImage` 上限 `--msg-image-max-width`、按原比例（[pages.css](../css/pages.css#L1067-L1092)） | 2 | 仅记录 | `src*=` 嗅探是「拿不到类型」的替代品，我们渲染时就知道 `msg.type` |
| C5 图片/卡片去气泡壳：`.message-bubble:has(img)` 去底色/内边距/阴影/尾巴 | 图片与表情走独立的 `.msgImage` / `.msgSticker`，本来就不套气泡 | 1 | 放弃 | 我们已经做到且更干净 |
| C6 转账卡 `.transfer-card`：216×112 起、白 88% + 右上蓝色 `radial-gradient` 光斑 + `blur(12)`、¥ 圆标、23px 金额、渐变状态条 | 无对应结构 | 3 | 仅记录 | 可借的是「白卡上打一束主题色光」（见 F3），但光要取 `--feature-*` 而非蓝 |
| C7 礼物卡 `.gift-card`：218 宽、左侧 42×42 渐变图标底、右上「收到」印章 | 无对应结构 | 2 | 仅记录 | 语义与我们「碎片 / 信件」不对应 |
| C8 顺位照片 `.pv-card`：175×206、`::before`/`::after` 三层 `rotate 5/10deg` + `blur`、点击后封面 `blur(8)` + 文字淡入 | 无对应结构（我们有单图卡 `.msgFragmentCard`） | 4 | 改造后采用 | 「三层叠影 + 负 z-index」是零图片成本的层次感，适合碎片卡的「一叠」意象；但 `.msgFragmentCard` 现在 `overflow:hidden`，需改 `visible` |
| C9 地图位置卡 `.location-card`：226×144、多层 background（svg 手绘地图 + 顶部 98px 留白 + 右下 Maps 角标） | 无对应结构 | 2 | 仅记录 | 整张插图塞进 data-uri，改一个像素都要重画 svg |
| C10 亲属卡/代付卡/订单卡：`> div:not(...)` 排除链 ×8 段 | 无对应结构（我们有专属类 `.msgFragmentCard`） | 1 | 放弃 | 靠排除链「碰运气」命中，是覆盖式皮肤的典型负债 |
| C11 卡内按钮：30 高、渐变蓝、`border-radius:9px` | `.btn-mix` / `.btn-text`（[components.css](../css/components.css#L546-L581)）40 高、1px 描边、白底 | 2 | 放弃 | 30px 低于我们 40px 触控红线（[base.css](../css/base.css#L100-L112)） |

## D. 输入栏与工具栏

| 板块 | 我们现状 | 分 | 结论 | 原因 |
|---|---|---|---|---|
| D1 输入栏整体：`margin-top:-54px` 压在消息上、`:focus-within` 再上浮 4px、`pointer-events` 分层 | `#inputArea`（[pages.css](../css/pages.css#L808-L822)）独立 flex 区、实心 `--bar-bg` + 1px 上边框、padding `6px 8px + safe-bottom` | 2 | 放弃 | 负边距 + 透明叠层会和 `--app-height` / `--app-offset` 的键盘上推叠加，抖动 |
| D2 输入框胶囊：38 高 / 圆角 20 / 右侧留 68px 给发送键 / 蓝色 `caret-color` | `#input`（[pages.css](../css/pages.css#L893-L915)）textarea、`font-size:16px`（防 iOS 聚焦放大）、圆角 `--input-radius` = 10px、`1px var(--input-border)` = `#DDD`、1–4 行自适应 | 3 | 仅记录 | 20px 圆角配单行好看，配 4 行 textarea 会变成「圆角方块」；`caret-color` 可单独抄（几乎零成本） |
| D3 自绘占位符：`input::placeholder{color:transparent}` + `:has(input:placeholder-shown)::after` | `#input` 用原生 `placeholder`（[index.html](../index.html#L64-L65)） | 2 | 仅记录 | 只为换文案就多一层伪元素，且与 IME、清空时机不同步 |
| D4 发送键：28px 蓝圆，绝对定位内嵌在输入框右端 | **无发送键**：只有 `#emojiBtn` / `#recordBtn` 两个 40×40 占位键，发送靠 Enter（[chat-compose.js](../js/features/chat/chat-compose.js#L72-L74)），`#peerSend` 隐藏 | 4 | 改造后采用 | 这是真实功能缺口——iOS 软键盘 Enter 是「换行」，手机上实际没有可靠发送入口，比任何美化都优先 |
| D5 表情键/声纹键隐形：`opacity:0` | `#emojiBtn` / `#recordBtn` 22px 图标可见 + 40 热区（功能未实现） | 2 | 放弃 | `opacity:0` 的可发现性与无障碍都差 |
| D6 展开面板：`blur(18) saturate(160)`、顶部 `0.5px` 白线、`.visible { height:35% }` | `#composerSheet`（[pages.css](../css/pages.css#L1455-L1479)）实心白、`translateY(100%)→0` 0.2s、`overscroll-behavior:contain` | 3 | 仅记录 | 毛玻璃要能透出后面内容才成立，我们的面板整块不透明，做了也看不到底 |
| D7 面板宫格图标：58×58 / 圆角 18 / 白 68% + `blur(8)`、`:active scale(.92)` | `.composerItem` / `.composerItemSquare`（[pages.css](../css/pages.css#L1739-L1775)）白底 `#fff` / 圆角 12 / 图标 26 | 3 | 改造后采用 | 材质不借，只借 `:active scale(.92)`（并入 E3） |
| D8 面板内滚动 `-webkit-overflow-scrolling: touch` | `.stickerGrid`、`#letterReminderWheel` 等已写 | 1 | 放弃 | iOS 13+ 已默认，无害无收益 |

## E. 动效与手感

| 板块 | 我们现状 | 分 | 结论 | 原因 |
|---|---|---|---|---|
| E1 收发 spring：0.45s `cubic-bezier(.2,.9,.25,1.04)`、位移 24/18px + `scale .86/.9`、`transform-origin` 右下/左下 | 无入场动画 | 4 | 改造后采用 | 曲线可直接用；但 `renderMessages()` 每次 `innerHTML=""` 全量重建（[chat-render.js](../js/features/chat/chat-render.js#L307-L330)），只能挂 `:last-child` 或 `appendMessage` 单条路径 |
| E2 三点输入动画：动画 `radial-gradient` 的 `background-image`，1.1s linear，亮/暗两套 | `.typeDots`（[components.css](../css/components.css#L103-L152)）三个 `<i>` 各自 delay 0.2/0.4 淡入淡出；另有 `#typingBar` | 2 | 放弃 | 我们这版更省重绘、能跟随 `currentColor`；`background-image` 动画在 iOS 上更贵 |
| E3 按压缩放 `:active { transform: scale(.92) }` + `transition: transform .15s` | 全项目仅 4 处 `:active`；`.btn-icon/.btn-text/.btn-mix:active` 只 `opacity:.6`（[components.css](../css/components.css#L606-L611)） | 5 | 采用 | 零风险、全局手感；建议只给圆形图标键加 scale，文字键保留 opacity（iOS 原生 Alert 就是变暗不缩小） |
| E4 过渡曲线（`ease` 为主，仅气泡一处过冲曲线） | 27 处 `transition` 全为 `ease`（如 [#composerSheet](../css/pages.css#L1470-L1479)） | 3 | 改造后采用 | 只改弹层：`transform .3s cubic-bezier(.32,.72,0,1)` 收尾更利落 |
| E5 弹窗进出场 | **原文没有弹窗/遮罩样式**；我们 `.modalMask.show { display:flex }` 是硬切（[components.css](../css/components.css#L86-L88)），`.dlg` 无入场 | 1 | 仅记录（我们的缺口） | 无可借内容；缺口本身值得补（mask 走 opacity+visibility，`.dlg` 加 `scale(.96)→1`） |

## F. 材质、颜色与皮肤

| 板块 | 我们现状 | 分 | 结论 | 原因 |
|---|---|---|---|---|
| F1 发丝线：`box-shadow: inset 0 0 0 0.5px` 代替 1px 边框 | 仅时间胶囊用了 `0.5px solid`（[pages.css](../css/pages.css#L965)），其余一律 1px（`--color-border #EEE`、`--input-border #DDD`、`--fill-strong .20`） | 4 | 改造后采用 | 0.5px 在白底白盒上更「无边」；必须逐点替换，不能改 `--color-border` 本身 |
| F2 顶部内高光：`inset 0 1px 1.5px #fff` + `inset 0 -0.5px 1px rgba(255,255,255,.5)` | 只有外阴影 `--shadow-raised: 0 4px 16px rgba(0,0,0,.10)`（[tokens.css](../css/tokens.css#L50)） | 4 | 改造后采用 | 白盒缺「受光面」，补上立刻有材质感；适合 `.dlg` 与卡片 |
| F3 径向光斑：`radial-gradient(circle at 88% 22%, accent .16, transparent 55%)` 叠白底 | 卡片一律纯 `--surface` 白底 | 3 | 改造后采用（限功能卡） | 能给碎片/塔罗卡一束主题色的光；但必须走 `--feature-*-tint`/`-wash`，否则破坏「一个功能一个主题色」预算 |
| F4 线性渐变：`135deg #56a8ff→#2b82f6` 图标底、`90deg #4da1ff→#2b86f6` 按钮 | `--color-accent` 单色实心；`.btn--accent` 只改字色与描边（[components.css](../css/components.css#L600-L604)） | 2 | 放弃 | 两段蓝 = 第二个色相，直接违反单强调色规则 |
| F5 白色透明档位：0.42 / 0.55 / 0.72 / 0.88 一套 | 黑色透明档位：`--fill-subtle .05` / `--fill .11` / `--fill-strong .20` / `--fill-overlay .45`（[tokens.css](../css/tokens.css#L37-L42)） | 3 | 仅记录 | 白色档位是玻璃方案专用；我们走黑色透明度体系，两套并存会出现「既白又黑」的脏灰 |
| F6 壁纸侦测切肤：`[style*="url("]` 前缀 + 约 40 段重写全部颜色 | 背景写在 `.pageBackgroundLayer` 的内联样式上（[background.js](../js/features/background.js#L84)），无任何壁纸适配，唯一兜底是 `--msg-chip-bg` 半透明白 | 2 | 改造后采用（仅思路） | 正解是 `.has-bg` 上覆盖 5 行 token；这份代码正好是「没有语义 token 的代价」的活样本 |
| F7 深色模式 | **原文没有** `prefers-color-scheme`（0 处），所谓「暗色」是壁纸驱动的第二套皮肤；我们零深色 | 1 | 放弃 | 没有可抄方案；我们要做应是 `:root[data-theme=dark]` 覆盖 token，而不是复制一份规则 |
| F8 全局背景底色：`#f3f4f8` 微冷云灰 | `--surface-sunken` = `#F2F2F7`（[tokens.css](../css/tokens.css#L46)） | 2 | 放弃 | 两者几乎同色，无需替换 |

## G. 字体与排版

| 板块 | 我们现状 | 分 | 结论 | 原因 |
|---|---|---|---|---|
| G1 字体栈：`-apple-system, BlinkMacSystemFont, "PingFang SC", "SF Pro Text"` | 全项目只有 10 处 `font-family: inherit`，**未声明全局字体栈**，靠 iOS 默认 | 4 | 采用 | 一行声明，能避免 PWA 冷启动偶发的回退字体；textarea/button 本来就需要显式 `inherit` |
| G2 字号阶梯：15 正文 / 14.5 标题 / 11 角标 / 10 时间 / 9 地址，全部硬编码 + `calc` 缩放 | `--font-11/12/13/14/16/20` + `--ui-font` = 14、`--msg-time-size` = 11（[tokens.css](../css/tokens.css#L61-L67)） | 2 | 放弃 | 我们已有 token 阶梯，原文是散值 |
| G3 字重梯度：600/700 用于名字、金额、按钮 | `.dlg-title` 400、气泡 400、`.msgDay` 400 | 2 | 仅记录 | 我们没有「重字重」需求；层级靠字号与灰度已够 |

## H. 工程手法

| 板块 | 我们现状 | 分 | 结论 | 原因 |
|---|---|---|---|---|
| H1 `!important` 覆盖（894 处） | 四层拆分靠优先级秩序：tokens → base → components → pages | 1 | 放弃 | 那是「拿不到源码」的补偿，抄进来会直接摧毁我们的层叠结构 |
| H2 `:has()` 74 处：组末判断 + 按内容嗅探 | 0 处 | 4 | 改造后采用（仅组末） | 组末是唯一我们缺的信息（B3 需要）；「按内容嗅探」不需要，因为我们有专属类 |
| H3 内联 SVG data-uri 图标（20 处，含色值替换） | `js/data/icons.js` + `hydrateIcons` + 「图标自检通过」日志 | 2 | 放弃 | 绕过我们的图标体系与自检流程 |
| H4 伪元素画图形：`::before` 用 border 画 chevron、`::after { content:"¥" }` 画圆标 | `.btnIcon` + `data-icon` 占位 | 3 | 仅记录 | 省资源但不可访问、不可维护 |
| H5 层级纪律：90/95/100/110/120 硬编码 | `--z-bar 999 … --z-top 2100` 九档（[tokens.css](../css/tokens.css#L76-L87)） | 2 | 放弃 | 我们已有语义层级且更高一档 |
| H6 隐形按钮 `opacity:0`（见 A5 / D5） | 统一 40px 最小热区 | 2 | 放弃 | 可发现性与无障碍都差 |
| H7 `env(safe-area-inset-bottom, 4px)` 带 fallback | `env(safe-area-inset-bottom)` 未带 fallback（[pages.css](../css/pages.css#L817)、[#stickerSheet](../css/pages.css#L1493)） | 3 | 仅记录 | 加 fallback 更稳，但 iPhone 都有真实值，收益接近 0 |

## I. 滚动

| 板块 | 我们现状 | 分 | 结论 | 原因 |
|---|---|---|---|---|
| I1 消息区 `scroll-behavior: smooth` | `#chatArea` 未设（[pages.css](../css/pages.css#L799-L806)），日历跳转是硬切 | 3 | 改造后采用（限跳转路径） | 全局加会让每次贴底 `scrollTop=scrollHeight` 变成动画，发送后出现「追着滚」的延迟感 |
| I2 给滚动容器垫上下内边距以避开悬浮栏 | — | 1 | 放弃 | 见 A1 / B10，前提不成立 |
| I3 `-webkit-overflow-scrolling: touch` | 多处已有 | 1 | 放弃 | iOS 13+ 默认 |
| I4 `overscroll-behavior` | `#composerSheet` 已有 `contain`；`#chatArea` 没有 | 3 | 改造后采用 | 原文只用在面板上；消息区加 `overscroll-behavior-y: contain` 可防 iOS 橡皮筋拖页 |

---

## 按分数排序

### Top（值得动手）

| 分 | 板块 | 一句话 |
|---|---|---|
| 5 | B4 连发与跨组间距 | 1 条相邻选择器，改完立刻「像聊天」 |
| 5 | E3 按压缩放 | 3 行 CSS，全局手感，零风险 |
| 4 | B3 组末小尾巴 | 零 JS 可达，iMessage 的骨架特征 |
| 4 | E1 收发 spring | 曲线照抄，位移收小；必须只挂增量节点 |
| 4 | D4 发送键缺失 | 不是美化，是功能缺口，优先级最高 |
| 4 | C8 三层叠影照片卡 | 「一叠碎片」的层次感，零图片成本 |
| 4 | F1 发丝线 / F2 内高光 | 两枚 token，把「网页边框」换成「iOS 材质」 |
| 4 | G1 全局字体栈 | 一行声明，消除回退字体风险 |
| 4 | H2 `:has()` 组末用法 | 唯一值得引入 `:has()` 的场景 |

### Bottom（明确不看）

| 分 | 板块 | 一句话 |
|---|---|---|
| 1 | H1 `!important` 策略 | 与四层结构互斥 |
| 1 | A1 / B10 / I2 悬浮顶底栏布局 | 与 flex + 键盘适配冲突 |
| 1 | B9 隐藏头像 | 会丢拍一拍入口 |
| 1 | F7 深色模式 | 原文根本没有 |
| 1 | E5 弹窗进出场 | 原文没有可借内容（但缺口值得我们自己补） |
| 2 | F4 渐变按钮、F6 的 40 段重写实现 | 违反单强调色 / 实现方式过脆 |
| 2 | D2 / D3 输入框胶囊与自绘占位符 | 与多行 textarea 不兼容 |
| 2 | E2 三点动画 | 我们现有实现更好 |

---

## 附：原文完全没有的板块（不可比，勿误判为「我们缺」）

覆盖式皮肤只覆盖宿主已有的结构，以下这些它一概没有样式，对照时不要把「它没写」当成「我们该删」：

- 弹窗骨架（标题行 / 关闭键 / 按钮区）—— 我们的 `.dlg` / `.dlg-head` / `.dlg-foot`
- 按钮模板与语义色 —— 我们的 `.btn-icon` / `.btn-text` / `.btn-mix` / `.btn-row` / `.btn--danger`
- 开关（`.switch`，52×32 + 26px 滑块）、滚轮选择（`scroll-snap` + 高亮带）
- 五个底部页签的底栏、时间胶囊、月历、塔罗 / 雷诺曼卡
- 空态、占位、错误兜底（`.msgStickerMissing` / `.msgMediaMissing` 一类）
- 无障碍相关（`aria-label`、`prefers-reduced-motion` 兜底）
