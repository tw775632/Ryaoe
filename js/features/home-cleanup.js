//3.39 主页面改版：旧大组件（上 2/3 图片 + 下 1/3 纪念日）已经拆掉，只留方形纪念日卡片，图片功能整体下线
//旧大组件里存的那张图在 media 仓库：固定 id home-widget-image、kind homeWidget，同一位置只留一条，换图即覆盖
//本轮一次性处理：先把命中的记录导出成 JSON（含 base64）下载，再从 media 仓库删掉；只认这两种标识
//聊天图片与时光碎片的图都在 images 仓库（键 img_ 开头），一条都不碰
const HOME_WIDGET_MEDIA_ID = "home-widget-image";//旧大组件图片的固定 id（import.js 判「按位置覆盖」也用它）
const HOME_WIDGET_MEDIA_KIND = "homeWidget";//旧大组件图片的 kind
const HOME_IMAGE_CLEANUP_KEY = "homeWidgetImageCleanup";//本机台账：存清理条数，存在即表示跑过
const HOME_IMAGE_BACKUP_NAME = "home-images-backup.json";//导出文件名与导出内容一一对应

//命中判定：固定 id 或 kind 任一对上就算旧大组件图片（老库里两种写法都出现过）
function isHomeWidgetImageRecord(item){
    return !!item && (item.id === HOME_WIDGET_MEDIA_ID || item.kind === HOME_WIDGET_MEDIA_KIND);
}

//导出载荷：仓库名 + 命中条件 + 条数 + 原始记录（data 就是 base64 dataURL，原样带走）
function homeImageBackupPayload(items){
    return {
        exportedAt: new Date().toISOString(),
        reason: "3.39 主页面改版：旧大组件下线，图片先导出再从 media 仓库删除",
        store: "media",
        match: {id: HOME_WIDGET_MEDIA_ID, kind: HOME_WIDGET_MEDIA_KIND},
        count: items.length,
        items: items.map(function(item){ return Object.assign({}, item); }),
    };
}

//落盘：与备份导出同一套写法（Blob + 临时 a 标签），只是文件名固定，方便对着 .selfcheck 里的同名备份核对
function downloadHomeImageBackup(payload){
    const blob = new Blob([JSON.stringify(payload, null, 2)], {type:"application/json"});
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = HOME_IMAGE_BACKUP_NAME;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function(){
        URL.revokeObjectURL(url);
    }, 1000);
}

//一次性清理：导不出就不删（下次启动再试），导出成功才落库并记台账；返回删掉的条数
async function cleanupHomeWidgetImages(){
    if(localStorage.getItem(HOME_IMAGE_CLEANUP_KEY) !== null){
        return 0;//跑过了：不重复下载、不重复删
    }
    const hits = mediaData.filter(isHomeWidgetImageRecord);
    try{
        if(hits.length > 0){
            downloadHomeImageBackup(homeImageBackupPayload(hits));//先给文件，再动库
            const nextMedia = mediaData.filter(function(item){
                return !isHomeWidgetImageRecord(item);
            });
            await saveData("media", "all", nextMedia);
            mediaData = nextMedia;
            rebuildMediaMap();
        }
        console.info("[主页改版] 旧大组件图片清理完毕：" + hits.length + " 条");
        localStorage.setItem(HOME_IMAGE_CLEANUP_KEY, String(hits.length));
        return hits.length;
    }catch(error){
        console.warn("[主页改版] 旧大组件图片导出失败，本次不删，下次启动重试", error);
        return 0;
    }
}
