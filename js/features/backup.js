//2.575 备份白名单：仓库名 → 备份文件里的键
//lite:false 表示轻量化导出把整个仓库排除（目前只有 media）
//以后新增仓库：这里加一行 + buildBackupPayload 加对应键 + 导入流程接上
const BACKUP_STORES = [
    {store:"collections", key:"wordGroups"},
    {store:"messages",    key:"messagesData"},
    {store:"settings",    key:"settings"},
    {store:"images",      key:"images"},
    {store:"letters",     key:"letters"},
    {store:"media",       key:"media", lite:false},
    {store:"fragments",   key:"fragments"},
    {store:"pats",        key:"pats"},//2.9 拍一拍文案（分组名随 settings.tapGroups 一起走）
    {store:"emojis",      key:"emojis"},//2.9 自定义 emoji 库
    {store:"readings",    key:"readings"},//3.1 交流记录（刀装问答 / 卡牌传讯）
    {store:"emotionCards",key:"emotionCards"},//4.0 情绪字卡库（三类 + 小分组）
    {store:"reminders",   key:"reminders"},//4.2 提醒事项 + 系统通知开关
    {store:"inspectionCards",key:"inspectionCards"},//3.35 查岗字卡（地点 / 情话 / 互动 / 未分组）
    {store:"todos",       key:"todos"},//3.4 待办（清单 + 条目）
];

//2.59 可再生、不备份的仓库：静音音频随时能重新生成，备份里不带它，自检也不算漏项
const REGENERABLE_STORES = ["audios"];

//2.575 启动自检：库里存在、但不在白名单里的仓库 = 完整备份不会包含它
//轻量化只排除 media（白名单里标了 lite:false），不会把 media 误报成漏项
function checkBackupCoverage(){
    if(!dbInstance){
        return;
    }
    const covered = {};
    BACKUP_STORES.forEach(function(item){
        covered[item.store] = true;
    });
    REGENERABLE_STORES.forEach(function(name){
        covered[name] = true;//2.59 可再生仓库算已覆盖，不报「不会进备份」
    });
    const uncovered = Array.from(dbInstance.objectStoreNames).filter(function(name){
        return !covered[name];
    });
    if(uncovered.length === 0){
        console.log("[备份自检] 通过：库里所有仓库都会进完整备份");
        return;
    }
    uncovered.forEach(function(name){
        console.warn("[备份自检] 仓库「" + name + "」不会进备份：它不在 BACKUP_STORES 里。要备份它，请在 index.html 的 BACKUP_STORES 加一行 {store:\"" + name + "\", key:\"备份键\"}，并在 buildBackupPayload 与导入流程里接上对应数据。");
    });
}

//2.58 备份内容统一在这里拼：lite=true 时不带媒体仓库，并打上 lite 标记
//键名与 BACKUP_STORES 里的 key 一一对应，加新仓库时两处一起改
function buildBackupPayload(options){
    const opts = options || {};
    const payload = {
        wordGroups:wordGroups,
        messagesData:messagesData,
        settings:appSettings,
        letters:lettersData,
        fragments:fragmentsData,//2.65 碎片内容源
        pats:patRecords,//2.9 拍一拍文案
        tapGroups:appSettings.tapGroups,//2.9 拍一拍分组（另存一份，导入时好合并）
        emojis:emojiList,//2.9 自定义 emoji 库
        readings:readingsData,//3.1 交流记录
        emotionCards:emotionCardStorePayload(),//4.0 情绪字卡：分组名 + 卡片
        reminders:reminderBackupPayload(),//4.2 提醒事项 + 系统通知开关
        inspectionCards:inspectionCardStorePayload(),//3.35 查岗字卡：地点行为卡 + 文本卡
        todos:todoStorePayload(),//3.4 待办：清单 + 条目
    };
    if(opts.lite){
        payload.lite = true;//标记：这份文件不含媒体，导入后缺图显示占位
    }else{
        payload.media = mediaData;//完整备份才带图片/表情包（2.574 起头像也在 media 里，一并带走）
        payload.images = chatImageBackupMap();//2.64 聊天图片（images 仓库里 img_ 开头的记录，id → dataURL）
    }
    return payload;
}

