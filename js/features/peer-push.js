/* ===== 3.32 后台推送 V1（Web Push）=====
   页面这边只做三件事：1) 申请通知权限并 pushManager.subscribe；2) 把订阅 POST 给 Worker 存 KV；
   3) 「发送测试推送」调 Worker 的 /test。
   真正的推送由 Worker 用 VAPID 发，页面关掉也能送达（iOS 需要主屏幕图标启动）。
   Worker：https://ryaoe.cc.cd（ryaoe-peer 的自定义域，源码在仓库 worker/peer-push.js） */

const PEER_PUSH_BASE = "https://ryaoe.cc.cd";
const PEER_PUSH_TEST_KEY_STORAGE = "peerPushTestKey";//测试密钥只留本机 localStorage，不进仓库、不进代码

//后台推送状态文字：要排在已有的通知状态表后面，不能重名覆盖
const PEER_PUSH_STATUS_TEXT = {
    granted: "已开启",
    default: "未开启",
    denied: "未授权",
    unsupported: "当前环境不支持",
    notHomeScreen: "请先添加到主屏幕",
};

//VAPID 公钥是 base64url，subscribe 要 Uint8Array
function peerPushBase64ToBytes(base64){
    const padded = String(base64).replace(/-/g, "+").replace(/_/g, "/");
    const binary = atob(padded + "=".repeat((4 - (padded.length % 4)) % 4));
    const bytes = new Uint8Array(binary.length);
    for(let i = 0; i < binary.length; i++){
        bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
}

//设备标签：只是给人看，方便以后在 KV 里认出是哪台设备
function peerPushDeviceLabel(){
    const ua = navigator.userAgent || "";
    if(isIOSDevice()){
        return /iPad/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1) ? "iPad" : "iPhone";
    }
    if(/Android/i.test(ua)){
        return "Android";
    }
    return "桌面浏览器";
}

//已订阅的 registration（首次读要等 SW ready，所以做成异步）
async function peerPushExistingSubscription(){
    if(!("serviceWorker" in navigator) || !("PushManager" in window)){
        return null;
    }
    try{
        const registration = await navigator.serviceWorker.getRegistration("./sw.js");
        if(!registration || !registration.pushManager){
            return null;
        }
        return await registration.pushManager.getSubscription();
    }catch(error){
        return null;
    }
}

//状态键：环境闸门复用 notification.js 的判定，再看权限与是否真的订阅过
async function peerPushStatus(){
    const env = notificationEnvState();
    if(env){
        return env;
    }
    if(!("PushManager" in window)){
        return "unsupported";//Safari 16 以下没有 PushManager
    }
    if(Notification.permission === "denied"){
        return "denied";
    }
    if(Notification.permission !== "granted"){
        return "default";
    }
    const subscription = await peerPushExistingSubscription();
    return subscription ? "granted" : "default";
}

//行内状态文字：只在设置页系统标签显示时才需要更新
async function renderPeerPushRow(){
    const label = document.getElementById("peerPushState");
    if(!label){
        return;
    }
    const status = await peerPushStatus();
    label.textContent = PEER_PUSH_STATUS_TEXT[status] || "未开启";
}

//把订阅交给 Worker；Worker 用 endpoint 的 sha256 当 KV key，重复提交只会覆盖同一条
async function peerPushUploadSubscription(subscription){
    const response = await fetch(PEER_PUSH_BASE + "/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            subscription: subscription.toJSON(),
            label: peerPushDeviceLabel(),
        }),
    });
    if(!response.ok){
        throw new Error("Worker 返回 " + response.status);
    }
    return await response.json();
}

