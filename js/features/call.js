//2.851 通话（纯装饰）：不碰摄像头 / 麦克风，不调 getUserMedia，不申请任何权限
//流程：上拉栏「通话」→ 拨打通话 → 呼出弹窗 → 45 秒内随机出结果 → 接听则出胶囊悬浮球
const CALL_PICKUP_RATE = 0.70;//接听 70%
const CALL_DECLINE_RATE = 0.15;//对方挂断 15%；剩下 15% 是没人接
//接通后 peer 主动挂断：接通满 3 分钟保护期才开始判定，之后每 60 秒掷一次，每次 2%
//三个数值集中在这里，方便调整（自测时可在控制台临时改小，刷新后回到默认）
let CALL_HANGUP_START_MS = 3 * 60 * 1000;//保护期：满 3 分钟才出第一个判定点
let CALL_HANGUP_INTERVAL_MS = 60 * 1000;//判定间隔：每 60 秒一个判定点
let CALL_HANGUP_RATE = 0.02;//每个判定点命中的概率（目标站支持 0.01 粒度；本次按默认 2% 硬编码，不放进设置页）
const CALL_RING_MIN_MS = 2000;//呼出后随机出结果的区间：2 秒 ~ 45 秒
const CALL_RING_MAX_MS = 45000;
const CALL_DRAG_THRESHOLD = 4;//移动超过这个距离才算拖动，否则当点击

let callPhase = "";//"" 没通话；"calling" 呼出中；"active" 已接通
let callOrigin = "";//这通电话的来源："incoming" 来电 / "outgoing" 用户呼出；只决定结束时要不要进 90 分钟冷却
let callRingTimer = null;//呼出结局定时器
let callTickTimer = null;//计时文本刷新定时器
let callConnectedAt = 0;//接听那一刻的时间戳；计时全按它算，不靠累加
let callBallPlaced = false;//是否已经给悬浮球定过初始位置
let callBallW = 0;//悬浮球尺寸：显示时缓存一次，拖动里不再读布局
let callBallH = 0;
let callBallX = 0;
let callBallY = 0;
let callDrag = null;//拖动中的临时数据
let callDragMoved = false;//上一次拖动是否真的移动过
let callDragEndedAt = 0;//上一次拖动松手的时刻：只用来挡掉「拖完立刻松手」那一次点击
let callHangupNextAt = 0;//下一个「peer 主动挂断」判定点的墙钟时间戳；0 表示当前没有在判定
let callHangupTimer = null;//判定点定时器

/* ===== 基础 ===== */
function callPeerName(){
    return appSettings.peerRemark || displayNameOf("peer");//备注优先，空则用显示名
}

function callClampNumber(value, min, max){
    return Math.max(min, Math.min(value, max));
}

//MM:SS；超过 99 分钟就多一位，不做截断
function formatCallDuration(ms){
    const total = Math.max(0, Math.floor(ms / 1000));
    return String(Math.floor(total / 60)).padStart(2, "0") + ":" + String(total % 60).padStart(2, "0");
}

function callElapsedMs(){
    return callConnectedAt ? Date.now() - callConnectedAt : 0;
}

//两个计时文本一起刷：每秒只改文本节点，不碰布局
function refreshCallTimers(){
    const text = callPhase === "active" ? formatCallDuration(callElapsedMs()) : "00:00";
    const dialogTimer = document.getElementById("callTimer");
    if(dialogTimer){
        dialogTimer.textContent = text;
    }
    const ballTimer = document.getElementById("callBallTimer");
    if(ballTimer){
        ballTimer.textContent = text;
    }
}

function startCallTicking(){
    stopCallTicking();
    refreshCallTimers();
    //按真实时间差重算，切后台被挂起也不会把计时停住
    callTickTimer = setInterval(refreshCallTimers, 1000);
}

function stopCallTicking(){
    if(callTickTimer){
        clearInterval(callTickTimer);
        callTickTimer = null;
    }
}

//头像与名字：每次开弹窗都按最新设置铺一次
function renderCallIdentity(){
    const name = callPeerName();
    const nameEl = document.getElementById("callName");
    if(nameEl){
        nameEl.textContent = name;
    }
    const avatar = document.getElementById("callAvatar");
    if(avatar){
        applyAvatarImage(avatar, "peer");
    }
    const ballAvatar = document.getElementById("callBallAvatar");
    if(ballAvatar){
        applyAvatarImage(ballAvatar, "peer");
    }
}

