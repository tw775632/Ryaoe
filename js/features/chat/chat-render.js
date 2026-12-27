//消息渲染：微信式气泡 + 塔罗卡；peer 注释通过长按操作
//2.9 系统 / 通知类胶囊的统一清单：居中、不带头像、不接长按，也不进引用候选
//callToast = 通话结果（状态 / 时长）胶囊；fragmentGone = 墓碑卡；pat = 拍一拍系统字
//以后再加这类气泡，只往这个清单加 type，渲染与引用两侧自动同步
const SYSTEM_NOTICE_MSG_TYPES = ["callToast", "fragmentGone", "pat"];
function isSystemNoticeMsg(msg){
    return !!msg && SYSTEM_NOTICE_MSG_TYPES.indexOf(msg.type) !== -1;
}

//2.9 渲染状态：上一条的发送者 / 日期键 / 分钟键（日期分隔与时间戳的判断依据）
function createMsgRenderState() {
    return { lastWho: null, lastDayKey: "", lastMinuteKey: "" };
}

//3.1 卡面构建：聊天区与卡牌传讯共用同一套卡面
//塔罗 90×160（9:16，逆位整体倒置）；雷诺曼 90×120（3:4，全正位）
function buildDeckCardFace(card) {
    const isLenormand = card.deck === "lenormand";
    const contentEl = document.createElement("div");
    contentEl.className = isLenormand ? "msgTarot msgLenormand" : "msgTarot";
    contentEl.style.width = "90px";
    contentEl.style.height = isLenormand ? "120px" : "160px";

    const inner = document.createElement("div");
    inner.className = "msgTarotInner" + (isLenormand ? "" : (card.position === "逆位" ? " reversed" : ""));//雷诺曼不做翻转
    const badge = document.createElement("div");//卡内语义标记，图标由 hydrateIcons 填充
    badge.className = isLenormand ? "msgTarotBadge msgLenormandBadge" : "msgTarotBadge";
    badge.setAttribute("data-icon", isLenormand ? "sparkles" : "galaxy");
    inner.appendChild(badge);
    const nameLine = document.createElement("div");
    nameLine.className = "msgTarotName";
    nameLine.textContent = isLenormand ? (card.playingCard || "") : card.cardName;//雷诺曼第一行放内嵌扑克
    inner.appendChild(nameLine);
    if (isLenormand) {
        const subLine = document.createElement("div");
        subLine.className = "msgLenormandName";//第二行：序号.名称
        subLine.textContent = (card.number ? card.number + "." : "") + (card.cardName || "");
        inner.appendChild(subLine);
    }
    contentEl.appendChild(inner);
    return contentEl;
}

//4.0 情绪字卡卡行：每组「标签胶囊 + 卡片文字」，胶囊只装类别名，文字才是卡内容
//独立 flex 容器，不继承气泡的 pre-wrap；最多两行由 CSS 的 max-height 收住
function buildEmotionCardRows(cards) {
    const rows = document.createElement("div");
    rows.className = "msgCardRows";
    cards.forEach(function(card){
        if(!card || typeof card.text !== "string" || card.text === ""){
            return;
        }
        const item = document.createElement("span");
        item.className = "msgCardItem";

        const pill = document.createElement("span");
        pill.className = "msgCardPill";
        pill.textContent = emotionCardKindName(card.kind);//显示名固定：情绪 / 心意 / 交流意图

        const text = document.createElement("span");
        text.className = "msgCardText";
        text.textContent = card.text;

        item.appendChild(pill);
        item.appendChild(text);
        rows.appendChild(item);
    });
    return rows;
}