//点击「开启通知」：权限 -> 取公钥 -> subscribe -> 交 Worker，整条链路都在用户手势里发起
async function enablePeerPush(){
    const status = await peerPushStatus();
    if(status === "unsupported"){
        alert("当前环境不支持后台推送：需要 https，且浏览器支持通知、Service Worker 与 PushManager");
        return;
    }
    if(status === "notHomeScreen"){
        alert("请先用 Safari 打开本页并「添加到主屏幕」，再从主屏幕图标进入后再开启通知");
        return;
    }
    if(status === "denied"){
        alert("通知权限已被拒绝，请到系统设置里打开本页面的通知权限");
        return;
    }
    if(Notification.permission !== "granted"){
        let permission = "default";
        try{
            permission = await Notification.requestPermission();//必须在点击手势里调
        }catch(error){
            permission = Notification.permission;
        }
        if(permission !== "granted"){
            renderPeerPushRow();
            alert("没有拿到通知权限，后台推送无法开启");
            return;
        }
    }
    const registration = await registerNotificationSW();//复用 2.6 的 SW 注册，失败会返回 null
    if(!registration || !registration.pushManager){
        alert("Service Worker 未就绪，稍后重试或刷新页面");
        return;
    }
    try{
        const keyResponse = await fetch(PEER_PUSH_BASE + "/vapid-public-key");
        if(!keyResponse.ok){
            throw new Error("公钥接口返回 " + keyResponse.status);
        }
        const keyData = await keyResponse.json();
        let subscription = await registration.pushManager.getSubscription();
        if(!subscription){
            subscription = await registration.pushManager.subscribe({
                userVisibleOnly: true,
                applicationServerKey: peerPushBase64ToBytes(keyData.publicKey),
            });
        }
        await peerPushUploadSubscription(subscription);
        renderPeerPushRow();
        alert("后台推送已开启，可以点「发送测试推送」验证");
    }catch(error){
        console.info("[后台推送] 开启失败：", error);
        alert("开启失败：" + String(error && error.message || error));
    }
}

//测试密钥：第一次用时问一次，之后存本机；Worker 那边是 secret，不写进代码
function peerPushTestKey(){
    let key = "";
    try{
        key = localStorage.getItem(PEER_PUSH_TEST_KEY_STORAGE) || "";
    }catch(error){
        key = "";
    }
    if(key){
        return key;
    }
    const input = prompt("请输入后台推送测试密钥（只保存在这台设备）");
    key = String(input || "").trim();
    if(key){
        try{
            localStorage.setItem(PEER_PUSH_TEST_KEY_STORAGE, key);
        }catch(error){
            //存不了就这次用完即弃，不影响发送
        }
    }
    return key;
}

//点击「发送测试推送」：Worker 给 KV 里所有订阅各发一条
async function sendPeerPushTest(){
    const key = peerPushTestKey();
    if(!key){
        return;
    }
    try{
        const response = await fetch(PEER_PUSH_BASE + "/test", {
            method: "POST",
            headers: { "x-test-key": key },
        });
        if(response.status === 401){
            try{
                localStorage.removeItem(PEER_PUSH_TEST_KEY_STORAGE);//密钥不对就清掉，下次重新问
            }catch(error){
                //忽略
            }
            alert("测试密钥不正确，已清掉本机保存的密钥，请重试");
            return;
        }
        if(!response.ok){
            throw new Error("Worker 返回 " + response.status);
        }
        const result = await response.json();
        //3.4 修：把订阅条数与每条的状态码/错误摘要都摆出来，
        //不然「sent=1 但手机没响」（推送服务收了、浏览器解不开）会继续隐形
        const lines = ["已发送：" + result.sent + " 条成功，" + result.failed + " 条失败（共 " + result.total + " 条订阅）"];
        const items = result.results || [];
        items.slice(0, 5).forEach(function(item){
            const hash = String(item.hash || "").slice(0, 8);
            const error = item.error ? "  " + String(item.error).slice(0, 80) : "";
            lines.push("· " + hash + "  HTTP " + item.status + (item.ok ? " 成功" : " 失败") + error);
        });
        if(items.length > 5){
            lines.push("（还有 " + (items.length - 5) + " 条未列出）");
        }
        if(items.length === 0){
            lines.push("KV 里没有订阅：先点「开启通知」");
        }
        alert(lines.join("\n"));
    }catch(error){
        console.info("[后台推送] 测试推送失败：", error);
        alert("测试推送失败：" + String(error && error.message || error));
    }
}

document.getElementById("peerPushEnableBtn").addEventListener("click", enablePeerPush);
document.getElementById("peerPushTestBtn").addEventListener("click", sendPeerPushTest);

//切到「系统」标签时刷新状态；页面重新可见时也刷一次（系统里改过权限能跟上）
document.querySelectorAll(".settingTab").forEach(function(btn){
    btn.addEventListener("click", function(){
        if(btn.dataset.tab === "system"){
            renderPeerPushRow();
        }
    });
});
document.addEventListener("visibilitychange", function(){
    if(document.visibilityState === "visible"){
        renderPeerPushRow();
    }
});
renderPeerPushRow();
