//“peer 正在输入”提示：位置常量与后缀都集中在这里
const TYPING_SUFFIX = "正在输入中……";//前面拼 peer 的显示名
const TYPING_HEADER_TEXT = "正在输入";//2.852 顶栏用这句 + 三个点逐个淡入
const TYPING_POSITION = "header";//"input"：显示在输入框上方；"header"：显示到顶栏并替换标题

let typingCount = 0;//还没结束的批次数量，>0 就显示提示

//2.58 顶栏标题文案：有备注显示备注，没有显示「备注区」占位（peer 名只在其它地方用）
function chatTitleText(){
    return appSettings.peerRemark || "备注区";
}

//统一渲染：根据位置常量决定提示条还是顶栏标题
function renderTypingState(){
    const showing = typingCount > 0;
    const bar = document.getElementById("typingBar");
    const titleText = document.getElementById("chatTitleText");
    const titleDots = document.getElementById("chatTitleDots");
    const peerName = displayNameOf("peer");
    if(TYPING_POSITION === "header"){
        bar.style.display = "none";//改到顶栏时，输入框上方那条隐藏
        //2.852 提示结束回到「备注区」，同时把三个点的动画停掉（display:none）
        titleText.textContent = showing ? (peerName + TYPING_HEADER_TEXT) : chatTitleText();
        titleDots.classList.toggle("show", showing);
    }else{
        titleText.textContent = chatTitleText();
        titleDots.classList.remove("show");
        bar.textContent = peerName + TYPING_SUFFIX;
        bar.style.display = showing ? "block" : "none";
    }
}

//只改状态，渲染交给 renderTypingState
function showTyping(){
    typingCount++;
    renderTypingState();
}
function hideTyping(){
    typingCount = Math.max(0, typingCount - 1);
    renderTypingState();
}
renderTypingState();//初始按常量渲染一次

//从池子里抽 count 条：字卡（当前全部类型）、塔罗、雷诺曼拼成同一个池，同批不重复
function pickReplies(count){
    const allWords = wordGroups.flatMap(function(group){
            return group.words;
            });
        const pool = allWords.map(function(w){ return {kind:"word",value:w};})
        .concat(tarotDeck.map(function(c){ return {kind:"tarotCard",value:c};}))
        //3.1 雷诺曼与塔罗进同一个池，取法与洗牌完全一致；牌库没加载时自动跳过
        .concat((typeof lenormandDeck !== "undefined" && Array.isArray(lenormandDeck) ? lenormandDeck : [])
            .map(function(c){ return {kind:"lenormandCard",value:c};}));
    //洗牌：同一批不会抽到同一张；池子不够时按实际数量截断
    for(let i = pool.length - 1; i > 0; i--){
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = pool[i];
        pool[i] = pool[j];
        pool[j] = tmp;
    }
    return pool.slice(0, Math.min(count, pool.length));
}

//2.56.2 peer 随机引用：概率与回看条数集中在这里，方便调整
let PEER_QUOTE_RATE = 0.25;   //每次生成回复时带引用的概率
const PEER_QUOTE_LOOKBACK = 20;  //只在最近 15 条里找可引用的消息

//引用快照文本：普通消息取正文，塔罗消息取「牌名 · 正/逆位」，取不到返回空串
function msgQuoteText(msg){
    //系统 / 通知类胶囊（通话结果、墓碑、拍一拍）没有可引用的正文，一律返回空串
    if(isSystemNoticeMsg(msg)){
        return ""; }
    if(msg.type === "image"){
        return "[图片]";//2.581 图片消息的引用文本
    }
    if(msg.text){
        return msg.text;
    }
    if(msg.cardName){
        if(msg.deck === "lenormand"){//3.1 雷诺曼没有正逆位，引用文本用「序号.名称」
            return (msg.number ? msg.number + "." : "") + msg.cardName;
        }
        return msg.cardName + " · " + (msg.position || "");
    }
    return "";
}