//2.9 单条消息构建：原 renderMessages 的循环体原样搬进来，全量重绘与增量追加共用这一份
//state 是「上一条」的状态；返回这条落地后的状态，同时把状态记到节点 dataset 上供增量追加回读
function buildMsgItem(msg, state) {    const prev = state || createMsgRenderState();
    let lastWho = prev.lastWho;              //上一条的发送者
    let lastDayKey = prev.lastDayKey;        //上一条所在日期
    let lastMinuteKey = prev.lastMinuteKey;  //上一条的“日期+时:分”
    if (msg.type === "callToast") {
        //2.851 通话结果提示胶囊：居中、不带头像、无时间戳、不参与左右对齐
        const toastItem = document.createElement("div");
        toastItem.className = "msgItem";
        const capsule = document.createElement("div");
        capsule.className = "msgCallToast";
        capsule.textContent = msg.text || "";
        toastItem.appendChild(capsule);
        //2.9 胶囊只建节点、不改状态，append 交给调用方
        return { el: toastItem, lastWho: lastWho, lastDayKey: lastDayKey, lastMinuteKey: lastMinuteKey };//不接长按、不触发 peer 回复、不改上一条的发送者 / 时间标记
    }
    const isUser = msg.who === "user";
    const msgDate = parseMsgTime(msg.time);
    const dayKey = msgDate ? msgDayKey(msgDate) : "";
    const showDay = !!msgDate && dayKey !== lastDayKey;//首条与跨天首条都显示日期
    const clock = msgDate ? formatMsgClock(msgDate) : "";
    const minuteKey = msgDate ? dayKey + " " + clock : "";
    //同分钟只标第一条；换发送者重新标；跨天时也标
    const showTime = !!msgDate && (showDay || lastWho !== msg.who || minuteKey !== lastMinuteKey);

    const item = document.createElement("div");
    item.className = "msgItem " + (isUser ? "msgItemUser" : "msgItemPeer");
    if (showDay) {
        const dayLine = document.createElement("div");
        dayLine.className = "msgDay";
        dayLine.textContent = formatMsgDay(msgDate);
        item.appendChild(dayLine);
    }
    if (showTime && msg.type !== "question" && msg.type !== "pat") {//2.751 提问卡片不显示时间戳；2.9 拍一拍是系统字，也不标时间
        const timeLine = document.createElement("div");
        timeLine.className = "msgTime";
        timeLine.textContent = clock;
        item.appendChild(timeLine);
    }
    lastWho = msg.who;//换人判断按原始发送者
    if (msgDate) {
        item.dataset.date = dayKey;//2.553 日历跳转按日期定位到这条
        lastDayKey = dayKey;
        lastMinuteKey = minuteKey;
    } else {
        lastMinuteKey = "";//缺时间的消息之后，下一条有时间的重新标
    }

    const row = document.createElement("div");
    row.className = "msgRow " + (isUser ? "msgRowUser" : "msgRowPeer");

    const avatar = document.createElement("div");
    avatar.className = "msgAvatar " + (isUser ? "msgAvatarUser" : "msgAvatarPeer");
    applyAvatarImage(avatar, msg.who);//有头像铺图片，没有仍是灰方块
    if (!isUser && typeof bindPeerAvatarPat === "function") {
        bindPeerAvatarPat(avatar);//2.9 双击 peer 头像拉出拍一拍面板
    }

    const stack = document.createElement("div");
    stack.className = "msgStack " + (isUser ? "msgStackUser" : "msgStackPeer");
    //气泡/卡片与下方元素（原消息、注释气泡）纵向排列，宽度上限沿用统一的变量
    stack.style.display = "flex";
    stack.style.flexDirection = "column";
    stack.style.maxWidth = getComputedStyle(document.documentElement).getPropertyValue("--msg-max-width").trim() || "70%";
    if (msg.type === "image") {
        //2.5821 图片比文字窄一档：上限换成气泡最大宽度的 3/4；图本身更窄时仍按原图宽，不放大
        stack.style.maxWidth = getComputedStyle(document.documentElement).getPropertyValue("--msg-image-max-width").trim() || "50%";
    }
    if (msg.type === "fragment") {
        //2.65 碎片卡片按 --msg-max-width 的一半算宽度：先给 msgStack 一个确定的宽度
        stack.style.width = "100%";
    }
    stack.style.minWidth = "0";
    stack.style.alignItems = isUser ? "flex-end" : "flex-start";

    const hasNote = !!msg.note;
    const noteVisible = hasNote && !msg.noteHidden;
    let contentEl;
    let imageTapSrc = "";//2.582 取到图才记下来，占位图保持空串

    if (msg.type === "image" || msg.type === "sticker") {
        //2.64 聊天图片走 images 仓库（imageId），表情包仍走 media（mediaId）
        const src = msg.type === "image" ? chatImageSrcOf(msg) : mediaSrcOf(msg);
        if (src) {
            contentEl = document.createElement("div");
            contentEl.className = (msg.type === "sticker" ? "msgSticker" : "msgImage") + " " + (isUser ? "msgMediaUser" : "msgMediaPeer");
            const img = document.createElement("img");
            img.src = src;
            img.alt = msg.type === "sticker" ? "表情包" : "图片";
            if (msg.type === "image" && msg.width) {
                //2.581 按原比例显示：宽度取记录的像素宽，超过气泡最大宽度由 CSS max-width 收住
                img.style.width = msg.width + "px";
                img.style.height = "auto";
            }
            contentEl.appendChild(img);
            if (msg.type === "image") {
                imageTapSrc = src;//2.582 轻点开大图用这张
            }
        } else if (msg.type === "sticker") {
            //2.9 表情包引用不到（导入缺图 / 被清理）：只给一个小灰块，不铺气泡、不报错
            contentEl = document.createElement("div");
            contentEl.className = "msgSticker msgStickerMissing " + (isUser ? "msgMediaUser" : "msgMediaPeer");
            contentEl.textContent = "?";
            contentEl.title = "表情包不在本机";
        } else {
            //聊天图片不在本机（例如导入了轻量化备份）：给个占位提示，不报错
            contentEl = document.createElement("div");
            contentEl.className = "msgBubble " + (isUser ? "msgBubbleUser" : "msgBubblePeer") + " msgMediaMissing";
            contentEl.textContent = "这张图片不在本机（轻量化备份不含媒体）";
        }
        stack.appendChild(contentEl);
    } else if (msg.type === "tarotCard") {
        //塔罗 / 雷诺曼：卡面统一由 buildDeckCardFace 生成，聊天区与卡牌传讯共用
        contentEl = buildDeckCardFace(msg);

        if (hasNote) {//有注释：右上角紫色心形，卡片不显示注释正文
            const heart = document.createElement("div");
            heart.className = "msgTarotHeart";
            heart.textContent = "♥";
            contentEl.appendChild(heart);
        }
        stack.appendChild(contentEl);

        if (noteVisible) {//有注释且未隐藏：气泡默认显示，临时展开状态不再决定可见性
            const noteBubble = document.createElement("div");
            //3.21 雷诺曼带自己的桃粉注释气泡，塔罗继续用紫色那套
            noteBubble.className = msg.deck === "lenormand" ? "msgNoteBubble msgNoteBubbleLenormand" : "msgNoteBubble";
            noteBubble.textContent = msg.note;
            noteBubble.style.display = "";
            expandedNoteEl = noteBubble;
            if (!isUser) {
                bindNoteLongPress(noteBubble, msg);
            }
            stack.appendChild(noteBubble);
        }
    } else if (msg.type === "fragment") {
        //2.65 占位只带 fragmentId，内容按 id 去 fragments 里查
        //2.851 兼容：早期占位把内容直接内嵌在消息里（没有 fragmentId），这种按内嵌内容渲染，
        //查得到就用碎片库，查不到且消息自带 text 才降级「找不到」（不改用户已有数据）
        const fragment = findFragmentById(msg.fragmentId) || (msg.text ? {
            id: msg.fragmentId || "",
            text: msg.text,
            tag: msg.tag || "",
            imageId: msg.imageId || "",
        } : null);
        contentEl = document.createElement("div");
        contentEl.className = "msgFragmentCard";
        if (!fragment) {
            //查不到内容（老数据没 id / 只导入了 messages）：退化成灰色提示块
            contentEl.classList.add("msgFragmentMissing");
            contentEl.textContent = "[这块时光碎片已经找不到了]";
        } else {
            const imageBox = document.createElement("div");
            imageBox.className = "msgFragmentImage";
            const src = fragment.imageId ? (chatImageMap[fragment.imageId] || "") : "";
            if (src) {
                const img = document.createElement("img");
                img.src = src;
                img.alt = "碎片图片";
                imageBox.appendChild(img);
            } else {
                imageBox.classList.add("empty");
            }
            contentEl.appendChild(imageBox);

            const fragText = document.createElement("div");
            fragText.className = "msgFragmentText";
            fragText.textContent = fragment.text || "";
            contentEl.appendChild(fragText);

            //2.70 peer 回复区：后 3 行显示这块碎片收到的回复（三个空格连接）
            const fragPeer = document.createElement("div");
            fragPeer.className = "msgFragmentPeer";
            fragPeer.textContent = fragmentPeerDisplayText(fragment.id);
            contentEl.appendChild(fragPeer);

            const fragTag = document.createElement("div");
            fragTag.className = "msgFragmentTag";
            fragTag.textContent = fragment.tag || "#未分类";
            contentEl.appendChild(fragTag);
        }
        stack.appendChild(contentEl);
        if (fragment) {
            bindFragmentTap(contentEl, fragment.id);//2.68 轻点打开放大详情页
        }
    } else if (msg.type === "fragmentGone") {
        //2.65 墓碑：居中灰字，不带头像
        contentEl = document.createElement("div");
        contentEl.className = "msgFragmentGone";
        contentEl.textContent = msg.text || "[这次曾经是一块时光碎片]";
    } else if (msg.type === "pat") {
        //2.9 拍一拍：居中灰色系统字，text 是发送时替换好称呼的快照
        contentEl = document.createElement("div");
        contentEl.className = "msgPat";
        contentEl.textContent = msg.text || "";
    } else if (msg.type === "question") {
        //2.75 提问卡片：整条气泡宽、固定 6 行，问题一行，下方是状态 / 结果
        contentEl = document.createElement("div");
        contentEl.className = "msgQuestionCard";

        const questionText = document.createElement("div");
        questionText.className = "msgQuestionText";
        questionText.textContent = msg.questionText || "";
        contentEl.appendChild(questionText);

        const questionBody = buildQuestionStatusBody(msg);//2.76 与「查找问题卡片」页共用
        contentEl.appendChild(questionBody);
        stack.appendChild(contentEl);
    } else {
        contentEl = document.createElement("div");
        contentEl.className = "msgBubble " + (isUser ? "msgBubbleUser" : "msgBubblePeer");
        contentEl.style.maxWidth = "100%";//宽度由外层 msgStack 统一限制
        const textLine = document.createElement("div");
        textLine.className = "msgBubbleText";
        textLine.textContent = noteVisible ? msg.note : msg.text;
        contentEl.appendChild(textLine);
        //4.0 情绪字卡三段：正文 → 发光线 → 卡行；user 消息不挂卡
        if(!isUser && Array.isArray(msg.cards) && msg.cards.length > 0){
            const cardRows = buildEmotionCardRows(msg.cards);
            if(cardRows.childNodes.length > 0){
                const divider = document.createElement("div");
                divider.className = "msgBubbleDivider";
                contentEl.appendChild(divider);
                contentEl.appendChild(cardRows);
                contentEl.classList.add("msgBubbleWithCards");
            }
        }
        if (noteVisible) {
            const original = document.createElement("div");
            original.className = "msgOriginal";
            original.textContent = msg.text;
            stack.appendChild(original);
        }
        stack.appendChild(contentEl);
    }

    //碎片卡片、墓碑、拍一拍与提问卡片：不接长按，不出任何编辑栏
    if (msg.type === "fragment" || msg.type === "question" || isSystemNoticeMsg(msg)) {
        contentEl.style.touchAction = "pan-y";
    } else {
        contentEl.style.touchAction = "pan-x pan-y";
        const tapPreview = imageTapSrc
            ? function () { openChatImagePreview(imageTapSrc); }
            : null;
        bindNoteLongPress(contentEl, msg, tapPreview);
    }

    if (isSystemNoticeMsg(msg)) {
        item.appendChild(contentEl);//系统胶囊（墓碑 / 拍一拍）：不带头像、居中
    } else if (msg.type === "question") {
        item.appendChild(contentEl);//2.751 提问卡片：不带头像、不套 row，靠 CSS 居中
    } else if (isUser) {
        row.appendChild(stack);
        row.appendChild(avatar);
        item.appendChild(row);
    } else {
        row.appendChild(avatar);
        row.appendChild(stack);
        item.appendChild(row);
    }
    if (msg.proactive && msg.who === "peer" && !msg.type) {
        //3.0 主动消息：气泡右上角一颗小红心；普通回复、塔罗、表情包、拍一拍都不带
        item.classList.add("msgProactive");
        const heart = document.createElement("span");
        heart.className = "msgProactiveHeart";
        heart.dataset.icon = "heart";
        heart.setAttribute("aria-hidden", "true");
        stack.appendChild(heart);
    }
    if (msg.quote) {//2.61 引用框移到气泡/塔罗卡下方（行内顺序：灰字 → 气泡 → 引用框），user / peer 通用
        const quoteEl = document.createElement("div");
        quoteEl.className = "msgQuote " + (isUser ? "msgQuoteUser" : "msgQuotePeer");
        quoteEl.textContent = (msg.quote.name ? msg.quote.name + "：" : "") + (msg.quote.text || "");//昵称与内容同字号同色
        item.appendChild(quoteEl);
        item.classList.add("msgItemQuoted");//行下边距归零，间距由引用框 margin-top 控制
    }
    //2.9 这条落地后的状态记在节点上：增量追加时从最后一条节点回读，判断与全量重绘完全一致
    item.dataset.lastWho = lastWho === null ? "" : lastWho;
    item.dataset.lastDay = lastDayKey;
    item.dataset.lastMinute = lastMinuteKey;
    return { el: item, lastWho: lastWho, lastDayKey: lastDayKey, lastMinuteKey: lastMinuteKey };
}

