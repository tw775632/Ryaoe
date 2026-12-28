//页面
const pages = document.querySelectorAll(".page")
const barBtn = document.querySelectorAll(".barBtn");

const defaultSettings = {
    waitSeconds:1,
    minDelay:1,
    maxDelay:4,
    userName:"user",//显示名，数据里的 who 仍然是 user/peer
    peerName:"peer",
    peerRemark:"",//2.58 备注：只用于聊天页顶栏标题，留空就显示「备注区」
    lastBackupAt:"",//2.58 上次备份的本地日期 YYYY-MM-DD，空表示从没备份过
    backupReminderDismissedDate:"",//2.58 备份提醒被关掉的本地日期，当天不再弹
    keepAliveEnabled:false,//2.59 后台静音保活开关：布尔值，不走数字那套校验
    letterReminderHour:12,//2.61 提醒寄信：0–23 的整点，到点后进「寄出的信」才自动开信纸
    fragmentTags:["#未分类","#收藏"],//2.67 时光碎片标签库：#未分类 必须始终存在且排第一
    questionWaitSeconds:10,//2.75 提问卡片从提问到出结果的等待秒数（3–60 取整）
    anniversaryDate:"",//2.8 纪念日日期 YYYY-MM-DD，空表示还没设定
    anniversaryText:"",//2.8 纪念日自定义文本，最多 15 个字符
    homeNoteText:"",//3.395 主页备忘正文：最多两行（可换行），空 = 还没写过
    homeNoteUpdatedAt:"",//3.395 主页备忘上次更改日期 YYYY-MM-DD；空 = 还没写过
    dndStartHour:23,//2.852 免打扰开始整点（0–23）；start === end 视为不启用
    dndEndHour:8,//2.852 免打扰结束整点（0–23）；start > end 表示跨天
    tapGroups:["未分类"],//2.9 拍一拍分组：与字卡分组无关，未分类必须始终存在且排第一
};
let appSettings = Object.assign({},defaultSettings);
//词库
let wordGroups = [
       {name:"未分组",words:[],type:"wordCard"},
];

let messagesData = [];//消息数据
//3.1 消息库读完的标志：启动瞬间产生的提问要等这一刻再入内存，
//否则会被「从库里读到的旧数组」覆盖，出现「问完刷新就没了」
let messagesReady = false;
let messagesReadyResolve = null;
const messagesReadyPromise = new Promise(function(resolve){ messagesReadyResolve = resolve; });
function markMessagesReady(){
    messagesReady = true;
    if(messagesReadyResolve){
        messagesReadyResolve();
    }
}
//最多等 4 秒：库打不开时也别把提问按钮卡死
async function waitMessagesReady(){
    if(messagesReady){
        return true;
    }
    await Promise.race([
        messagesReadyPromise,
        new Promise(function(resolve){ setTimeout(resolve,4000); }),
    ]);
    return messagesReady;
}
//3.32 信件生成的就绪闸门：拼一封信要用「设置里的昵称」和「字卡库 wordGroups」，
//这两样都在 boot 里排在读消息之后（settings → collections）。之前信件只等 messagesReady，
//于是在读消息那一刻就生成，落款拿到默认值 user / peer、字卡池还是空的，正文退化成兜底句。
let letterDataReady = false;//设置 + 字卡库都已读进内存
let letterDataReadyResolve = null;
const letterDataReadyPromise = new Promise(function(resolve){ letterDataReadyResolve = resolve; });
function markLetterDataReady(){
    letterDataReady = true;
    if(letterDataReadyResolve){
        letterDataReadyResolve();
    }
}
//最多等 8 秒：库慢也不把信箱页卡死；超时返回 false，这一轮干脆不生成
async function waitLetterDataReady(){
    if(letterDataReady){
        return true;
    }
    await Promise.race([
        letterDataReadyPromise,
        new Promise(function(resolve){ setTimeout(resolve,8000); }),
    ]);
    return letterDataReady;
}
//2.58 媒体仓库：图片/表情包单独存（数组放在 media 仓库的 all 键下，和 messages 等保持一致）
const MEDIA_KIND_IMAGE = "image";
const MEDIA_KIND_STICKER = "sticker";
const MEDIA_KIND_AVATAR = "avatar";//2.574 头像也走媒体仓库，单独一种 kind
const MEDIA_KIND_CHAT_BACKGROUND = "chatBackground";//2.63 聊天背景
const MEDIA_KIND_HOME_WALLPAPER = "homeWallpaper";//2.63 主页面壁纸
//3.39 主页面改版：旧大组件图片的 kind（homeWidget）已从白名单退场，遗留记录由 js/features/home-cleanup.js 清掉
let mediaData = [];//[{id, kind, mime, data, createdAt}]
let mediaMap = {};//id → 媒体对象，渲染时按 mediaId 直接取
//2.64 聊天图片是一次性内容，单独放 images 仓库：一条一个键（键就是图片 id），值直接是 dataURL 字符串
//键前缀 img_ 用来和 images 里早期的 avatar_user / avatar_peer 老头像数据区分开
const CHAT_IMAGE_KEY_PREFIX = "img_";
let chatImageMap = {};//图片 id → dataURL，渲染时同步取（启动时一次性读进内存）
let currentGroup = "未分组";//默认为未分组
let currentGroupByType = {wordCard:"未分组", patTap:"未分类", emotionCard:"未分类"};//每个类型各自记住自己选中的分组