//给 peer 消息生成引用数据：概率内且窗口里有可用消息才返回 { text, name }
function buildPeerQuote(){
    if(Math.random() >= PEER_QUOTE_RATE){
        return null;
    }
    //2.56.2 候选是最近 15 条所有消息（user / peer 都可能被引用），只要取得到快照文本
    //系统 / 通知类胶囊（通话结果、墓碑、拍一拍）由 msgQuoteText 统一排除，剩下的全被排除就退化为本条不引用
    const recent = messagesData.slice(-PEER_QUOTE_LOOKBACK).map(function(msg){
        return { msg: msg, text: msgQuoteText(msg) };
    }).filter(function(item){
        return item.text !== "";
    });
    if(recent.length === 0){
        return null;//窗口内全无可用文本就不引用
    }
    const picked = recent[Math.floor(Math.random() * recent.length)];
    return { text: picked.text, name: displayNameOf(picked.msg.who) };//昵称跟着被引用消息的发送者走
}

//回复队列：所有批次排成一条队，后发的等前一批走完，顺序不会打乱
let replyChain = Promise.resolve();

//2.70 peer 回复消息的独立 id：碎片回复要能被单独定位（注释 / 反查）
function newPeerMessageId(){
    return "msg_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2,8);
}

//2.9 peer 拍一拍：概率集中在这里；抽不到 / pats 为空都退回普通回复
const PEER_PAT_RATE = 0.03;
//2.9 peer 表情包：每条普通回复独立掷 20%，命中在这条后面追加一条独立表情消息
const PEER_STICKER_RATE = 0.20;
//2.9 peer emoji：每条文字回复独立掷 20%，命中拼到文字前 / 后（各 50%），只改文本本身
const PEER_EMOJI_RATE = 0.20;

//把 emoji 拼到这条文字前面或后面；库空 / 没命中都原样返回
function maybeDecorateEmoji(text){
    if(!Array.isArray(emojiList) || emojiList.length === 0){
        return text;
    }
    if(Math.random() >= PEER_EMOJI_RATE){
        return text;
    }
    const value = emojiList[Math.floor(Math.random() * emojiList.length)];
    if(typeof value !== "string" || value === ""){
        return text;
    }
    return Math.random() < 0.5 ? value + text : text + value;
}

//把 {a}/{b} 按发送方向换成当时的称呼（a = 发送者，b = 对方），存成快照
function renderPatSnapshot(text, who){
    const self = displayNameOf(who);
    const other = displayNameOf(who === "user" ? "peer" : "user");
    return String(text || "").replace(/\{a\}/g, self).replace(/\{b\}/g, other);
}

//一批回复的批尾追加：命中概率且库里有拍一拍才追加，返回这一批有没有拍一拍
function maybeAppendPat(items){
    if(!Array.isArray(items) || patRecords.length === 0){
        return false;
    }
    if(Math.random() >= PEER_PAT_RATE){
        return false;
    }
    const record = patRecords[Math.floor(Math.random() * patRecords.length)];
    items.push({ kind: "pat", value: record });//必须是最后一条
    return true;
}

//2.9 参考站三档分布：1 条 75% / 2 条 20% / 3 条 5%
const REPLY_COUNT_BANDS = [
    { limit: 0.75, count: 1 },
    { limit: 0.95, count: 2 },
    { limit: 1.00, count: 3 },
];
function pickReplyCount(){
    const roll = Math.random();
    let count = 3;
    for(let i = 0; i < REPLY_COUNT_BANDS.length; i++){
        if(roll < REPLY_COUNT_BANDS[i].limit){
            count = REPLY_COUNT_BANDS[i].count;
            break;
        }
    }
    return count;
}

//表情池：只取 media 里未冻结的表情包；空库不掷骰子
function peerStickerPool(){
    if(!Array.isArray(mediaData)){
        return [];
    }
    return mediaData.filter(function(item){
        return item && item.kind === MEDIA_KIND_STICKER && item.data && !item.frozen;
    });
}

