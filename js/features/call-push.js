/* ===== 4.4 来电走 B 路：云端计划 + 打开兑现 =====
   目标：App 没打开也能收到「peer 想给你打电话」的推送；打开 App 后在容忍窗口内接上真实来电界面。
   这个文件只做四件事：
     1) 排期：每天 3 个槽位（08:30–22:30、5 分钟对齐、日期种子 + 本机盐），滚动登记未来 3 天；
     2) 云端登记：每个槽位一条一次性 job（type:"incomingCall"，extra.url 指向来电参数），
        开关关掉按台账逐条注销（与 notice-push.js 同一套思路）；
     3) 到点响铃：App 活着时每 30 秒查一次，到点直接调 call.js 的 startIncomingCall()，并删掉云端那条；
     4) 兑现：启动 / 回前台 / 点通知时，把「已到点」的槽位兑现成来电；错过的按规则落胶囊或静默清掉。
   与前台随机来电共用一个「上一次来电时刻」+ 90 分钟冷却：计划到点若冷却中直接跳过，
   一通来电结束（接听 / 超时 / 挂断）后，把 90 分钟内还没到点的计划项从云端删掉。 */

const CALL_PUSH_PLAN_KEY = "incomingCallPlan";//本机计划：{salt, days:{"YYYY-MM-DD":[{at,state,cloudId,firedAt}]}}
const CALL_PUSH_LAST_KEY = "incomingCallLastAt";//上一次来电时刻（随机来电与计划来电共用）
const CALL_PUSH_TICK_MS = 30000;//30 秒查一次到点：与提醒同一节奏
const CALL_PUSH_DAYS = 3;//滚动登记未来 3 天（与来信窗口一致）
const CALL_PUSH_SLOTS_PER_DAY = 3;//每天 3 个槽位
const CALL_PUSH_WINDOW_START_MIN = 8 * 60 + 30;//08:30
const CALL_PUSH_WINDOW_END_MIN = 22 * 60 + 30;//22:30
const CALL_PUSH_STEP_MIN = 5;//槽位对齐 5 分钟
const CALL_PUSH_MIN_GAP_MIN = 30;//同一天两个槽位至少隔 30 分钟
const CALL_PUSH_COOLDOWN_MS = 90 * 60 * 1000;//共享冷却：90 分钟内不重复响
const CALL_PUSH_TOLERANCE_MS = 10 * 60 * 1000;//错过容忍：10 分钟内打开仍正常响铃
const CALL_PUSH_TYPE = "incomingCall";//Worker 只透传，用来在日志里认出来电
const CALL_PUSH_FALLBACK_BODY = "来电，快去接听吧";//没配「系统通知 · 来电」文案时的兜底正文

let callPushTimer = null;//到点检查定时器
let callPushStarted = false;//启动只跑一次
let callPushChain = Promise.resolve();//串行队列：登记 / 注销可能挨着触发，避免台账被并发读改写乱

/* ===== 小工具：本机存储 ===== */
function callPushReadPlan(){
    try{
        const raw = localStorage.getItem(CALL_PUSH_PLAN_KEY);
        const parsed = raw ? JSON.parse(raw) : null;
        if(!parsed || typeof parsed !== "object"){
            return {salt: "", days: {}};
        }
        return {
            salt: typeof parsed.salt === "string" ? parsed.salt : "",
            days: parsed.days && typeof parsed.days === "object" ? parsed.days : {},
        };
    }catch(error){
        return {salt: "", days: {}};
    }
}

function callPushWritePlan(plan){
    try{
        localStorage.setItem(CALL_PUSH_PLAN_KEY, JSON.stringify(plan));
    }catch(error){
        //存不了就每次打开重算，功能不受影响
    }
}

//本机盐：同一份计划换台设备也长得不一样（多设备各响各的，v1 接受）
function callPushNewSalt(){
    return Math.random().toString(16).slice(2, 10) + Math.random().toString(16).slice(2, 6);
}

function callPushDateKey(date){
    return date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0") + "-" + String(date.getDate()).padStart(2, "0");
}

