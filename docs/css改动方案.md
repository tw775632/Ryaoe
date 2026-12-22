# CSS 改动方案（2.9 外观重构规划）

> 本文档持续追加。所有数字来自对原 `style.css`（4451 行）的实测解析。该文件**已拆分为四层**（`css/tokens.css`、`css/base.css`、`css/components.css`、`css/pages.css`），本文中的 `style.css` 行号仅对拆分前有效。
> 配套：`外观预览.html` 是纯静态组件陈列页，调外观时优先看它，不必在 `index.html` 里翻。

---

## 一、现状盘点

### 1.1 体量

| 指标 | 数值 |
|---|---|
| 总行数 | **4451**（拆分前）→ 已拆分为四层，见 `css/` |
| 规则块 | **494** |
| 选择器总数（按逗号拆分） | **561** |
| `!important` | **0** |
| 媒体查询 | **3** 处：L419 `max-width:340px`、L2439 `prefers-reduced-motion`、L2864 `orientation:landscape and max-height:500px` |
| `:root` 变量 | **101 个**（L1–181；另有 L420 媒体查询内 2 个覆盖） |
| 硬编码颜色 | 十六进制 **65 种** + rgba **24 种** |
| 字号档位 | **9 档**（10/11/12/13/14/15/16/17/18px） |
| 含 ID 的规则 | **222 / 494 = 45%**，ID 令牌共 **269** 个 |
| 重复选择器（后者覆盖前者） | **4 组** |

### 1.2 同一视觉意图用了多个值

| 意图 | 用到的值（次数） | 典型落点 |
|---|---|---|
| 主文字 | `#333`(43) `#111`(9) `#555`(3) `#666`(4) `#000`(2) `#2f2f2f`(2) | 顶栏 #333 / 气泡 #111 / 引用 #2f2f2f |
| 次要灰字 | `#888`(11) `#999`(6) `#aaa`(3) `#aaaaaa`(2) `#9a9a9a`(1) `#7a7a7a`(1) | 名称 #888 / 时间 #999 / 滚轮未选 #aaa |
| 描边 | `#eee`(5) `#ddd`(7) `#e6e6e6`(3) `#e2e2e2` `#e8e8e8` `#d5d5d5` | 底栏 #eee / 输入框 #ddd / 碎片框 #e6e6e6 |
| 红 | `#e53935`(5) `#c66b65`(12) `#ff3b30`(1) `#d9534f`(1) `#ffcdd2`(1) | 删除 #e53935 / 图标 #c66b65 / 挂断 #ff3b30 |
| 透明黑 | **16 档**：0.03 / 0.05 / 0.06 / 0.08 / 0.10 / 0.14 / 0.15 / 0.18 / 0.20 / 0.25 / 0.30 / 0.32 / 0.35 / 0.50 / 0.70 / 0.80 | 阴影、遮罩、胶囊底、引用描边 |

同值不同写法：`#aaa` vs `#aaaaaa`、`#fff` vs `#ffffff`、`#888` vs `--ui-muted`。

### 1.3 其他硬编码（Top 值）

| 维度 | 高频值（次数） |
|---|---|
| `font-size` | 12px(31) 14px(26) 13px(24) var(--ui-font)(13) 16px(11) 15px(10) 11px(5) 18px(5) 10px(5) |
| `border-radius` | 8px(19) 50%(17) 6px(15) var(--ui-radius)(11) var(--frag-tag-radius)(7) 12px(5) |
| `padding` | 0(22) 8px(16) 10px(9) 0 12px(6) 安全区计算式(6) 6px 8px(5) |
| `margin` | bottom 12px(5) 10px 0(5) top 4px(5) bottom 10px(5) top 6/8/10px(各4) |
| `box-shadow` | 11 种，其中 9 种只出现 1 次（`0 2px 5px …0.05` 出现 3 次最多） |

### 1.4 四个「后者覆盖前者」的重复选择器（拆分最危险点）

| 选择器 | 行号 | 前者 | 后者 |
|---|---|---|---|
| `#emojiBtn, #recordBtn` | L580 / L1730 | 40×40 白底圆钮 | 图标 22px、居中 |
| `.cardX` | L626 / L2093 | 40px 热区、透明底 | 红色 danger 图标 |
| `.groupMiniBtn` | L631 / L1999 | 热区基础 | danger 变体 |
| `.callActions` | L2293 / L2464 | flex 居中 | 追加 `gap:24px` |

---

## 二、拆分方案

四层，四个 `<link>` **按序**加载，**不用 `@import`**（避免串行请求与顺序不可控）：

```
<link rel="stylesheet" href="css/tokens.css">      /* 变量 + 主题覆盖 */
<link rel="stylesheet" href="css/base.css">        /* 外壳、reset、图标体系、触控兜底 */
<link rel="stylesheet" href="css/components.css">  /* 弹窗骨架、滚轮、胶囊、开关、碎片卡家族 */
<link rel="stylesheet" href="css/pages.css">       /* 各页面：首页/聊天/字库/信箱/碎片/设置/通话/查找/提问 */
```

**为什么按层拆而不是按页面拆**

1. 现状 45% 的规则含 ID，且 `#emojiBtn` / `.cardX` / `.groupMiniBtn` 这类基础形态与页面特化是同名选择器，只有「先基础后页面」的层序能保证覆盖关系不变。
2. 跨页面复用的组件（`.modalMask`+`.modalBox`、滚轮、提示胶囊、`.fragCard` 家族）被 2–4 个页面共用，按页面拆会逼出重复定义或 import 依赖。
3. 换皮肤只需覆盖 tokens 一层，页面文件不用动。
4. 页面文件后续若过大，可在 `pages.css` 内部按页保留分区注释，再无损拆成 `pages/chat.css` 等子文件（层序不变）。

---

## 三、执行顺序（前四步目标：零视觉变化）

| 步骤 | 做什么 | 验证手段 |
|---|---|---|
| 1 | 抽 `tokens.css`：`:root`（L1–181）+ L420 媒体查询覆盖，只搬不改 | 脚本 dump `getComputedStyle(document.documentElement)` 全部自定义属性做前后 diff（必须 0 差异）；320/375/1280 首页截图逐像素比对 |
| 2 | 抽 `base.css`：L183–225（`#app`/`#pageContainer`/`.page`/背景层）、L516–598（图标体系）、L2825–2848（触控兜底） | 截图 diff + 抽查 `#app`/`.page`/`.iconOnlyBtn` 的 display/height/padding |
| 3 | 抽 `components.css`：弹窗骨架（L2178–2198）、滚轮（L2504–2670）、`.typeDots`（L2388–2444）、`.switch`（L2778–2814）、胶囊（L3482–3500）、`.fragCard` 家族（L3550–3660） | **先合并 4 组重复选择器并确定最终值**；逐个打开 8 个弹窗截图 + 计算样式（display/z-index/height/transform）比对 |
| 4 | 抽 `pages.css`：按第一节 7 表顺序搬其余全部 | 9 个页面 × 3 宽度截图 diff；重点：悬浮球层级、免打扰双滚轮、提醒寄信滚轮、键盘缩屏（`--app-height=400`）扫描 |
| 5 | 收敛数值 + 皮肤：建语义 token，旧变量先做别名，逐类替换硬编码，最后加 `[data-theme]` | 每替换一类（颜色/圆角/字号/间距）做一次截图 diff；字号替换后检查「单行不换行」关键文本；皮肤用同一套截图矩阵对比 |

**原则**：1–4 步任何视觉差异都视为 bug，先回滚再查；第 5 步才允许像素变化（且必须是预期变化）。

---

## 四、已知风险（跨文件层叠冲突）

| # | 选择器对 | 风险 |
|---|---|---|
| 1 | `#emojiBtn,#recordBtn` L580 ↔ L1730 | 同选择器跨层，base 必须在 pages 之前，否则图标回退成小号 |
| 2 | `.cardX` L626 ↔ L2093 | 同上，红色 danger 会被基础形态覆盖 |
| 3 | `.groupMiniBtn` L631 ↔ L1999 | 同上 |
| 4 | `.callActions` L2293 ↔ L2464 | 只加 `gap`，顺序反了不报错但间距消失，最难发现 |
| 5 | `#letterReminderModal`⌗L3241 ↔ `.modalMask` L2178 | **提醒寄信弹窗用 ID 覆盖 `height/transform` 贴 `--app-height`；顺序错了会复发「键盘穿透、弹窗躺在文档流里」的 bug（2.852 真实发生过）** |
| 6 | `#letterReminderWheel .wheelItem` L2505 ↔ `.anniversaryWheel .wheelItem` L2617 ↔ `.dndWheel .wheelItem` L2505 | 三套近同规则，合并须保持「共享在前、特化在后」 |
| 7 | `#messages .msgFragmentCard` L3437 ↔ `.fragCard` L3550 | 同名子元素（`.fragCardText` 等）两处各有规则，建议整个 `.fragCard` 家族留 components |
| 8 | `#input` L1305 ↔ `#inputArea` L1223 | 属性不重叠，风险低 |
| 9 | `:root` L1 ↔ `:root` L420 | 必须同文件，否则 320 宽首页溢出 |
| 10 | `button/input/textarea` 基座 ↔ 各处 `#xxxBtn` | 基座必须最先加载，否则 `font-family:inherit`、`border:none` 被反噬 |

---

## 五、Token 草案

> 本节是最初的草案（按「现状值 → 收敛目标」推的）。**最终取值以第六节 6.1 为准**；两处不一致时按 6.1，待确认项见 6.3。

### 5.1 颜色

| Token | 现在用到的值 | 收敛目标 |
|---|---|---|
| `--color-text-strong` | `#111` `#000` `#2f2f2f` | `#1a1a1a` |
| `--color-text` | `#333` `#555` | `#333333` |
| `--color-text-soft` | `#666` `#4a4a4a` `#6f6f6f` | `#666666` |
| `--color-muted` | `#888` `#999` `#aaa` `#aaaaaa` `#9a9a9a` `#7a7a7a` | `#8c8c8c` |
| `--color-border` | `#eee` `#e6e6e6` `#e8e8e8` | `#e4e4e4` |
| `--color-border-strong` | `#ddd` `#d5d5d5` | `#d5d5d5` |
| `--color-surface` | `#fff` | `#ffffff` |
| `--color-surface-soft` | `#fafafa` `#f5f5f5` `#f7f7f7` | `#f6f6f6` |
| `--color-danger` | `#e53935` `#ff3b30` `#d9534f` `#c66b65` `#ffcdd2` | `#e5484d`（+ `--color-danger-soft`） |
| `--color-success` | `#34c759` `#2e7d32` `#3f9e6a` `#95ec69` | `#34c759`（+ 气泡绿单独保留） |
| `--overlay-1..5` | 16 档透明黑 | `0.04 / 0.08 / 0.15 / 0.35 / 0.50` |

### 5.2 圆角

| Token | 现在用到的值 | 目标 |
|---|---|---|
| `--radius-xs` | `4px` | `4px` |
| `--radius-sm` | `6px` | `6px` |
| `--radius-md` | `8px`、`var(--ui-radius)` | `8px` |
| `--radius-lg` | `10px` `12px` `18px` | `12px` |
| `--radius-pill` | `999px` | `999px` |
| `--radius-full` | `50%` | `50%` |

### 5.3 字号

| Token | 现在用到的值 | 目标 |
|---|---|---|
| `--font-2xs` | `10px` | `10px` |
| `--font-xs` | `11px` | `11px` |
| `--font-sm` | `12px` | `12px` |
| `--font-md` | `13px` | `13px` |
| `--font-base` | `14px`、`var(--ui-font)` | `14px` |
| `--font-lg` | `15px` `16px` | `15px`（正文强调） |
| `--font-xl` | `17px` `18px` | `17px` |
| `--font-display` | `26px` `30px` | `26px`（计时器单列 `--font-timer:30px`） |

目标：把 9 档压到 **7 档 + 计时器 1 档**。