//给刚落地的一条 peer 消息追加表情：独立掷 20%，命中才写一条 type:"sticker"
async function maybeAppendSticker(){
    const pool = peerStickerPool();
    if(pool.length === 0){
        return false;
    }
    if(Math.random() >= PEER_STICKER_RATE){
        return false;
    }
    const record = pool[Math.floor(Math.random() * pool.length)];
    const stickerMsg = {
        who:"peer",
        type:"sticker",
        mediaId:record.id,
        time:new Date().toLocaleString()
    };
    messagesData.push(stickerMsg);
    await saveData("messages","all",messagesData);
    try{
        appendMessage(stickerMsg);//2.9 紧跟在原消息后面，全量与增量顺序一致
    }catch(error){
        console.error("表情包渲染失败", error);
    }
    return true;
}

//一批回复真正落地：第一条先等 min–max 随机延时，后续每条间隔 0.5–1.5 秒
//2.6 batch = { id, notified }：这条批次的标识与「通知过没有」
//2.70 batch.fragmentId 有值表示「这批是某块碎片的回复」：写 replyFragId、不生成引用
async function runReplyBatch(items, batch){
    const proactive = !!batch.proactive;//3.0 主动批次：只发内容，不附带表情 / emoji / 拍一拍
    if(items.length === 0){
        return;
    }
    await sleep(randomSeconds(appSettings.minDelay, appSettings.maxDelay) * 1000);
    for(let i = 0; i < items.length; i++){
        if(items[i].kind === "pat"){
            //2.9 拍一拍：文案在发送这一刻就替换成称呼快照，之后改卡片不影响历史
            const patMsg = {
                who:"peer",
                type:"pat",
                text:renderPatSnapshot(items[i].value.text, "peer"),
                patId:items[i].value.id,
                time:new Date().toLocaleString()
            };
            messagesData.push(patMsg);
            await saveData("messages","all",messagesData);
            try{
                appendMessage(patMsg);
            }catch(error){
                console.error("拍一拍渲染失败", error);
            }
        }else if(items[i].kind === "tarotCard" || items[i].kind === "lenormandCard"){
            //3.1 塔罗与雷诺曼共用同一段落卡逻辑，只按 deck 区分字段与卡面；塔罗的正逆位仍由它自己 50% 决定
            await drawDeckCard(items[i].value, items[i].kind === "lenormandCard" ? "lenormand" : "tarot", batch.fragmentId, proactive);
            if(!proactive){
                await maybeAppendSticker();//2.9 塔罗也算一条 peer 消息，后面独立掷一次表情
            }
        }else{
            //2.9 emoji 只改写文本本身：命中后拼在文字前或后，不新增消息类型；3.0 主动批次不改写
            const text = proactive ? items[i].value : maybeDecorateEmoji(items[i].value);
            const peerMsg = { who:"peer",text:text, time:new Date().toLocaleString() };
            if(proactive){
                peerMsg.proactive = true;//3.0 只有主动消息带标记，普通回复不写这个字段
            }
            if(batch.fragmentId){
                peerMsg.replyFragId = batch.fragmentId;//2.70 挂到碎片上
                peerMsg.id = newPeerMessageId();//能单独定位，便于注释
            }else{
                const quote = buildPeerQuote();//2.56.2 统一在这里挂引用，批量与单条都走这条路径
                if(quote){
                    peerMsg.quote = quote;
                }
            }
            //4.0 情绪字卡：只挂 peer 的普通文字回复；主动消息、碎片回复都不挂。
            //落库前先掷一次 15%，不中完全没有 cards 字段；命中后快照直接存进消息
            if(!proactive && !batch.fragmentId){
                const cards = rollEmotionCardsForReply();
                if(cards){
                    peerMsg.cards = cards;
                }
            }
            messagesData.push(peerMsg);
            await saveData("messages","all",messagesData);
            try{
                appendMessage(peerMsg);//2.9 只追加这一条，不再重绘全部历史消息
            }catch(error){
                console.error("消息渲染失败", error);//渲染出错要看得见，但不能连带吞掉下面的通知
            }
            if(!proactive){
                await maybeAppendSticker();//2.9 表情独立追加在这条消息之后，不改原消息
            }
        }
        if(i === 0){
            notifyPeerBatchOnce(batch);//2.6 这一批的第一条真正落地：后台就通知一次，后续不再通知
        }
        if(i < items.length - 1){
            await sleep(randomSeconds(0.5,1.5) * 1000);
        }
    }
}

