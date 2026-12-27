/* ===== 4.3 信件三条系统通知接入后台调度 =====
   来信提醒 / 寄信提醒 / 留言提醒 都走 worker/peer-push.js 的通用 /schedule：
   一条 job = {id, type, dueAt, repeat, title, body, extra}，Worker 到点发推、不解析业务。
   这个文件只做三件事：
     1) 把本地信件时刻翻译成 job（来信用 letterScheduledAt、寄信固定 22:45、留言用 followUpAt）；
     2) 按「系统通知」页的开关登记 / 注销，关掉就把本机登记过的 id 逐条 DELETE；
     3) 每次打开 App 把未来该发的补齐，已经过期的不补推。
   推送文案取该条目在「系统通知」里配置的文本；没配就落兜底句。
   同一条 job 按 id 做种子固定取一条文案，避免每次打开都换文案、白白重写 KV。 */

//三条通知的条目 key：与 reminder-manager.js / reminders.js 里的 SYSTEM_NOTICE_ITEMS 一一对应
const NOTICE_PUSH_KINDS = ["letterSent", "letterReceived", "message"];
//Worker 只透传类型，用来在 GET /schedule?log=1 里认出这批推送
const NOTICE_PUSH_TYPE = "letterNotice";
//本机台账：{kind: [{id, at, repeat}]}，关开关时按它把登记过的 job 逐条注销
const NOTICE_PUSH_JOBS_KEY = "letterNoticePushJobs";
//来信提前登记 3 天（滚动窗口：今天这封已到 / 已过就往后顺延补齐），每次打开都对齐一次
const NOTICE_PUSH_RECEIVED_DAYS = 3;
//台账里过点 10 分钟以上才清：cron 5 分钟一轮，太早清会把还没发的推送提前注销
const NOTICE_PUSH_PAST_GRACE_MS = 10 * 60 * 1000;
//寄信提醒的第二个固定时刻：22:45（落在 5 分钟整点，和 cron 对齐）
//第一个时刻取设置里「提醒寄信」的整点（默认 12:00），两个时刻各一条每日重复 job
const NOTICE_PUSH_LETTER_SENT_HOUR = 22;
const NOTICE_PUSH_LETTER_SENT_MINUTE = 45;
//两个时刻各自的兜底文案（配置了「系统通知」文本就优先用配置的）
const NOTICE_PUSH_LETTER_SENT_HOUR_FALLBACK = "今天还没写信";
const NOTICE_PUSH_LETTER_SENT_NIGHT_FALLBACK = "晚间寄信提醒";
//推送标题取条目名；正文优先用配置文案，空则用这里的兜底句
const NOTICE_PUSH_TITLE = {
    letterSent: "寄信提醒",
    letterReceived: "来信提醒",
    message: "留言提醒",
};
const NOTICE_PUSH_FALLBACK = {
    letterSent: "晚间寄信提醒",
    letterReceived: "对方来信了，去信箱看看",
    message: "对方给你留了言，去信箱看看",
};