//FNV-1a 32 位种子：日期 + 盐固定，同一天反复打开不会重摇
function callPushSeed(text){
    let hash = 2166136261;
    const value = String(text || "");
    for(let i = 0; i < value.length; i++){
        hash ^= value.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
}

//mulberry32：给定种子后输出稳定序列
function callPushRandom(seed){
    let state = seed >>> 0;
    return function(){
        state = (state + 0x6D2B79F5) >>> 0;
        let value = state;
        value = Math.imul(value ^ (value >>> 15), value | 1);
        value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
        return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    };
}

/* ===== 开关与冷却 ===== */
//「系统通知 · 来电」开关：关掉 = 不排期、不推送、前台也不再来电
function callPushSwitchOn(){
    return !(typeof reminderSwitches === "object" && reminderSwitches && reminderSwitches.call === false);
}

function callPushLastAt(){
    try{
        const value = Number(localStorage.getItem(CALL_PUSH_LAST_KEY));
        return Number.isFinite(value) && value > 0 ? value : 0;
    }catch(error){
        return 0;
    }
}

function callPushCooldownActive(now){
    const last = callPushLastAt();
    const at = typeof now === "number" ? now : Date.now();
    return last > 0 && at - last < CALL_PUSH_COOLDOWN_MS;
}

//还能不能响：开关开着、且不在 90 分钟冷却里（前台随机来电由 peer-proactive.js 调这里）
function callPushCanRing(){
    return callPushSwitchOn() && !callPushCooldownActive(Date.now());
}

//随机来电、计划来电都从这里记「上一次来电时刻」
function callPushMarkCallStarted(){
    try{
        localStorage.setItem(CALL_PUSH_LAST_KEY, String(Date.now()));
    }catch(error){
        //存不了就只在本次会话里生效不了，来电本身照常
    }
}

//一通来电结束：重算冷却起点，并把 90 分钟内还没到点的计划项从云端删掉
function callPushMarkCallEnded(){
    const now = Date.now();
    try{
        localStorage.setItem(CALL_PUSH_LAST_KEY, String(now));
    }catch(error){
        //忽略
    }
    callPushDropUpcoming(now);
}

function callPushDropUpcoming(now){
    const plan = callPushReadPlan();
    const ids = [];
    Object.keys(plan.days).forEach(function(key){
        (plan.days[key] || []).forEach(function(slot){
            if(!slot || slot.state !== "planned"){
                return;
            }
            if(slot.at <= now || slot.at >= now + CALL_PUSH_COOLDOWN_MS){
                return;
            }
            slot.state = "skipped";//冷却期内不再响，也不再落「未接通」
            if(slot.cloudId){
                ids.push(slot.cloudId);
                slot.cloudId = "";
            }
        });
    });
    callPushWritePlan(plan);
    if(ids.length > 0){
        callPushEnqueue(function(){
            return callPushDeleteIds(ids);
        });
    }
}

/* ===== 排期：每天 3 个槽位，滚动 3 天 ===== */
function callPushBuildDaySlots(day, dateKey, salt, now){
    const rnd = callPushRandom(callPushSeed("call|" + salt + "|" + dateKey));
    const slots = [];
    const minutes = [];
    const stepCount = Math.floor((CALL_PUSH_WINDOW_END_MIN - CALL_PUSH_WINDOW_START_MIN) / CALL_PUSH_STEP_MIN);
    let guard = 0;
    while(slots.length < CALL_PUSH_SLOTS_PER_DAY && guard < 300){
        guard++;
        const minute = CALL_PUSH_WINDOW_START_MIN + Math.floor(rnd() * (stepCount + 1)) * CALL_PUSH_STEP_MIN;
        if(minute > CALL_PUSH_WINDOW_END_MIN){
            continue;
        }
        //同一天两个槽位别挤在一起
        let tooClose = false;
        minutes.forEach(function(old){
            if(Math.abs(old - minute) < CALL_PUSH_MIN_GAP_MIN){
                tooClose = true;
            }
        });
        if(tooClose){
            continue;
        }
        const at = new Date(day.getFullYear(), day.getMonth(), day.getDate(), Math.floor(minute / 60), minute % 60, 0, 0).getTime();
        if(at <= now + 60000){
            continue;//当天已经过去的时刻不补造，免得一打开就落一堆「未接通」
        }
        if(typeof isInDndWindow === "function" && isInDndWindow(new Date(at))){
            continue;//落到免打扰里就换一个
        }
        minutes.push(minute);
        slots.push({at: at, state: "planned", cloudId: "", firedAt: 0});
    }
    slots.sort(function(a, b){
        return a.at - b.at;
    });
    return slots;
}

//保证今天起 3 天都有计划：缺哪天补哪天，过期日期整段清掉
function callPushEnsurePlan(now){
    const plan = callPushReadPlan();
    let changed = false;
    if(!plan.salt){
        plan.salt = callPushNewSalt();
        changed = true;
    }
    const base = new Date(now);
    const todayKey = callPushDateKey(base);
    Object.keys(plan.days).forEach(function(key){
        if(key < todayKey){
            delete plan.days[key];
            changed = true;
        }
    });
    for(let i = 0; i < CALL_PUSH_DAYS; i++){
        const day = new Date(base.getFullYear(), base.getMonth(), base.getDate() + i);
        const key = callPushDateKey(day);
        if(!Array.isArray(plan.days[key])){
            plan.days[key] = callPushBuildDaySlots(day, key, plan.salt, now);
            changed = true;
        }
    }
    if(changed){
        callPushWritePlan(plan);
    }
    return {plan: plan, changed: changed};
}

/* ===== 云端登记 ===== */
function callPushPeerName(){
    const remark = typeof appSettings === "object" && appSettings ? String(appSettings.peerRemark || "") : "";
    if(remark){
        return remark;
    }
    return typeof displayNameOf === "function" ? displayNameOf("peer") : "对方";
}

//推送正文：取「系统通知 · 来电」里配的文案，按 job id 固定取一条；一条都没配就用兜底句
function callPushCopyFor(seedText){
    let list = [];
    try{
        list = typeof systemNoticeCopies === "function" ? systemNoticeCopies("call") : [];
    }catch(error){
        list = [];
    }
    const usable = Array.isArray(list) ? list.filter(function(entry){
        return entry && String(entry.text || "").trim() !== "";
    }) : [];
    if(usable.length === 0){
        return CALL_PUSH_FALLBACK_BODY;
    }
    return usable[callPushSeed(seedText || "call") % usable.length].text;
}

//job id 约定：call:<YYYYMMDD>:<当天第几个>:<HHMM>；只含字母数字与 _ . : -
function callPushJobId(dateKey, index, slot){
    const at = new Date(slot.at);
    const hhmm = String(at.getHours()).padStart(2, "0") + String(at.getMinutes()).padStart(2, "0");
    return "call:" + String(dateKey).replace(/-/g, "") + ":" + (index + 1) + ":" + hhmm;
}

function callPushBuildJob(dateKey, index, slot){
    const id = callPushJobId(dateKey, index, slot);
    return {
        id: id,
        type: CALL_PUSH_TYPE,
        dueAt: slot.at,
        repeat: "none",
        title: callPushPeerName(),
        body: callPushCopyFor(id),
        extra: {
            kind: "incomingCall",
            date: dateKey,
            slot: index + 1,
            dueAt: slot.at,
            //Worker 原样透传成推送体的 url：点通知时带着这个参数回来兑现来电
            url: "./?incomingCall=1&at=" + slot.at,
        },
    };
}

function callPushEnqueue(task){
    callPushChain = callPushChain.then(task, task).catch(function(error){
        console.warn("[来电网关] 同步失败", error);
    });
    return callPushChain;
}

async function callPushDeleteIds(ids){
    for(const id of ids){
        await peerPushScheduleDelete(id);
    }
}

function callPushDeleteSlotJob(slot){
    if(!slot || !slot.cloudId){
        return;
    }
    const id = slot.cloudId;
    slot.cloudId = "";//先清本地，再异步注销；删不掉下次 sync 会重试
    callPushEnqueue(function(){
        return callPushDeleteIds([id]);
    });
}

function callPushSync(){
    return callPushEnqueue(callPushSyncNow);
}

async function callPushSyncNow(){
    if(typeof peerPushScheduleSave !== "function" || typeof peerPushScheduleDelete !== "function"){
        return;
    }
    const now = Date.now();
    if(!callPushSwitchOn()){
        //关掉：按台账逐条注销，并把计划清空（重新打开时按当时的日期重排）
        const plan = callPushReadPlan();
        const ids = [];
        Object.keys(plan.days).forEach(function(key){
            (plan.days[key] || []).forEach(function(slot){
                if(slot && slot.cloudId){
                    ids.push(slot.cloudId);
                    slot.cloudId = "";
                }
            });
        });
        callPushWritePlan({salt: plan.salt, days: {}});
        if(ids.length > 0){
            await callPushDeleteIds(ids);
        }
        return;
    }
    const ensured = callPushEnsurePlan(now);
    const plan = ensured.plan;
    const pending = [];
    Object.keys(plan.days).forEach(function(key){
        (plan.days[key] || []).forEach(function(slot, index){
            if(slot && slot.state === "planned" && slot.at > now + 1000){
                pending.push({key: key, slot: slot, job: callPushBuildJob(key, index, slot)});
            }
        });
    });
    let changed = false;
    for(const entry of pending){
        const result = await peerPushScheduleSave(entry.job);
        if(result && result.ok && entry.slot.cloudId !== entry.job.id){
            entry.slot.cloudId = entry.job.id;
            changed = true;
        }
    }
    if(!changed){
        return;
    }
    //登记期间可能被其它入口改过计划：按「日期 + 到点时刻」合并 cloudId，不整份覆盖
    const latest = callPushReadPlan();
    pending.forEach(function(entry){
        const list = latest.days[entry.key];
        if(!Array.isArray(list) || !entry.slot.cloudId){
            return;
        }
        list.forEach(function(slot){
            if(slot && slot.at === entry.slot.at && slot.state === "planned"){
                slot.cloudId = entry.slot.cloudId;
            }
        });
    });
    callPushWritePlan(latest);
}

/* ===== 到点兑现：启动 / 回前台 / 点通知都走这里 ===== */
function callPushRingSlot(slot){
    if(typeof startIncomingCall !== "function"){
        return false;
    }
    const started = startIncomingCall({source: "planned", slot: slot}) === true;
    if(started){
        callPushMarkCallStarted();//与 call.js 里的记录双保险：计划来电同样进 90 分钟冷却
    }
    return started;
}

//错过的提示：只留当天一条「未接通」，隔天不翻旧账
function callPushNotifyMissed(dateKey, now){
    if(dateKey !== callPushDateKey(new Date(now))){
        return;
    }
    if(typeof pushCallToast !== "function"){
        return;
    }
    const name = typeof callPeerName === "function" ? callPeerName() : "对方";
    pushCallToast("未接通 " + name + " 打来的电话");
}

//把「已到点」的计划兑现：冷却 / 忙线 / 免打扰跳过，10 分钟内响铃，超过只落胶囊
function reconcilePendingIncomingCall(){
    if(!callPushSwitchOn()){
        return false;
    }
    const now = Date.now();
    const ensured = callPushEnsurePlan(now);
    const plan = ensured.plan;
    if(ensured.changed){
        callPushSync();//新的一天 / 首次生成：把新槽位补登记到云端
    }
    const due = [];
    Object.keys(plan.days).forEach(function(key){
        (plan.days[key] || []).forEach(function(slot, index){
            if(slot && slot.state === "planned" && slot.at <= now){
                due.push({key: key, index: index, slot: slot});
            }
        });
    });
    if(due.length === 0){
        return false;
    }
    due.sort(function(a, b){
        return a.slot.at - b.slot.at;
    });
    let changed = false;
    let rang = false;
    for(const entry of due){
        const slot = entry.slot;
        const age = now - slot.at;
        //冷却中（刚响过来电）/ 正在通话：直接作废这一条，云端也删掉，不再打扰
        if(callPushCooldownActive(now) || (typeof isPeerCallBusy === "function" && isPeerCallBusy())){
            slot.state = "skipped";
            changed = true;
            callPushDeleteSlotJob(slot);
            continue;
        }
        //免打扰：生成时已避开，这里兜住中途改设置的情况
        if(typeof isInDndWindow === "function" && isInDndWindow(new Date(now))){
            slot.state = "skipped";
            changed = true;
            callPushDeleteSlotJob(slot);
            continue;
        }
        //超过容忍窗口：当天落一条「未接通」，隔天静默清掉
        if(age > CALL_PUSH_TOLERANCE_MS){
            slot.state = "missed";
            changed = true;
            callPushDeleteSlotJob(slot);
            callPushNotifyMissed(entry.key, now);
            continue;
        }
        if(callPushRingSlot(slot)){
            slot.state = "consumed";
            slot.firedAt = now;
            changed = true;
            callPushDeleteSlotJob(slot);
            rang = true;
            break;//一次只响一通
        }
    }
    if(changed){
        callPushWritePlan(plan);
    }
    return rang;
}

/* ===== 调度：启动一次，之后每 30 秒查一次；回前台补查 ===== */
function callPushArmTimer(){
    if(callPushTimer){
        return;
    }
    callPushTimer = setInterval(function(){
        reconcilePendingIncomingCall();
    }, CALL_PUSH_TICK_MS);
}

function startCallPushScheduler(){
    if(callPushStarted){
        return;
    }
    callPushStarted = true;
    reconcilePendingIncomingCall();
    callPushSync();
    callPushArmTimer();
    document.addEventListener("visibilitychange", function(){
        if(document.visibilityState === "visible"){
            callPushArmTimer();
            reconcilePendingIncomingCall();
            callPushSync();//后台期间可能过了零点：把新一天的计划补登记
        }
    });
    window.addEventListener("pageshow", function(){
        callPushArmTimer();
        reconcilePendingIncomingCall();
    });
    window.addEventListener("pagehide", function(){
        if(callPushTimer){
            clearInterval(callPushTimer);
            callPushTimer = null;
        }
    });
}
