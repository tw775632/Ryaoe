//2.852 peer 主动行为调度器 + 免打扰闸门
//以后要加「主动发消息」之类的行为，只需往 PEER_ACTIVE_BEHAVIORS 里加一项：
//   { key, label, minMs, maxMs, isBusy(), run() } —— run 返回 false 表示这次没执行（忙 / 条件不满足）
// 调度器负责：随机间隔、免打扰顺延、后台回来补一次、定时器清理。业务本身不碰这些。

const PEER_ACTIVE_BEHAVIORS = {
    //3.0 peer 主动发消息：15–60 分钟检查一次，命中后 25% 真的发；免打扰、忙线、单 timer 都走调度器
    proactiveMessage: {
        key: "proactiveMessage",
        label: "peer 主动发消息",
        minMs: 15 * 60 * 1000,
        maxMs: 60 * 60 * 1000,
        runRate: 0.25,
        isBusy: function(){
            return typeof isPeerCallBusy === "function" && isPeerCallBusy();//通话中先不发，等下次检查
        },
        run: function(){
            return typeof runPeerProactiveBatch === "function" ? runPeerProactiveBatch() : false;
        },
    },
    incomingCall: {
        key: "incomingCall",
        label: "peer 来电",
        minMs: 15 * 60 * 1000,//15 分钟检查一次
        maxMs: 60 * 60 * 1000,//60 分钟检查一次
        //2.9 检查不弹任何东西；命中后只有 25% 真的拨，等效 1–4 小时一次
        runRate: 0.25,
        isBusy: function(){
            if(typeof isPeerCallBusy === "function" && isPeerCallBusy()){
                return true;//通话中 / 呼叫中 / 来电弹窗开着
            }
            //4.4 与云端计划共用开关和 90 分钟冷却：关掉「来电提醒」或刚响过，就不再随机拨
            return typeof callPushCanRing === "function" && !callPushCanRing();
        },
        run: function(){
            return typeof startIncomingCall === "function" ? startIncomingCall() : false;
        },
    },
};

const PEER_BUSY_RETRY_MS = 15 * 60 * 1000;//忙线时往后挪 15 分钟（再叠加本行为的随机间隔）
const PEER_DND_BUFFER_MIN_MS = 1 * 60 * 1000;//免打扰结束后随机缓冲 1–10 分钟
const PEER_DND_BUFFER_MAX_MS = 10 * 60 * 1000;

let peerActiveDue = {};//key → 下次到点的时间戳
let peerActiveTimer = null;//只保留一个定时器，永远指向最近的那个到点
let peerActiveStarted = false;

/* ===== 免打扰 ===== */
//start < end：同一时段；start > end：跨天；start === end：视为不启用（返回 false）
function isInDndWindow(date){
    const start = appSettings.dndStartHour;
    const end = appSettings.dndEndHour;
    if(start === end){
        return false;//两端相同 = 不启用免打扰
    }
    const hour = date.getHours();
    if(start < end){
        return hour >= start && hour < end;
    }
    return hour >= start || hour < end;//跨天：23:00–08:00 这类
}

//从给定时刻起，这次免打扰窗口的结束时间（毫秒）
function dndWindowEndMs(fromMs){
    const end = appSettings.dndEndHour;
    const from = new Date(fromMs);
    const endAt = new Date(from.getFullYear(), from.getMonth(), from.getDate(), end, 0, 0, 0);
    if(endAt.getTime() <= fromMs){
        endAt.setDate(endAt.getDate() + 1);//今天这个点已经过了，就是明天
    }
    return endAt.getTime();
}

//到点若正处在免打扰里：不作废，顺延到窗口结束 + 1–10 分钟随机缓冲
function applyDndToTime(ts){
    if(!isInDndWindow(new Date(ts))){
        return ts;
    }
    const buffer = PEER_DND_BUFFER_MIN_MS + Math.random() * (PEER_DND_BUFFER_MAX_MS - PEER_DND_BUFFER_MIN_MS);
    return dndWindowEndMs(ts) + buffer;
}