//下载 JSON：导出全部数据与轻量化导出共用
function downloadBackupJson(payload,filename){
    const json = JSON.stringify(payload,null,2);
    const blob = new Blob([json],{type:"application/json" });
    const url = URL.createObjectURL(blob);

    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    //把链接临时加到页面上，再点击然后移除
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    //延迟释放url
    setTimeout(function(){
        URL.revokeObjectURL(url);
    },1000);
}

//2.574 迁移专用备份：只下载文件，不调用 markBackupDone
//迁移不是用户主动备份，不能把「今天已备份」写进设置，否则备份提醒当天就不再弹
function downloadMigrationBackup(){
    downloadBackupJson(buildBackupPayload(),"backup" + getDateStamp() + ".json");
}

//导出文件函数（完整备份，含媒体）
//2.575 导出前先确保信件已从库读出：lettersData 默认是空数组，只有进过信箱页才会加载，
//不补读就会出现「完整备份里 letters 是空的」。loadLettersOnce 带 once 标记，读过直接返回、不重复读
async function exportAllData() {
    await loadLettersOnce();
    await loadFragmentsOnce();//2.65 先读碎片再拼包
    await loadReadingsOnce();//3.1 交流记录先读出来，别导出空数组
    await loadEmotionCardsOnce();//4.0 情绪字卡库
    await loadRemindersOnce();//4.2 提醒事项与开关，别导出空数组
    await loadInspectionCardsOnce();//3.35 查岗字卡库
    await loadTodosOnce();//3.4 待办：清单与条目
    downloadBackupJson(buildBackupPayload(),"backup" + getDateStamp() + ".json");
    markBackupDone();
}

//2.58 轻量化导出：不含媒体仓库，体积小，适合频繁备份
async function exportAllDataLite(){
    await loadLettersOnce();//2.575 同上：信件先读出来再拼包
    await loadFragmentsOnce();//2.65 先读碎片再拼包
    await loadReadingsOnce();//3.1 交流记录
    await loadEmotionCardsOnce();//4.0 情绪字卡库
    await loadRemindersOnce();//4.2 提醒事项与开关
    await loadInspectionCardsOnce();//3.35 查岗字卡库
    await loadTodosOnce();//3.4 待办：清单与条目
    downloadBackupJson(buildBackupPayload({lite:true}),"backup-lite" + getDateStamp() + ".json");
    markBackupDone();//轻量备份也算备份过
}


//点「轻量化导出」：直接下载，不再走确认弹窗
document.getElementById("exportLiteBtn").addEventListener("click",async function(){
    await exportAllDataLite();//2.575 导出前会先补读信件，所以这里是 async
});
//导出弹窗列表里要列出的内容：2.575 写全，方便核对备份范围
const exportContentList = [
    "字卡与分组",
    "聊天记录（含注释 / 塔罗 / 引用）",
    "设置与称呼备注",
    "信箱信件",
    "图片、表情包与头像",
    "时光碎片",//2.65
    "拍一拍与分组",//2.9
    "交流记录（刀装问答 / 卡牌传讯）",//3.1
    "聊天心情（情绪 / 心意 / 交流意图）",//4.1
    "提醒事项与系统通知（开关 / 文案）",//4.2
    "查岗字卡（地点 / 情话 / 互动）",//3.35
    "待办清单与条目",//3.4
];
function renderExportList() {
    const list = document.getElementById("exportItemsList");
    list.innerHTML = "";
    exportContentList.forEach(function(name){
        const li = document.createElement("li");
        li.textContent = name;
        list.appendChild(li);
    });
}
//点“导出全部数据”：先开弹窗，不直接下载
document.getElementById("exportBtn").addEventListener("click",function() {
    renderExportList();
    document.getElementById("exportModal").classList.add("show");
});

document.getElementById("exportCancelBtn").addEventListener("click",function() {
    document.getElementById("exportModal").classList.remove("show");
});
//弹窗里点击“导出”，再全部下载
document.getElementById("exportConfirmBtn").addEventListener("click",async function() {
    document.getElementById("exportModal").classList.remove("show");
    await exportAllData();//2.575 先补读信件再导出
});

//2.58 备份提醒：记下当天已备份（导出全部数据后调用），当天不再提醒
async function markBackupDone(){
    const todayKey = mailboxTodayKey();
    appSettings = normalizeSettings(Object.assign({},appSettings,{
        lastBackupAt:todayKey,
        backupReminderDismissedDate:todayKey,//当天已经备份，提醒也没必要再弹
    }));
    await saveSettings();
}