//切换灰字状态：text 换文案，dots 控制「三个点逐个淡入」是否播放（纯 CSS，停掉就是 display:none）
function setCallStatus(text, dots){
    const label = document.getElementById("callStatusText");
    if(label){
        label.textContent = text;
    }
    const dotBox = document.getElementById("callStatusDots");
    if(dotBox){
        dotBox.classList.toggle("show", !!dots);
    }
}

/* ===== 弹窗开合 ===== */
function openCallStartModal(){
    renderCallIdentity();
    document.getElementById("callStartModal").classList.add("show");
    closeComposerSheet();//顺手收起上拉栏
}

function closeCallStartModal(){
    document.getElementById("callStartModal").classList.remove("show");
}

function openCallDialog(){
    document.getElementById("callModal").classList.add("show");
    hideCallBall();//弹窗打开时先把球藏起来，收起后恢复
}

function closeCallDialog(){
    document.getElementById("callModal").classList.remove("show");
    if(callPhase === "active"){
        showCallBall();//通话没结束：收起弹窗后球回到屏幕上
    }
}

/* ===== 呼出与结局 ===== */
function callOutcomeKind(){
    const roll = Math.random();
    if(roll < CALL_PICKUP_RATE){
        return "pickup";
    }
    if(roll < CALL_PICKUP_RATE + CALL_DECLINE_RATE){
        return "decline";
    }
    return "noanswer";
}

function callRingDelayMs(){
    return CALL_RING_MIN_MS + Math.random() * (CALL_RING_MAX_MS - CALL_RING_MIN_MS);
}

function startCalling(){
    if(incomingCallActive){
        return;//来电正响着就不重复拨号（正常情况下被来电层挡住，这里只做兜底）
    }
    callOrigin = "outgoing";//用户主动拨出：结束时不进来电冷却
    closeCallStartModal();
    renderCallIdentity();
    callPhase = "calling";
    callConnectedAt = 0;
    const dialog = document.getElementById("callDialog");
    if(dialog){
        dialog.classList.remove("isActive");
    }
    setCallStatus("正在呼叫", true);//2.852 灰字后面跟三个点
    document.getElementById("callTimer").textContent = "00:00";
    openCallDialog();
    clearTimeout(callRingTimer);
    callRingTimer = setTimeout(function(){
        callRingTimer = null;
        resolveCallOutcome(callOutcomeKind());//45 秒内的随机时刻出结果
    }, callRingDelayMs());
}

//三种结局：接听 → 关闭弹窗并出胶囊球；挂断 / 无人接 → 关闭弹窗并落一条提示胶囊
function resolveCallOutcome(kind){
    clearTimeout(callRingTimer);
    callRingTimer = null;
    if(kind === "pickup"){
        callPhase = "active";
        callConnectedAt = Date.now();//计时从接听这一刻起算
        const dialog = document.getElementById("callDialog");
        if(dialog){
            dialog.classList.add("isActive");
        }
        setCallStatus("通话中", false);//接通后停掉三点
        closeCallDialog();
        startCallTicking();
        startCallHangupWatch();//接通即开始按墙钟排「peer 主动挂断」判定点
        showCallBall();
        return;
    }
    const name = callPeerName();
    callPhase = "";
    callOrigin = "";//呼出没接通：这不算「一次来电」
    closeCallDialog();
    hideCallBall();
    if(kind === "decline"){
        pushCallToast(name + " 现在似乎不太方便接听");
    }else{
        pushCallToast(name + "好像不在，晚点再试试吧");
    }
}

function expandCall(){
    if(callPhase !== "active"){
        return;
    }
    setCallStatus("通话中", false);
    const dialog = document.getElementById("callDialog");
    if(dialog){
        dialog.classList.add("isActive");
    }
    refreshCallTimers();
    openCallDialog();
}