//⑤ 收窄渲染：进聊天页 / 键盘展开时只先渲染最近一段，往上翻再一批批补
//一次重排只算这一段气泡（毛玻璃特效完全保留）；要按完整 DOM 定位的场景（跳日期）先恢复完整渲染
const COMPACT_MSG_LIMIT = 12;//进页 / 键盘展开时先渲染的条数（约一屏半）
const BACKFILL_BATCH = 12;//往上翻每次补的条数
const BACKFILL_TRIGGER = 400;//距顶部小于这个距离就补一批
let chatRenderCount = COMPACT_MSG_LIMIT;//只渲染最近多少条；0 = 完整渲染（启动也只渲染最近一段）

//距底部还剩多少：收窄 / 补渲染前后按它回贴，视觉位置不跳
function chatBottomGap(area){
    return area.scrollHeight - area.scrollTop;
}
//渲染源：最近 chatRenderCount 条；数据被导入替换 / 变少后也永远落在最新一段，不会漏掉最新消息
function chatRenderSource(){
    if(chatRenderCount <= 0 || chatRenderCount >= messagesData.length){
        return messagesData;
    }
    return messagesData.slice(messagesData.length - chatRenderCount);
}
//从数据推出「第 index 条落地后的渲染状态」：往上补渲染时据此接上已有的日期分隔 / 时间戳
function msgRenderStateAfter(index){
    const state = createMsgRenderState();
    let minuteCleared = false;
    for(let i = index; i >= 0; i--){
        const msg = messagesData[i];
        if(!msg || msg.type === "callToast"){
            continue;//通话胶囊不改渲染状态
        }
        if(state.lastWho === null){
            state.lastWho = msg.who;
        }
        const msgDate = parseMsgTime(msg.time);
        if(!msgDate){
            minuteCleared = true;//没时间的消息之后，时间标记要清空
            continue;
        }
        state.lastDayKey = msgDayKey(msgDate);
        state.lastMinuteKey = minuteCleared ? "" : state.lastDayKey + " " + formatMsgClock(msgDate);
        return state;
    }
    if(minuteCleared){
        state.lastMinuteKey = "";
    }
    return state;
}
//往上补一批更早的消息：插到最前面，再按新增高度把滚动位置补回来（视觉不跳）
function backfillChatWindow(){
    if(chatRenderCount <= 0){
        return false;//已经完整渲染，没有更早的
    }
    const area = document.getElementById("chatArea");
    const host = document.getElementById("messages");
    if(!area || !host){
        return false;
    }
    const total = messagesData.length;
    const oldStart = Math.max(0, total - chatRenderCount);
    if(oldStart <= 0){
        chatRenderCount = 0;//已经到最早一条：切成完整渲染
        return false;
    }
    const nextCount = Math.min(total, chatRenderCount + BACKFILL_BATCH);
    const newStart = Math.max(0, total - nextCount);
    const prevHeight = area.scrollHeight;
    const prevTop = area.scrollTop;
    const frag = document.createDocumentFragment();
    let state = msgRenderStateAfter(newStart - 1);
    for(let i = newStart; i < oldStart; i++){
        const built = buildMsgItem(messagesData[i], state);
        frag.appendChild(built.el);
        state = { lastWho: built.lastWho, lastDayKey: built.lastDayKey, lastMinuteKey: built.lastMinuteKey };
    }
    hydrateIcons(frag);//插进 DOM 之前先把这批的图标补上
    host.insertBefore(frag, host.firstChild);
    chatRenderCount = nextCount >= total ? 0 : nextCount;
    area.scrollTop = prevTop + (area.scrollHeight - prevHeight);//补在上面的高度补回来
    return true;
}
//条数太少、内容不到一屏时补到填满，避免气泡全挤在顶部
function fillChatViewport(){
    const area = document.getElementById("chatArea");
    if(!area){
        return;
    }
    let guard = 0;
    while(chatRenderCount > 0 && area.scrollHeight <= area.clientHeight + 1 && guard < 80){
        if(!backfillChatWindow()){
            break;
        }
        guard++;
    }
}
//进聊天页：先只渲染最近一段，进页不再等整段历史（跳日期时交给 renderMessages 完整渲染并定位）
function enterChatPageRender(){
    if(pendingJumpDate || messagesData.length === 0){
        return;
    }
    chatRenderCount = Math.min(messagesData.length, COMPACT_MSG_LIMIT);
    renderMessages();
    fillChatViewport();//12 条还不到一屏就再多补几批
    const area = document.getElementById("chatArea");
    if(area){
        area.scrollTop = area.scrollHeight;//精确贴底到最后一条
    }
}
//键盘展开：贴底时把渲染窗口收到最近 COMPACT_MSG_LIMIT 条，键盘动画的重排只算这几条
function enterCompactChat(){
    if(pendingJumpDate || messagesData.length <= COMPACT_MSG_LIMIT){
        return;
    }
    const area = document.getElementById("chatArea");
    const chatPage = document.getElementById("chatPage");
    if(!area || !chatPage || !chatPage.classList.contains("active")){
        return;
    }
    if(area.scrollHeight - area.scrollTop - area.clientHeight >= 40){
        return;//不在底部（正在往上翻旧消息）就不裁，避免突然跳位
    }
    if(chatRenderCount > 0 && chatRenderCount <= COMPACT_MSG_LIMIT){
        return;//已经是尾部小窗口
    }
    const gap = chatBottomGap(area);
    chatRenderCount = Math.min(messagesData.length, COMPACT_MSG_LIMIT);
    renderMessages();
    area.scrollTop = Math.max(0, area.scrollHeight - gap);
    fillChatViewport();//不到一屏就补到填满
    if(area.scrollHeight - area.scrollTop - area.clientHeight < 40){
        area.scrollTop = area.scrollHeight;//重新贴底
    }
}
//键盘收起：不重建窗口，只补到填满一屏；原本贴着底就继续贴底
function exitCompactChat(){
    const chatPage = document.getElementById("chatPage");
    const area = document.getElementById("chatArea");
    if(!area || !chatPage || !chatPage.classList.contains("active")){
        return;
    }
    const wasAtBottom = area.scrollHeight - area.scrollTop - area.clientHeight < 40;
    fillChatViewport();
    if(wasAtBottom){
        area.scrollTop = area.scrollHeight;
    }
}
//往上翻到接近顶部：补一批更早的消息（一路能翻到最早一条）
(function(){
    const area = document.getElementById("chatArea");
    if(!area){
        return;
    }
    area.addEventListener("scroll", function(){
        if(chatRenderCount <= 0){
            return;
        }
        if(area.scrollTop > BACKFILL_TRIGGER){
            return;
        }
        backfillChatWindow();
    }, { passive: true });
})();