### 5.4 间距（4px 基准，7 级）

| Token | 现在用到的值 |
|---|---|
| `--space-1` = 4px | `3px` `4px` |
| `--space-2` = 6px | `6px` |
| `--space-3` = 8px | `8px`、`var(--ui-pad)` |
| `--space-4` = 10px | `10px` |
| `--space-5` = 12px | `12px` |
| `--space-6` = 16px | `16px` |
| `--space-7` = 24px | `24px` |

### 5.5 阴影

| Token | 现在用到的值 |
|---|---|
| `--shadow-sm` | `0 2px 5px rgba(0,0,0,.05)`、`0 1px 4px .18` |
| `--shadow-md` | `0 2px 10px rgba(0,0,0,.15)`、`0 -2px 10px .15`、`0 4px 14px .14` |
| `--shadow-lg` | `0 10px 24px .32`、`0 6px 20px .18` |
| `--shadow-ball` | `0 4px 14px rgba(0,0,0,.18)`（按住加深） |
| `--shadow-focus` | `0 0 0 2px #ffcdd2` |

### 5.6 层级

| 现有值 | 用途 | Token |
|---|---|---|
| 999 | 底栏 | `--z-bar` |
| 1100 | 版本横幅 | `--z-banner` |
| 1200 | 注释菜单 | `--z-menu` |
| 1300 | 月份浮层 | `--z-popover` |
| 1400 | 通话悬浮球 | `--z-ball` |
| 1500 | `.modalMask` | `--z-modal` |
| 1600 | 大图预览 | `--z-viewer` |
| 2000 | 来电层 | `--z-call` |
| 2100 | 预留：常规最高层 | `--z-top` |

---

## 六、Token 取值（用户已给）与待确认

### 6.1 用户已给（原文照录）

| 组 | 取值 | 备注 |
|---|---|---|
| 强调色 | `#007AFF`（System Blue） | 「用户已给」 |
| 语义色（**仅用于按钮**） | `--color-danger: rgb(255,56,60)`<br>`--color-success: rgb(52,199,89)`<br>`--color-accent: rgb(0,136,255)` | 「用户已给」；仅按钮使用 |
| 透明黑系列（更名 **fill**） | `--fill-subtle: rgba(0,0,0,0.05)`<br>`--fill: rgba(0,0,0,0.11)`<br>`--fill-strong: rgba(0,0,0,0.20)` | 原 16 档透明黑收成 3 档 |
| 文字 | `--text-strong: rgba(0,0,0,0.88)`<br>`--text-: rgba(0,0,0,0.65)`<br>`--text-muted: rgba(0,0,0,0.45)`<br>`--text-faint: rgba(0,0,0,0.28)` | `--text-` 见待确认 #2 |
| 字号 | **11 / 12 / 13 / 14 / 16 / 20 六档（已同意）** | 原 9 档压到 6 档 |
| 圆角 | `sm 8` / `md 12` / `lg 16` / `xl 20` / `pill 999` | 没有 4px 档，见待确认 #6 |
| 间距 | **4 / 8 / 12 / 16 / 24 五级** | 没有 3px，见待确认 #7 |
| 表面 | `surface` `#FFFFFF`<br>`surface-sunken` `#F2F2F7`<br>`surface-raised` 白 + 轻阴影 | 见待确认 #8 / #9 |
| 旧变量名处理 | **保留原名，指向新 token**（不改那 28 处引用） | 例：`--frag-tag-color: var(--text-muted)` |
| 4 个未引用变量 | **删除**：`--icon-red-strong`、`--fragments-dialog-bg`、`--fragments-dialog-border`、`--frag-card-min-width` | |
| 皮肤 | 优先级最低，**短期不做** | |
| 功能语义色 | 塔罗紫 / 信件米 / 碎片卡其：本轮**不纳入** token 体系，保持原样 | 与待确认 #10 / #11 相关 |

### 6.2 层级（已确认：可随时新增）

- z-index 可以是任意整数，**新增一层只需加一个变量**，不用改其它地方。
- 预留 **`--z-top: 2100`**（留给将来需要盖住来电层的层）。
- 现有八档映射：

| 变量 | 值 | 用途 |
|---|---|---|
| `--z-bar` | 999 | 底栏 |
| `--z-banner` | 1100 | 版本横幅 |
| `--z-menu` | 1200 | 注释菜单 |
| `--z-popover` | 1300 | 月份浮层 |
| `--z-ball` | 1400 | 通话悬浮球 |
| `--z-modal` | 1500 | `.modalMask` |
| `--z-viewer` | 1600 | 大图预览 |
| `--z-call` | 2000 | 来电层 |
| `--z-top` | 2100 | 预留最高层 |

### 6.3 决议（11 条，已定）

| # | 议题 | 冲突 / 现状 | 我方建议 | 状态与落地值 |
|---|---|---|---|---|
| 1 | 强调色两个值冲突 | `#007AFF` 与 `rgb(0,136,255)` 同时出现，数值并不等价 | 统一用 `#007AFF`，`--color-accent` 指向同一 token，不另立第二档蓝 | **已定**：`--color-accent: #007AFF` |
| 2 | `--text-` 疑似笔误 | 变量名 `--text-` 结尾是连字符，易被误读/误写 | 改名 `--text`（与 `--text-strong/muted/faint` 成套） | **已定**：规范名 `--text: rgba(0,0,0,0.65)`，`--text-` 保留为别名 |
| 3 | `--text-faint` 可读性 | 0.28 透明度对比度约 **2.1:1**，低于 WCAG 4.5:1（大字号 3:1 也不够） | 限定只能用于占位符 / 禁用态 / 装饰文字，不用于任何正文 | **已定**：`--text-faint: rgba(0,0,0,0.28)`，用途按建议限定 |
| 4 | 半透明黑文字压背景图 | 聊天有自定义背景图，`rgba(0,0,0,α)` 叠在图上会发糊 | 立规则：气泡外文字必须有底衬，或改用不透明深色 | **已定**：作为规范执行（气泡外文字加底衬） |
| 5 | fill 三档不够用 | 弹窗蒙层是 `0.5`，三档（0.05/0.11/0.20）覆盖不了；引用框 `rgba(128,128,128,0.8)` 是**灰**不是黑 | 单列 `--overlay: rgba(0,0,0,0.5)`；引用框那档单独保留，不并入 fill | **已定**：单列 `--fill-overlay: rgba(0,0,0,0.45)`（取 0.45，不是 0.5）；引用框灰色单独保留 |
| 6 | 圆角缺小档 | 8px 起步对 24–28px 的小元素偏大（复选框、小标签、chip） | 补 `--radius-xs: 4px` | **未采纳**：不引入 `--radius-xs`，小元素继续用 `--radius-sm: 8px` |
| 7 | 间距缺精细档 | 4 起步会吃掉引用框的 **3px**（行内间距） | 补 `--space-hairline: 3px`，只用于行内微距 | **已定**：不引入全局 hairline token，3px 只在引用框一处直接写 |
| 8 | `surface-sunken` 偏冷 | `#F2F2F7` 会让底栏从现在的 `#F7F7F7`（中性灰）变成偏蓝的冷灰 | 若要保持现观感，底栏单独用 `#F7F7F7`；否则接受整体转冷（需先看截图对比） | **已定**：`--surface-sunken: #F2F2F7`，底栏/顶栏采用冷灰 |
| 9 | `tertiarySystemBackground` 重复 | 浅色模式下它就等于纯白，与 `surface` 完全重复 | 不引入，避免两个 token 同值 | **已定**：不引入；`--surface-raised` 用白 + `--shadow-raised` |
| 10 | 选中态是否归 accent | accent 只给按钮的话，底栏选中态（现为纯黑）、标签 chip 选中态（现为卡其）无处归属 | 倾向：底栏选中态跟进 accent；chip 保持卡其（属碎片卡其语义，本轮不纳入） | **已定**：`--bar-color-active: var(--color-accent)`；chip 保持卡其 |
| 11 | 气泡绿留不留 | accent 变蓝后会形成「蓝按钮 + 绿气泡」，是沿用微信式绿，还是把气泡也调成 accent 系 | 建议保留 `#95ec69`（气泡是内容底色，不是控件，不跟 accent） | **已定（与原建议相反）**：气泡已改系统蓝，`--msg-bubble-user: var(--color-accent)`，`#95ec69` 不再使用 |

---

## 七、决策记录

| 日期 | 结论 | 备注 |
|---|---|---|
| 2026-12-16 | 采用 tokens / base / components / pages 四层，四个 `<link>` 按序加载，不用 `@import` | 依据：45% 规则含 ID，靠层序保覆盖关系 |
| 2026-12-16 | 前四步只做「搬移」，零视觉变化；数值收敛与皮肤放第 5 步 | 避免把选择器胜负变化和数值变化混在一起查 |
| 2026-12-16 | 皮肤（换肤）优先级定为最低 | 用户已拍板 |
| 2026-12-16 | 建立 `外观预览.html` 与本文档，作为后续调外观的统一入口 | 预览页不参与线上运行 |
| 2026-12-16 | **Token 取值定案**：强调色 `#007AFF`；fill 三档（0.05 / 0.11 / 0.20）；文字四档（0.88 / 0.65 / 0.45 / 0.28）；字号 6 档（11/12/13/14/16/20）；圆角 sm8 / md12 / lg16 / xl20 / pill999；间距 4/8/12/16/24；表面 surface / surface-sunken / surface-raised | 用户已给，详见 6.1；细节冲突见 6.3 待确认 |
| 2026-12-16 | 旧变量名保留、指向新 token（不改 28 处引用）；4 个未引用变量删除 | 用户已给 |
| 2026-12-16 | 塔罗紫 / 信件米 / 碎片卡其等**功能语义色本轮不纳入** token 体系，保持原样 | 用户已给 |
| 2026-12-16 | 皮肤优先级最低、短期不做 | 用户已给 |
| 2026-12-16 | **层级可随时新增**：z-index 为任意整数，新增一层只改一个变量；预留 `--z-top: 2100`；现有八档 999/1100/1200/1300/1400/1500/1600/2000 映射为 z-bar / z-banner / z-menu / z-popover / z-ball / z-modal / z-viewer / z-call | 已确认 |
| 2026-12-17 | **预览页用组件名标注，不标行号** | 行号在拆分后立刻过期（`style.css` 已删），维护成本高于收益；用组件名搜索即可定位。14 处 `pv-src` 全部改为「组件族 · 变体」写法 |
| 2026-12-17 | 预览页的滚动在页面内部自行放开（`html, body` 覆盖 `height:auto / overflow-y:auto`），不改 `base.css` | 同优先级 + 后加载即可覆盖，保持全项目 0 个 `!important`；`base.css` 的锁滚动服务于线上 App 页面 |

---

## 八、按钮分配第一轮（2.9）· 已拍板

**日期：2026-12-18　状态：已拍板　范围：仅白色/米色弹窗内部按钮**

### 8.1 模板数值（components.css 末尾「2.9 按钮模板」小节）

| 模板 | 类 | 数值 |
|---|---|---|
| T1 纯图标 | .btn-icon | 40×40、圆角 50%、底 var(--surface)、无描边、图标 20px |
| T1-ghost | .btn-icon.is-ghost | 同上，底透明 |
| T1-sm | .btn-icon.is-sm | 28×28、图标 14（仅 × 关闭键） |
| T2 纯文字 | .btn-text | 高 40、最小宽 72、左右内边距 16、圆角 8、描边 1px、字号 14、底 var(--surface) |
| T3 混合 | .btn-mix | 同 T2 + 图标 16 + 图标文字间距 6 |
| 排布 | .btn-row / .btn-row--stack | 宽度由内容决定（不拉伸），整排居中：并排间距 12 / 堆叠间距 8 |

### 8.2 语义色（2026-12-18 修订，替代旧的 A/B 二分法）

