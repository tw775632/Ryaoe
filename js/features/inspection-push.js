/* ===== 3.37 查岗 B 路：/schedule 云端任务 + 打开兑现 =====
   目标：三条查岗都走 worker/peer-push.js 的通用 /schedule，App 没开也能收到推送；
   打开 App / 点通知后，按同一份任务台账兑现成弹窗。
   3.38 起再加一条铁律：同一类（报备 / 检查 / 情话 / 催回复）只登记一条——
   这一类有未处理的（弹着 / 排队 / 到点还没兑现）就一条都不登记，已登记的到点也撤掉。
   这个文件只做四件事：
     1) 把「报备时刻 / 检查五档 / 思念延后 10 分钟」算成候选任务；
     2) 按「系统通知」三条开关登记 / 注销云端 job（关掉就逐条 DELETE）；
     3) 本地兑现任务后立刻撤掉云端那条，避免多一条横幅；
     4) 维护本机台账，保证同一条任务只登记一次、只弹一次。
   Worker 只认 id / type / dueAt / repeat / title / body / extra，业务语义全在 extra 里。 */

const INSPECTION_PUSH_DAYS = 3;//报备滚动登记今天起 3 天（含今天）
const INSPECTION_PUSH_TYPE = "inspection";//Worker 只透传，用来在日志里认出这批推送
const INSPECTION_PUSH_LEDGER_KEY = "inspectionPushJobs";//本机台账：{jobs:[{id, kind, at}]}
const INSPECTION_PUSH_TICK_MS = 30000;//30 秒对齐一次：开关 / 文案 / 锚点变化都能跟上
const INSPECTION_PUSH_TITLES = {
    report:"报备提醒",
    check:"检查提醒",
    missing:"思念提醒",
};

let inspectionPushStarted = false;
let inspectionPushTimer = null;
let inspectionPushChain = Promise.resolve();//串行队列：登记 / 注销挨着触发时避免台账互相覆盖
let inspectionPushPeerTimer = null;//peer 消息防抖：一批回复只同步最后那一次
let inspectionPushUserTimer = null;//用户消息防抖：用户一开口，先把检查任务撤掉

/* ===== 小工具 ===== */
function inspectionPushNow(nowMs){
    return new Date(typeof nowMs === "number" ? nowMs : Date.now());
}