//2.9 全量重绘：清空后逐条重建（启动、导入、跳转日期、删除碎片、改注释、改历史消息等仍走这里）
function renderMessages() {
    if(pendingJumpDate && chatRenderCount > 0){
        chatRenderCount = 0;//跳日期要按完整 DOM 定位，先恢复完整渲染
    }
    messages.innerHTML = "";
    let state = createMsgRenderState();
    chatRenderSource().forEach(function (msg) {
        const built = buildMsgItem(msg, state);
        messages.appendChild(built.el);
        state = { lastWho: built.lastWho, lastDayKey: built.lastDayKey, lastMinuteKey: built.lastMinuteKey };
    });
    hydrateIcons(messages);//消息重绘后补填动态图标
    checkIcons();//消息重绘后自检一次
    if (pendingJumpDate) {
        const jumpDate = pendingJumpDate;
        pendingJumpDate = null;//标记只用一次，用完恢复正常贴底
        if (!scrollChatToDate(jumpDate)) {
            chatArea.scrollTop = chatArea.scrollHeight;//目标不存在时退回最新，避免停在顶部
        }
    } else {
        chatArea.scrollTop = chatArea.scrollHeight;
    }
    if(typeof refreshFragmentDetailIfOpen === "function"){
        refreshFragmentDetailIfOpen();//2.70 详情页开着时，注释 / 回复变化跟着刷新
    }
    //3.37 有一些消息路径走整页重绘（碎片 / 选择题 / 通话胶囊）：这里补一次防抖快照同步，
    //保证「用户回复撤检查」「peer 新消息重排」在所有这些路径上也能及时生效
    if(typeof inspectionPushOnSnapshot === "function"){
        inspectionPushOnSnapshot();
    }
}