- **只有不可逆操作才用红**：删除 / 清空 / 恢复默认 → `.btn--danger`。
- **取消 / 关闭 / 稍后 / 普通确认一律中性**：不加任何语义类，`.btn-text` 默认黑字 + 灰描边。（原 `.btn--success` 绿键全部退掉）
- `.btn--accent` 保留定义但暂时不用：导入 / 导出三个键用户尚未定是否转 accent，保持中性。

### 8.3 两条硬规则（2026-12-18 修订）

1. **位置**：默认「取消在左、主操作在右」；只有主操作本身是破坏性的（如确认删除 / 恢复默认）才把它放在左边。三键列的取法：破坏性键最左 → 取消居中 → 主操作最右。
2. **竖排等宽**：`.btn-row--stack` 里所有键取同列最宽者的宽度、等宽、整组居中（不再各按内容宽度呈阶梯状）。
3. spe 不套模板：通话挂断（红 85×85 圆）、来电接听（绿）、通话悬浮球、信纸米色按钮、碎片详情卡片式按钮、通用 × 关闭键保持原样。

### 8.4 本轮范围（已改 20 个弹窗）

remark / backupReminder / fragments / fragmentTag / question / callStart / card / move / export / importStat / importAllStat / groupPanel / deleteGroup / dnd / letterReminder / note / name / backgroundChoice / anniversary / homeWidgetChoice。

未改：页面级按钮（顶栏、字库工具栏、设置页、碎片页、聊天详情）、#fragmentDetailModal、#letterWriteModal / #letterReadModal、#composerSheet、#imageViewer、#callBall、#callModal 与来电弹窗。

### 8.5 已知遗留

- 动态生成的按钮（字库组行、信箱信封卡、注释菜单项、碎片标签浮层、月历日期格、上拉栏分页点）尚未接模板。
- 页面级按钮（顶栏、字库工具栏、碎片页、聊天详情）仍是 `.iconOnlyBtn`，尚未接 `.btn-icon`，留到下一轮。

### 8.6 排布修正（2026-12-18 实机反馈后拍板）

- 按钮不再拉伸：.btn-text / .btn-mix 宽度由内容决定（文字 + 左右 16），min-width:72 保留作触控下限，高 40 不变。
- .btn-row 子键 flex:0 0 auto + 整排 justify-content:center。
- 为落地这条，删了 3 处压住模板的老属性（只删属性、不删整条规则）：`#backgroundChoiceModal .modalRow button` 的 width:100%、`#callStartModal .modalRow button` 的 width:100%、`.fragmentsDialogFoot` 的 justify-content:flex-end（否则该排靠右不居中）。

### 8.7 设置页收编（2026-12-18）

- 设置页「通用」分区三个混用 .iconTextBtn 的按钮（导出全部数据 / 轻量化导出 / 导入全部数据）追加 .btn-mix；保持原 .iconTextBtn 类名与 DOM、事件不动，仍各自单独一行（左对齐，未加 .btn-row，避免改变原有对齐）。
- 特异性处理：只删 .iconTextBtn（base.css）里冲突的三条属性 min-width:128px、min-height:40px、padding:8px 12px；保留 display/align-items/justify-content/gap:6px（与 .btn-mix 同值，无害）。未用 !important。
- 实测 375×812：三键 132/128/132×40 → 142/128/142×40；字号 13.33→14；圆角 0→8；描边 2px 黑→1px fill-strong；底色 #f0f0f0→白；设置页总高 745→745，无横向溢出，开关行 / 步进器行 / 免打扰行尺寸均未变。

### 8.8 新规则落地（2026-12-18，按 8.2 / 8.3 修订版）

**退红清单（原来是红 → 现在中性）**：remarkCancel、fragmentsCancel、fragmentTagCancel、questionCancel、callCancel、modalCancel、moveCancel、exportCancel、groupPanelClose（关闭）、deleteGroupCancel、dndCancel、letterReminderCancel、noteCancel、nameModalCancel、backgroundCancel、anniversaryCancel、homeWidgetCancel，共 17 个。
**保留红（不可逆）**：fragmentTagDelete（删除）、deleteGroupAll（删除分组及组内所有字卡）、deleteGroupKeep（只删除分组）、backgroundReset（恢复默认）、homeWidgetReset（恢复默认），共 5 个。
**退绿**：原 `.btn--success` 全部去掉（普通确认不给语义色），共 14 个。

**顺序调整（取消在左 / 主操作在右）**：remark、fragments、question、card、move、export 两键排改为「取消 → 主操作」；fragmentTag 三键改为「删除 → 取消 → 确认」；callStart 两行合并为一列「取消 → 拨打通话」；backgroundChoice / homeWidgetChoice 三行合并为一列「恢复默认 → 取消 → 选择图片 / 更换图片」；deleteGroup 三行合并为一列，仍「删除全部 → 只删除分组 → 取消」。

**exportModal 主操作文字化（2026-12-19）**：原来 40×40 图标键（`archive-arrow-down`）改为纯文字 `.btn-text`「导出」，中性不加语义类；同步去掉 `#exportConfirmBtn` 上挂的两处旧约束——`ICON_BUTTON_IDS`（icons-runtime.js，图标自检清单，否则每次重绘报「无图标占位」）与 pages.css 里那串「图标键去底色」ID 列表中的 `#exportConfirmBtn`（否则新文字键没描边没底色）。实测 72×40 / 14px / 中性，两键 75/75 居中、gap 12，点击仍走 `exportAllData()`。

**竖排等宽**：`.btn-row--stack` 改为 `align-items:stretch` + `width:fit-content` + 左右 `margin:auto`，同列取最宽者等宽、整组居中。为让三行单键能等宽，把 deleteGroup / backgroundChoice / homeWidgetChoice / callStart 的多个单键 `.modalRow` 合并成一个 `.modalRow.btn-row--stack`（按钮 ID / class / 事件不变，只去掉多余包裹层）。
另修 `#backgroundChoiceModal .modalRow { margin: 8px 0 }` → `margin: 8px auto`，否则该行覆盖掉 auto 边距、整列贴左（实测 L16/R232）。

**备份提醒收编**：`.iconTextBtn` 从 backup.js 的 className 去掉，两键改为 `btn-mix`（中性，不再柔和红、不再拉伸）；删除 components.css 的 `#backupReminderActions .iconTextBtn` 整条（已无引用）。

**`.btn-icon.is-sm` 生效**：真正压住宽高的不是 `.iconOnlyBtn` 的 width/height（它根本不含这两条），而是同文件的 `min-width:40px / min-height:40px`（与 `.btn-icon` 同特异性、base.css 先加载）。故在 `.btn-icon` 上补 `min-width:0; min-height:0;`，让 40×40 / is-sm 28×28 得以生效；`.iconOnlyBtn` 一个字未删。× 关闭键实测 40×40 → **28×28**。
复核 `.iconOnlyBtn` 依赖项 14 个（chatMoreBtn / composerPlusBtn / chatDetailBackBtn / chatHistoryBackBtn / questionFinderBackBtn / questionFinderSearchBtn / newGroupBtn / newCardBtn / selectToggleBtn / searchToggleBtn / groupPanelBtn / exportWordsBtn / importWordsBtn / fragmentsBackBtn）实测全部仍 40×40，未被带偏。

**纪念日字号**：删 `#anniversaryPickBtn` 的 `font-size:13px`，交给 `.btn-mix` 的 14（实测 116×40 / 14px）。

**`.iconTextBtn` 退场**：先全项目 grep 确认仅剩 5 处引用（index.html 三个设置页键 + anniversaryPickBtn、backup.js 动态两键、base.css 定义、components.css 一条 ID 规则），全部处理后该类名在 index.html / js / css 中 **0 处残留**（本文档保留历史记录）。

---

## 九、塔罗卡中性化（2026-12-19）

**日期：2026-12-19　状态：已实施　范围：仅聊天区塔罗卡（`.msgTarot` 一套样式）**

### 9.1 渲染点盘点（改前）

- **唯一动态渲染点**：`js/features/chat/chat-render.js` → `buildMsgItem()` 的 `msg.type === "tarotCard"` 分支，产出 `.msgTarot > .msgTarotInner > (.msgTarotName + .msgTarotPosition)`，有注释时另挂 `.msgTarotHeart`（右上角 ♥）。全量 `renderMessages()` 与增量 `appendMessage()` 共用这一份，不存在第二套卡片模板。
- **尺寸由 JS 内联写入**：改前高 = `#messages` 行高 × 6，宽 = 高 × 9/16，375×812 下行高 21px → 卡 70.88×126。二次调整后改成固定 **90×160**（9:16），CSS 侧 `aspect-ratio: 9 / 16` 继续兜底。
- **静态渲染点**：`外观预览.html` 的塔罗卡示例（内联 90×160），加载同一套四层 CSS。
- **信箱**：`js/pages/mailbox.js` 只把塔罗拼成「牌名 · 正/逆位」文字进信文，不渲染卡片；收藏页 / 聊天详情页 / 查找页都不渲染塔罗卡。
- 结论：一套样式、两个渲染入口（动态 + 预览静态），只改 `pages.css` 的 `#messages .msgTarot*` 即可，无需按页面分叉。

### 9.2 决策

1. **卡面走中性表面**：白底 + `1px` 极淡描边 + `radius-sm(8)` + 双层极轻阴影；原来的淡紫底（`#f4ecff`）与紫描边（`#a78bfa`）全部退掉。
2. **不另起 token 名**：规格里的 `--surface-card` / `--border-subtle` / `--radius-card` / `--shadow-card` / `--text-1` / `--text-3` / `--color-tarot` 在项目里不存在，分别映射到已有的 `--surface` / `--color-border` / `--radius-sm` / `--text-strong` / `--text-muted`。确实缺的按 `--tarot-` 命名规范补在 `tokens.css` 的 2.53 段：`--tarot-shadow` / `--tarot-accent` / `--tarot-accent-bg` / `--tarot-badge-size`。旧名 `--tarot-bg` / `--tarot-border` 保留、值改指向语义 token，引用点不动。
3. **badge 取 34px**（规格区间 32–36 的中值）：卡宽 90 后，34px badge + 16px 图标实测 4 字牌名仍单行、不截断。（首轮卡宽 70.88px 时曾收到 30，二次调整随卡宽回 34。）
4. **内距/间距**：`padding 8px 6px`、`gap 8px`、牌名 `--font-13/600`；卡面**不再显示「正位 / 逆位」文字**，正逆位只靠整块 `rotate(180deg)` 表达。
5. **心形仍留紫色**：它是「这条塔罗带注释」的小面积语义标记（10px），语义与 badge 同类，颜色从 `--tarot-border` 改指 `--tarot-accent`。
6. **新增一个 DOM 节点**：`.msgTarotBadge`（`data-icon="galaxy"`，由既有 `hydrateIcons()` 填充 svg）。不新增事件、不改层级顺序之外的任何结构，业务字段与判定逻辑零改动。`galaxy` 键已存在于 `js/data/icons.js`，未新造图标名。
7. 全项目 `!important` 仍为 **0**。

### 9.3 改前 / 改后（375×812 实测，`#messages` 内真实消息）

| 项 | 改前 | 改后 |
|---|---|---|
| 卡片尺寸 | 70.88 × 126 | 90 × 160（9:16 = 0.56250，误差 0） |
| 背景 | `rgb(244,236,255)` 淡紫 | `rgb(255,255,255)` 不透明白 |
| 描边 | `1px rgb(167,139,250)` 紫 | `1px rgb(238,238,238)` 中性 |
| 圆角 | 8px | 8px（首轮曾改 16，二次调整回 8） |
| 阴影 | none | `0 2px 10px rgba(0,0,0,.05), 0 1px 2px rgba(0,0,0,.04)` |
| 内边距 / 间距 | 4px / 2px | 8px 6px / 8px |
| 牌名 | 12px / 400 / `#4c1d95` | 13px / 600 / `rgba(0,0,0,.88)`，4 字单行 |
| 正逆位文字 | 10px / 400 / `#7c3aed` | 卡面不显示（仅整块旋转 180° 表达） |
| badge | 无 | 34×34 圆，底 `rgba(124,58,237,.12)`，图标 16px `#7c3aed`、stroke 1.8 |
| 注释心形 | `#a78bfa` | `#7c3aed` |
| 溢出 / 截断 | 无 | 无（`scrollWidth 88 ≤ clientWidth 88`，牌名 1 行） |

