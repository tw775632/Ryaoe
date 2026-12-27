/* ===== 2.6 后台消息通知 =====
   需求：页面在后台（锁屏 / 切到别的应用）时，peer 回一批消息就弹一条系统通知。
   一批只通知一次，时机是这一批第一条落地时；文案标题用聊天顶部备注（空则 peer 名）、正文「发来了消息」。
   本版只有 peer 消息一种，类型做成表，以后加类型只往 NOTIFICATION_TYPES 里加一项。 */

const NOTIFICATION_TYPES = {
    //peerMessage：peer 回了一批消息
    peerMessage: {
        title: "{chatTitle}",//模板占位：聊天顶部备注，备注为空时用 peer 的名字
        body: "发来了消息",
    },
    //2.852 incomingCall：peer 主动来电（页面在后台时才发）
    incomingCall: {
        title: "{chatTitle}",
        body: "来电，快去接听吧",
    },
    //2.9 peerPat：这一批回复里带了拍一拍，正文用固定文案
    peerPat: {
        title: "{chatTitle}",
        body: "拍了拍你",
    },
    //3.0 peerProactive：peer 主动开口，文案与普通回复区分开
    peerProactive: {
        title: "{chatTitle}",
        body: "主动发来了消息",
    },
};

//系统页「消息通知」行的状态文字：键与 notificationStatus() 的返回一一对应
const NOTIFICATION_STATUS_TEXT = {
    granted: "已开启",
    default: "未开启",
    denied: "未授权",
    unsupported: "当前环境不支持",
    notHomeScreen: "请先添加到主屏幕",
};

let swRegistration = null;       //注册成功后的 registration，之后发通知直接用
let swRegisterState = "idle";    //idle / registering / ready / failed：失败只记状态，不报错