/* ===== 小工具 ===== */
//本地日期键 YYYY-MM-DD（与信件模块同一格式，这里单独一份，不依赖加载顺序）
function noticePushDateKey(date){
    return date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0") + "-" + String(date.getDate()).padStart(2, "0");
}
//FNV-1a 32 位种子：同一个 id 每次都取到同一条文案（与 letterDaySeed 同一套算法，独立一份）
function noticePushSeed(text){
    let hash = 2166136261;
    const value = String(text || "");
    for(let i = 0; i < value.length; i++){
        hash ^= value.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
}
//信件 id 进 job id 前把 Worker 不接受的字符换掉（id 只收字母数字与 _ . : -）
function noticePushSafeId(text){
    return String(text || "").replace(/[^A-Za-z0-9_.-]/g, "_");
}
//开关：reminderSwitches 由提醒数据层读库后规整，缺键按开处理
function noticePushEnabled(kind){
    return !(typeof reminderSwitches === "object" && reminderSwitches && reminderSwitches[kind] === false);
}
//推送文案：该条目配置的文本里按 job id 固定取一条；一条都没配就用传入的兜底句
function noticePushCopyFor(kind, seedText, fallback){
    let list = [];
    try{
        list = typeof systemNoticeCopies === "function" ? systemNoticeCopies(kind) : [];
    }catch(error){
        list = [];
    }
    const usable = Array.isArray(list) ? list.filter(function(entry){
        return entry && String(entry.text || "").trim() !== "";
    }) : [];
    if(usable.length === 0){
        return fallback || NOTICE_PUSH_FALLBACK[kind] || "";
    }
    return usable[noticePushSeed(seedText || kind) % usable.length].text;
}
//job id 约定：来信按日期、寄信固定一条、留言按信 id，三条互不覆盖也不和提醒（rm_ / rc_）撞号
function noticePushJobId(kind, suffix){
    return "sys:" + kind + (suffix ? ":" + suffix : "");
}
//通用 job 组装：标题 / 正文 / 类型语义全在本地算好，Worker 只按 dueAt 发
function noticePushBuildJob(kind, id, dueAt, repeat, extra, fallback){
    return {
        id: id,
        type: NOTICE_PUSH_TYPE,
        dueAt: dueAt,
        repeat: repeat || "none",
        title: NOTICE_PUSH_TITLE[kind],
        body: noticePushCopyFor(kind, id, fallback),
        extra: Object.assign({notice:kind}, extra || {}),
    };
}

/* ===== 三条通知各自的「该发哪些」 ===== */
//来信：从今天起往后找，凑满 3 个还在将来的日子（滚动窗口，今天已到 / 已过就顺延到后面补上）
//已过点或这天的信已落地就跳过，已经过期的不补推
function noticePushLetterReceivedJobs(now){
    const jobs = [];
    const base = new Date(now);
    const maxDays = NOTICE_PUSH_RECEIVED_DAYS + 7;//最多往后看 10 天：连续错过也不会死循环
    for(let i = 0; i < maxDays && jobs.length < NOTICE_PUSH_RECEIVED_DAYS; i++){
        const day = new Date(base.getFullYear(), base.getMonth(), base.getDate() + i);
        const dateKey = noticePushDateKey(day);
        const dueAt = typeof letterScheduledAt === "function" ? letterScheduledAt(dateKey) : 0;
        if(!dueAt || dueAt <= now){
            continue;
        }
        if(typeof hasReceivedLetter === "function" && hasReceivedLetter(dateKey)){
            continue;
        }
        jobs.push(noticePushBuildJob(
            "letterReceived",
            noticePushJobId("letterReceived", dateKey),
            dueAt,
            "none",
            {date:dateKey}
        ));
    }
    return jobs;
}
//「提醒寄信」整点：设置里 0–23 的整点，老数据 / 坏值回落 12
function noticePushLetterReminderHour(){
    const raw = typeof appSettings === "object" && appSettings ? Number(appSettings.letterReminderHour) : 12;
    return Number.isFinite(raw) ? Math.min(23, Math.max(0, Math.round(raw))) : 12;
}
//某一条寄信提醒的到点时刻：今天这个点还没过、且今天还没寄信 → 今天；否则从明天起
function noticePushLetterSentSlotAt(now, hour, minute){
    const base = new Date(now);
    const todayAt = new Date(base.getFullYear(), base.getMonth(), base.getDate(), hour, minute, 0, 0).getTime();
    const sentToday = typeof hasSentLetterToday === "function" && hasSentLetterToday();
    if(!sentToday && todayAt > now){
        return todayAt;
    }
    return new Date(base.getFullYear(), base.getMonth(), base.getDate() + 1, hour, minute, 0, 0).getTime();
}
//寄信：一天两响，各一条每日重复 job —— 设置整点一次 + 22:45 一次
//当天已寄信 / 该点已过，本地就把 dueAt 挪到明天，云端跟着改，当天剩下的那次不再响
function noticePushLetterSentJobs(now){
    const reminderHour = noticePushLetterReminderHour();
    return [
        noticePushBuildJob(
            "letterSent",
            noticePushJobId("letterSent", "hour"),
            noticePushLetterSentSlotAt(now, reminderHour, 0),
            "daily",
            {slot:"hour", hour:reminderHour},
            NOTICE_PUSH_LETTER_SENT_HOUR_FALLBACK
        ),
        noticePushBuildJob(
            "letterSent",
            noticePushJobId("letterSent", "night"),
            noticePushLetterSentSlotAt(now, NOTICE_PUSH_LETTER_SENT_HOUR, NOTICE_PUSH_LETTER_SENT_MINUTE),
            "daily",
            {slot:"night"},
            NOTICE_PUSH_LETTER_SENT_NIGHT_FALLBACK
        ),
    ];
}
//留言：已回信、留言还没落地、followUpAt 在将来；打开 App 时早已过点的不补推
function noticePushMessageJobs(now){
    const jobs = [];
    const list = typeof lettersData !== "undefined" && Array.isArray(lettersData) ? lettersData : [];
    list.forEach(function(letter){
        if(!letter || letter.direction !== "received"){
            return;
        }
        if(letter.status !== "replied" || letter.followUp){
            return;
        }
        if(!letter.followUpAt || letter.followUpAt <= now){
            return;
        }
        jobs.push(noticePushBuildJob(
            "message",
            noticePushJobId("message", noticePushSafeId(letter.id)),
            letter.followUpAt,
            "none",
            {letterId:String(letter.id || "")}
        ));
    });
    return jobs;
}
//按条目 key 取这一轮该登记的 job 列表
function noticePushDesiredJobs(kind, now){
    if(kind === "letterSent"){
        return noticePushLetterSentJobs(now);
    }
    if(kind === "letterReceived"){
        return noticePushLetterReceivedJobs(now);
    }
    if(kind === "message"){
        return noticePushMessageJobs(now);
    }
    return [];
}

/* ===== 本机台账：记住登记过哪些 id，开关关掉时才能逐条注销 ===== */
function noticePushRegistryRead(){
    try{
        const raw = localStorage.getItem(NOTICE_PUSH_JOBS_KEY);
        const parsed = raw ? JSON.parse(raw) : null;
        return parsed && typeof parsed === "object" ? parsed : {};
    }catch(error){
        return {};
    }
}
function noticePushRegistryWrite(map){
    try{
        localStorage.setItem(NOTICE_PUSH_JOBS_KEY, JSON.stringify(map));
    }catch(error){
        //存不了就每次重登一遍，功能不受影响
    }
}
function noticePushRegistryList(map, kind){
    return Array.isArray(map[kind]) ? map[kind] : [];
}

//登记一组 job：逐条交给 peer-push（内容没变会自己跳过），成功的才记进台账
async function noticePushRegisterJobs(kind, jobs){
    const map = noticePushRegistryRead();
    const entries = noticePushRegistryList(map, kind).slice();
    for(const job of jobs){
        const result = await peerPushScheduleSave(job);
        if(!(result && result.ok)){
            continue;//没开推送 / 没订阅 / 网络失败：留待下次打开再补
        }
        const exist = entries.find(function(entry){
            return entry && entry.id === job.id;
        });
        if(exist){
            exist.at = job.dueAt;
            exist.repeat = job.repeat || "none";
        }else{
            entries.push({id:job.id, at:job.dueAt, repeat:job.repeat || "none"});
        }
    }
    map[kind] = entries;
    noticePushRegistryWrite(map);
}

//注销一组 id：删成功才从台账划掉；跳过 / 失败就留着，下次打开再删
async function noticePushDeleteIds(kind, ids){
    if(ids.length === 0){
        return;
    }
    const map = noticePushRegistryRead();
    const keep = [];
    for(const entry of noticePushRegistryList(map, kind)){
        if(!entry || typeof entry.id !== "string" || ids.indexOf(entry.id) === -1){
            keep.push(entry);
            continue;
        }
        const result = await peerPushScheduleDelete(entry.id);
        if(!(result && result.ok)){
            keep.push(entry);
        }
    }
    map[kind] = keep;
    noticePushRegistryWrite(map);
}

//清掉台账里已经过点的一次性 job：Worker 那边要么早推完删了，要么该放弃；重复 job 不清
async function noticePushDropStale(kind, now){
    const map = noticePushRegistryRead();
    const keep = [];
    let changed = false;
    for(const entry of noticePushRegistryList(map, kind)){
        const isStale = entry && entry.id
            && entry.repeat !== "daily"
            && typeof entry.at === "number"
            && entry.at + NOTICE_PUSH_PAST_GRACE_MS <= now;
        if(!isStale){
            keep.push(entry);
            continue;
        }
        changed = true;
        const result = await peerPushScheduleDelete(entry.id);
        if(!(result && result.ok)){
            keep.push(entry);//删不掉（没订阅 / 网络）：留着下次再试
        }
    }
    if(changed){
        map[kind] = keep;
        noticePushRegistryWrite(map);
    }
}

/* ===== 对外入口 ===== */
//同步队列：启动、进信箱、寄信 / 回信、开关切换可能挨着触发，串行跑，避免台账被并发读改写乱
let noticePushChain = Promise.resolve();
function noticePushEnqueue(task){
    noticePushChain = noticePushChain.then(task, task).catch(function(error){
        console.warn("[信件通知] 同步失败", error);
    });
    return noticePushChain;
}

//单条通知同步：开 → 补登记未来该发的；关 → 把台账里这条登记过的全部注销
//开关切换、寄信、回信后都调它；kind 不在三条里（比如 call）直接忽略
function noticePushSyncKind(kind){
    return noticePushEnqueue(function(){
        return noticePushSyncKindNow(kind);
    });
}
async function noticePushSyncKindNow(kind){
    //4.4 「系统通知 · 来电」的排期与注销在 call-push.js：开关切换 / 文案保存都从这里转过去
    if(kind === "call"){
        if(typeof callPushSync === "function"){
            await callPushSync();
        }
        return;
    }
    //3.37 查岗三条（报备 / 检查 / 思念）的排期与注销在 inspection-push.js
    if(kind === "inspectionReport" || kind === "inspectionCheck" || kind === "inspectionMissing"){
        if(typeof inspectionPushSyncKind === "function"){
            await inspectionPushSyncKind(kind);
        }
        return;
    }
    if(NOTICE_PUSH_KINDS.indexOf(kind) === -1){
        return;
    }
    if(typeof peerPushScheduleSave !== "function" || typeof peerPushScheduleDelete !== "function"){
        return;//推送模块没加载：信件本身照常工作
    }
    const now = Date.now();
    if(!noticePushEnabled(kind)){
        const map = noticePushRegistryRead();
        const ids = noticePushRegistryList(map, kind).map(function(entry){
            return entry && entry.id;
        }).filter(Boolean);
        await noticePushDeleteIds(kind, ids);
        return;
    }
    //上一版寄信提醒只有一条 sys:letterSent：换成两响后把它注销，免得 22:45 重复推
    if(kind === "letterSent"){
        await noticePushDeleteIds(kind, ["sys:letterSent"]);
    }
    await noticePushRegisterJobs(kind, noticePushDesiredJobs(kind, now));
    await noticePushDropStale(kind, now);
}

//全量同步三条：启动、进信箱、开推送、开关切换后都调它（每个 kind 都走同一条队列）
async function syncLetterNoticePush(){
    for(const kind of NOTICE_PUSH_KINDS){
        await noticePushSyncKind(kind);
    }
}

//回到前台 / 从后台恢复：iOS 主屏应用经常不刷新页面，靠这条路径把 3 天窗口继续往后顺延
//数据还没读完（提醒开关 / 信件）时先不同步，等 boot 里读完那一次
function noticePushLifecycleSync(){
    if(typeof remindersLoaded === "undefined" || !remindersLoaded){
        return;
    }
    if(typeof lettersLoaded === "undefined" || !lettersLoaded){
        return;
    }
    syncLetterNoticePush();
}
document.addEventListener("visibilitychange", function(){
    if(document.visibilityState === "visible"){
        noticePushLifecycleSync();
    }
});
window.addEventListener("pageshow", noticePushLifecycleSync);