控制台：`[图标自检] 图标自检通过`，无 JS error；`!important` 全项目 0。

### 9.4 观察项

- `galaxy` 图标自带 `stroke-width="2"`，在 badge 内用 CSS 压到 `1.8`（只影响本卡，`icons.js` 未改）。
- 逆位卡整块 `rotate(180deg)`，badge 随之倒置，与改前「牌名倒置」的行为一致。

### 9.5 二次调整记录（2026-12-19，用户实机反馈）

1. **卡面去掉「正位 / 逆位」文字**：`chat-render.js` 删掉 `.msgTarotPosition` 节点，`外观预览.html` 同步删；`pages.css` 的 `#messages .msgTarotPosition` 整条删除（已无引用）。`msg.position` 字段、`reversed` 判定、逆位旋转逻辑一字未动；信件正文（`mailbox.js`）、收藏、详情里的「正逆位」字样未动。
2. **圆角回 8**：核对磁盘时 `--tarot-radius` 仍指向 `--radius-lg(16)`，未见 8；按指示改为 `--radius-sm(8)`，实测 `border-radius: 8px`。
3. **卡面放大到 90×160**：`chat-render.js` 不再按行高推算，直接写 `width:90px; height:160px`（比例 0.56250，误差 0）；`aspect-ratio: 9 / 16` 保留兜底。badge 随卡宽回 34px。
4. **两条渲染路径一致性实测**：`renderMessages()` 全量重绘 90.00×160.00，`appendMessage()` 增量追加 90.00×160.00 → 完全一致；长牌名（命运之轮 / 权杖侍从 / 星币国王）均单行、无溢出。


## 九、弹窗外壳（2.9，B 版已落地）

**状态：2026-12-21 按用户拍板的 B 版落地到 19 个白色弹窗**——16 个 338 宽 + 3 个 320 窄版（提问 / 备注 / 备份提醒，宽度不变）。A / C 两套候选留档未用；`#fragmentsModal`、信件两窗、`#callModal`、`#fragmentDetailModal`、`#imageViewer`、`#callBall`、`#composerSheet` 按用户要求不套。

### 9.1 结构

`.dlg`（盒子）/ `.dlg-head`（标题行，右上关闭键住这里）/ `.dlg-title` / `.dlg-body`（唯一滚动区）/ `.dlg-foot`（按钮区，内含 `.btn-row`）。head 16 24 0、body 8 24 24、foot 0 24 24，foot 与 body 之间另有 12 间距。

| 变体 | 宽度 | 圆角 | 标题 | 用在 |
|---|---|---|---|---|
| `.dlg--b` | 338 | 16（--radius-lg） | 17 / 400 | 16 个白窗 |
| `.dlg--b.dlg--narrow` | 320 | 16 | 17 / 400 | question / remark / backupReminder |

`.dlg--narrow` 只覆盖 `--dlg-width`，其余外壳规格与 B 完全相同。窄屏保护 `max-width: calc(100% - 32px)`，高度上限 `max-height: calc(var(--app-height, 100dvh) - 48px)`。

### 9.2 逐弹窗实测（375×812，计算样式）

全部弹窗：圆角 **16px**、标题 **17px / 400**、head 内边距 `16px 24px 0px`、body 内边距 `8px 24px 24px`。

| 弹窗 | 宽×高 | 标题 | head 高 | body 滚动区（滚动高/可视高） | 关闭键 |
|---|---|---|---|---|---|
| fragmentTag | 338×199.8 | 编辑标签 | 40 | 84 / 84 | 原无 |
| callStart | 338×120 | 无标题 | 0（无 head） | 120 / 120 | 原无 |
| card | 338×299.8 | 新增字卡 | 40 | 184 / 184 | 原无 |
| move | 338×227.8 | 分组字卡 | 40 | 112 / 112 | 原无 |
| export | 338×298.7 | 导出全部数据 | 40 | 183 / 183 | 原无 |
| importStat | 338×203.8 | 导入完成 | 40 | 88 / 88 | 原无 |
| importAllStat | 338×147.8 | 导入成功 | 40 | 32 / 32 | 原无 |
| groupPanel | 338×240.5 | 分组管理 | 40 | 125 / 125 | 原无 |
| deleteGroup | 338×275.7 | 删除分组 | 40 | 64 / 64 | 原无 |
| dnd | 338×451.4 | 免打扰时间 | 40 | 336 / 336 | 原无 |
| letterReminder | 338×419.4 | 提醒寄信 | 40 | 304 / 304 | 原无 |
| note | 338×266.8 | 请输入注释 | 40 | 151 / 151 | 原无 |
| name | 338×189.8 | 修改称呼 | 40 | 74 / 74 | 原无 |
| backgroundChoice | 338×211.8 | 当前聊天背景 | 40 | 无 body（head + foot） | 原无 |
| anniversary | 338×201.8 | 设定纪念日 | 40 | 86 / 86 | 原无 |
| homeWidgetChoice | 338×211.8 | 小组件图片 | 40 | 无 body（head + foot） | 原无 |
| question | **320**×382.2 | peer 想要为你解答： | 40 | 266 / 266 | 原无 |
| remark | **320**×183.8 | 更改备注 | 40 | 66 / 66 | 原无 |
| backupReminder | **320**×185.6 | 还没有备份过数据，今天备份一下吧（两行） | 64 | 120 / 120 | **在 head 内，28×28，点击可关** |

- head 高：只有标题时 16 + 23.8 ≈ **40**；标题 + 关闭键时 16 + (28−2) = **42**；备份提醒标题 17px 排两行，head 变 64（文案未改）。
- 全项目只有 backupReminder 原本带 ×（在 body 里），本轮移进 head（id `#backupReminderCloseBtn`、事件不变，实测点击后弹窗关闭）。其余弹窗原本没有关闭键，按「不动事件绑定」**没有新增 ×**；callStart 既无标题也无 ×，因此不设 head。
- 按钮区实测：所有 `.btn-text` 高 40、完整落在 foot 内、无换行；横排每键 72 宽，deleteGroup 三键等宽 216 竖排。

### 9.3 滚动与矮屏

- 滚动：groupPanel 注入 20 行后盒子封顶 **764**（812−48），body 765 > 648 可滚，head 顶边与盒子顶边始终同为 24，foot 未被顶出。
- `--app-height` / 真视口 375×400 抽测 6 个：fragmentTag 338×200（100–300）、question 320×352（24–376，body 可滚）、card 338×300（50–350）、move 338×228（86–314）、note 338×267（67–333）、deleteGroup 338×276（62–338）——全部整盒在屏、foot 底边不超 400。

### 9.4 改动清单

- `index.html`：19 个弹窗改成 `.dlg dlg--b`（3 个加 `dlg--narrow`），标题 h3 → `.dlg-title`（保留原 id），字段进 `.dlg-body`，按钮行进 `.dlg-foot btn-row`（竖排保留 `btn-row--stack`）；id / 文案 / 按钮顺序 / 事件绑定未动。
- `components.css`：`.dlg` 注释改为「已落地」，新增 `.dlg--narrow`；`.remarkDialog` / `.backupReminderDialog` 只留原有描边与底色（几何交给外壳）；删掉 `.remarkDialogTitle` / `.remarkDialogFoot` / `.backupReminderTitle`，`#backupReminderCloseBtn` 去掉绝对定位；`#remarkModal` / `#backupReminderModal` 遮罩去掉 24px 内边距（否则 320 会被压到 295）。
- `pages.css`：删掉 `#noteModal .modalBox` 等 6 条 max-height 80% 覆盖、`#callStartModal .modalBox` 的 padding、`#questionDialog` 的宽度与 padding（中性灰底保留）、`.questionTitle`。
- **颜色零改动**：备注 / 备份的描边与底色 token、提问的 #F2F2F2 底、碎片玫瑰、信件褐、塔罗紫全部原样。

### 9.5 预览页

`外观预览.html` 的「弹窗外壳」分区保留（A / B / C 三套对照 + 三种内容形态），仅为预览，不参与线上样式。

## 十、主题色（2.9）

**颜色预算（总规则）**：每个功能只用 **1 种主题色 + 1~3 种中性灰**，不允许出现第二种彩。主题色只用于「图标 / 强调 / 小面积底」，且只通过透明度分档；结构性底色与描边一律走中性灰 token（--fill-subtle 5% / --fill 11% / --fill-strong 20%）。
**唯一例外（spe）**：信件卡片上的爱心是状态语义色，寄出蓝 / 收到绿 / 已回红三色轮换，不纳入预算。
本轮已落地**信件**与**碎片**；提问 / 塔罗 / 通话 **待定，等用户逐个确认**，未铺通用机制。

### 10.1 token

| 名称 | 值 | 用途 |
|---|---|---|
| --feature-letter | #6E4E35 | ink 100%：图标（× / 羽毛键 / 强调） |
| --feature-letter-line | rgba(110, 78, 53, 0.30) | 信纸描边、虚线分隔 |
| --feature-letter-wash | rgba(110, 78, 53, 0.06) | **信纸底**（寄信 / 回信 / 只读） |
| --feature-letter-tint | rgba(110, 78, 53, 0.12) | 小面积底（本轮暂无使用点） |
| --letter-heart-sent（spe） | #4a8fd4 | 寄出卡片爱心 · 蓝 |
| --letter-heart-received（spe） | #3f9e6a | 收到卡片爱心 · 绿 |
| --letter-heart-done（spe） | #d9534f | 已回信爱心 · 红 |

不使用 color-mix，全部直接写 rgba。爱心三档在 tokens.css 里注明「spe：状态语义色，不纳入功能主题色预算」。

### 10.2 信件卡片

- 底色：**白（var(--surface) = rgb(255,255,255)）**，普通白卡。
- 描边：1px solid var(--fill) = rgba(0, 0, 0, 0.11)。
- 顶部两个三角只用灰阶三档：
  - 寄出：填充 --fill-subtle（rgba(0,0,0,.05)）、描边 --fill（rgba(0,0,0,.11)）；
  - 收到：填充 --fill（.11）、描边 --fill-strong（.20）。
- 爱心：**spe 三色轮换**（寄出 #4a8fd4 / 收到 #3f9e6a / 已回 #d9534f），已回信时红心可见。
- 右下时间仍 --letter-muted（#9a9a9a，中性灰）。

### 10.3 信纸与弹窗

- 信纸底（寄信 / 回信 / 只读三处共用 .letterPaper）：**--feature-letter-wash = rgba(110,78,53,.06)**；描边 1px --feature-letter-line（.30）；引文左边线、回信虚线分隔同用 --feature-letter-line。
- 羽毛键：底 **rgba(110,78,53,.10)**（单独写死，不跟信纸一起降到 6%），图标 --feature-letter（100%）；按下态底升到 .16。
- 左上角 ×：--feature-letter（100%），热区仍 40×40。
- 保留已拍尺寸：抬头「致 XX」15px + 与正文间距 1px、落款 14px、信纸内边距 22/20/18、羽毛键统一在落款右侧。
- **承托层 `.letterSheet`**：白底 var(--surface)、圆角 var(--radius-lg) 16、内边距 12、阴影 --shadow-raised；信纸撑满承托层、圆角 var(--radius-md) 12，6% 褐底与 1px 描边保留（信纸 321×536 浮在 345×560 的白卡上）。

### 10.4 已清除的彩色（信件范围内，grep 0 处）

#dbe9fb / #dcf2e3（封盖蓝绿）、#bcd6f0 / #bae0c9（封盖描边蓝绿）、#fdfaf3（米色纸底）、#e6ddc9（米金描边）。
对应 token --letter-flap-* / --letter-paper-bg / --letter-paper-border / --letter-card-border 已删除。
**爱心三色 #4a8fd4 / #3f9e6a / #d9534f 按 spe 恢复**，不在清除范围内。

