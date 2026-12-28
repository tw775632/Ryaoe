//3.395 主页面「备忘」小组件：点文本区就能写（最多两行），虚线下面显示「上次更改时间 + 已过去 X 日」
//只存当前这一条：appSettings.homeNoteText（最多两行的文本，可换行）与 appSettings.homeNoteUpdatedAt（YYYY-MM-DD）
//不做历史记录；两个键都在 settings 仓库里，导出全部数据会一起带走
const HOME_NOTE_GUIDE = "点这里写一条备忘";//还没写过时第一行的引导字
const HOME_NOTE_EMPTY_META = "还没写过";//还没写过时虚线下面那句
const HOME_NOTE_MAX_LINES = 2;//输入与显示的共同上限：两行，卡片高度刚好装下
const HOME_NOTE_LINE_HEIGHT = 20;//与 .homeNoteText 的 line-height 保持一致
const HOME_NOTE_DAY_TICK = 60000;//跨天巡检间隔：一分钟看一次本地日期有没有变

let homeNoteDraft = "";//弹窗里正在编辑的这一版：只有点「确认」才写进设置
let homeNoteDayKey = "";//上次渲染时的本地日期，用来发现跨天

/* ===== 日期 ===== */
//本地日期键 YYYY-MM-DD：按本地时区算，不用 toISOString（那是 UTC，会差一天）
function homeNoteTodayKey(){
    const now = new Date();
    return now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0") + "-" + String(now.getDate()).padStart(2, "0");
}

//把 YYYY-MM-DD 显示成 YYYY.MM.DD（与纪念日卡片同一个写法）
function homeNoteDotDate(key){
    return String(key || "").replace(/-/g, ".");
}

//已过去几天：两边都归零到本地 0 点再相减，避开时区与夏令时的小时偏移；今天 0、以后负数不出（按 0 算）
function homeNotePassedDays(key){
    const parts = String(key || "").split("-");
    if(parts.length !== 3){
        return 0;
    }
    const target = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    if(isNaN(target.getTime())){
        return 0;
    }
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    return Math.max(0, Math.round((today.getTime() - target.getTime()) / 86400000));
}

/* ===== 渲染 ===== */
//没写过：第一行放引导字、虚线下面写「还没写过」
//写过：文本原样显示（pre-line 保留换行），虚线下面写「上次更改时间 YYYY.MM.DD，已过去 X 日」
function renderHomeNote(){
    const textEl = document.getElementById("homeNoteText");
    const metaEl = document.getElementById("homeNoteMeta");
    if(!textEl || !metaEl){
        return;
    }
    homeNoteDayKey = homeNoteTodayKey();//记下这次渲染的日期，跨天时靠它触发重算
    const text = normalizeHomeNoteText(appSettings.homeNoteText);
    if(text === ""){
        textEl.textContent = HOME_NOTE_GUIDE;
        textEl.classList.add("isGuide");
        metaEl.textContent = HOME_NOTE_EMPTY_META;
        return;
    }
    textEl.textContent = text;
    textEl.classList.remove("isGuide");
    const dateKey = String(appSettings.homeNoteUpdatedAt || "");
    if(dateKey === ""){
        metaEl.textContent = HOME_NOTE_EMPTY_META;//老数据只有文本、没有日期时也不显示 0 日
        return;
    }
    metaEl.textContent = "上次更改时间 " + homeNoteDotDate(dateKey) + "，已过去 " + homeNotePassedDays(dateKey) + " 日";
}

//跨天：本地日期换了就重算「已过去 X 日」，不用退出重进
function refreshHomeNoteByDay(){
    if(homeNoteTodayKey() !== homeNoteDayKey){
        renderHomeNote();
    }
}

