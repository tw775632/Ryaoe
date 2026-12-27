/* 2.6 后台消息通知 Service Worker
   只做三件事：1) 收页面发来的消息并显示系统通知；2) 用户点通知时聚焦页面并通知页面切到聊天页；
   3) 3.32 收 Worker 发来的真推送（push）并显示。
   刻意不写 fetch / cache 逻辑：页面更新不能被旧缓存卡住，这里完全不管页面的资源加载。 */

const SHOW_NOTIFICATION = "show-notification";    //页面 -> SW：请求显示一条通知
const NOTIFICATION_CLICK = "notification-click";  //SW -> 页面：用户点了通知，请切到聊天页

//安装后立刻接管：不等旧页面全部关掉，新 SW 马上可用（页面注册完就能 postMessage）
self.addEventListener("install", function(){
    self.skipWaiting();
});

//激活后接管已经打开的页面：没被 SW 控制的页面收不到 postMessage，这里 claim 一次
self.addEventListener("activate", function(event){
    event.waitUntil(self.clients.claim());
});

//页面把标题、正文、tag 发过来，统一由这里调 showNotification
//（iOS 不支持 new Notification()，所以显示通知只有这一条路）
self.addEventListener("message", function(event){
    const data = (event && event.data) || {};
    if(data.type !== SHOW_NOTIFICATION){
        return;
    }
    const title = String(data.title || "");
    const body = String(data.body || "");
    const tag = data.tag ? String(data.tag) : "";
    const options = {
        body: body,
        data: { kind: String(data.kind || ""), tag: tag }//点通知时还能拿回类型与批次
    };
    if(tag){
        options.tag = tag;       //同一批用同一个 tag：不同批互不顶掉
        options.renotify = true; //同 tag 再来一条也重新提醒（部分系统会忽略这一项）
    }
    //waitUntil 让 SW 在显示完成前不被回收
    event.waitUntil(self.registration.showNotification(title, options));
});

//3.32 后台推送：Worker 用 aes128gcm 加密发来的正文就是这个 JSON
//（页面完全关掉时也只有这里会醒过来，所以标题正文都放在推送体里）
self.addEventListener("push", function(event){
    let data = {};
    try{
        data = event.data ? event.data.json() : {};
    }catch(error){
        data = { body: event.data ? event.data.text() : "" };//不是 JSON 就整段当正文
    }
    const title = String(data.title || "Ryaoe");
    const options = {
        body: String(data.body || "收到一条新消息"),
        data: { url: String(data.url || "./") }//点通知时按这个地址打开
    };
    if(data.tag){
        options.tag = String(data.tag);
        options.renotify = true;
    }
    event.waitUntil(self.registration.showNotification(title, options));
});

//点通知：有打开的页面就聚焦并让它切到聊天页；一个页面都没有才新开一个
self.addEventListener("notificationclick", function(event){
    event.notification.close();
    const target = (event.notification.data && event.notification.data.url) || "./?fromNotification=1";
    event.waitUntil((async function(){
        const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
        for(let i = 0; i < windows.length; i++){
            const client = windows[i];
            if("focus" in client){
                await client.focus();//先切回前台
                //4.4 把点开时用的地址一起交给页面：来电通知要靠它接上来电界面
                client.postMessage({ type: NOTIFICATION_CLICK, url: target });
                return;
            }
        }
        //没有可用页面：新开一个，用查询参数告诉页面「这次回来是为了看聊天」
        await self.clients.openWindow(target);
    })());
});