### 10.5 未动（属于其它功能，不能一起改）

--letter-btn-bg（#ece3cd）、--letter-btn-icon（#5b4636）两个 token 仍保留，但信件已不再引用；它们现在只被 **碎片详情编辑栏 / 碎片标签选项 / 提问模式按钮** 使用，属于其它功能，本轮未动。

### 10.6 「信件卡死」的真实原因（已修）

用户反馈「打不开 / 像卡死」，实测四条路径全部 0~11ms（599 封信压测、longtask 0 条、0 error），**不是性能问题**。真实原因是**信纸弹窗缺一层白色承托**：`.letterPaper` 直接贴在蒙层上，信纸以外全透明，页面看起来毫无反应。

修复：新增承托层 `.letterSheet`（写信 / 读信共用，三处信纸一致）

| 项 | 值 |
|---|---|
| 白卡底 / 圆角 / 内边距 | var(--surface) #FFF / var(--radius-lg) 16 / 12 |
| 阴影 | var(--shadow-raised) = 0 4px 16px rgba(0,0,0,.10) |
| 信纸 | 撑满承托层、圆角 var(--radius-md) 12，6% 褐底 + 1px 描边保留 |
| 尺寸 | 卡 345×560，纸 321×536（纸比原来小 24×24，字号 / 内边距 22/20/18 未动） |
| 蒙层 | 仍 0.45，未调轻 |
| 键盘上推（--app-height 400） | 卡 345×304（t48 / b352）、纸 345-24 宽在卡内完整，无裁切 |

结构上只加了一层 `div.letterSheet` 包裹，未改任何 id / 事件 / 输入逻辑。

### 10.7 碎片（玫瑰色 #8F2F3F）

token：`--feature-fragment`（100%）、`-wash`（10%）、`-tint`（20%）、`-line`（30%）、`-strong`（60%）、`-ink-75`（75%），全部直接写 rgba。

**A. 弹窗 #fragmentsModal（已完成）**

| 部位 | 实测计算值 |
|---|---|
| 弹窗底 | `#F2F2F2`（`--fill-subtle` 叠在 `--surface` 上的线性渐变，与 `--quote-bg` 同写法），描边 `rgba(0,0,0,.11)` |
| 加图框 | 边框 **实线** `rgba(143,47,63,.60)`（原 1px dashed 已改），框内 `#FFF`，图标 `image` 用 `rgba(143,47,63,.30)`（currentColor） |
| 输入框 | 描边 `rgba(0,0,0,.11)`，框内 `#FFF` |
| 「标签：」 | `rgb(143,47,63)` |
| 标签下拉 | 底 `rgba(143,47,63,.10)`、文字 `rgb(143,47,63)`、描边中性 `.11`；原生灰三角改为 `appearance:none` + 主题色 SVG chevron |

**B. 碎片卡片本体（瀑布流 / 当天视图共用）**

| 部位 | 值 |
|---|---|
| 卡片底 / 描边 | `var(--surface)` #FFF / `1px var(--fill)` `rgba(0,0,0,.11)` |
| 阴影 | `0 2px 6px rgba(0,0,0,.06)`（四周淡阴影） |
| 中间分割线 | `1px var(--feature-fragment-tint)` `rgba(143,47,63,.20)` |
| 标签 | 底 `rgba(143,47,63,.10)`、字 `rgb(143,47,63)` |
| 未动 | 文字色、圆角、尺寸、内部排版 |

**C. 放大页编辑栏 #fragmentDetailActions**

底 `rgba(143,47,63,.10)`；按钮图标 `rgb(143,47,63)`；按钮之间虚线 `1px dashed rgba(143,47,63,.30)`；禁用态改中性 `var(--text-faint)`；删除键仍是语义红 `--icon-red`（破坏性操作）。

**D. 月历视图入口**

| 部位 | 值 |
|---|---|
| 月历卡底 / 描边 | `rgba(143,47,63,.10)` / `rgba(0,0,0,.11)` |
| 占位方图 | `rgba(143,47,63,.30)`（原 `#f3efe6`） |
| 月标题 / 日期文字 | `rgba(143,47,63,.75)` |
| 切换键 · 选中 | 底 `rgb(143,47,63)` + 文字 `var(--surface)` |
| 切换键 · 未选中 | 边 `rgb(143,47,63)` + 字 `rgb(143,47,63)` + 底 `rgba(143,47,63,.10)` |

**E. 聊天页碎片卡宽度**

`width: 50%` → `width: var(--msg-image-max-width)`，实测 375 屏下卡宽 **200px**（stack 355，token 解析同为 200），与提问卡片同一算法（最大气泡宽 × 3/4）。全量重绘 `renderMessages()` 与增量 `appendMessage()` 都走同一个 `buildMsgItem()`（chat-render.js L160 是唯一创建点），故两条路径宽度一致。
聊天卡的颜色（米色底 / 米色描边 / 米色标签）本轮**未改**，因为用户只指定了宽度，留待确认是否同步 A 的卡片配色。

**遗留**：`#fragmentsModal` 内容高 436px，`--app-height:400`（键盘弹起）时上下各溢出约 18px，属改动前就存在的容量问题，本轮未动布局。

## 十一、弹窗白底（2.9 全局）

**结论先说：逐个体检后，27 个浮层里 23 个 `.modalMask` 弹窗的盒子背景本来就已 alpha = 1（纯白 / 灰 / 米色都算不透明），没有一层能透出页面；因此本轮没有新增任何白底层，也没有改动任何 CSS。** 新增一层只会是「看起来加了、实际什么也没变」的机械套用，反而多一层 DOM / 绘制开销。

**规则（今后所有弹窗）**：弹窗盒子（`.modalBox` / `remarkDialog` / `backupReminderDialog` / `.fragmentsDialog` / `.callDialog` / `.letterSheet` …）自身背景必须 **alpha = 1**；半透明只允许出现在盒子内部的小块（标签底、图标底、分隔线）。只要盒子不透明，就不需要额外垫层——几何天然完全一致（同一元素，差 0px），也不会有挡点击、焦点错乱、键盘缩高时露边的问题。别用 `backdrop-filter` + 半透明白去「磨砂」，那正是透出页面的来源。

### 11.1 逐弹窗判定（375×812，盒子背景实测）

| 弹窗 | 盒子 | 背景实测 | 判定 |
|---|---|---|---|
| remarkModal | remarkDialog | rgb(255,255,255) | 已不透明，跳过 |
| backupReminderModal | backupReminderDialog | rgb(255,255,255) | 已不透明，跳过 |
| fragmentsModal | fragmentsDialog | #FFF + `linear-gradient(rgba(0,0,0,.05))` | 合成后 = #F2F2F2 不透明，跳过 |
| fragmentTagModal / cardModal / moveModal / exportModal / importStatModal / importAllStatModal / groupPanelModal / deleteGroupModal / dndModal / letterReminderModal / noteModal / nameModal / backgroundChoiceModal / anniversaryModal / homeWidgetChoiceModal / callStartModal | .modalBox | rgb(255,255,255) | 已不透明，跳过（16 个） |
| questionModal | .modalBox（320 宽特例） | rgb(255,255,255) | 已不透明，跳过 |
| callModal | callDialog | rgb(255,255,255) | 已不透明，跳过 |
| letterWriteModal / letterReadModal | .letterSheet | rgb(255,255,255) | 已有白色承托卡，**不叠第二层** |
| fragmentDetailModal | #fragmentDetailWrap（透明）内 #fragmentDetailCard | 卡 rgb(255,253,245) 不透明 | 卡片本身不透明；外层 wrap 必须保持透明（右上关闭键要浮在卡外），跳过 |
| imageViewer | 全屏黑底 | — | **不加**（全屏黑是设计） |
| callBall | 圆形悬浮球 | — | 不是弹窗，跳过 |
| composerSheet | 上拉面板 | background: #fff | 已不透明，跳过（不是 modalMask 体系） |

### 11.2 键盘上推抽测（--app-height: 400）

| 弹窗 | 盒子 rect（l/t/w/h） | 是否完整在 400 内 |
|---|---|---|
| noteModal | 18.8 / 66.3 / 337.5 / 267.4 | 是 |
| nameModal | 18.8 / 104.8 / 337.5 / 190.4 | 是 |
| cardModal | 18.8 / 44.3 / 337.5 / 311.4 | 是 |
| fragmentsModal | 27.5 / **-18** / 320 / 436 | 否（内容 436 > 400，属既有容量问题，见 10.7 遗留） |

由于没有新增图层，「白底露边」这一类问题在本轮结构上不存在：盒子的背景就是它自己的 rect。

#### 10.7.1 卡片与筛选的三处统一（补充）

| 部位 | 实测计算值 |
|---|---|
| 聊天页缩略卡 `.msgFragmentCard` | 底 `rgb(255,255,255)`、描边 `rgba(0,0,0,.11)`、阴影 `0 2px 6px rgba(0,0,0,.06)`、宽 **200px**（stack 355，token 解析 200 = 最大气泡宽 3/4） |
| ↳ 分割线 `.msgFragmentPeer` | `rgba(143,47,63,.20)` |
| ↳ 标签 `.msgFragmentTag` | 底 `rgba(143,47,63,.10)`、字 `rgb(143,47,63)` |
| 详情卡 `#fragmentDetailCard` | 底 `rgb(255,255,255)`、描边 `rgba(0,0,0,.11)`、阴影 `0 4px 14px rgba(0,0,0,.10)`；位置 / 尺寸 / × 浮层关系 / 编辑栏 / 图片区未动 |
| ↳ 分割线 `#fragmentDetailPeer` | `1px dashed rgba(143,47,63,.20)` |
| ↳ 标签 `#fragmentDetailTag` | 底 `rgba(143,47,63,.10)`、字 `rgb(143,47,63)` |
| 当天页面卡片 | 与瀑布流同一套类（`.fragGrid .fragCard`），上一轮已统一，本轮无需再改 |
| 统计行 `.fragStat` | `rgba(143,47,63,.75)`（75% 玫瑰） |
| 标签筛选图标 | 用 `[aria-label="按标签筛选"]` 精确命中 → `rgb(143,47,63)`；旁边的「管理标签」仍是原色 `rgb(139,126,102)`，未受影响 |
| 筛选按钮开启态 `.fragStatBtn.active` | 底 `rgb(143,47,63)` + 图标 `var(--surface)` |
| 选中 chip `.fragTagChip.active` | 底 `rgba(143,47,63,.10)`、字 `rgb(143,47,63)`、边 `rgba(143,47,63,.30)`；未选中态与「再点一次取消」逻辑未动（未选中仍是原米色，本轮按要求不动） |

验证方式：项目内无种子碎片数据，用临时合成节点（`.fragCard` / `.msgFragmentCard` / `.fragStat` / `.fragTagChip`）读计算样式并截图，截图后节点已全部移除，未写入 IndexedDB。

#### 10.7.2 三处收尾（10.7.1 的遗留全部处理）

| 项 | 改后实测 |
|---|---|
| 未选中 chip `.fragTagChip` | 底 `rgba(0,0,0,.05)`（--fill-subtle）、字 `rgba(0,0,0,.45)`（--text-muted）、边 `rgba(0,0,0,.11)`（--fill） |
| 选中 chip `.fragTagChip.active` | 底 `rgba(143,47,63,.10)`、字 `rgb(143,47,63)`、边 `rgba(143,47,63,.30)`（与未选中一眼可分） |
| 「按标签筛选」图标 | `rgb(143,47,63)` |
| 「管理标签」图标 | `rgb(143,47,63)`（原米棕，已统一） |
| 空图占位底（瀑布流 / 当天 `.fragCardImage.empty`、聊天 `.msgFragmentImage`、详情 `#fragmentDetailImage`） | `rgba(0,0,0,.05)`（--fill-subtle）；占位本身无文字/图标，故无 `--text-faint` 可改 |
| 详情卡 peer 回复行文字 `#fragmentDetailPeer` | **按用户决定保持中性** `rgb(139,126,102)`，未转玫瑰 |