//挂断：呼叫阶段按 00:00 算；通话中按接听→挂断的真实时长
//byPeer 为真表示这次是「peer 主动挂断」判定命中，提示文案区分开
function hangupCall(byPeer){
    const elapsed = callPhase === "active" ? callElapsedMs() : 0;
    callPhase = "";
    clearTimeout(callRingTimer);
    callRingTimer = null;
    stopCallHangupWatch();
    stopCallTicking();
    callConnectedAt = 0;
    const dialog = document.getElementById("callDialog");
    if(dialog){
        dialog.classList.remove("isActive");
    }
    closeCallDialog();
    hideCallBall();
    const duration = formatCallDuration(elapsed);
    pushCallToast(byPeer ? (callPeerName() + " 挂断了通话，时长 " + duration) : ("通话结束，时长 " + duration));
    //4.4 来电结束（接起后挂断）：记一次共享冷却，并清掉 90 分钟内还没到点的云端计划
    if(callOrigin === "incoming" && typeof callPushMarkCallEnded === "function"){
        callPushMarkCallEnded();
    }
    callOrigin = "";
}

/* ===== 接通后 peer 主动挂断：按墙钟判定 =====
   判定点固定在「接通时刻 + 3 分钟」之后的每 60 秒（第 3 / 4 / 5… 分钟），每个点独立掷 2%；
   命中即 peer 主动挂断。判定点由接通时刻推算，不靠累加 timer，所以息屏 / 切后台不会让它停摆；
   回到前台如果已经跨过判定点，只补掷一次，错过的分钟不会成串补掷。 */
function startCallHangupWatch(){
    clearTimeout(callHangupTimer);
    callHangupTimer = null;
    callHangupNextAt = callConnectedAt ? callConnectedAt + CALL_HANGUP_START_MS : 0;
    armCallHangupTimer();
}

function stopCallHangupWatch(){
    clearTimeout(callHangupTimer);
    callHangupTimer = null;
    callHangupNextAt = 0;
}

//定时器永远指向下一个判定点；后台被节流只会晚到，不会把点丢早
function armCallHangupTimer(){
    clearTimeout(callHangupTimer);
    callHangupTimer = null;
    if(callPhase !== "active" || !callHangupNextAt){
        return;
    }
    callHangupTimer = setTimeout(flushCallHangupCheck, Math.max(0, callHangupNextAt - Date.now()));
}

//把判定点推进到下一个还没到的点：连跨多个点也只往前挪，不排队补掷
function advanceCallHangupPoint(now){
    do{
        callHangupNextAt += CALL_HANGUP_INTERVAL_MS;
    }while(callHangupNextAt <= now);
}

//判定点到点（或回到前台发现已过点）：先掷一次，再推进判定点
function flushCallHangupCheck(){
    clearTimeout(callHangupTimer);//闲时被切前台调用：旧定时器一并清掉，避免出现两个定时器
    callHangupTimer = null;
    if(callPhase !== "active" || !callHangupNextAt){
        return;
    }
    const now = Date.now();
    if(now < callHangupNextAt){
        armCallHangupTimer();//还没到点：把定时器重新挂上
        return;
    }
    const hit = Math.random() < CALL_HANGUP_RATE;
    advanceCallHangupPoint(now);
    if(hit){
        hangupCall(true);//命中：peer 自己挂断，计时与提示胶囊走同一条收尾路径
        return;
    }
    armCallHangupTimer();
}

/* ===== 2.852 peer 主动来电 =====
   骨架复用 2.851 的 .callDialog；接听后与主动拨打完全同一条路径（球 / 计时 / expand / 挂断） */
let incomingCallActive = false;//来电弹窗是否开着
let incomingCallTimer = null;//45 秒无人接

//忙线判断：通话中 / 呼叫中 / 来电弹窗开着，都算忙——调度器据此不再触发新的来电
function isPeerCallBusy(){
    return callPhase !== "" || incomingCallActive;
}