//把一批回复接到队尾；出错也只记日志，不让后面的批次卡死
//2.70 fragmentId 可选：有值表示这是某块碎片的回复批次
function scheduleReplyBatch(items, fragmentId){
    if(items.length === 0){//空批次不提示，也不占队
        return replyChain;
    }
    const hasPat = maybeAppendPat(items);//2.9 3% 在批尾追加一条拍一拍（没命中 / 库为空都不触发）
    const batch = { id:nextPeerBatchId(), notified:false, fragmentId:fragmentId || "", hasPat:hasPat };//2.6 每批一个 id，tag 用它区分不同批；hasPat 决定通知文案
    showTyping();//这一批开始排队就显示提示
    replyChain = replyChain.then(function(){
        return runReplyBatch(items, batch);
    }).catch(function(error){
        console.error("回复批次失败",error);
    }).then(function(){
        hideTyping();//这一批最后一条落地（或出错）后收掉计数
    });
    return replyChain;
}

//3.0 peer 主动消息：内容池与普通回复完全共用 pickReplies（以后加雷诺曼 / 词典拼句只改那一处）
//主动批次不追加表情包、不拼 emoji、不在批尾加拍一拍
function scheduleProactiveBatch(items){
    if(items.length === 0){
        return replyChain;
    }
    const batch = { id:nextPeerBatchId(), notified:false, fragmentId:"", hasPat:false, proactive:true };
    showTyping();
    replyChain = replyChain.then(function(){
        return runReplyBatch(items, batch);
    }).catch(function(error){
        console.error("主动消息批次失败",error);
    }).then(function(){
        hideTyping();
    });
    return replyChain;
}

//调度器入口：抽不到内容就返回 false 静默跳过（不弹提示、不发兜底句）
function runPeerProactiveBatch(){
    const items = pickReplies(pickReplyCount());
    if(items.length === 0){
        return false;
    }
    scheduleProactiveBatch(items);
    return true;
}

//2.70 碎片回复：发完碎片立刻排一批，条数与延时沿用设置，但**不参与**「听 user 说完」的合并
function scheduleFragmentReplyBatch(fragmentId){
    if(!fragmentId){
        return;
    }
    const count = pickReplyCount();//2.9 三段分布：1/2/3 条
    const items = pickReplies(count);
    if(items.length === 0){//池子空就不回，也不弹提示
        return;
    }
    scheduleReplyBatch(items, fragmentId);
}

//听 user 说完：等待窗口里的这一批，两个定时器都挂在这里，换批次先清旧的
let pendingBatch = null;//{started, waitTimer, maxTimer}
let isProgrammaticInput = false;//程序清空输入框时置真，避免被当成用户在打字

function clearPendingTimers(batch){
    if(batch.waitTimer){ clearTimeout(batch.waitTimer); batch.waitTimer = null; }
    if(batch.maxTimer){ clearTimeout(batch.maxTimer); batch.maxTimer = null; }
}

//重新起窗口：停手满 waitSeconds 就回；从这条消息算起最多等 min(waitSeconds*3, 10) 秒
function armPendingTimers(batch){
    clearPendingTimers(batch);
    const waitMs = Math.max(0, appSettings.waitSeconds) * 1000;
    const maxWait = Math.min(Math.max(0, appSettings.waitSeconds) * 3, 10);
    batch.waitTimer = setTimeout(launchPendingBatch, waitMs);
    batch.maxTimer = setTimeout(launchPendingBatch, maxWait * 1000);
}