/* ===== 编辑弹窗 ===== */
//按输入框实际排版算现在占了几行：把高度压到 0 再量 scrollHeight
//（textarea 的 scrollHeight 不会小于可见高度，height:auto 时只写一行也会报满高，压到 0 才量得准）
function homeNoteEditorLines(el){
    const prevHeight = el.style.height;
    el.style.height = "0px";
    const style = getComputedStyle(el);
    const innerHeight = el.scrollHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
    el.style.height = prevHeight;
    return Math.max(1, Math.round(innerHeight / HOME_NOTE_LINE_HEIGHT));
}

//提示行：空着时说明规则 / 只写了一行 / 已经写满两行
function renderHomeNoteHint(full){
    const hint = document.getElementById("homeNoteHint");
    const input = document.getElementById("homeNoteInput");
    if(!hint || !input){
        return;
    }
    if(input.value === ""){
        hint.textContent = "最多两行，回车可以换行";
        hint.classList.remove("isFull");
        return;
    }
    if(full || homeNoteEditorLines(input) >= HOME_NOTE_MAX_LINES){
        hint.textContent = "已写满两行，再多就写不进去了";
        hint.classList.add("isFull");
        return;
    }
    hint.textContent = "还能再写一行";
    hint.classList.remove("isFull");
}

function openHomeNoteModal(){
    const input = document.getElementById("homeNoteInput");
    if(!input){
        return;
    }
    homeNoteDraft = normalizeHomeNoteText(appSettings.homeNoteText);
    input.value = homeNoteDraft;
    document.getElementById("homeNoteModal").classList.add("show");
    renderHomeNoteHint(false);
    input.focus();
    const end = input.value.length;
    input.setSelectionRange(end, end);//光标落到末尾，接着写
}

function closeHomeNoteModal(){
    document.getElementById("homeNoteModal").classList.remove("show");
}

/* ===== 事件 ===== */
//点文本区打开弹窗；role=button 让键盘也能进（回车 / 空格）
document.getElementById("homeNoteText").addEventListener("click", openHomeNoteModal);
document.getElementById("homeNoteText").addEventListener("keydown", function(event){
    if(event.key === "Enter" || event.key === " "){
        event.preventDefault();
        openHomeNoteModal();
    }
});

//输入时守两行：超了就退回上一版（等于「输不进去」），并把提示点亮
document.getElementById("homeNoteInput").addEventListener("input", function(){
    if(homeNoteEditorLines(this) > HOME_NOTE_MAX_LINES){
        this.value = homeNoteDraft;
        const end = this.value.length;
        this.setSelectionRange(end, end);
        renderHomeNoteHint(true);
        return;
    }
    homeNoteDraft = this.value;
    renderHomeNoteHint(false);
});

document.getElementById("homeNoteCancelBtn").addEventListener("click", closeHomeNoteModal);
document.getElementById("homeNoteModal").addEventListener("click", function(event){
    if(event.target === this){
        closeHomeNoteModal();//点遮罩关闭，不保存
    }
});

//确认：文本写进设置；只有内容真的变了才刷新「上次更改时间」，清空则连日期一起清掉
document.getElementById("homeNoteConfirmBtn").addEventListener("click", async function(){
    const text = normalizeHomeNoteText(document.getElementById("homeNoteInput").value);
    const before = normalizeHomeNoteText(appSettings.homeNoteText);
    const today = homeNoteTodayKey();
    let updatedAt = appSettings.homeNoteUpdatedAt || "";
    if(text === ""){
        updatedAt = "";//清空 = 回到「还没写过」
    }else if(text !== before || updatedAt === ""){
        updatedAt = today;
    }
    appSettings = normalizeSettings(Object.assign({}, appSettings, {
        homeNoteText: text,
        homeNoteUpdatedAt: updatedAt,
    }));
    closeHomeNoteModal();
    renderHomeNote();//先按新值重绘，再落库
    await saveSettings();
});

//前台恢复 / 每分钟巡检：发现跨天就把「已过去 X 日」刷新
document.addEventListener("visibilitychange", function(){
    if(!document.hidden){
        refreshHomeNoteByDay();
    }
});
setInterval(refreshHomeNoteByDay, HOME_NOTE_DAY_TICK);