验证：合成节点读计算样式 + 标签筛选面板截图（灰 chip 与浅玫瑰 chip 层级清晰、两个图标同色、占位为中性灰）；节点截图后即移除，未入库。控制台 0 error，`!important` 全项目 0。

### 10.8 提问（baby blue #89CFF0）

**token**：`--feature-question`（100%）、`-wash`（10%）、`-tint`（20%）、`-line`（30%）、`-ink-75`（75%）、`-on-accent` = `rgb(219,241,250)`（**算法：白 + 30% 主题色**，255×0.7+137×0.3=219，G 241，B 250）。

**A. 提问弹窗 #questionDialog**

| 部位 | 实测 |
|---|---|
| 弹窗底 | `#FFF` + `linear-gradient(rgba(0,0,0,.05))` → 等效 **#F2F2F2**（与碎片弹窗同档） |
| 问题输入框 / 选项输入框 | 描边 `rgb(137,207,240)`，框内 `rgb(255,255,255)` |
| 题型键（选中 / 未选中） | 底 `rgba(137,207,240,.30)`、字 `rgb(137,207,240)`；仅边框区分（未选中 30% / 选中 100%） |
| 「最多选择 … 条选项」 | `rgb(137,207,240)` |
| 加减小圆键 | 底 `rgba(137,207,240,.30)`、符号 `rgb(137,207,240)` |
| 打分装饰数字 | 圆角正方形 **25.2×25.2**、圆角 `var(--radius-sm)` 8px；未选中底 30% 主题 + 深蓝 60% 字，选中底 `rgb(137,207,240)` + 深蓝字（选中字色见 10.8.1） |
| 高度 | 选择题 **356**、打分题 **356**（两面板等高 128，切题型不变高） |
| 打分行居中 | 网格左/右留白各 **16px**，水平 + 垂直居中 |

**B. 提问卡片（聊天区）**

| 部位 | 实测 |
|---|---|
| 卡片底 / 描边 | `rgba(137,207,240,.10)` / `rgb(137,207,240)` |
| 题目字号 | 13 → **14px** |
| 题目与正文间距 | 4 → **8px**（`var(--space-2)`） |

**C. 查找问题卡片页**

| 部位 | 实测 |
|---|---|
| 页面底 | `#FFF` + 5% 黑渐变 → 等效 #F2F2F2 |
| 顶栏两个图标键 | 描边 `none`、底色 `transparent` |
| 搜索键 | `rgb(137,207,240)`（搜索态 search-x 仍是 danger 红） |
| 搜索框 | 描边 `rgb(137,207,240)` |

**对比度（实测计算值，全部低于 3:1，按用户指定保留）**：主题字 / 白底 **1.71:1**；主题字 / 中性灰底 **1.53:1**；主题字 / 30% 主题底 **1.46:1**；浅蓝白字 / 主题底 **1.47:1**；浅蓝白字 / 白底 1.17:1。低于 3:1 的位置：题型键文字、加减符号、「最多选择」、卡片题目、查找页图标与搜索框描边、打分数字（含选中态）。

**暂缓**：卡片上的「选项带 badge 圆圈的选项卡」+ A/B/C 字母前缀，等用户讨论。弹窗里选项输入行的主题色边框与 surface 底**已照做**。（第二轮已实现，见 10.8.1 C）

**A（碎片弹窗溢出）**：`#fragmentsModal` 改为 `max-height: calc(var(--app-height,100dvh) - 48px)` + 新增 `.fragmentsDialogBody` 承担滚动（标题与底部按钮常驻）。`--app-height:400` 实测：盒子 320×352、完整在屏内，内容区 327 > 233 可滚，按钮区底边 359 未遮挡；常态（812）盒子高度不变。

### 10.8.1 提问第二轮（2026-12-20）

> 本节覆盖 10.8 里「主题色当文字 / 图标」的所有落点：那批位置全部换成深蓝 spe `#2A3E8C`，填充、描边、装饰底仍用 `#89CFF0`。

**新增 token（`tokens.css` 2.9 区）**

| token | 值 | 用途 |
|---|---|---|
| `--feature-question-ink` | `#2A3E8C` | 深浅文字色（spe，**不计入「1 主题色 + 中性灰」预算**，与爱心三色同性质） |
| `--feature-question-ink-80` | `rgba(42,62,140,.80)` | 卡片内 peer 回复文本 |
| `--feature-question-ink-60` | `rgba(42,62,140,.60)` | 打分数字 |

**A. 文字 / 图标换深蓝（实测计算值）**

| 位置 | 改前 | 改后 |
|---|---|---|
| 卡片题目 `.msgQuestionText` | `rgb(51,51,51)` | **`rgb(42,62,140)`**（原名还有一条残留 `color:#333` 压在上面，已删） |
| 卡片 peer 回复 `.msgQuestionAnswer` | 主题色 | **`rgba(42,62,140,.8)`** |
| 打分数字（卡片 10 格 / 弹窗 10 格） | 主题色 | **`rgba(42,62,140,.6)`** |
| 题型键文字 | `rgb(137,207,240)` | **`rgb(42,62,140)`** |
| 「最多选择 … 条选项」 | 主题色 | **`rgb(42,62,140)`** |
| 加减小圆键符号 | 主题色 | **`rgb(42,62,140)`** |
| 查找页返回键 / 搜索键 | 主题色 | **`rgb(42,62,140)`**（搜索态 search-x 仍 `--icon-red`） |
| 选项卡字母 badge | 无 | **`rgb(42,62,140)`** |

仍用主题色、**未**改深蓝的：卡片描边、选项卡 20% 底 / 主题色描边、badge 30% 底、题型键 30% 底、加减键 30% 底、打分格 30% 底、输入框与搜索框描边。

**B. 卡片改中性表面（实测）**

| 部位 | 值 |
|---|---|
| 底 | `rgb(255,255,255)`（原 10% 主题底） |
| 描边 | `1px solid rgb(137,207,240)` |
| 阴影 | `rgba(0,0,0,.06) 0px 2px 6px 0px`（沿用现有 shadow 档，与碎片卡同档） |
| 宽 | `var(--msg-image-max-width)` = **215px**（375 视口；沿用上一版算法，本轮未动宽度） |
| 内边距 / 最大高 | `10px` / `300px` |

打分卡同一套底 / 描边 / 阴影；打分格 `15.7×15.7`（卡宽 215 时）。

**C. 选择题选项卡（实测）**

| 部位 | 值 |
|---|---|
| 列排布 | `flex column`、`gap: 8px` |
| 选项卡底 / 边 | `rgba(137,207,240,.20)` / `1px solid rgb(137,207,240)` |
| 圆角 | `var(--radius-sm)` = **8px** |
| 内边距 | `4px 6px` |
| 距卡片外缘 | **11px**（= 1px 边框 + 10px 内边距；按内缘算是 10px，若需外缘严格 10px 把卡片 padding 改 9px 即可） |
| badge | **18×18** 正圆，底 `rgba(137,207,240,.30)`、字 `rgb(42,62,140)`、字号 10px，垂直居中（中心偏差 **0**） |
| badge → 文本 | **10px** |
| 选项文本 | 12px、`text-align:left`、`word-break:break-word`；实测 3 行仍左对齐、`overflow-x` = 0 |
| 字母 | `A→Z` 顺延（`String.fromCharCode(65 + index % 26)`），只在卡片渲染，输入框不写前缀 |
| 选中 | 底 `rgb(137,207,240)` 实底 + 字 **`rgb(42,62,140)`**（深蓝，5.65:1；原 `rgb(219,241,250)` 1.47:1 已退役），三处一致：选项卡 badge、卡片打分选中格、弹窗打分选中格；多个可同时反色（实测 2 个同时反色） |
| 滚动 | 卡片 `max-height:300px`，`body` `scrollbar-width:none` + `::-webkit-scrollbar{display:none}`；8 选项实测卡高 **300**、`scrollHeight 297 > clientHeight 250` 可滚，`offsetWidth-clientWidth = 2` 即两侧边框（滚动条宽 0） |

**D. 多选随机（`buildQuestionResult`）**

```js
const pool = Array.isArray(msg.questionOptions) ? msg.questionOptions.slice() : [];
const cap = Math.max(1, msg.questionMaxPick || 1);
const take = pool.length <= cap ? pool.length : 1 + Math.floor(Math.random() * cap);
```

- 取 1~`cap` 的整数，`Math.random()` 均匀 → 每条概率相同；`cap` 超出选项数时取全部；`cap=1` 与原逻辑等价。
- 抽样不重复（洗牌后 `slice(0, take)`）。
- 200 次实测（5 选项 / X=3）：**1 条 77 次、2 条 54 次、3 条 69 次**；选项 2 个 / X=5 → 2 条；X=1 → 恒 1 条；50 次无重复。
- 单选 / 打分分支未动；回复条数设置已在 2.9 移除，与本分支无关。

**E. 碎片卡片标签（聊天页）**

`.msgFragmentTag` 加 `align-self:flex-start; width:fit-content;`。实测：`#夏天` **47px**、`#一个很长很长的标签名字` **155px**，都小于卡片 215px，高度恒 24px（不换行、不裁切）。

**对比度（WCAG 计算值）**

| 组合 | 比值 |
|---|---|
| 深蓝 100% / 白底 | **9.69:1** |
| 深蓝 80% / 白底 | **5.56:1** |
| 深蓝 60% / 白底 | **3.33:1** |
| 深蓝 100 / 80 / 60% / 5% 灰底（#F2F2F2） | **8.66 / 4.97 / 2.98** |
| 深蓝 100 / 80 / 60% / 30% 主题底（≈#C2F1FA） | **8.26 / 4.74 / 2.84** |
| **深蓝字压 `#89CFF0` 实底** | **5.65:1** |
| 浅蓝白 `rgb(219,241,250)` 压 `#89CFF0` 实底（当前选中态） | **1.47:1** |

> 已定（2026-12-20）：选中态字色按用户决定换成深蓝 `#2A3E8C`，对比度 1.47:1 → **5.65:1**；`--feature-question-on-accent` 保留但不再用于选中态。实测三处选中态均为底 `rgb(137,207,240)` + 字 `rgb(42,62,140)`，控制台 0 error。

**验证**：headless Edge + CDP（375×812）读计算样式与截图（`q2b-card-choice` 等）；控制台 **0 error**，全项目 `!important` 仍为 **0**。

## 十二、拍一拍（2.9）

> 覆盖数据层、编辑入口、新增/编辑弹窗、peer 3%、通知、聊天渲染，以及双击 peer 头像拉出的发送面板。

### 12.1 新增样式