/* ===== 调度 ===== */
function peerBehaviorDelay(behavior){
    return behavior.minMs + Math.random() * (behavior.maxMs - behavior.minMs);
}

//从 fromMs 起排下一次：随机间隔 → 免打扰顺延 → 重排定时器
function schedulePeerBehavior(key, fromMs){
    const behavior = PEER_ACTIVE_BEHAVIORS[key];
    if(!behavior){
        return;
    }
    const base = (typeof fromMs === "number" ? fromMs : Date.now()) + peerBehaviorDelay(behavior);
    peerActiveDue[key] = applyDndToTime(base);
    armPeerActiveTimer();
}

//永远只挂一个定时器，指向最早的那个到点
function armPeerActiveTimer(){
    clearTimeout(peerActiveTimer);
    peerActiveTimer = null;
    let earliest = Infinity;
    Object.keys(peerActiveDue).forEach(function(key){
        if(peerActiveDue[key] < earliest){
            earliest = peerActiveDue[key];
        }
    });
    if(!isFinite(earliest)){
        return;
    }
    peerActiveTimer = setTimeout(function(){
        peerActiveTimer = null;
        flushPeerBehaviors();
    }, Math.max(0, earliest - Date.now()));
}

//到点的行为逐个处理：忙 → 往后挪；免打扰 → 顺延；否则执行一次并排下一次
function flushPeerBehaviors(){
    const now = Date.now();
    const insideDnd = isInDndWindow(new Date(now));
    Object.keys(peerActiveDue).forEach(function(key){
        if(peerActiveDue[key] > now){
            return;
        }
        const behavior = PEER_ACTIVE_BEHAVIORS[key];
        if(!behavior){
            delete peerActiveDue[key];
            return;
        }
        if(behavior.isBusy && behavior.isBusy()){
            schedulePeerBehavior(key, now + PEER_BUSY_RETRY_MS);//忙线：这次不触发，往后排
            return;
        }
        if(insideDnd){
            peerActiveDue[key] = applyDndToTime(now);//半夜到点：顺延到窗口结束 + 缓冲
            return;
        }
        //2.9 到点只是「检查」：runRate 没命中就静默排下一次，不拨、不弹任何东西
        if(typeof behavior.runRate === "number" && Math.random() >= behavior.runRate){
            schedulePeerBehavior(key, now);
            return;
        }
        const started = behavior.run();
        if(started === false && behavior.isBusy && behavior.isBusy()){
            schedulePeerBehavior(key, now + PEER_BUSY_RETRY_MS);//刚被别人抢先占了（比如用户正在拨号）
            return;
        }
        schedulePeerBehavior(key, now);//正常触发后再排下一次
    });
    armPeerActiveTimer();
}

//回到前台补算：过期的最多补一次，不连环触发（每个行为各自只跑一次，然后重新排期）
function catchUpPeerBehaviors(){
    let overdue = false;
    const now = Date.now();
    Object.keys(peerActiveDue).forEach(function(key){
        if(peerActiveDue[key] <= now){
            overdue = true;
        }
    });
    if(overdue){
        flushPeerBehaviors();
        return;
    }
    armPeerActiveTimer();//后台被系统清掉定时器时，这里把定时器重新挂上
}

function startPeerActiveScheduler(){
    if(peerActiveStarted){
        return;
    }
    peerActiveStarted = true;
    Object.keys(PEER_ACTIVE_BEHAVIORS).forEach(function(key){
        schedulePeerBehavior(key);
    });
}

/* ===== 生命周期：切回前台 / 从后台恢复都要补算一次 ===== */
document.addEventListener("visibilitychange", function(){
    if(document.visibilityState === "visible"){
        catchUpPeerBehaviors();
    }
});
window.addEventListener("pageshow", function(){
    catchUpPeerBehaviors();//iOS 主屏应用从后台回来经常只触发 pageshow
});
//页面卸载：清掉定时器，不留悬空 timer
window.addEventListener("pagehide", function(){
    clearTimeout(peerActiveTimer);
    peerActiveTimer = null;
});