//2.9 从当前 DOM 里读「上一条」的状态：找最后一条带状态的节点（通话胶囊不带状态，往前跳）
//空列表或只有胶囊时返回初始状态，与全量重绘开头的状态相同
function readLastMsgRenderState(host){
    const state = createMsgRenderState();
    for(let i = host.children.length - 1; i >= 0; i--){
        const el = host.children[i];
        if(el.dataset.lastWho === undefined){
            continue;
        }
        state.lastWho = el.dataset.lastWho === "" ? null : el.dataset.lastWho;
        state.lastDayKey = el.dataset.lastDay || "";
        state.lastMinuteKey = el.dataset.lastMinute || "";
        return state;
    }
    return state;
}

//2.9 增量追加一条消息：不重绘整个列表，只建这一条
//上一条的状态从 DOM 回读，因此日期分隔 / 时间戳 / 左右对齐 / 居中类都与全量重绘逐项一致
function appendMessage(msg){
    const host = document.getElementById("messages");
    const built = buildMsgItem(msg, readLastMsgRenderState(host));
    host.appendChild(built.el);
    if(chatRenderCount > 0){
        chatRenderCount += 1;//窗口跟着长一条，保持与 DOM 一致（下次重绘仍落在最新的一段）
    }
    hydrateIcons(built.el);//只补新节点里的图标
    //3.37 查岗 B 路：user 一开口就撤掉还没到点的检查 / 思念任务；peer 说完按新锚点重排
    //push.js 内部对 peer 消息做了防抖，一批回复只在最后一条落地后同步一次
    if(typeof inspectionPushOnMessage === "function"){
        inspectionPushOnMessage(msg);
    }
    //3.4 滚动与入场动画分帧：本帧只做「插节点 + 贴底」的强制重排，动画放到下一帧再起
    const enterClass = msg.who === "user" ? "msgEnterUser" : "msgEnterPeer";
    const reducedMotion = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    if(!reducedMotion){
        built.el.style.opacity = "0";//本帧先不可见，避免「先出现在最终位置、下一帧又跳下去」的闪一下
    }
    const area = document.getElementById("chatArea");
    area.scrollTop = area.scrollHeight;//和全量重绘一样贴底
    if(!reducedMotion){
        requestAnimationFrame(function(){
            built.el.style.opacity = "";//交还给动画的 from 帧
            built.el.style.willChange = "transform, opacity";//动画期间提升为合成层，先把层建好再挂动画
            built.el.classList.add(enterClass);//3.2 只有增量追加做入场 spring，全量重绘不挂
            const clearWillChange = function(){
                built.el.style.willChange = "";//动画结束立刻撤掉，不长期占内存
                built.el.removeEventListener("animationend", clearWillChange);
                built.el.removeEventListener("animationcancel", clearWillChange);
            };
            built.el.addEventListener("animationend", clearWillChange);
            built.el.addEventListener("animationcancel", clearWillChange);
        });
    }
    if(typeof refreshFragmentDetailIfOpen === "function"){
        refreshFragmentDetailIfOpen();//详情页开着时，碎片回复 / 注释变化跟着刷新
    }
    return built.el;
}

