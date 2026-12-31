//启动第一段：主页面与图标先就绪（state / icons-runtime / home 都已加载）
//原来这份在 home.js 末尾和 index.html 里各有一份，2.62 合并到这里，只保留一处
//④ 主页面绘制只跟「切到主页」走（showPage 里已调用 renderHome），从 window.resize 上摘掉：
//   键盘弹起 / 转屏时不再整块重建首页 DOM、不再跑全文档图标自检
hydrateIcons(document);//初始化：底栏等静态图标
renderHome();
checkIcons();//初始化后自检一次：图标键是否齐全、按钮是否有占位
startPeerActiveScheduler();//2.852 peer 主动行为（来电等）开始排期
//2.8 版本检测已内联进 index.html 末尾：旧页面不会加载新加的外部脚本，脚本文件里做不出来

//启动第二段：从 indexDB 读库并渲染（顺序固定，不要调换）
//openDB → 备份自检 → 读信件 → 读消息 → 读设置 → 读分组 → 读媒体 / 迁移 / 头像 → renderMessages → 通知参数 → 备份提醒
    //从indexDB加载消息数据
(async function() {
try{
await openDB();
checkBackupCoverage();//2.575 启动自检：库里实际仓库 vs 备份白名单，漏项在控制台点名
await loadLettersOnce();//2.575 启动就补读信件，之后导出 / 迁移备份都不会拿到空信件
await loadFragmentsOnce();//2.575 启动就补读时光碎片，之后导出 / 迁移备份都不会拿到空碎片
//read messages
    const saveMessages = await loadData("messages","all");
        if(saveMessages !== null && saveMessages !== undefined){
        messagesData = saveMessages;
    }
    //一次性清理：user 消息不再保留注释字段
    let userNoteCleaned = false;
    messagesData.forEach(function(m){
        if(m.who === "user" && (m.note || m.noteHidden !== undefined)){
            delete m.note;
            delete m.noteHidden;
            userNoteCleaned = true;
        }
    });
    if(userNoteCleaned){
        await saveData("messages","all",messagesData);
    }
    markMessagesReady();//3.1 消息已读完：启动窗口里的提问可以安全入内存并落库了
    //read settings
    const savedSettings = await loadData("settings","all");
            appSettings = normalizeSettings(savedSettings);
            renderSettingsForm();//按当前设置回填
            applyKeepAliveState();//2.59 开着保活就顺手播起来；没手势会挂一次性监听
            registerNotificationSW();//2.6 环境支持就注册 SW；不支持 / 失败都静默跳过
        
 //read collections
const savedGroups = await loadData("collections","all");
        if(savedGroups !== null && savedGroups !== undefined){
            if (Array.isArray(savedGroups)){
                wordGroups = savedGroups;
            }else{
                wordGroups = Object.entries(savedGroups).map(function(pair){
                    return {name:pair[0],words:pair[1]};
                });
            }
        }

        //先去重（按类型分别去重），再补类型
        wordGroups = dedupeWordGroups(wordGroups);
        wordGroups = ensureGroupTypes(wordGroups);
        //每个类型各自保留一个“未分组”，排在本类型最前面
        wordGroups = normalizeUngroupedGroups(wordGroups);
        markLetterDataReady();//3.32 昵称与字卡库都到位了：信件从这里往后才允许生成
        //2.9 拍一拍：记录单独存在 pats 仓库，分组名在 settings.tapGroups
        const savedPats = await loadData("pats","all");
        patRecords = Array.isArray(savedPats) ? savedPats : [];
        resetPatGroupsCache();//按读出的记录与分组重建视图
        //2.9 emoji 库：只接受非空字符串；老库没有这个仓库时就是空数组
        const savedEmojis = await loadData("emojis","all");
        emojiList = Array.isArray(savedEmojis) ? savedEmojis.filter(function(value){
            return typeof value === "string" && value !== "";
        }) : [];
        //4.0 情绪字卡：卡库整份存在 emotionCards 仓库的 "all" 键
        await loadEmotionCardsOnce();
        //3.35 查岗字卡：卡库整份存在 inspectionCards 仓库的 "all" 键（与情绪字卡各管各的）
        await loadInspectionCardsOnce();
        renderWordsEditor();

  //把读出来的消息从重新显示到页面上
//2.58 媒体仓库：先读出来，再做一次性迁移（老消息里的内嵌图片抽出去）
mediaData = (await loadData("media","all")) || [];
if(!Array.isArray(mediaData)){
    mediaData = [];
}
rebuildMediaMap();
//3.39 主页面改版：旧大组件图片在 media 仓库（固定 id home-widget-image），先导出成 JSON 再删；跑过就不再跑
await cleanupHomeWidgetImages();
//2.64 聊天图片从 images 仓库整仓读进内存（键 img_ 开头；同仓库里的老头像键不参与聊天渲染）
await loadChatImages();
//2.64 内嵌 dataURL → media 的老迁移已停用：聊天图片改存 images，迁出来的 mediaId 没人解析了
//（media 里已有的老 kind:"image" 记录不读、不删，留在库里不管）
// await migrateEmbeddedMedia();
//2.574 头像从 images 复制进 media；幂等，搬过就什么都不做，不导备份
await migrateAvatars();
await loadAvatarUrls();//头像按 media id 取，媒体读完才取，消息里才能直接铺图
await loadBackgroundUrls();//2.63 背景图同样按 media 固定 id 取；取不到是空串，背景层透明
renderBackgrounds();//2.63 把背景铺到两层背景上（没有图就什么都不铺）
renderHomeWidget();//3.39 纪念日方形卡片：日期 / 天数 / 自定义文本（设置已在上面读过）
renderHomeNote();//3.395 备忘组件：正文两行 + 上次更改时间与已过去天数
//3.4 待办：清单与条目读进内存后再画主页小组件（周数 / 日期 / 今天的前四条）
await loadTodosOnce();
renderHomeTodo();
//4.2 提醒：读提醒事项与系统通知开关，随后启动到点调度（本步只做到点判定，推送留到第二步）
await loadRemindersOnce();
startReminderScheduler();
//4.4 来电走云端计划：排今天起 3 天的槽位、登记云端，并把已到点的兑现（冷启动 / 点通知进来）
if(typeof startCallPushScheduler === "function"){
    startCallPushScheduler();
}
//4.3 信件三条系统通知：按「系统通知」开关把未来该发的补登记到云端（已过点的不补推）
if(typeof syncLetterNoticePush === "function"){
    syncLetterNoticePush().catch(function(error){
        console.warn("[信件通知] 启动补齐失败", error);
    });
}
renderMessages();
restoreQuestionResultsOnBoot();//2.75 提问卡片：过期的补算，没到点的接着等（基准是提问时间）
handleNotificationLaunchParam();//2.6 从通知新开窗口进来时直接切到聊天页
if(shouldShowBackupReminder()){//2.58 进站检查一次备份提醒
    openBackupReminder();
}
//3.36 查岗第二轮：App 开着时的本地排期（报备 / 检查 / 思念的呼唤）；
//放在启动链最末，等消息、字卡、情绪字卡与备份提醒都就位后再开始判
if(typeof startInspectionScheduler === "function"){
    startInspectionScheduler();
}
//3.37 查岗第三轮：把同一份任务登记到 /schedule，App 关着也能收到推送；
//启动时先同步一轮台账，再把本地没兑现的到点任务补弹
if(typeof startInspectionPushScheduler === "function"){
    startInspectionPushScheduler();
}
}catch(error){
    //await 链里任何一步失败都必须在这里落地：否则 async IIFE 会静默停住，
    //页面看起来正常，但历史消息、发送、peer 回复全都停在半路
    console.error("启动失败：数据库未能就绪，历史消息与聊天功能暂不可用", error);
    const blocked = error && /占用|超时/.test(error.message || "");
    alert(blocked
        ? "数据库被另一个旧页面占用，历史消息没有加载。请关闭其他标签页后刷新本页面。"
        : "数据库打开失败，历史消息没有加载。请刷新页面重试。");
}
    })();