//同一个字符串既是 images 仓库的老键名，也是 media 里的固定 id：位置固定，迁移天然幂等
const AVATAR_KEYS = {user:"avatar_user", peer:"avatar_peer"};
let avatarUrls = {user:"", peer:""};
let avatarPickWho = null;//点头像后等文件选择的目标
//2.63 背景图：固定 id（同一条记录覆盖式保存），读取后放进内存缓存，取不到就是空串
const BACKGROUND_KEYS = {chat:"chat-background", home:"home-wallpaper"};
let backgroundUrls = {chat:"", home:""};
let nameDialogWho = null;//称呼弹层当前改的是谁
//文字类设置：单独校验，别被数字那套逻辑误伤
//2.8 纪念日两项也是文字类：日期按格式校验、文本按字数截断，都走下面的单项规整
const NAME_SETTING_KEYS = ["userName","peerName","peerRemark","lastBackupAt","backupReminderDismissedDate","anniversaryDate","anniversaryText","homeNoteText","homeNoteUpdatedAt"];

//2.59 布尔类设置：Number(true)=1 会被存成数字，所以跳过数字那一套，单独按 true 判定
const FLAG_SETTING_KEYS = ["keepAliveEnabled"];

//2.67 数组类设置：Number(array) 会得出 0 / NaN，必须跳过数字那套，单独按字符串数组规整
const LIST_SETTING_KEYS = ["fragmentTags","tapGroups"];//2.9 tapGroups：拍一拍分组名数组

//2.9 拍一拍：记录放 pats 仓库，形如 {id, text, group, time}；text 内用 {a}/{b} 占位符
let patRecords = [];
//2.9 emoji 库：只存字符串，用户自己添加；peer 回复时按 20% 拼到文字前后
let emojiList = [];
//3.1 交流记录：放 readings 仓库，形如 {id, kind:"forge"|"cards", title, items:[{question, result}], time}
let readingsData = [];
let readingsLoaded = false;//是否已经从库里读过（与信件 / 碎片同一套懒加载标记）
//4.2 提醒：reminders 仓库两个键——"all" 存提醒事项，"switches" 存系统通知开关
//提醒项 {id, text, date:"YYYY-MM-DD", time:"HH:MM", repeat:"none"|"daily"|"weekly", createdAt, firedAt, lastFiredAt}
let remindersData = [];
let remindersLoaded = false;//是否已经从库里读过
//系统通知开关：寄信 / 来信 / 留言 / 来电 / 报备 / 检查 / 思念；true = 开
let reminderSwitches = {letterSent:true, letterReceived:true, message:true, call:true, inspectionReport:true, inspectionCheck:true, inspectionMissing:true};
//系统通知文案：条目 key → [{id, text}]；text 里的换行原样保留（用户用换行 / 缩进表达层级）
let reminderCopies = {};