function inspectionPushSeed(text){
    let hash = 2166136261;
    const value = String(text || "");
    for(let i = 0; i < value.length; i++){
        hash ^= value.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
}

//报备 job id：日期 + 时段；同一天同一段永远同一个 id，刷新不会重复登记
function inspectionPushReportJobId(dateKey, windowKey){
    return "insp:report:" + String(dateKey).replace(/-/g, "") + ":" + windowKey;
}

//聊天顶部备注优先，没备注用 peer 的显示名；只给推送正文兜底用
function inspectionPushPeerName(){
    const remark = typeof appSettings === "object" && appSettings ? String(appSettings.peerRemark || "") : "";
    if(remark){
        return remark;
    }
    return typeof displayNameOf === "function" ? displayNameOf("peer") : "peer";
}

function inspectionPushFallbackBody(kind){
    const name = inspectionPushPeerName();
    if(kind === "report"){
        return name + " 向你报备了一条行程";
    }
    if(kind === "check"){
        return name + " 想知道你在做什么";
    }
    return name + " 想你了，回来陪陪吧";
}

//推送文案：取「系统通知」里对应条目配的文本，按 job id 固定取一条；一条都没配就用兜底句
function inspectionPushCopyFor(kind, seedText){
    let list = [];
    try{
        list = typeof systemNoticeCopies === "function" ? systemNoticeCopies(INSPECTION_ITEM_KEYS[kind]) : [];
    }catch(error){
        list = [];
    }
    const usable = Array.isArray(list) ? list.filter(function(entry){
        return entry && String(entry.text || "").trim() !== "";
    }) : [];
    if(usable.length === 0){
        return inspectionPushFallbackBody(kind);
    }
    return usable[inspectionPushSeed(seedText || kind) % usable.length].text;
}

/* ===== 本机台账：记住云端登记过哪些 job ===== */
function inspectionPushLedgerRead(){
    let ledger = null;
    try{
        const raw = localStorage.getItem(INSPECTION_PUSH_LEDGER_KEY);
        ledger = raw ? JSON.parse(raw) : null;
    }catch(error){
        ledger = null;
    }
    if(!ledger || !Array.isArray(ledger.jobs)){
        ledger = {jobs:[]};
    }
    ledger.jobs = ledger.jobs.filter(function(job){
        return job && typeof job.id === "string" && job.id !== "" && typeof job.at === "number";
    });
    return ledger;
}

function inspectionPushLedgerWrite(ledger){
    try{
        localStorage.setItem(INSPECTION_PUSH_LEDGER_KEY, JSON.stringify({
            jobs:(ledger && Array.isArray(ledger.jobs)) ? ledger.jobs : [],
        }));
    }catch(error){
        //存不了就每次重登一遍，功能不受影响
    }
}

//任务是否已经兑现过：3.36 的任务台账在 inspection-schedule.js 里，这里只做兼容兜底
function inspectionPushTaskConsumed(id){
    return typeof inspectionTaskConsumed === "function" ? inspectionTaskConsumed(id) : false;
}

/* ===== 任务 → 云端 job ===== */
function inspectionPushBuildJob(kind, id, dueAt, extra){
    return {
        id:id,
        type:INSPECTION_PUSH_TYPE,
        dueAt:dueAt,
        repeat:"none",
        title:INSPECTION_PUSH_TITLES[kind] || "查岗提醒",
        body:inspectionPushCopyFor(kind, id),
        extra:Object.assign({
            kind:"inspection",//Worker 不解析，只透传
            inspection:kind,//report / check / missing
            at:dueAt,
            //点通知回来时带参数：页面只用来识别「这次是查岗」，具体任务仍按本地台账兑现
            url:"./?inspection=" + kind + "&at=" + dueAt,
        }, extra || {}),
    };
}

//报备候选：今天起 3 天，按日期种子计划逐格算；只算将来（到点的交给本地 tick）
function inspectionPushReportCandidates(now, nowValue){
    const list = [];
    for(let i = 0; i < INSPECTION_PUSH_DAYS; i++){
        const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
        const dateKey = inspectionDateKey(day);
        inspectionReportPlanFor(dateKey).forEach(function(slot){
            if(typeof inspectionReportSlotIsFired === "function"
                && inspectionReportSlotIsFired(dateKey, slot.windowKey, nowValue)){
                return;
            }
            const at = new Date(
                day.getFullYear(),
                day.getMonth(),
                day.getDate(),
                Math.floor(slot.minutes / 60),
                slot.minutes % 60,
                0,
                0
            ).getTime();
            if(at <= nowValue + 1000){
                return;//已经到点 / 刚过点：交给本地 tick 兑现或作废，不再登记
            }
            const id = inspectionPushReportJobId(dateKey, slot.windowKey);
            if(inspectionPushTaskConsumed(id)){
                return;
            }
            list.push(inspectionPushBuildJob("report", id, at, {
                date:dateKey,
                windowKey:slot.windowKey,
            }));
        });
    }
    return list;
}

//这一类现在能不能登记新任务：已经有没处理的（弹着 / 排队 / 到点还没兑现）就一条都不登
function inspectionPushClassBlocked(cls, nowValue){
    if(typeof inspectionClassPendingInApp === "function" && inspectionClassPendingInApp(cls)){
        return true;
    }
    if(typeof inspectionClassPendingDue === "function" && inspectionClassPendingDue(cls, nowValue)){
        return true;
    }
    return false;
}

//同一类只保留最早的一条：推出去没人处理，这一类就不再有下一条
function inspectionPushPickPerClass(groups, nowValue){
    const jobs = [];
    (groups || []).forEach(function(group){
        if(!group || !Array.isArray(group.jobs) || group.jobs.length === 0){
            return;
        }
        if(inspectionPushClassBlocked(group.cls, nowValue)){
            return;
        }
        const sorted = group.jobs.slice().sort(function(a, b){
            return a.dueAt - b.dueAt;
        });
        jobs.push(sorted[0]);
    });
    return jobs;
}

//这一轮该登记哪些 job：四类各自最多一条；已兑现 / 已过 / 开关关掉 / 抽不卡的一律不登记
function inspectionPushDesiredJobs(nowMs){
    const now = inspectionPushNow(nowMs);
    const nowValue = now.getTime();
    const groups = [];
    const hasTrio = typeof inspectionDrawTrio === "function" && inspectionDrawTrio() !== "";

    if(inspectionItemEnabled("report") && hasTrio){
        groups.push({ cls:"report", jobs:inspectionPushReportCandidates(now, nowValue) });
    }

    //检查 / 思念：任务来自 inspection-schedule.js 的同一份台账
    const checkTasks = typeof inspectionCheckTasks === "function" ? inspectionCheckTasks() : [];
    if(inspectionItemEnabled("check") && hasTrio){
        const list = [];
        checkTasks.forEach(function(task){
            if(task.at <= nowValue + 1000 || inspectionPushTaskConsumed(task.id)){
                return;
            }
            list.push(inspectionPushBuildJob("check", task.id, task.at, {
                anchor:task.anchor,
                offset:task.offset,
            }));
        });
        groups.push({ cls:"check", jobs:list });
    }
    if(inspectionItemEnabled("missing") && typeof inspectionMissingTasks === "function"){
        const callJobs = { sweet:[], urge:[] };
        inspectionMissingTasks(checkTasks).forEach(function(task){
            if(task.at <= nowValue + 1000 || inspectionPushTaskConsumed(task.id)){
                return;
            }
            const cls = task.variant === "urge" ? "urge" : "sweet";
            callJobs[cls].push(inspectionPushBuildJob("missing", task.id, task.at, {
                anchor:task.anchor,
                offset:task.offset,
                checkAt:task.at - INSPECTION_CALL_DELAY_MS,
                variant:cls,
            }));
        });
        groups.push({ cls:"sweet", jobs:callJobs.sweet });
        groups.push({ cls:"urge", jobs:callJobs.urge });
    }

    return inspectionPushPickPerClass(groups, nowValue);
}

/* ===== 登记 / 注销 ===== */
//删除一组台账项：删成功才从台账划掉；失败 / 跳过就留着，下次同步再试
async function inspectionPushDeleteEntries(entries){
    const ids = {};
    (entries || []).forEach(function(entry){
        if(entry && entry.id){
            ids[entry.id] = true;
        }
    });
    if(Object.keys(ids).length === 0){
        return;
    }
    const ledger = inspectionPushLedgerRead();
    const keep = [];
    for(const job of ledger.jobs){
        if(!ids[job.id]){
            keep.push(job);
            continue;
        }
        const result = await peerPushScheduleDelete(job.id);
        if(!(result && result.ok)){
            keep.push(job);//没删掉：留着下一次再删，避免云端多一条
        }
    }
    inspectionPushLedgerWrite({jobs:keep});
}

//同步一轮：先删不再需要的（关开关 / 用户回复 / 已兑现 / 已过期），再登记新的
async function inspectionPushSyncNow(nowMs){
    if(typeof peerPushScheduleSave !== "function" || typeof peerPushScheduleDelete !== "function"){
        return;
    }
    if(typeof remindersLoaded !== "undefined" && !remindersLoaded){
        return;//提醒开关还没读出来：等 boot 里那次
    }
    //先问一次推送闸门：没开通知 / 没订阅就整轮跳过，别对每个 job 各查一次权限
    const ready = await peerPushScheduleReady();
    if(!(ready && ready.ok)){
        return;//台账留着；等用户开了推送再补登记 / 补注销
    }
    const now = inspectionPushNow(nowMs);
    const desired = inspectionPushDesiredJobs(now.getTime());
    const desiredIds = {};
    desired.forEach(function(job){
        desiredIds[job.id] = true;
    });
    const ledger = inspectionPushLedgerRead();
    const stale = ledger.jobs.filter(function(job){
        return !desiredIds[job.id];
    });
    if(stale.length > 0){
        await inspectionPushDeleteEntries(stale);
    }

    const latest = inspectionPushLedgerRead();
    const byId = {};
    latest.jobs.forEach(function(job){
        byId[job.id] = job;
    });
    for(const job of desired){
        const result = await peerPushScheduleSave(job);
        if(result && result.ok){
            byId[job.id] = {
                id:job.id,
                kind:job.extra.inspection,
                at:job.dueAt,
            };
        }
    }
    inspectionPushLedgerWrite({jobs:Object.keys(byId).map(function(id){
        return byId[id];
    })});
}

function inspectionPushSync(nowMs){
    inspectionPushChain = inspectionPushChain.then(function(){
        return inspectionPushSyncNow(nowMs);
    }, function(){
        return inspectionPushSyncNow(nowMs);
    }).catch(function(error){
        console.warn("[查岗推送] 同步失败", error);
    });
    return inspectionPushChain;
}

//「系统通知」页保存 / 删文案 / 切开关都走这里：同步全部三条（量很小）
function inspectionPushSyncKind(key){
    return inspectionPushSync();
}

//本地兑现一条任务后，把云端那条撤掉；台账里没有就不发请求（说明本来没登记）
function inspectionPushCancelId(id){
    if(!id){
        return;
    }
    inspectionPushEnqueueCancel(function(){
        const ledger = inspectionPushLedgerRead();
        const entry = ledger.jobs.find(function(job){
            return job && job.id === id;
        });
        if(!entry){
            return;
        }
        return inspectionPushDeleteEntries([entry]);
    });
}

function inspectionPushEnqueueCancel(task){
    inspectionPushChain = inspectionPushChain.then(task, task).catch(function(error){
        console.warn("[查岗推送] 撤登记失败", error);
    });
    return inspectionPushChain;
}

function inspectionPushCancelTask(task){
    const id = typeof task === "string" ? task : (task && task.id);
    inspectionPushCancelId(id);
}

function inspectionPushCancelReport(dateKey, windowKey){
    const id = inspectionPushReportJobId(dateKey, windowKey);
    if(typeof inspectionMarkTaskConsumed === "function"){
        inspectionMarkTaskConsumed(id);
    }
    inspectionPushCancelId(id);
}

/* ===== 消息钩子：peer 说完补登记，user 一开口全撤 ===== */
let inspectionPushSnapshotTimer = null;

//整页重绘（碎片 / 选择题 / 通话胶囊等）也会改最后一条消息：防抖后按快照同步一次
function inspectionPushOnSnapshot(){
    if(inspectionPushSnapshotTimer){
        clearTimeout(inspectionPushSnapshotTimer);
    }
    inspectionPushSnapshotTimer = setTimeout(function(){
        inspectionPushSnapshotTimer = null;
        inspectionPushSync();
    }, 400);
}

//user 消息：检查 / 思念还没到点的任务全部撤掉；peer 消息：按新锚点重排
function inspectionPushOnMessage(msg){
    if(!msg || (msg.who !== "user" && msg.who !== "peer")){
        return;
    }
    if(msg.who === "user"){
        if(inspectionPushPeerTimer){
            clearTimeout(inspectionPushPeerTimer);
            inspectionPushPeerTimer = null;
        }
        if(inspectionPushUserTimer){
            clearTimeout(inspectionPushUserTimer);
        }
        inspectionPushUserTimer = setTimeout(function(){
            inspectionPushUserTimer = null;
            inspectionPushSync();
        }, 300);
        return;
    }
    if(inspectionPushPeerTimer){
        clearTimeout(inspectionPushPeerTimer);
    }
    if(inspectionPushUserTimer){
        clearTimeout(inspectionPushUserTimer);//peer 又说话了：刚才那条 user 的作废判定不用再跑
        inspectionPushUserTimer = null;
    }
    //一批回复可能连落好几条：等最后一条落地再同步，避免中间锚点反复登记 / 注销
    inspectionPushPeerTimer = setTimeout(function(){
        inspectionPushPeerTimer = null;
        inspectionPushSync();
    }, 1200);
}

/* ===== 通知点开 / 冷启动兑现 ===== */
//点通知或带 inspection 参数打开：先按本地时间兑现（宽限内才弹），再把台账对齐
function inspectionPushHandleOpen(){
    if(typeof inspectionTick === "function"){
        inspectionTick();
    }
    inspectionPushSync();
}

/* ===== 启动与生命周期 ===== */
function inspectionPushArmTimer(){
    if(inspectionPushTimer){
        return;
    }
    inspectionPushTimer = setInterval(function(){
        inspectionPushSync();
    }, INSPECTION_PUSH_TICK_MS);
}

function startInspectionPushScheduler(){
    if(inspectionPushStarted){
        return;
    }
    inspectionPushStarted = true;
    //3.36 的本地「思念待触发时刻」已被任务台账取代：升级时清一次，避免旧队列重复弹
    try{
        localStorage.removeItem("inspectionPendingCalls");
    }catch(error){
        //清不掉也不影响：新代码不再读这个键
    }
    inspectionPushSync();
    inspectionPushArmTimer();
    document.addEventListener("visibilitychange", function(){
        if(document.visibilityState === "visible"){
            inspectionPushArmTimer();
            inspectionPushSync();
        }
    });
    window.addEventListener("pageshow", function(){
        inspectionPushArmTimer();
        inspectionPushSync();
    });
    window.addEventListener("pagehide", function(){
        if(inspectionPushTimer){
            clearInterval(inspectionPushTimer);
            inspectionPushTimer = null;
        }
    });
}