| 位置 | 文件 | 规则 |
|---|---|---|
| 聊天区拍一拍系统字 | `css/components.css` | `#messages .msgPat`：`align-self:center`、`max-width:80%`、`margin:4px 0`、`text-align:center`、字号 `var(--quote-font-size)`（11.25px）、行高 `var(--quote-line-height)`、色 `var(--text-muted)`、`overflow-wrap:anywhere`；不带头像、不套气泡、无时间戳 |
| 拍一拍弹窗底 | `css/pages.css` | `#patDialog`：`background: linear-gradient(var(--fill-subtle), var(--fill-subtle)) var(--surface)`，与碎片 / 提问弹窗同一档中性灰 |
| 输入框 | `css/pages.css` | `#patTextInput`：宽 100%、内边距 `6px 8px`、`1px solid var(--ui-border)`、圆角 6px、框内 `var(--surface)`、13px / 1.4、`resize:none`、可纵向滚动 |
| 选组 + 插入键一行 | `css/pages.css` | `.patFormRow`：`flex`、`align-items:center`、`gap:8px`、`margin:10px 0 0`；`label` 占满剩余宽度 |
| 插入 A / B 胶囊键 | `css/pages.css` | `.patTokenBtn`：`padding:4px 12px`、`1px solid var(--ui-border)`、`border-radius:999px`、框内 `var(--surface)`、12px、`cursor:pointer` |
| 面板阴影 token | `css/tokens.css` | `--shadow-panel: 0 6px 24px rgba(0,0,0,.22), 0 1px 4px rgba(0,0,0,.14)`，比 `--shadow-raised`（`0 4px 16px rgba(0,0,0,.10)`）重一档 |
| 发送面板 | `css/pages.css` | `.patPanel`：`position:fixed`、水平居中、宽 338、`max-width:calc(100% - 32px)`、圆角 16、`background:var(--surface-raised)`、`box-shadow:var(--shadow-panel)`、`z-index:25`、无遮罩；底边由 JS 按输入栏顶边 +20 设置 |
| 标题与 × | `css/pages.css` | `.patPanelHead`：`padding:16px 20px 0`；`.patPanelTitle`：17px / 400；× 复用 `.iconOnlyBtn.dlg-close` |
| 分组行 | `css/pages.css` | `.patPanelGroups`：横向 `overflow-x:auto`、`gap:8px`、`padding:10px 20px 4px`；分组键复用 `.groupBtn`（13px）；常驻不滚 |
| 卡片区 | `css/pages.css` | `.patPanelList`：`flex column`、`gap:8px`、`padding:8px 20px 16px`、`overflow-y:auto`、`overscroll-behavior:contain`；高度由 JS 设为 `3×43 + 2×8 + 24 = 169px` |
| 面板卡片 | `css/pages.css` | `.patPanelCard`：复用 `.cardBtn` 的 10px 内边距 / 8px 圆角 / 1px 边框，只加 `width:100%`、左对齐、`cursor:pointer` |
| 空态 | `css/pages.css` | `.patPanelEmpty`：14px、`var(--text-muted)`、居中；`.patPanelList.is-empty` 垂直居中 |
| 发送抖动 | `css/pages.css` | `#chatArea.patShake`：`patChatShake 200ms ease-in-out`，位移仅 0 → -2 → +1 → -1 → 0，只动消息区 |

未新增任何 `!important`（全项目仍为 0）。

### 12.2 实测（375×812，headless Edge 计算样式）

| 项 | 实测 |
|---|---|
| 弹窗底 background-image | `linear-gradient(rgba(0,0,0,0.05), rgba(0,0,0,0.05))`，与 `#questionDialog` **完全一致** |
| 输入框底 | `rgb(255,255,255)`（surface） |
| 弹窗结构 | `.dlg.dlg--b`（宽 338）→ head / body / foot；标题 17px / 400；底部两个 `.btn-text` |
| 拍一拍消息 | `text-align:center`、色 `rgba(0,0,0,0.45)`、父节点 `msgItem msgItemPeer`，无 `.msgAvatar` / `.msgRow` / `.msgTime` |
| 管理页卡片 | 复用 `.cardBtn`：卡片文字 `A 拍了拍 B`（库内 `{a} 拍了拍 {b}`），右侧铅笔 / 分组 / 删除三键 |
| 类型条 | 「拍一拍」`disabled:false`，点击后 `.active`，分组条默认「未分类」 |

### 12.3 发送面板实测（375×812）

| 项 | 实测 |
|---|---|
| 面板宽 / 两侧留边 | **338** / 左右各 **18.5** |
| 底边距输入栏 | **20px**（`inputArea` 顶边 − 面板底边） |
| 遮罩 | `.modalMask.show` 数量 **0**，面板单独悬浮 |
| 阴影 / 圆角 | `rgba(0,0,0,.22) 0 6px 24px, rgba(0,0,0,.14) 0 1px 4px` / **16px** |
| 分组行顺序 | **全部 / 未分类 / 工作 / 空组**，默认选中「全部」 |
| 卡片 | 高 **43**、圆角 **8**、内边距 **10**（与字卡卡片同值） |
| 卡片区可视高 | **169**（`3×43 + 2×8 + 24`），完整可见 **3 张** |
| 8 张时可滚 | `scrollHeight 432 > clientHeight 169`；滚到底后标题 top **469→469**、分组行 top **523→523**，位移 **0** |
| 空态 | 灰字「还没有拍一拍，去添加一些吧」，卡片数 0 |
| 打开 / 关闭 | 双击开；单击、拖动、长按都不开；× 关、点外部关、点内部不关 |
| 发送后 | `messages +1`，`{who:"user",type:"pat",text:"user 拍了拍 peer 的第1下"}`；灰字居中对齐、无头像 / 时间戳；`patShake` 命中；刷新后仍在 |

### 12.4 截图

- 新增弹窗（插入 A / B 后、保存前）：`tap-modal.png`
- 拍一拍管理页：`tap-page.png`
- 聊天区拍一拍系统字：`tap-chat.png`
- 发送面板（全部 / 工作 / 空态）：`tap-panel-all.png` / `tap-panel-group.png` / `tap-panel-empty.png`
- 发送后的聊天区：`tap-send-chat.png`

（截图与实测脚本在 `%TEMP%\ryaoe-29\`；`tap-*` 成品已复制到 `.screenshots/拍一拍/`。）

## 十三、表情包（2.9，user 端）

> user 端完整链路：smile 入口、上拉栏（仅发送）、字卡页管理（导入 / 删除）、缺图占位；peer 附带表情为每条普通消息独立 20%，见第十四节。

### 13.1 新增 / 改动样式

| 位置 | 文件 | 规则 |
|---|---|---|
| 上拉栏外壳 | `css/pages.css` | `#stickerSheet`：`position:fixed` 贴底、`height:calc(var(--app-height,100dvh) * 0.5)`、白底、上方圆角 `var(--ui-radius)`、`box-shadow:0 -2px 10px rgba(0,0,0,.15)`、`transform:translateY(100%)` 收起、`z-index:21`；与 `#composerSheet` 共用 `#composerMask` |
| 标题行 | `css/pages.css` | `.stickerSheetHead`：`flex`、`gap:8px`；`.stickerSheetTitle`：15px、`var(--text-strong)`；上拉栏只留标题，导入键已移到字卡页管理面板 |
| 网格 | `css/pages.css` | `#stickerGrid`：`grid`、`repeat(4,1fr)`、`gap:8px`、`overflow-y:auto`、`overflow-x:hidden`、`overscroll-behavior:contain`；空态切 `flex` 居中 |
| 缩略图 | `css/pages.css` | `.stickerTile`：`aspect-ratio:1/1`；`.stickerTileBtn`：铺满、1px `var(--ui-border)`、圆角 `var(--radius-sm)`、框内 `var(--surface)`、图片 `object-fit:contain` |
| 删除键 | `css/pages.css` | `.stickerDelete`：缩略图右上角内嵌 3px、20×20 圆钮、半透明白底；只出现在字卡页管理面板，不溢出网格 |
| 空态 | `css/pages.css` | `.stickerEmpty`：14px、`var(--text-muted)`、居中 |
| 消息尺寸 | `css/tokens.css` | `--sticker-size`：**96px → 120px**，全项目表情消息统一 120 |
| 缺图占位 | `css/pages.css` | `#messages .msgStickerMissing`：**48×48** 小灰块、`var(--fill-subtle)` 底、1px `var(--fill-strong)` 边、圆角 `var(--msg-radius)`、灰「?」；不铺 120 大图、不套气泡 |

未新增任何 `!important`（全项目仍为 0）。

### 13.2 实测（375×812）

| 项 | 实测 |
|---|---|
| 面板高度 | **406px / 812px = 0.5**，比现有功能面板高 |
| 开 / 收 | smile 键开（遮罩 + 面板）；点上方遮罩收起；点标题 / 网格内部不收起 |
| 空态 | 上拉栏「还没有表情包，去字卡页导入一些吧」；管理面板「还没有表情包，点右上角导入一些吧」，缩略图 0 |
| 网格 | `gridTemplateColumns` = `78px 78px 78px 78px`，一行 **4 个**；24 张时 `scrollHeight 508 > clientHeight 334`，可纵向滚；`scrollWidth = clientWidth = 336`，无横向滚动 |
| 导入去重 | 导入 24 张 → `media` 24 条；再导入同一张 → 仍 24 条 |
| 发送 | 3 次同一张：`messages` 3 条 `type:"sticker"`、`mediaId` 相同；`media` 前后都是 **24 条 / 4872 字节**，未复制图片 |
| 渲染 | 消息图 **120×120**，无 `.msgBubble`；全量与增量显示一致 |
| 删除被引用 | `media` 条目保留并 `frozen:true`；管理面板 24 → **23** 张；聊天里 3 张仍正常显示 |
| 删除未引用 | `media` 24 → **23**，对应 id 真正消失；管理面板 23 → **22** |
| 缺图占位 | 伪造 `mediaId:"m_missing_2_9"` → `.msgStickerMissing` 显示「?」，尺寸 **48×48**，其它 3 张不受影响 |
| 刷新 | 3 张表情图 + 1 个占位都在；`media` 23 条 |
| 导出再导入 | 清空 `media` / `messages` 后导入备份：`media` 恢复 **23** 条、表情图 **3** 张、占位 **1** 个 |

### 13.3 截图

- 空态面板：`sticker-empty.png`
- 有内容面板（一行 4 个、可滚）：`sticker-panel.png`
- 聊天区 120px 表情包：`sticker-chat.png`
- 缺图占位（48×48 灰块）：`sticker-missing.png`

（截图与实测脚本在 `%TEMP%\ryaoe-29\`；`sticker-*` 成品已复制到 `.screenshots/表情包/`。）

## 十四、2.9 手感参数与「回复条数」设置移除

> 只调常数与接线，不改结构；`!important` 仍为 0。

### 14.1 参数

| 项 | 旧 | 新 | 位置 |
|---|---|---|---|
| 拍一拍 | 5% | **3%** | `chat-reply.js` `PEER_PAT_RATE` |
| 回复条数 | `minCount`–`maxCount` 区间随机 | **1 条 75% / 2 条 20% / 3 条 5%** | `chat-reply.js` `REPLY_COUNT_BANDS` / `pickReplyCount()` |
| peer 附带表情 | 无 | 每条普通 peer 消息独立 **20%**，后接一条 `type:"sticker"` | `chat-reply.js` `PEER_STICKER_RATE` / `maybeAppendSticker()` |
| 来电 | 30–90 分钟直接拨 | 每 **15–60 分钟检查**，命中后 **25%** 真拨（等效 1–4 小时） | `peer-proactive.js` `incomingCall.minMs/maxMs/runRate` |

- `runRate` 判定放在忙线、免打扰之后：待机检查不拨、不弹任何东西；忙线仍 `+15 分钟` 再叠加随机间隔；免打扰仍顺延到窗口结束 + 1–10 分钟；仍只有一个 timer。
- 表情追加顺序固定为「原消息 → 表情」，全量 `renderMessages()` 与增量 `appendMessage()` 都按 `messagesData` 顺序；拍一拍是系统事件，不附带表情。

### 14.2 「回复条数」设置移除

| 位置 | 处理 |
|---|---|
| `index.html` `#settingChat` | 删除「回复条数」标题 + 最少 / 最多两行（连同 `stepBtn` / `stepValue`） |
| `settings-page.js` | 删除 `settingSteps.minCount/maxCount` 与两行回填 |
| `state.js` `defaultSettings` | 删除 `minCount` / `maxCount` |
| `core/settings.js` | 删除 `maxCount ≥ minCount` 的归一化 |
| `chat-reply.js` | `pickReplyCount()` 不再读设置，直接按 75/20/5 返回 |
| 旧数据 | `normalizeSettings` 只遍历 `defaultSettings` 的键，旧 `minCount/maxCount` 自动忽略，不需要迁移，也不影响分布 |

### 14.3 实测