//开始响铃：返回 true 表示真的响起来了（忙的时候返回 false）
//options.source：计划来电传 "planned"（云端推送已经响过通知，这里不再重复发）；随机来电不传
function startIncomingCall(options){
    if(isPeerCallBusy()){
        return false;
    }
    const source = options && options.source ? options.source : "random";
    callOrigin = "incoming";
    incomingCallActive = true;
    renderCallIdentity();
    const name = callPeerName();
    document.getElementById("incomingCallName").textContent = name;
    document.getElementById("incomingCallStatusText").textContent = name + " 来电";
    document.getElementById("incomingCallTimer").textContent = "00:00";
    document.getElementById("incomingCallDots").classList.add("show");//灰字后面三个点
    applyAvatarImage(document.getElementById("incomingCallAvatar"), "peer");
    document.getElementById("incomingCallModal").classList.add("show");
    //4.4 随机来电与计划来电共用「上一次来电时刻」，冷却从这里开始算
    if(typeof callPushMarkCallStarted === "function"){
        callPushMarkCallStarted();
    }
    //只有页面在后台才真的发系统通知（postNotification 内部会判断 visibilityState）
    //计划来电已经由云端 cron 推过一条，前台再发会重复
    if(source !== "planned"){
        postNotification("incomingCall", "incoming-call-" + Date.now());
    }
    clearTimeout(incomingCallTimer);
    incomingCallTimer = setTimeout(function(){
        incomingCallTimer = null;
        declineIncomingCall(true);//45 秒没人接
    }, 45000);
    return true;
}

//收起来电弹窗并清掉定时器（接听 / 挂断 / 超时 / 页面卸载都走这里）
function stopIncomingCall(){
    clearTimeout(incomingCallTimer);
    incomingCallTimer = null;
    incomingCallActive = false;
    document.getElementById("incomingCallModal").classList.remove("show");
    document.getElementById("incomingCallDots").classList.remove("show");//顺带停掉三点动画
}

function acceptIncomingCall(){
    if(!incomingCallActive){
        return;
    }
    stopIncomingCall();
    callOrigin = "incoming";//接的是来电：挂断时进 90 分钟冷却
    callPhase = "active";
    callConnectedAt = Date.now();//计时从接听这一刻起算
    const dialog = document.getElementById("callDialog");
    if(dialog){
        dialog.classList.add("isActive");
    }
    setCallStatus("通话中", false);
    document.getElementById("callTimer").textContent = "00:00";
    startCallTicking();
    startCallHangupWatch();//接起来电同样进入 peer 主动挂断判定
    showCallBall();
}

function declineIncomingCall(timedOut){
    if(!incomingCallActive){
        return;
    }
    stopIncomingCall();
    pushCallToast("未接通 " + callPeerName() + " 打来的电话");//落库，刷新后仍在
    //4.4 这通来电结束（手动挂断 / 45 秒超时）：记冷却，并清掉 90 分钟内还没到点的云端计划
    callOrigin = "";
    if(typeof callPushMarkCallEnded === "function"){
        callPushMarkCallEnded();
    }
}

/* ===== 提示胶囊：写进 messagesData，刷新后还在 ===== */
function pushCallToast(text){
    //新 type：不绑长按、不触发 peer 回复、不进 beginUserReplyWindow
    messagesData.push({
        who: "peer",
        type: "callToast",
        text: text,
        time: new Date().toLocaleString(),
    });
    saveData("messages", "all", messagesData).then(function(){
        renderMessages();
    });
}

/* ===== 胶囊悬浮球 ===== */
function setCallBallPosition(x, y, width, height){
    const ball = document.getElementById("callBall");
    if(!ball){
        return;
    }
    const w = width === undefined ? callBallW : width;
    const h = height === undefined ? callBallH : height;
    //整颗球始终夹在视口内：左右上下都不许有一截出屏
    callBallX = callClampNumber(x, 0, Math.max(0, window.innerWidth - w));
    callBallY = callClampNumber(y, 0, Math.max(0, window.innerHeight - h));
    ball.style.transform = "translate3d(" + callBallX + "px," + callBallY + "px,0)";
}

function showCallBall(){
    if(callPhase !== "active"){
        return;//只有接通后才有球
    }
    const ball = document.getElementById("callBall");
    if(!ball){
        return;
    }
    ball.classList.add("show");
    const rect = ball.getBoundingClientRect();//显示时量一次，拖动期间不再读
    callBallW = rect.width;
    callBallH = rect.height;
    if(!callBallPlaced){
        callBallPlaced = true;
        callBallX = window.innerWidth - callBallW - 16;//默认停右下角，避开底栏
        callBallY = window.innerHeight - callBallH - 96;
    }
    setCallBallPosition(callBallX, callBallY);
    refreshCallTimers();
}

function hideCallBall(){
    const ball = document.getElementById("callBall");
    if(ball){
        ball.classList.remove("show", "dragging");
    }
}

