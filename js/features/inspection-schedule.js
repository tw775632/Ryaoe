// ===== 3.36 查岗第二轮：本地排期 / 抽卡 / 弹窗 / 聊天留痕 =====
// 本轮只做「App 开着时的本地排期与判定」，云端推送留到第三轮。
// 三类弹窗：报备 / 检查 / 思念的呼唤（情话、催回复）；同一时间只弹一个，按队列排队。
// 抽卡：地点卡里抽 1 个地点 + 该卡 1 条行为，再配 1 张情绪字卡当心情。
// 聊天留痕：peer 左、user 右的普通气泡，复用 appendMessage；
// 需要时再走一次 scheduleReplyBatch（和普通聊天同一条回复队列，不另开一套）。

// ---- 时段：早 8–12 / 午 14–17:30 / 晚 19–23 ----
// endInclusive 只给午段用：17:30 这个 5 分钟整点算在时段内
const INSPECTION_WINDOWS = [
    { key:"morning", startMinute:8 * 60, endMinute:12 * 60, endInclusive:false },
    { key:"noon", startMinute:14 * 60, endMinute:17 * 60 + 30, endInclusive:true },
    { key:"evening", startMinute:19 * 60, endMinute:23 * 60, endInclusive:false },
];
// 检查：peer 最后一条消息之后 30 分钟起判，每 15 分钟一次，90 分钟必中
const INSPECTION_CHECK_MINUTES = [30, 45, 60, 75, 90];
const INSPECTION_CHECK_RATE = 0.5;
// 思念的呼唤：跟着检查一起排，但要等 10 分钟，避免两张弹窗同时出现
const INSPECTION_CALL_DELAY_MS = 10 * 60 * 1000;
// 催回复按钮：长按 1 秒才生效
const INSPECTION_HOLD_MS = 1000;
// 定时器：20 秒看一次；报备 / 检查都按「到点 + 宽限」判定
const INSPECTION_TICK_MS = 20 * 1000;
const INSPECTION_REPORT_GRACE_MS = 10 * 60 * 1000;
const INSPECTION_CHECK_GRACE_MS = 5 * 60 * 1000;
const INSPECTION_CALL_GRACE_MS = 5 * 60 * 1000;
// 本机记录：报备今天哪几格已经用过；思念的呼唤还没到点的时刻
const INSPECTION_REPORT_FIRED_KEY = "inspectionReportFired";
const INSPECTION_PENDING_CALL_KEY = "inspectionPendingCalls";

// ---- 内存状态 ----
let inspectionPlanCache = { date:"", plan:[] };//报备计划按日期缓存，日期种子固定，不重复算
let inspectionFiredDate = "";//报备已用记录属于哪一天
let inspectionFiredKeys = {};//{ morning:true, noon:true }
let inspectionCheckAnchor = 0;//检查链的锚点：peer 最后一条消息的时刻
let inspectionCheckTried = {};//已经判过的分钟档位，避免同一档反复掷
let inspectionPendingCalls = null;//思念的呼唤待触发时刻数组（毫秒），懒加载
let inspectionQueue = [];//弹窗队列：同一时间只弹一个
let inspectionOpenEvent = null;//当前正在弹的那一张；空表示没有
let inspectionBusy = false;//留痕 / 回复落地期间挡住重入
let inspectionHoldCleanups = [];//长按的取消函数，关弹窗时统一清掉
let inspectionPopupRetryTimer = null;//别的弹窗 / 来电占着时的重试计时
let inspectionStarted = false;
let inspectionTimer = null;
let inspectionKickTimer = null;