//iOS / iPadOS 判定：iPadOS 13+ 的 UA 长得像 Mac，只能靠触摸点数区分
function isIOSDevice(){
    return /iPad|iPhone|iPod/.test(navigator.userAgent)
        || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

//是否以「添加到主屏幕」的应用模式打开：iOS 上通知只在这个模式下可用
function isStandaloneApp(){
    return navigator.standalone === true
        || (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches);
}

//环境闸门：返回 "" 表示可用，否则返回对应的状态键
function notificationEnvState(){
    if(!("Notification" in window) || !("serviceWorker" in navigator) || !window.isSecureContext){
        return "unsupported";//非 https、老浏览器、没有 Service Worker
    }
    if(isIOSDevice() && !isStandaloneApp()){
        return "notHomeScreen";//Safari 里直接开网页拿不到通知权限
    }
    return "";
}

//当前状态键：环境不过关先报环境，其次看权限
function notificationStatus(){
    const env = notificationEnvState();
    if(env){
        return env;
    }
    const permission = Notification.permission;
    if(permission === "granted"){
        return "granted";
    }
    if(permission === "denied"){
        return "denied";//已经拒绝过：不再弹系统框，只提示去系统设置
    }
    return "default";
}

//注册 SW：环境不支持就静默降级，失败也只记状态；重复调用不会重复注册
async function registerNotificationSW(){
    if(swRegisterState === "ready" || swRegisterState === "registering"){
        return swRegistration;
    }
    if(notificationEnvState()){
        swRegisterState = "failed";//环境本来就不支持，不必去试
        return null;
    }
    swRegisterState = "registering";
    try{
        swRegistration = await navigator.serviceWorker.register("./sw.js");//和 index.html 同级
        await navigator.serviceWorker.ready;//等它 active，之后才能收 postMessage
        swRegisterState = "ready";
    }catch(error){
        swRegistration = null;
        swRegisterState = "failed";//非 https、Safari 不支持等都在这安静退出，不弹窗
    }
    return swRegistration;
}

//把类型表里的模板换成真正要显示的文案
function renderNotificationTemplate(template, context){
    return String(template).replace(/\{(\w+)\}/g, function(match, key){
        return context[key] === undefined ? "" : context[key];
    });
}

//通知标题：聊天顶部备注优先，没备注用 peer 的显示名
function notificationChatTitle(){
    return appSettings.peerRemark || displayNameOf("peer");
}

//真正发一条通知：只有「页面在后台」「权限已授予」「SW 就绪」三个条件都满足才发
async function postNotification(typeKey, tag, extra){
    if(document.visibilityState !== "hidden"){
        console.info("[通知] 未发送：页面在前台（visibilityState=" + document.visibilityState + "）");
        return false;//在前台不用系统通知，页面自己会显示
    }
    if(notificationStatus() !== "granted"){
        console.info("[通知] 未发送：权限状态为 " + notificationStatus() + "（需要 granted）");
        return false;
    }
    const registration = await registerNotificationSW();
    const worker = registration && (registration.active || navigator.serviceWorker.controller);
    if(!worker){
        console.info("[通知] 未发送：Service Worker 未就绪（swRegisterState=" + swRegisterState + "）");
        return false;
    }
    const type = NOTIFICATION_TYPES[typeKey];
    if(!type){
        return false;//表里没有的类型直接忽略
    }
    const context = Object.assign({ chatTitle: notificationChatTitle() }, extra || {});
    //标题、正文、tag 一起交给 sw.js，由它调 showNotification；页面不碰 new Notification()
    try{
        worker.postMessage({
            type: "show-notification",
            kind: typeKey,
            title: renderNotificationTemplate(type.title, context),
            body: renderNotificationTemplate(type.body, context),
            tag: tag,
        });
    }catch(error){
        return false;//SW 正好在换代（redundant）时 postMessage 会抛错：这条不发，也不打扰用户
    }
    return true;
}

//每一批 peer 回复的 id：时间戳 + 自增序号，保证不同批的 tag 不一样，通知不会互相顶掉
let peerBatchSeq = 0;
function nextPeerBatchId(){
    peerBatchSeq++;
    return "peer-batch-" + Date.now() + "-" + peerBatchSeq;
}

//2.9 补发窗口：只在「刚落地就又锁屏」这种分不清看没看见的情况下补一次，
//读过很久的批次不再翻旧账，避免重复打扰
const PEER_NOTIFY_RETRY_MS = 15 * 1000;
let pendingNotifyBatch = null;//{ batch, at }：没发送成功的批次，只留最近一批

//一批只通知一次：由 runReplyBatch 在这一批第一条落地时调用
//2.9 真的发出去了才写 notified：在前台被吞掉的批次不再一次性判死，切后台还能补发
async function notifyPeerBatchOnce(batch){
    if(!batch || batch.notified || batch.notifying){
        return;//已通知过 / 正在通知中：同一批不会发第二次
    }
    batch.notifying = true;//2.9 异步期间挡住重入（补发与首次发送可能挨着到）
    let sent = false;
    try{
        //3.0 主动批次优先用「主动发来了消息」；普通批次里有拍一拍仍用「拍了拍你」
        let typeKey = batch.hasPat ? "peerPat" : "peerMessage";
        if(batch.proactive){
            typeKey = "peerProactive";
        }
        sent = await postNotification(typeKey, batch.id);
    }catch(error){
        console.info("[通知] 发送异常：", error);//通知失败不致命，记一条就够
        sent = false;
    }finally{
        batch.notifying = false;
    }
    if(sent){
        batch.notified = true;
        if(pendingNotifyBatch && pendingNotifyBatch.batch === batch){
            pendingNotifyBatch = null;
        }
        return;
    }
    pendingNotifyBatch = { batch:batch, at:Date.now() };//留着，等切到后台补发
}

//切到后台：补发那批「落地时还在前台」的通知；超过窗口就作废（用户当时就在看，不再打扰）
function retryPendingNotifyOnHidden(){
    if(document.visibilityState !== "hidden" || !pendingNotifyBatch){
        return;
    }
    const item = pendingNotifyBatch;
    pendingNotifyBatch = null;//先清空，补发失败时 notifyPeerBatchOnce 会重新登记
    if(Date.now() - item.at > PEER_NOTIFY_RETRY_MS){
        console.info("[通知] 跳过补发：这批消息落地已超过 " + Math.round(PEER_NOTIFY_RETRY_MS / 1000) + " 秒");
        return;
    }
    notifyPeerBatchOnce(item.batch);
}
document.addEventListener("visibilitychange", retryPendingNotifyOnHidden);

//系统页「消息通知」行：右侧状态文字按环境与权限实时刷新
function renderNotificationRow(){
    const label = document.getElementById("notificationState");
    if(!label){
        return;
    }
    label.textContent = NOTIFICATION_STATUS_TEXT[notificationStatus()] || "未开启";
}

//点整行：在用户手势里申请权限；环境不支持 / 已拒绝的只给一句提示，不反复弹系统框
document.getElementById("notificationRow").addEventListener("click", async function(){
    const status = notificationStatus();
    if(status === "unsupported"){
        alert("当前环境不支持通知：需要 https，且浏览器支持通知与 Service Worker");
        return;
    }
    if(status === "notHomeScreen"){
        alert("请先用 Safari 打开本页并选择「添加到主屏幕」，再从主屏幕图标进入后开启通知");
        return;
    }
    if(status === "denied"){
        alert("通知权限已被拒绝，请到系统设置里打开本页面的通知权限");
        return;//拒绝过就不再弹系统授权框
    }
    if(status === "granted"){
        await registerNotificationSW();//已授权：顺手确保 SW 在
        renderNotificationRow();
        return;
    }
    let permission = "default";
    try{
        permission = await Notification.requestPermission();//必须在点击手势里调
    }catch(error){
        permission = Notification.permission;//个别浏览器不给 promise，退回读当前权限
    }
    if(permission === "granted"){
        await registerNotificationSW();//授权成功立刻把 SW 准备好
    }
    renderNotificationRow();//授权成功或又被拒，都立刻更新状态文字
});

//用户点了通知：来电通知先兑现来电；查岗通知当场兑现弹窗；其余不在聊天页就切过去并滚到最新一条
function handleNotificationClick(url){
    if(String(url || "").indexOf("incomingCall=1") !== -1){
        const chatPage = document.getElementById("chatPage");
        if(!chatPage.classList.contains("active")){
            pendingJumpDate = null;
            showPage("chatPage");
        }
        //4.4 计划里的来电已到点：打开 App 就直接接上真实来电界面
        if(typeof reconcilePendingIncomingCall === "function"){
            reconcilePendingIncomingCall();
        }
        return;
    }
    if(String(url || "").indexOf("inspection=") !== -1){
        //3.37 查岗：弹窗是全局层，不强制切页；按本地任务台账兑现，超宽限的不补
        if(typeof inspectionPushHandleOpen === "function"){
            inspectionPushHandleOpen();
        }
        return;
    }
    const chatPage = document.getElementById("chatPage");
    if(!chatPage.classList.contains("active")){
        pendingJumpDate = null;//别让日历跳转标记把「贴底」拦掉
        showPage("chatPage");//showPage 里会滚到最新
        return;
    }
    const area = document.getElementById("chatArea");
    area.scrollTop = area.scrollHeight;
}

//接住 SW 发来的消息：本版只处理「点了通知」
if("serviceWorker" in navigator){
    navigator.serviceWorker.addEventListener("message", function(event){
        const data = (event && event.data) || {};
        if(data.type === "notification-click"){
            handleNotificationClick(data.url);
        }
    });
}

//SW 没找到已打开的页面、新开窗口时的兜底：地址带 fromNotification=1 / incomingCall=1 就直接进聊天页
//3.37 查岗：带 inspection= 进来的只清参数，弹窗交给启动链的本地 tick（宽限内才补）
function handleNotificationLaunchParam(){
    const search = window.location.search || "";
    const fromNotice = search.indexOf("fromNotification=1") !== -1;
    const fromCall = search.indexOf("incomingCall=1") !== -1;
    const fromInspection = search.indexOf("inspection=") !== -1;
    if(!fromNotice && !fromCall && !fromInspection){
        return;
    }
    try{
        window.history.replaceState(null, "", window.location.pathname + window.location.hash);//参数只用一次
    }catch(error){
        //改不了地址也不影响功能
    }
    if(fromInspection && !fromNotice && !fromCall){
        return;//查岗弹窗是全局层：不强制切聊天页，启动链会按台账兑现
    }
    showPage("chatPage");
    if(fromCall && typeof reconcilePendingIncomingCall === "function"){
        reconcilePendingIncomingCall();//4.4 点来电通知冷启动：把已到点的那条兑现成来电界面
    }
}