//2.70 某块碎片的 peer 回复文字：按时间顺序、三个空格连接；注释优先（注释被隐藏则用原文）
function fragmentPeerDisplayText(fragmentId){
    if(!fragmentId){
        return "";
    }
    return messagesData.filter(function(msg){
        return msg && msg.replyFragId === fragmentId;
    }).map(function(msg){
        if(msg.note && !msg.noteHidden){
            return msg.note;
        }
        return msgQuoteText(msg);
    }).filter(function(text){
        return text !== "";
    }).join("   ");
}

//2.68 碎片卡片轻点打开详情页：移动超过 10px 或按住超过 700ms 都不算点击，
//滚动、长按都不会误触发（碎片本来就没有长按菜单）
function bindFragmentTap(el, fragmentId){
    if(!el || !fragmentId){
        return;
    }
    let startX = 0;
    let startY = 0;
    let startAt = 0;
    let tracking = false;
    el.addEventListener("pointerdown", function(event){
        if(event.button !== undefined && event.button !== 0){
            return;
        }
        tracking = true;
        startX = event.clientX;
        startY = event.clientY;
        startAt = Date.now();
    });
    el.addEventListener("pointerup", function(event){
        if(!tracking){
            return;
        }
        tracking = false;
        const dx = Math.abs(event.clientX - startX);
        const dy = Math.abs(event.clientY - startY);
        if(dx > 10 || dy > 10){//拖动 = 滚动，不打开
            return;
        }
        if(Date.now() - startAt > 700){//长按不打开
            return;
        }
        if(typeof openFragmentDetail === "function"){
            openFragmentDetail(fragmentId);
        }
    });
    el.addEventListener("pointercancel", function(){
        tracking = false;
    });
}