// ---- 种子随机：同一天刷新多少次，报备计划都一样 ----
function inspectionHashSeed(text){
    let hash = 2166136261 >>> 0;
    const str = String(text || "");
    for(let i = 0; i < str.length; i++){
        hash ^= str.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
}

// mulberry32：返回 0–1 的随机数，种子固定则序列固定
function inspectionRng(seedText){
    let state = inspectionHashSeed(seedText) || 1;
    return function(){
        state = (state + 0x6D2B79F5) >>> 0;
        let value = state;
        value = Math.imul(value ^ (value >>> 15), value | 1);
        value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
        return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    };
}

// ---- 日期与时段小工具 ----
function inspectionDateKey(date){
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return date.getFullYear() + "-" + month + "-" + day;
}

//当前时刻落在哪个时段；不在三个时段内返回 null
function inspectionWindowAt(date){
    const minutes = date.getHours() * 60 + date.getMinutes();
    for(let i = 0; i < INSPECTION_WINDOWS.length; i++){
        const win = INSPECTION_WINDOWS[i];
        const inRange = win.endInclusive
            ? (minutes >= win.startMinute && minutes <= win.endMinute)
            : (minutes >= win.startMinute && minutes < win.endMinute);
        if(inRange){
            return win;
        }
    }
    return null;
}

//当天零点毫秒：报备的「第几分钟」要落到具体日期上
function inspectionDayStartMs(date){
    return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

//一个时段里随机取一个 5 分钟整点（早 / 晚不含结束点，午段含 17:30）
function inspectionReportSlotMinute(win, rng){
    const steps = Math.floor((win.endMinute - win.startMinute) / 5) + (win.endInclusive ? 1 : 0);
    return win.startMinute + Math.floor(rng() * steps) * 5;
}

//日期种子 → 当天报备计划：总次数 0–3，再选哪几个时段、每段第几分钟
function inspectionReportPlanFor(dateKey){
    if(inspectionPlanCache.date === dateKey){
        return inspectionPlanCache.plan;
    }
    const rng = inspectionRng("inspection-report|" + dateKey);
    const total = Math.floor(rng() * 4);//0 / 1 / 2 / 3
    const order = [0, 1, 2];
    for(let i = order.length - 1; i > 0; i--){//洗时段顺序，取前 total 个
        const j = Math.floor(rng() * (i + 1));
        const tmp = order[i];
        order[i] = order[j];
        order[j] = tmp;
    }
    const plan = [];
    for(let i = 0; i < total; i++){
        const win = INSPECTION_WINDOWS[order[i]];
        plan.push({
            windowKey: win.key,
            minutes: inspectionReportSlotMinute(win, rng),
        });
    }
    plan.sort(function(a, b){ return a.minutes - b.minutes; });
    inspectionPlanCache = { date:dateKey, plan:plan };
    return plan;
}

// ---- 报备已用记录（本机 localStorage，按日期重置） ----
function inspectionLoadReportFired(dateKey){
    if(inspectionFiredDate === dateKey){
        return inspectionFiredKeys;
    }
    inspectionFiredDate = dateKey;
    inspectionFiredKeys = {};
    try{
        const raw = localStorage.getItem(INSPECTION_REPORT_FIRED_KEY);
        const data = raw ? JSON.parse(raw) : null;
        if(data && data.date === dateKey && Array.isArray(data.keys)){
            data.keys.forEach(function(key){
                inspectionFiredKeys[key] = true;
            });
        }
    }catch(error){
        //读不到就按空记录走，不影响当天其它弹窗
    }
    return inspectionFiredKeys;
}

function inspectionSaveReportFired(){
    try{
        localStorage.setItem(INSPECTION_REPORT_FIRED_KEY, JSON.stringify({
            date:inspectionFiredDate,
            keys:Object.keys(inspectionFiredKeys),
        }));
    }catch(error){
        //存不下只影响刷新后的去重，不阻塞弹窗
    }
}

function inspectionMarkReportFired(dateKey, windowKey){
    inspectionLoadReportFired(dateKey);
    inspectionFiredKeys[windowKey] = true;
    inspectionSaveReportFired();
}

// ---- 思念的呼唤待触发时刻（本机 localStorage） ----
function inspectionLoadPendingCalls(){
    if(Array.isArray(inspectionPendingCalls)){
        return inspectionPendingCalls;
    }
    let list = [];
    try{
        const raw = localStorage.getItem(INSPECTION_PENDING_CALL_KEY);
        const data = raw ? JSON.parse(raw) : null;
        if(Array.isArray(data)){
            list = data.filter(function(at){ return typeof at === "number" && isFinite(at); });
        }
    }catch(error){
        list = [];
    }
    inspectionPendingCalls = list;
    return list;
}

function inspectionSavePendingCalls(list){
    inspectionPendingCalls = list;
    try{
        localStorage.setItem(INSPECTION_PENDING_CALL_KEY, JSON.stringify(list));
    }catch(error){
        //同上：只影响刷新后的续排
    }
}

//把一次「思念的呼唤」排到 at 毫秒；无上限，但只保留最近 50 条防止异常堆积
function inspectionQueueCall(atMs){
    const list = inspectionLoadPendingCalls();
    if(list.length >= 50){
        list.shift();
    }
    list.push(atMs);
    inspectionSavePendingCalls(list);
}

// ---- 抽卡：地点 + 行为 + 心情 ----
//地点卡里必须有至少一条行为、情绪字卡里必须有至少一张，抽不齐就返回空串（这一次不弹）
function inspectionDrawTrio(){
    if(typeof inspectionCardsInGroup !== "function" || typeof pickEmotionCardSnapshot !== "function"){
        return "";
    }
    const places = inspectionCardsInGroup("地点").filter(function(card){
        return card && Array.isArray(card.actions) && card.actions.length > 0;
    });
    if(places.length === 0){
        return "";
    }
    const mood = pickEmotionCardSnapshot("emotion");
    if(!mood || typeof mood.text !== "string" || mood.text === ""){
        return "";
    }
    const place = places[Math.floor(Math.random() * places.length)];
    const action = place.actions[Math.floor(Math.random() * place.actions.length)];
    return place.name + " · " + action.text + " · " + mood.text;
}

//情话：从「情话」栏抽一句
function inspectionDrawSweetText(){
    if(typeof inspectionCardsInGroup !== "function"){
        return "";
    }
    const cards = inspectionCardsInGroup("情话").filter(function(card){
        return card && typeof card.text === "string" && card.text !== "";
    });
    if(cards.length === 0){
        return "";
    }
    return cards[Math.floor(Math.random() * cards.length)].text;
}

//催回复：从「互动」栏抽最多三条，随机标一张「最喜欢」
function inspectionDrawUrgeOptions(){
    if(typeof inspectionCardsInGroup !== "function"){
        return null;
    }
    const pool = inspectionCardsInGroup("互动").filter(function(card){
        return card && typeof card.text === "string" && card.text !== "";
    }).map(function(card){
        return card.text;
    });
    if(pool.length === 0){
        return null;
    }
    for(let i = pool.length - 1; i > 0; i--){
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = pool[i];
        pool[i] = pool[j];
        pool[j] = tmp;
    }
    const options = pool.slice(0, Math.min(3, pool.length));
    return {
        options:options,
        favoriteIndex:Math.floor(Math.random() * options.length),
    };
}

//情话 / 催回复随机取一种；选中的那种没内容就换另一种，两边都没有返回 null
function inspectionDrawCallEvent(){
    const preferSweet = Math.random() < 0.5;
    const buildSweet = function(){
        const text = inspectionDrawSweetText();
        return text === "" ? null : { type:"sweet", text:text };
    };
    const buildUrge = function(){
        const urge = inspectionDrawUrgeOptions();
        if(!urge){
            return null;
        }
        return { type:"urge", options:urge.options, favoriteIndex:urge.favoriteIndex };
    };
    if(preferSweet){
        return buildSweet() || buildUrge();
    }
    return buildUrge() || buildSweet();
}

// ---- 排期判定 ----
//peer 最后一条消息的时刻（跳过没有时间的脏数据）；没有 peer 消息返回 0
function inspectionLastPeerMessageMs(){
    if(typeof messagesData === "undefined" || !Array.isArray(messagesData)){
        return 0;
    }
    for(let i = messagesData.length - 1; i >= 0; i--){
        const msg = messagesData[i];
        if(!msg || msg.who !== "peer"){
            continue;
        }
        const date = typeof parseMsgTime === "function" ? parseMsgTime(msg.time) : null;
        if(date){
            return date.getTime();
        }
    }
    return 0;
}

//报备：只在三个时段内判；当天每格至多用一次，过了宽限就作废
function inspectionRunReport(now){
    if(!inspectionWindowAt(now)){
        return;
    }
    const nowMs = now.getTime();
    const dateKey = inspectionDateKey(now);
    const fired = inspectionLoadReportFired(dateKey);
    const plan = inspectionReportPlanFor(dateKey);
    const dayStart = inspectionDayStartMs(now);
    for(let i = 0; i < plan.length; i++){
        const slot = plan[i];
        if(fired[slot.windowKey]){
            continue;
        }
        const due = dayStart + slot.minutes * 60 * 1000;
        if(nowMs < due){
            continue;
        }
        //超过宽限还没弹：这一格作废，不补一张「两小时前的报备」
        if(nowMs - due > INSPECTION_REPORT_GRACE_MS){
            inspectionMarkReportFired(dateKey, slot.windowKey);
            continue;
        }
        const trio = inspectionDrawTrio();
        inspectionMarkReportFired(dateKey, slot.windowKey);//抽不出来也算这格用过，避免每 20 秒重试
        if(trio !== ""){
            inspectionEnqueueEvent({ type:"report", trio:trio, at:nowMs });
        }
        return;//一轮最多排一张报备
    }
}

//检查：锚在 peer 最后一条消息上；时段外只记档不弹；90 分钟那一档必中
function inspectionRunCheck(now){
    const anchor = inspectionLastPeerMessageMs();
    if(anchor !== inspectionCheckAnchor){
        inspectionCheckAnchor = anchor;
        inspectionCheckTried = {};
    }
    if(!anchor){
        return;
    }
    const nowMs = now.getTime();
    const inWindow = !!inspectionWindowAt(now);
    for(let i = 0; i < INSPECTION_CHECK_MINUTES.length; i++){
        const offset = INSPECTION_CHECK_MINUTES[i];
        const due = anchor + offset * 60 * 1000;
        if(nowMs < due){
            break;
        }
        if(inspectionCheckTried[offset]){
            continue;
        }
        inspectionCheckTried[offset] = true;
        if(!inWindow){
            continue;//时段外判到也不弹，这一档直接作废
        }
        if(nowMs - due > INSPECTION_CHECK_GRACE_MS){
            continue;//App 不在 / 定时器被压太久，错过就跳过
        }
        const mustHit = offset === 90;
        if(!mustHit && Math.random() >= INSPECTION_CHECK_RATE){
            continue;
        }
        const trio = inspectionDrawTrio();
        if(trio === ""){
            continue;
        }
        inspectionEnqueueEvent({ type:"check", trio:trio, at:nowMs });
        inspectionQueueCall(nowMs + INSPECTION_CALL_DELAY_MS);//思念的呼唤延后 10 分钟
        return;//一轮最多一张检查
    }
}

//思念的呼唤：到点且还在时段内才弹；错过宽限就作废
function inspectionRunCalls(now){
    const list = inspectionLoadPendingCalls();
    if(list.length === 0){
        return;
    }
    const nowMs = now.getTime();
    const inWindow = !!inspectionWindowAt(now);
    const remain = [];
    list.forEach(function(at){
        if(nowMs < at){
            remain.push(at);
            return;
        }
        if(nowMs - at > INSPECTION_CALL_GRACE_MS){
            return;
        }
        if(!inWindow){
            return;
        }
        const event = inspectionDrawCallEvent();
        if(event){
            inspectionEnqueueEvent(event);
        }
    });
    if(remain.length !== list.length){
        inspectionSavePendingCalls(remain);
    }
}

//排期总入口：报备 → 检查 → 思念的呼唤 → 看队列要不要弹
function inspectionTick(nowMs){
    const now = new Date(typeof nowMs === "number" ? nowMs : Date.now());
    inspectionRunReport(now);
    inspectionRunCheck(now);
    inspectionRunCalls(now);
    inspectionShowNextPopup();
}

// ---- 弹窗队列 ----
function inspectionEnqueueEvent(event){
    if(!event){
        return;
    }
    inspectionQueue.push(event);
    inspectionShowNextPopup();
}

//别的弹窗 / 来电 / 大图 / 拍一拍面板占着时先等，别叠在一起；每 3 秒再看一眼
function inspectionOtherOverlayBusy(){
    if(typeof isPeerCallBusy === "function" && isPeerCallBusy()){
        return true;
    }
    const masks = document.querySelectorAll(".modalMask.show");
    for(let i = 0; i < masks.length; i++){
        if(masks[i].id !== "inspectionModal"){
            return true;
        }
    }
    const viewer = document.getElementById("imageViewer");
    if(viewer && viewer.classList.contains("show")){
        return true;
    }
    const patPanel = document.getElementById("patPanel");
    if(patPanel && patPanel.classList.contains("show")){
        return true;
    }
    return false;
}

function inspectionSchedulePopupRetry(){
    if(inspectionPopupRetryTimer){
        clearTimeout(inspectionPopupRetryTimer);
    }
    inspectionPopupRetryTimer = setTimeout(function(){
        inspectionPopupRetryTimer = null;
        inspectionShowNextPopup();
    }, 3000);
}

//从队头取一张能弹的：不在时段内的直接丢掉；手动预览的 force 不按时段限制
function inspectionShowNextPopup(){
    if(inspectionOpenEvent || inspectionBusy || inspectionQueue.length === 0){
        return;
    }
    if(inspectionOtherOverlayBusy()){
        inspectionSchedulePopupRetry();
        return;
    }
    const now = new Date();
    while(inspectionQueue.length > 0){
        const event = inspectionQueue.shift();
        if(!event.force && !inspectionWindowAt(now)){
            continue;
        }
        inspectionOpenEvent = event;
        inspectionRenderEvent(event);
        return;
    }
}

// ---- 弹窗外壳 ----
function inspectionBuildHead(title){
    const head = document.createElement("div");
    head.className = "dlg-head";
    const titleEl = document.createElement("div");
    titleEl.className = "dlg-title";
    titleEl.textContent = title;
    head.appendChild(titleEl);
    return head;
}

function inspectionBuildButton(text, extraClass){
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn-text" + (extraClass ? " " + extraClass : "");
    btn.textContent = text;
    return btn;
}

function inspectionBuildBody(){
    const body = document.createElement("div");
    body.className = "dlg-body";
    return body;
}

function inspectionBuildFoot(){
    const foot = document.createElement("div");
    foot.className = "dlg-foot";
    return foot;
}

function inspectionBuildTrip(text){
    const trip = document.createElement("p");
    trip.className = "inspectionTrip";
    trip.textContent = text;
    return trip;
}

function inspectionBuildInput(placeholder){
    const input = document.createElement("input");
    input.type = "text";
    input.className = "inspectionInput";
    input.placeholder = placeholder || "写点什么…";
    return input;
}

function inspectionPeerTitle(suffix){
    return displayNameOf("peer") + " " + suffix;
}

//统一挂到全局壳里：清空 → 重建 → 补图标 → 显示
function inspectionRenderEvent(event){
    const dialog = document.getElementById("inspectionDialog");
    const mask = document.getElementById("inspectionModal");
    if(!dialog || !mask){
        inspectionOpenEvent = null;
        return;
    }
    inspectionHoldCleanups.forEach(function(cleanup){
        cleanup();
    });
    inspectionHoldCleanups = [];
    dialog.innerHTML = "";
    if(event.type === "report"){
        inspectionRenderReport(dialog, event);
    }else if(event.type === "check"){
        inspectionRenderCheck(dialog, event);
    }else if(event.type === "sweet"){
        inspectionRenderSweet(dialog, event);
    }else if(event.type === "urge"){
        inspectionRenderUrge(dialog, event);
    }
    hydrateIcons(dialog);
    checkIcons();
    mask.classList.add("show");
    mask.setAttribute("aria-hidden", "false");
}

function inspectionClosePopup(){
    inspectionHoldCleanups.forEach(function(cleanup){
        cleanup();
    });
    inspectionHoldCleanups = [];
    const mask = document.getElementById("inspectionModal");
    const dialog = document.getElementById("inspectionDialog");
    if(mask){
        mask.classList.remove("show");
        mask.setAttribute("aria-hidden", "true");
    }
    if(dialog){
        dialog.innerHTML = "";
    }
    inspectionOpenEvent = null;
}

// ---- 报备弹窗 ----
function inspectionRenderReport(dialog, event){
    const head = inspectionBuildHead(inspectionPeerTitle("向你报备了一条行程"));
    const body = inspectionBuildBody();
    body.appendChild(inspectionBuildTrip(event.trio));
    const foot = inspectionBuildFoot();
    const row = document.createElement("div");
    row.className = "btn-row";
    const readBtn = inspectionBuildButton("已阅");
    const leaveBtn = inspectionBuildButton("留言");
    readBtn.addEventListener("click", function(){
        inspectionReportRead(event);
    });
    leaveBtn.addEventListener("click", function(){
        inspectionEnterReportLeave(event, body, row);
    });
    row.appendChild(readBtn);
    row.appendChild(leaveBtn);
    foot.appendChild(row);
    dialog.appendChild(head);
    dialog.appendChild(body);
    dialog.appendChild(foot);
}

//已阅：peer 报备气泡 + user「我知道了」，不再触发回复
function inspectionReportRead(event){
    if(inspectionBusy){
        return;
    }
    inspectionCommit(event, [
        { who:"peer", text:event.trio },
        { who:"user", text:"我知道了" },
    ], false);
}

//留言态：按钮上方浮出输入框，两个键换成 取消 / 发送
function inspectionEnterReportLeave(event, body, row){
    const field = document.createElement("div");
    field.className = "inspectionLeaveField";
    const input = inspectionBuildInput();
    field.appendChild(input);
    body.appendChild(field);

    while(row.firstChild){
        row.removeChild(row.firstChild);
    }
    const cancelBtn = inspectionBuildButton("取消");
    const sendBtn = inspectionBuildButton("发送");
    const submit = function(){
        const text = input.value.trim();
        if(text === ""){
            input.focus();
            return;
        }
        inspectionCommit(event, [
            { who:"peer", text:event.trio },
            { who:"user", text:text },
        ], true);
    };
    cancelBtn.addEventListener("click", function(){
        inspectionRenderEvent(event);//回到默认的「已阅 / 留言」
    });
    sendBtn.addEventListener("click", submit);
    input.addEventListener("keydown", function(e){
        if(e.key === "Enter" && !e.isComposing){
            e.preventDefault();
            submit();
        }
    });
    row.appendChild(cancelBtn);
    row.appendChild(sendBtn);
    input.focus();
}

// ---- 检查弹窗 ----
function inspectionRenderCheck(dialog, event){
    const head = inspectionBuildHead(inspectionPeerTitle("想知道你在做什么"));
    const body = inspectionBuildBody();
    body.appendChild(inspectionBuildTrip(event.trio));
    const foot = inspectionBuildFoot();

    const inline = document.createElement("div");
    inline.className = "inspectionInline";
    const input = inspectionBuildInput();
    const leaveBtn = inspectionBuildButton("留言");
    leaveBtn.disabled = true;
    const submit = function(){
        if(inspectionBusy){
            return;
        }
        const text = input.value.trim();
        if(text === ""){
            input.focus();
            return;
        }
        inspectionCommit(event, [
            { who:"peer", text:event.trio },
            { who:"user", text:text },
        ], true);
    };
    input.addEventListener("input", function(){
        leaveBtn.disabled = input.value.trim() === "";
    });
    input.addEventListener("keydown", function(e){
        if(e.key === "Enter" && !e.isComposing){
            e.preventDefault();
            submit();
        }
    });
    leaveBtn.addEventListener("click", submit);
    inline.appendChild(input);
    inline.appendChild(leaveBtn);

    const skipBtn = document.createElement("button");
    skipBtn.type = "button";
    skipBtn.className = "inspectionSkip";
    skipBtn.textContent = "稍后再说";
    skipBtn.addEventListener("click", function(){
        inspectionCheckLater(event);
    });

    foot.appendChild(inline);
    foot.appendChild(skipBtn);
    dialog.appendChild(head);
    dialog.appendChild(body);
    dialog.appendChild(foot);
}

//稍后再说：固定三条气泡，不再额外触发回复
function inspectionCheckLater(event){
    if(inspectionBusy){
        return;
    }
    inspectionCommit(event, [
        { who:"peer", text:event.trio },
        { who:"user", text:"现在忙，待会再告诉你" },
        { who:"peer", text:"我等着你，记得回复哦" },
    ], false);
}

// ---- 情话弹窗 ----
function inspectionRenderSweet(dialog, event){
    const head = inspectionBuildHead(inspectionPeerTitle("有一句话想对你说"));
    const body = inspectionBuildBody();
    const quote = document.createElement("p");
    quote.className = "inspectionQuote";
    quote.textContent = event.text;
    body.appendChild(quote);

    const foot = inspectionBuildFoot();
    const row = document.createElement("div");
    row.className = "btn-row";
    const heartBtn = document.createElement("button");
    heartBtn.type = "button";
    heartBtn.className = "btn-icon inspectionHeartBtn";
    heartBtn.setAttribute("aria-label", "收下这句情话");
    const icon = document.createElement("span");
    icon.className = "btnIcon";
    icon.setAttribute("data-icon", "heart");
    heartBtn.appendChild(icon);
    heartBtn.addEventListener("click", function(){
        inspectionSweetAccept(event);
    });
    row.appendChild(heartBtn);
    foot.appendChild(row);
    dialog.appendChild(head);
    dialog.appendChild(body);
    dialog.appendChild(foot);
}

//收下情话：peer 情话气泡 + user「❤️」，再触发一次回复
function inspectionSweetAccept(event){
    if(inspectionBusy){
        return;
    }
    inspectionCommit(event, [
        { who:"peer", text:event.text },
        { who:"user", text:"❤️" },
    ], true);
}

// ---- 催回复弹窗 ----
function inspectionRenderUrge(dialog, event){
    const head = inspectionBuildHead(inspectionPeerTitle("想要和你继续聊天"));
    const body = inspectionBuildBody();//mock 里这一块是空的，只负责和标题拉开距离
    const foot = inspectionBuildFoot();
    const stack = document.createElement("div");
    stack.className = "btn-row btn-row--stack inspectionUrgeStack";

    event.options.forEach(function(optionText, index){
        const hold = document.createElement("div");
        hold.className = "inspectionHold";
        const btn = inspectionBuildButton(optionText);
        hold.appendChild(btn);
        stack.appendChild(hold);
        inspectionBindLongPress(hold, btn, event, optionText, index === event.favoriteIndex);
    });

    foot.appendChild(stack);
    dialog.appendChild(head);
    dialog.appendChild(body);
    dialog.appendChild(foot);
}

//长按 1 秒：按下冒爱心泡，满 1 秒生效；松手 / 划走都取消
function inspectionBindLongPress(hold, button, event, optionText, isFavorite){
    let timer = null;
    let hearts = null;
    let done = false;

    const clearHearts = function(){
        if(hearts && hearts.parentNode){
            hearts.parentNode.removeChild(hearts);
        }
        hearts = null;
    };
    const cancel = function(){
        if(done){
            return;
        }
        if(timer){
            clearTimeout(timer);
            timer = null;
        }
        hold.classList.remove("is-pressed");
        clearHearts();
    };
    const finish = function(){
        if(done){
            return;
        }
        done = true;
        if(timer){
            clearTimeout(timer);
            timer = null;
        }
        hold.classList.remove("is-pressed");
        inspectionUrgeChoose(event, optionText);
    };
    const start = function(ev){
        if(done || inspectionBusy){
            return;
        }
        if(ev && ev.button !== undefined && ev.button !== 0){
            return;
        }
        if(ev && ev.cancelable){
            ev.preventDefault();//长按不选中文字、不弹系统菜单
        }
        hold.classList.add("is-pressed");
        hearts = inspectionBuildHearts(isFavorite);
        hold.appendChild(hearts);
        hydrateIcons(hearts);
        timer = setTimeout(finish, INSPECTION_HOLD_MS);
    };

    button.addEventListener("pointerdown", start);
    button.addEventListener("pointerup", cancel);
    button.addEventListener("pointercancel", cancel);
    button.addEventListener("contextmenu", function(ev){
        ev.preventDefault();
    });
    document.addEventListener("pointerup", cancel);
    inspectionHoldCleanups.push(function(){
        cancel();
        document.removeEventListener("pointerup", cancel);
    });
}

//爱心泡：普通卡冒一颗；「最喜欢」那张冒一堆（主泡 + 四颗小的）
function inspectionBuildHearts(isFavorite){
    const wrap = document.createElement("div");
    wrap.className = "inspectionHearts";
    wrap.setAttribute("aria-hidden", "true");
    const classes = isFavorite ? ["h-a", "h-b", "h-c", "h-d", "h-e"] : ["h-a"];
    classes.forEach(function(cls, index){
        const bubble = document.createElement("span");
        bubble.className = "inspectionHeartBubble " + cls + (index === 0 ? " is-main" : "");
        const icon = document.createElement("span");
        icon.className = "btnIcon";
        icon.setAttribute("data-icon", "heart");
        bubble.appendChild(icon);
        wrap.appendChild(bubble);
    });
    return wrap;
}

//长按生效：peer「快回来陪我聊天」+ user「来了来了」，再触发一次回复
function inspectionUrgeChoose(event, optionText){
    if(inspectionBusy){
        return;
    }
    inspectionCommit(event, [
        { who:"peer", text:"快回来陪我聊天" },
        { who:"user", text:"来了来了" },
    ], true);
}

// ---- 落地：留痕 + 可选的一次 peer 回复 ----
async function inspectionPushBubbles(items){
    if(!Array.isArray(items) || items.length === 0){
        return;
    }
    if(typeof waitMessagesReady === "function"){
        await waitMessagesReady();//启动窗口里别用空数组覆盖历史
    }
    for(let i = 0; i < items.length; i++){
        const msg = {
            who:items[i].who,
            text:items[i].text,
            time:new Date().toLocaleString(),
        };
        messagesData.push(msg);
        await saveData("messages", "all", messagesData);
        try{
            appendMessage(msg);
        }catch(error){
            console.error("查岗留痕渲染失败", error);
        }
    }
}

//触发一次 peer 回复：和普通聊天共用回复队列、延时与抽卡池
function inspectionPeerReplyOnce(){
    if(typeof pickReplies !== "function" || typeof scheduleReplyBatch !== "function"){
        return false;
    }
    const items = pickReplies(1);
    if(!Array.isArray(items) || items.length === 0){
        return false;
    }
    scheduleReplyBatch(items);
    return true;
}

//关弹窗 → 写气泡 → 需要时回一次；统一挡住重入，结束后看下一张
async function inspectionCommit(event, bubbles, needReply){
    if(inspectionBusy){
        return;
    }
    inspectionBusy = true;
    inspectionClosePopup();
    try{
        await inspectionPushBubbles(bubbles);
        if(needReply){
            inspectionPeerReplyOnce();
        }
    }catch(error){
        console.error("查岗弹窗留痕失败", error);
    }finally{
        inspectionBusy = false;
        inspectionShowNextPopup();
    }
}

// ---- 启动与生命周期 ----
function startInspectionScheduler(){
    if(inspectionStarted){
        return;
    }
    inspectionStarted = true;
    //启动流程里还有备份提醒等弹窗，先等 2 秒再判第一轮
    inspectionKickTimer = setTimeout(function(){
        inspectionKickTimer = null;
        inspectionTick();
    }, 2000);
    inspectionTimer = setInterval(function(){
        inspectionTick();
    }, INSPECTION_TICK_MS);
}

function stopInspectionScheduler(){
    inspectionStarted = false;
    if(inspectionTimer){
        clearInterval(inspectionTimer);
        inspectionTimer = null;
    }
    if(inspectionKickTimer){
        clearTimeout(inspectionKickTimer);
        inspectionKickTimer = null;
    }
    if(inspectionPopupRetryTimer){
        clearTimeout(inspectionPopupRetryTimer);
        inspectionPopupRetryTimer = null;
    }
}

document.addEventListener("visibilitychange", function(){
    if(document.visibilityState === "visible"){
        if(!inspectionStarted){
            startInspectionScheduler();
        }else{
            inspectionTick();//后台回来补算一次，过期的不连环补
        }
    }
});
window.addEventListener("pageshow", function(){
    if(!inspectionStarted){
        startInspectionScheduler();
    }else{
        inspectionTick();
    }
});
window.addEventListener("pagehide", function(){
    stopInspectionScheduler();
});

// ---- 实机验收入口：控制台 inspectionPreviewPopup("report" / "check" / "sweet" / "urge") ----
// 只用于手动预览，force 让它不受时段限制；不会写排期记录，也不影响正常判定
function inspectionPreviewPopup(kind){
    if(kind === "report" || kind === "check"){
        const trio = inspectionDrawTrio();
        if(trio === ""){
            console.warn("查岗预览：地点卡 / 行为 / 情绪字卡不齐，抽不出内容");
            return false;
        }
        inspectionEnqueueEvent({ type:kind, trio:trio, at:Date.now(), force:true });
        return true;
    }
    if(kind === "sweet"){
        const text = inspectionDrawSweetText();
        if(text === ""){
            console.warn("查岗预览：情话栏还没有卡");
            return false;
        }
        inspectionEnqueueEvent({ type:"sweet", text:text, at:Date.now(), force:true });
        return true;
    }
    if(kind === "urge"){
        const urge = inspectionDrawUrgeOptions();
        if(!urge){
            console.warn("查岗预览：互动栏还没有卡");
            return false;
        }
        inspectionEnqueueEvent({ type:"urge", options:urge.options, favoriteIndex:urge.favoriteIndex, at:Date.now(), force:true });
        return true;
    }
    return false;
}