function onCallBallPointerMove(event){
    if(!callDrag){
        return;
    }
    const dx = event.clientX - callDrag.startX;
    const dy = event.clientY - callDrag.startY;
    if(!callDrag.moved){
        if(Math.abs(dx) < CALL_DRAG_THRESHOLD && Math.abs(dy) < CALL_DRAG_THRESHOLD){
            return;//小抖动不算拖动
        }
        callDrag.moved = true;
    }
    //只用 transform 跟手，尺寸用拖动开始时缓存的，不触发布局重排
    setCallBallPosition(callDrag.originX + dx, callDrag.originY + dy, callDrag.width, callDrag.height);
}

function onCallBallPointerUp(){
    if(!callDrag){
        return;
    }
    const moved = callDrag.moved;
    callDrag = null;
    callDragMoved = moved;
    callDragEndedAt = Date.now();
    const ball = document.getElementById("callBall");
    if(ball){
        ball.classList.remove("dragging");
    }
    document.removeEventListener("pointermove", onCallBallPointerMove);
    document.removeEventListener("pointerup", onCallBallPointerUp);
    document.removeEventListener("pointercancel", onCallBallPointerUp);
}

function bindCallBall(){
    const ball = document.getElementById("callBall");
    if(!ball){
        return;
    }
    ball.addEventListener("pointerdown", function(event){
        if(event.button !== undefined && event.button !== 0){
            return;
        }
        if(callPhase !== "active"){
            return;
        }
        const rect = ball.getBoundingClientRect();//拖动开始只读一次尺寸
        callDrag = {
            startX: event.clientX,
            startY: event.clientY,
            originX: rect.left,
            originY: rect.top,
            width: rect.width,
            height: rect.height,
            moved: false,
        };
        ball.classList.add("dragging");
        document.addEventListener("pointermove", onCallBallPointerMove);
        document.addEventListener("pointerup", onCallBallPointerUp);
        document.addEventListener("pointercancel", onCallBallPointerUp);
    });

    document.getElementById("callBallExpandBtn").addEventListener("click", function(){
        //刚拖完松手会顺带触发一次 click：只挡这一个时间窗内的，隔一小会儿再点照常展开
        if(callDragMoved && Date.now() - callDragEndedAt < 400){
            return;
        }
        expandCall();
    });

    //窗口尺寸变化时把球夹回屏内（停哪算哪，只在越界时挪）
    window.addEventListener("resize", function(){
        if(callPhase === "active"){
            setCallBallPosition(callBallX, callBallY);
        }
    });
}

/* ===== 事件 ===== */
document.getElementById("callStartBtn").addEventListener("click", startCalling);
document.getElementById("callCancelBtn").addEventListener("click", closeCallStartModal);
document.getElementById("callStartModal").addEventListener("click", function(event){
    if(event.target === this){
        closeCallStartModal();//点遮罩关闭
    }
});
document.getElementById("callShrinkBtn").addEventListener("click", closeCallDialog);
document.getElementById("callHangupBtn").addEventListener("click", function(){
    hangupCall(false);//用户自己挂断：不能把 click 事件对象当成 byPeer
});
document.getElementById("incomingAcceptBtn").addEventListener("click", acceptIncomingCall);
document.getElementById("incomingDeclineBtn").addEventListener("click", function(){
    declineIncomingCall(false);//手动挂断：与无人接同一条文案
});
bindCallBall();

//页面卸载：把所有通话相关定时器清干净，不留悬空 timer
window.addEventListener("pagehide", function(){
    clearTimeout(incomingCallTimer);
    incomingCallTimer = null;
    clearTimeout(callRingTimer);
    callRingTimer = null;
    //只清定时器、保留判定点：页面冻结 / 进 bfcache 后回到前台还能接着按墙钟补判
    clearTimeout(callHangupTimer);
    callHangupTimer = null;
    stopCallTicking();
});

//切回前台立刻按真实时间重算一次，别等下一次 tick
document.addEventListener("visibilitychange", function(){
    if(document.visibilityState === "visible" && callPhase === "active"){
        refreshCallTimers();
        flushCallHangupCheck();//回到前台先按墙钟补判一次：没到点只是重新挂上定时器
    }
});

//从 bfcache / 后台恢复时补一次（iOS 主屏应用常常只触发 pageshow）
window.addEventListener("pageshow", function(){
    if(callPhase === "active"){
        flushCallHangupCheck();
    }
});