| 项 | 实测 |
|---|---|
| 300 次条数 | **229 / 54 / 17** = 76.3% / 18.0% / 5.7%（另一次 220 / 65 / 15、225 / 56 / 19） |
| 拍一拍 | 300 次 **6** 次（2%，波动内）；900 次复核 **27** 次（**3.0%**），三段 10 / 8 / 9，全部批尾 |
| 表情附带 | 300 条命中 **62**（**20.7%**），消息在前 / 表情在后 **0 错位**；空库 300 次 **0**；同图连发 3 次 `media` 仍 1 条 |
| 全量 vs 增量 | 362 条统计序列 `data === dom`；真实批次 `TS`，刷新后 `TS` |
| 来电间隔 | 60 次抽样 **16.1–59.9 分钟**，均值 **35.7** |
| 真拨比例 | 60 次到点检查，真拨 **15** 次 = **25%** |
| 免打扰 / 忙线 | 半夜到点 0 拨、due 顺延；忙线 0 拨、due 后移 **42 分钟**（15 + 随机 27） |
| 设置页 | 「回复条数」标题与两行消失；速度行到下一个标题间距 **12px**，与「信箱」段同值，无塌陷 |
| 旧 settings | 写入 `minCount:7/maxCount:9` 后刷新：`appSettings` 无这两个键、启动 **0 error**、分布仍 75/20/5 |
| 控制台 / `!important` | **0 error** / **0** |

### 14.4 截图

- 带表情的 peer 回复：`tune-reply-sticker.png`
- 来电弹窗：`tune-incoming-call.png`
- 设置页聊天区（条数设置已移除）：`settings-chat.png`

（`tune-*` 与 `settings-chat.png` 已复制到 `.screenshots/手感参数/` 与 `.screenshots/表情包/`。）

## 十五、2.9.1 拍一拍持久化修复、管理入口与 emoji 库

### 15.1 拍一拍刷新丢失（根因与修复）

| 项 | 内容 |
|---|---|
| 根因 | 设备上的库版本号已经是 9、但没有 `pats` 仓库。`indexedDB.open(...,9)` 版本号没变，不触发 `onupgradeneeded`；`saveData` 对缺失仓库只 `console.warn` 后静默返回，卡片只存在内存里 |
| 证据 | 启动 `hasPats:false`；新增后界面有卡片，`loadData("pats","all")` 为 **null**，控制台「仓库不存在，写入已跳过：pats」；刷新后 `patRecords: []` |
| 修复 | `DB_VERSION` 升到 **10**（本轮加 emoji 后 **11**）；`DB_STORES` 统一列出必需仓库；`openDB` 打开后自检，缺仓库就关连接并按 `db.version + 1` 再开一次，强制升级补建 |
| 复测 | 同一个 v9 缺 `pats` 的库启动 → **v11**，`pats` / `emojis` 都有；新增 / 编辑 / 删除后刷新：库内容依次为 1 条 / 改名后 1 条 / `[]`，界面同步 |

### 15.2 表情包 / emoji 管理入口

| 位置 | 文件 | 规则 |
|---|---|---|
| 类型条 | `collections.js` | 「表情包」「emoji」`ready:true`，与字卡 / 拍一拍并列；`isMediaManageType()` 分流 |
| 管理面板 | `css/pages.css` | `.mediaManage` 默认 `display:none`，选中时 `.is-active` 且 `flex:1`；`#collectionsPage.mediaManageMode` 隐藏 `#topBar`、分组条、搜索、多选、`#cardList`、`#wordTools` |
| 面板标题 | `css/pages.css` | `.mediaManageHead`：`flex`、`gap:8px`、`padding:10px 16px 6px`；`.mediaManageTitle`：15px、`var(--text-strong)` |
| 管理网格 | `css/pages.css` | `.manageGrid`：`repeat(4,1fr)`、`gap:8px`、`overflow-y:auto`、`overflow-x:hidden`、`padding:4px 16px 20px`；空态 `flex` 居中 |
| emoji 卡片 | `css/pages.css` | `.emojiTile`：`aspect-ratio:1/1`、1px `var(--ui-border)`、圆角 `var(--radius-sm)`、`var(--surface)` 底、28px 字符、删除键复用 `.stickerDelete` |
| 上拉栏 | `index.html` / `chat-stickers.js` | 只保留标题与网格；导入键、删除键全部移除，点图只发送 |
| 管理入口 | `chat-stickers.js` | 上拉栏与字卡页共用 `renderStickerGrid()`：`canSend` 决定点击发送，`withDelete` 决定是否出删除键 |
| emoji 入口 | `emoji.js` | `+` 添加 1–2 个字符、`×` 删除；空态「还没有 emoji，点右上角添加」 |

### 15.3 实测（375×812）

| 项 | 实测 |
|---|---|
| 管理页 | 选「表情包」：`mediaManageMode:true`、`#cardList` 与分组条 `display:none`、管理面板 2 张缩略图；导入 2 张 → `media` 2 条 |
| 上拉栏 | `importBtn:false`、`.stickerDelete:0`、缩略图 2；点图发送后收起，`messages` 多 1 条贴纸 |
| 删除保护 | 删被引用 → `frozen:1`、面板剩 1、聊天仍显示；再删未引用 → 面板 0、空态出现，`media` 只剩冻结的 1 条 |
| emoji 管理 | 添加 `🌙` / `✨` → 库 `["🌙","✨"]`、2 张卡片；空态与删除均正常 |
| emoji 20% | 300 次命中 **60**（20.0%）；前缀 **29** / 后缀 **31**；库空 300 次 **0** |
| 真实文本 | `"🌙怎么啦"`（peer，前缀）；刷新后仍是这句 |
| emoji 双重入库 | ① `emojis` 库 2 条，样例 `🌙` / `✨`；② 聊天文本 `"🌙怎么啦"`；刷新后两者都在 |
| 旧 `settings.js` | 全仓只有 `index.html` 引用 `js/core/settings.js`；删除根目录副本后加载 **0 error**，设置页可改值（`minDelay 1 → 1.25` 并落库） |
| 控制台 / `!important` | **0 error** / **0** |

### 15.4 截图

- 表情包管理页：`manage-sticker.png`
- emoji 管理页：`manage-emoji.png`
- 上拉栏（只有发送）：`sheet-send-only.png`
- peer 带 emoji 的真实消息：`chat-emoji.png`

（`manage-*` / `sheet-send-only.png` / `chat-emoji.png` 已复制到 `.screenshots/管理入口/`。）

## 十六、peer 主动发消息（3.0）

> 只加一颗红心与一条通知类型；消息本体、气泡、时间戳、头像全部沿用现有结构，`!important` 仍为 0。

### 16.1 新增样式

| 位置 | 文件 | 规则 |
|---|---|---|
| 主动消息容器 | `css/pages.css` | `#messages .msgProactive .msgStack`：`position: relative`，只给带红心的消息开定位，普通消息不受影响 |
| 红心 | `css/pages.css` | `#messages .msgProactiveHeart`：`position:absolute`、`top:-7px`、`right:-7px`、`width:12px`、`height:12px`、`color:#e5484d`、`font-size:12px`、`line-height:1`、`pointer-events:none`、`z-index:1` |
| 红心图标 | `css/pages.css` | `#messages .msgProactiveHeart svg`：`display:block`、`width:100%`、`height:100%`，撑满 12×12 |
| 图标来源 | `js/data/icons.js` | 复用既有 `heart`（实心、`fill:currentColor`），不新增图标、不改图标库 |

- 红心由 `chat-render.js` 写成 `<span class="msgProactiveHeart" data-icon="heart">`，再由 `hydrateIcons()` 填充 SVG；全量 `renderMessages()` 与增量 `appendMessage()` 命中同一条路径。
- 显示条件 `msg.proactive && msg.who === "peer" && !msg.type`：普通回复、塔罗卡、表情包、拍一拍都不带。
- 位置在 `.msgStack` 内绝对定位，向右上溢出气泡边缘 7px，不改变气泡宽高、不压文字、不可点击。

### 16.2 实测（375×812，headless Edge 计算样式）

| 项 | 实测 |
|---|---|
| 红心尺寸 / 颜色 | 宽 **12px**、高 **12px**、`rgb(229, 72, 77)` |
| SVG 填充 | `heart.querySelector('svg')` 为 **true**，`!important` 计数 **0** |
| 主动文字消息 | 每条 1 颗红心，位于气泡右上（`top:-7 / right:-7`） |
| 普通回复 | 红心 **0**，消息无 `proactive` 字段 |
| 主动塔罗 | `proactive:true` 但红心 **0**（`msg.type` 命中排除条件） |
| 表情包 / 拍一拍 | 红心 **0** |
| 全量 vs 增量 | 红心数 `full:2` / `incremental:3`，与 `messagesData` 一致 |
| 刷新后 | 红心 **2** 个仍在（来自 `messages` 仓库，不依赖内存） |
| 导出再导入 | 备份含 `proactive` 3 条；清空后红心 0；导入后红心恢复 **2** 个 |
| 控制台 | **0 error** |

### 16.3 截图

- 红心有无对比（主动文字 2 条带红心 / 普通回复与塔罗卡不带）：`proactive-chat.png`

（脚本在 `%TEMP%\ryaoe-29\`；成品已复制到 `.screenshots/3.0/`。）

## 十七、交流占位入口（3.0）

> 只加一个桌面图标与一条轻提示，不动现有图标顺序、不新建页面。

### 17.1 新增样式

| 位置 | 文件 | 规则 |
|---|---|---|
| 轻提示胶囊 | `css/pages.css` | `.homeHint`：`position:absolute`、水平垂直居中（`left/top:50%` + `translate(-50%,-50%)`）、`max-width:80%`、`padding:8px 14px`、`border-radius:var(--radius-pill)`、`background:linear-gradient(var(--fill-subtle),var(--fill-subtle)) var(--surface)`、`1px solid var(--fill-strong)`、`color:var(--text-muted)`、13px / 1.4、`overflow-wrap:anywhere`、`opacity:0`、`pointer-events:none`、`transition:opacity/transform 160ms`、`z-index:3` |
| 显示态 | `css/pages.css` | `.homeHint.show`：`opacity:1`、`scale(1)`；隐藏态 `scale(.98)` |
| 图标 | `js/data/icons.js` | 复用既有 `user-round-star`（人像 + 星星），不新增图标 |

- 与聊天区提示胶囊（`#messages .msgCallToast`）同一套视觉变量：同底色、同描边、同灰字、同全圆角，只是位置改到主页面正中。
- 图标沿用 `.homeAppIcon`：65×65、圆角 16、1px 描边、SVG 28×28，与聊天 / 信箱 / 时光碎片完全一致；名称沿用 `.homeAppName` 11px。
- 入口排在 `HOME_APPS` 末位（第 4 格，第一行），现有三个图标顺序不变。

### 17.2 实测（375×812，headless Edge 计算样式）

| 项 | 实测 |
|---|---|
| 图标数量 / 顺序 | **4** 个：聊天 / 信箱 / 时光碎片 / **交流** |
| 交流图标尺寸 | **65×65**、圆角 **16px**、描边 **1px**，与其它三个同值；内含 `svg` |
| 位置 | 第一行第 4 格（`left 281 / top 529`），未挤动前三个 |
| 图标自检 | `checkIcons()` 返回 **true**，无未知键、无缺占位 |
| 点击提示 | 文案「交流功能即将上线」，`.show` 命中、`opacity:1`、**134×36**、圆角 **999px**、字色 `rgba(0,0,0,0.45)`、描边 `rgba(0,0,0,0.2)`、`pointer-events:none` |
| 不跳页 | 点击后 `.page.active` 仍是 **homePage**，没有空页面 |
| 自动消失 | 1.8 秒后 `show:false`、`opacity:0` |
| 控制台 / `!important` | **0 error** / **0** |

### 17.3 截图

- 首页四个图标（含「交流」）：`home-talk.png`
- 点击后的轻提示胶囊：`home-talk-hint.png`

（脚本在 `%TEMP%\ryaoe-29\talk_verify.py`；成品已复制到 `.screenshots/3.0/`。）
