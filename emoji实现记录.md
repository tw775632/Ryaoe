# emoji 库实现记录（2.9）

## 1. 范围

- 新建 `emojis` 仓库（DB **v11**，只补建仓库，不动既有数据）。
- 管理入口在字卡编辑页，与「拍一拍」「表情包」并列。
- 用户可添加 / 删除 1–2 个字符的 emoji；user 端**不提供发送入口**。
- peer 每条文字消息独立 **20%**，命中就把随机 emoji 拼到文字前或后（各 50%），只改文本本身。

## 2. 存储

| 位置 | 结构 | 说明 |
|---|---|---|
| `emojis` 仓库 | `["🌙","✨"]`，键 `"all"` | 只存字符串数组，按值去重 |
| 内存 | `emojiList` | boot 读出并过滤空串；添加/删除后 `saveEmojiList()` 落库 |
| 备份 | `emojis` 字段 + `BACKUP_STORES` 白名单 | 导入按值合并，只加不覆盖本地 |

旧库没有 `emojis` 时读到 `null` → 空数组；版本 11 升级会补建仓库。

## 3. 管理面板

- 类型条：字卡 / 词典拼句 / 拍一拍 / 表情包 / **emoji**。
- 选中 emoji 后 `#collectionsPage.mediaManageMode`：隐藏分组条、搜索、多选、字卡区与字卡工具，显示 `#emojiManage`。
- 添加：右上角 `+` → `prompt` 输入；trim 后为空或超过 2 个码点 → 提示；重复 → 提示「已经有了」。
- 删除：卡片右上角 × → `confirm`；删除后立即重绘并落库。
- 空态：「还没有 emoji，点右上角添加」。
- 样式复用管理网格：一行 4 个、`aspect-ratio:1/1`、28px 字符、右上角 20×20 删除键。

## 4. peer 拼接

```js
const PEER_EMOJI_RATE = 0.20;
function maybeDecorateEmoji(text){
    if(!emojiList.length) return text;
    if(Math.random() >= PEER_EMOJI_RATE) return text;
    const value = emojiList[Math.floor(Math.random() * emojiList.length)];
    return Math.random() < 0.5 ? value + text : text + value;
}
```

- 只作用于 peer 的文字消息（含碎片回复）；塔罗、表情包、拍一拍不改。
- 不新增消息、不新增消息类型，存进 `messages` 的就是拼好的字符串。
- 引用快照、全量重绘、增量追加都按同一条文本走。

## 5. 双重入库验证

| 项 | 实测 |
|---|---|
| ① emoji 库内容 | `["🌙","✨"]`，**2 条**；管理面板 2 张卡片，样例 `🌙` / `✨` |
| ② 聊天消息文本 | `"🌙怎么啦"`（peer，文本前拼接） |
| 刷新后 | `emojiList:["🌙","✨"]`、`loadData("emojis")` 同样 2 条；消息文本仍是 `"🌙怎么啦"` |
| 20% 统计 | 300 次命中 **60** 次 = **20.0%** |
| 前 / 后比例 | 前缀 **29** / 后缀 **31** |
| 库为空 | 300 次命中 **0** |
| 控制台 | **0 error** |

## 6. 文件

- [db.js](file:///C:/Users/30845/Desktop/Rraoe/js/core/db.js)：`DB_VERSION=11`、`DB_STORES` 加 `emojis`
- [state.js](file:///C:/Users/30845/Desktop/Rraoe/js/core/state.js)：`emojiList`
- [boot.js](file:///C:/Users/30845/Desktop/Rraoe/js/core/boot.js)：启动读 `emojis`
- [emoji.js](file:///C:/Users/30845/Desktop/Rraoe/js/features/chat/emoji.js)：管理面板、添加/删除、落库
- [chat-reply.js](file:///C:/Users/30845/Desktop/Rraoe/js/features/chat/chat-reply.js)：20% 拼接
- [index.html](file:///C:/Users/30845/Desktop/Rraoe/index.html)：`#emojiManage` 与脚本引用
- [pages.css](file:///C:/Users/30845/Desktop/Rraoe/css/pages.css)：管理面板、emoji 卡片

## 7. 已知限制

- 长度按 Unicode 码点算，1–2 个；复杂 ZWJ 组合（如家庭 emoji）会被判超长。
- 没有分类 / 搜索；emoji 很多时需要滚动。
- user 端不发送，只影响 peer 文本。