//2.58 备份提醒按钮配置：以后加按钮只往这个数组里加，DOM 由 renderBackupReminderActions 统一生成
const BACKUP_REMINDER_ACTIONS = [
    {
        id:"backupReminderBackupBtn",
        label:"备份全部数据",
        icon:"archive-arrow-down",
        handler:async function(){
            await exportAllData();//复用设置页的「导出全部数据」（内部已记 lastBackupAt）
            await markBackupDone();//记下 lastBackupAt
            closeBackupReminder(false);//已备份，直接关，不再记“关过”
        },
    },
    {
        id:"backupReminderLiteBtn",
        label:"轻量化导出",
        icon:"square-arrow-down-enter",
        handler:async function(){
            await exportAllDataLite();//复用轻量化导出：不含媒体仓库
            await markBackupDone();
            closeBackupReminder(false);
        },
    },
];

//按配置数组生成按钮：图标交给 hydrateIcons 填，文案直接放按钮里
function renderBackupReminderActions(){
    const box = document.getElementById("backupReminderActions");
    box.innerHTML = "";
    BACKUP_REMINDER_ACTIONS.forEach(function(action){
        const btn = document.createElement("button");
        btn.id = action.id;
        btn.type = "button";
        btn.className = "btn-mix";
        const icon = document.createElement("span");
        icon.className = "btnIcon";
        icon.dataset.icon = action.icon;
        btn.appendChild(icon);
        btn.appendChild(document.createTextNode(action.label));
        btn.addEventListener("click",action.handler);
        box.appendChild(btn);
    });
    hydrateIcons(box);
    checkIcons();
}

//距上次备份多少天（本地日期自然天数差）；从没备份过返回 null
function backupDaysSinceLast(){
    if(!appSettings.lastBackupAt){
        return null;
    }
    const last = mailboxParseKey(appSettings.lastBackupAt);
    const today = mailboxParseKey(mailboxTodayKey());
    if(!last || !today){
        return null;
    }
    const days = Math.round((today.getTime() - last.getTime()) / 86400000);
    return days < 0 ? 0 : days;
}

//标题文案：没备份过一句，否则「已有 X 天」
function backupReminderTitle(){
    const days = backupDaysSinceLast();
    if(days === null){
        return "还没有备份过数据，今天备份一下吧";
    }
    return "距离上次备份数据已有 " + days + " 天";
}

//进站检查：今天已备份、或今天已经关过，都不弹
function shouldShowBackupReminder(){
    const todayKey = mailboxTodayKey();
    if(appSettings.lastBackupAt === todayKey){
        return false;
    }
    if(appSettings.backupReminderDismissedDate === todayKey){
        return false;
    }
    return true;
}

function openBackupReminder(){
    document.getElementById("backupReminderTitle").textContent = backupReminderTitle();
    renderBackupReminderActions();
    document.getElementById("backupReminderModal").classList.add("show");
}

//dismiss=false 表示刚备份完，不用再记“今天关过”
async function closeBackupReminder(dismiss){
    document.getElementById("backupReminderModal").classList.remove("show");
    if(dismiss === false){
        return;
    }
    appSettings = normalizeSettings(Object.assign({},appSettings,{
        backupReminderDismissedDate:mailboxTodayKey(),
    }));
    await saveSettings();
}

document.getElementById("backupReminderCloseBtn").addEventListener("click",function(){
    closeBackupReminder(true);//右上角 X：记下当天，今天不再弹
});
//Escape 也能关：只在弹窗打开时生效
document.addEventListener("keydown",function(event){
    if(event.key !== "Escape"){
        return;
    }
    const modal = document.getElementById("backupReminderModal");
    if(!modal.classList.contains("show")){
        return;
    }
    closeBackupReminder(true);
});

//导出字卡函数（2.9 在拍一拍页导出的是 pats 与 tapGroups）
    document.getElementById("exportWordsBtn").addEventListener("click",function() {
        const isPat = currentCollectionType === PAT_TYPE;
        const data = isPat
            ? {pats:patRecords, tapGroups:appSettings.tapGroups}
            : {wordGroups:wordGroups,};
        const json = JSON.stringify(data,null,2);
        const blob = new Blob([json],{type:"application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = (isPat ? "patTaps" : "wordCards") + getDateStamp() + ".json";
        //把链接临时加到页面上，再点击然后移除
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        //延迟释放url
        setTimeout(function(){
            URL.revokeObjectURL(url);
        },1000);
    });