//用户又发了一条：还没有待回复批次就新建；已有就合并成一批，以最后一条重新计时
function beginUserReplyWindow(){
    if(pendingBatch){
        armPendingTimers(pendingBatch);//合并不重复计数，以最后一条重新计时
        return;
    }
    pendingBatch = { started:false, waitTimer:null, maxTimer:null };
    armPendingTimers(pendingBatch);//等待窗口期间不显示提示，等真正开始回复再亮
}

//窗口内用户继续打字：只把“停手计时”往后推，兜底时间不动
function noteUserTyping(){
    if(!pendingBatch || pendingBatch.started){
        return;
    }
    if(pendingBatch.waitTimer){
        clearTimeout(pendingBatch.waitTimer);
    }
    pendingBatch.waitTimer = setTimeout(launchPendingBatch, Math.max(0, appSettings.waitSeconds) * 1000);
}

//窗口到点：抽这一批的条数交给回复队列；提示条计数在这里交接，避免泄漏
function launchPendingBatch(){
    const batch = pendingBatch;
    if(!batch || batch.started){
        return;
    }
    batch.started = true;
    clearPendingTimers(batch);
    pendingBatch = null;

    const count = pickReplyCount();//2.9 三段分布：1/2/3 条
    const items = pickReplies(count);
    if(items.length === 0){//池子空就直接结束，这一批没显示过提示
        return;
    }
    scheduleReplyBatch(items);//到点真正开始回复，由它 showTyping 亮提示
}

        //让peer回复一条消息
async function peerSendOne() {
    //固定一条，不受条数设置影响；和主路径同一个池
    const items = pickReplies(1);
    if(items.length === 0){
        alert("还没有字卡先添加几张吧");
        return;
    }
    //走同一条队列，保证不和上一批交叉；延时同样在 min–max 之间
    //不参与“听 user 说完”的推迟（2.43 再做）
    scheduleReplyBatch(items);
}
//让peer回复一条消息的按钮点击事件
document.getElementById("peerSend").addEventListener("click",function() {
    peerSendOne();
});
//抽一张卡：塔罗与雷诺曼共用这套落库 / 追加逻辑，只按 deck 写不同字段
//2.70 fragmentId 可选：碎片的回复批次里抽到卡，也要挂到那块碎片上且不生成引用
async function drawDeckCard(card, deck, fragmentId, proactive) {
    const isLenormand = deck === "lenormand";
    const source = isLenormand ? lenormandDeck : tarotDeck;
    const picked = card || source[Math.floor(Math.random() * source.length)];
    const quote = fragmentId ? null : buildPeerQuote();//2.56.2 卡牌回复同样可能带引用
    const cardMsg = {
        who:"peer",
        type:"tarotCard",//3.1 与塔罗同构：靠 deck 字段区分渲染，不新增消息类型
        cardName: picked.name,
        note:"",
        time:new Date().toLocaleString()
    };
    if(isLenormand){
        cardMsg.deck = "lenormand";//3.1 雷诺曼固定正位，多带序号与内嵌扑克
        cardMsg.number = picked.number;
        cardMsg.playingCard = picked.playingCard;
    }else{
        cardMsg.position = Math.random() < 0.5 ? "正位" : "逆位";
    }
    if(proactive){
        cardMsg.proactive = true;//3.0 主动批次抽到卡也留标记（渲染不带红心）
    }
    if(fragmentId){
        cardMsg.replyFragId = fragmentId;
        cardMsg.id = newPeerMessageId();
    }
    if(quote){
        cardMsg.quote = quote;
    }
    messagesData.push(cardMsg);
    await saveData("messages","all",messagesData);
    try{
        appendMessage(cardMsg);//2.9 只追加这一条，不再重绘全部历史消息
    }catch(error){
        console.error(isLenormand ? "雷诺曼卡渲染失败" : "塔罗卡渲染失败", error);//同上：渲染异常不拖累这一批的通知
    }
}

//抽塔罗牌：保留原入口，内部转到共用的抽卡逻辑
async function drawTarotCard(card,fragmentId,proactive) {
    return drawDeckCard(card, "tarot", fragmentId, proactive);
}
