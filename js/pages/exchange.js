//3.1 交流：主页面入口、记录库（readings 仓库）、记录列表与详情
//记录结构：{ id, kind:"forge"|"cards", title（主问题）, items:[{question, result}], time }
const READING_KIND_CARDS = "cards";
const READING_KIND_FORGE = "forge";
let recordDetailId = "";//详情页当前看的是哪一条
let recordNoteEditing = false;//3.1 注释编辑态：每条右侧出现 pen-line
let recordNoteEditIndex = -1;//正在编辑注释的那一条（-1 表示没在编辑）

//懒加载：与信件 / 碎片同一套，读过就不再回库
async function loadReadingsOnce(){
    if(readingsLoaded) return;
    const saved = await loadData("readings","all");
    readingsData = Array.isArray(saved) ? saved : [];
    readingsLoaded = true;
}
async function saveReadings(){
    await saveData("readings","all",readingsData);
}
function newReadingId(){
    return "rd_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2,6);
}

//新增一条记录：落库后列表页下次进入就能读到
//extra 可选：卡牌传讯会带 deck（牌种），刀装问答不需要
async function addReadingRecord(kind,title,items,extra){
    const record = {
        id:newReadingId(),
        kind:kind,
        title:String(title || "").trim() || "未命名记录",
        items:Array.isArray(items) ? items : [],
        time:new Date().toLocaleString()
    };
    if(extra && extra.deck){
        record.deck = extra.deck;
    }
    readingsData.push(record);
    await saveReadings();
    return record;
}

//某类记录，按时间从新到旧
function readingsOfKind(kind){
    return readingsData.filter(function(record){
        return record && record.kind === kind;
    }).sort(function(a,b){
        const da = parseMsgTime(a.time);
        const db = parseMsgTime(b.time);
        return (db ? db.getTime() : 0) - (da ? da.getTime() : 0);
    });
}

//列表时间：本年「X月X日 时:分」，跨年带年份
function readingTimeText(time){
    const date = parseMsgTime(time);
    if(!date){
        return "";
    }
    return formatMsgDay(date) + " " + formatMsgClock(date);
}
//详情时间：一律带年份
function readingFullTimeText(time){
    const date = parseMsgTime(time);
    if(!date){
        return "";
    }
    return date.getFullYear() + "年" + (date.getMonth() + 1) + "月" + date.getDate() + "日 " + formatMsgClock(date);
}

//一个列表：卡片只有主问题与右下角时间，点整卡进详情
function renderRecordList(kind,listBox){
    if(!listBox){
        return;
    }
    listBox.innerHTML = "";
    const list = readingsOfKind(kind);
    if(list.length === 0){
        const empty = document.createElement("div");
        empty.className = "recordsEmpty";
        empty.textContent = "还没有记录";
        listBox.appendChild(empty);
        return;
    }
    list.forEach(function(record){
        const card = document.createElement("button");
        card.type = "button";
        card.className = "recordCard";
        const title = document.createElement("span");
        title.className = "recordCardTitle";
        title.textContent = record.title || "未命名记录";
        const time = document.createElement("span");
        time.className = "recordCardTime";
        time.textContent = readingTimeText(record.time);
        card.appendChild(title);
        card.appendChild(time);
        card.addEventListener("click",function(){
            recordDetailId = record.id;
            recordNoteEditing = false;//每次从列表进详情都退出注释编辑态
            recordNoteEditIndex = -1;
            document.getElementById("recordDetailNoteBtn").classList.remove("is-on");
            showPage("recordDetailPage");
        });
        listBox.appendChild(card);
    });
}

//记录页：两个列表各画各的
async function renderRecordsPage(){
    await loadReadingsOnce();
    renderRecordList(READING_KIND_CARDS,document.getElementById("recordsCardsList"));
    renderRecordList(READING_KIND_FORGE,document.getElementById("recordsForgeList"));
}

//详情页：标题、时间、逐条内容
function renderRecordDetail(){
    const body = document.getElementById("recordDetailBody");
    if(!body){
        return;
    }
    body.innerHTML = "";
    const record = readingsData.find(function(item){
        return item && item.id === recordDetailId;
    });
    if(!record){
        const empty = document.createElement("div");
        empty.className = "recordsEmpty";
        empty.textContent = "记录不存在或已被删除";
        body.appendChild(empty);
        return;
    }
    const card = document.createElement("div");
    card.className = "recordDetailCard";

    const title = document.createElement("div");
    title.className = "recordDetailTitle";
    title.textContent = record.title || "未命名记录";
    card.appendChild(title);

    const time = document.createElement("div");
    time.className = "recordDetailTime";
    time.textContent = readingFullTimeText(record.time);
    card.appendChild(time);

    if(record.deck){//3.1 卡牌传讯：详情里标明这次用的牌种
        const deckLine = document.createElement("div");
        deckLine.className = "recordDetailDeck";
        deckLine.textContent = "牌种：" + (record.deck === "lenormand" ? "雷诺曼" : "塔罗");
        card.appendChild(deckLine);
    }

    (record.items || []).forEach(function(item, index){
        const row = document.createElement("div");
        row.className = "recordDetailItem";
        const head = document.createElement("div");
        head.className = "recordDetailItemHead";
        const question = document.createElement("div");
        question.className = "recordDetailQuestion";
        question.textContent = item.question || "（未填写问题）";
        head.appendChild(question);
        if(recordNoteEditing){//编辑态：每条最右侧一个 pen-line
            const pen = document.createElement("button");
            pen.type = "button";
            pen.className = "recordNotePen";
            pen.dataset.icon = "pen-line";
            pen.setAttribute("aria-label", "编辑注释");
            pen.title = "编辑注释";
            pen.addEventListener("click",function(){
                recordNoteEditIndex = (recordNoteEditIndex === index) ? -1 : index;
                renderRecordDetail();
            });
            head.appendChild(pen);
        }
        row.appendChild(head);
        const result = document.createElement("div");
        result.className = "recordDetailResult";
        result.textContent = item.result || "未完成";
        row.appendChild(result);

        if(recordNoteEditIndex === index){//正在改这条：输入框 + 确认 / 取消
            const edit = document.createElement("div");
            edit.className = "recordNoteEdit";
            const input = document.createElement("input");
            input.type = "text";
            input.className = "recordNoteInput";
            input.placeholder = "写点注释";
            input.value = item.note || "";//已存在的注释带出原文
            const ok = document.createElement("button");
            ok.type = "button";
            ok.className = "recordNoteOk";
            ok.textContent = "确认";
            const cancel = document.createElement("button");
            cancel.type = "button";
            cancel.className = "recordNoteCancel";
            cancel.textContent = "取消";
            ok.addEventListener("click",function(){
                saveRecordNote(item,input.value);
            });
            cancel.addEventListener("click",function(){
                recordNoteEditIndex = -1;
                renderRecordDetail();
            });
            edit.appendChild(input);
            edit.appendChild(ok);
            edit.appendChild(cancel);
            row.appendChild(edit);
        }else if(item.note){//固定显示一行灰色注释
            const note = document.createElement("div");
            note.className = "recordNoteText";
            note.textContent = item.note;
            row.appendChild(note);
        }
        card.appendChild(row);
    });

    body.appendChild(card);
    hydrateIcons(body);
    checkIcons();
}

//确认注释：写进该条 item 的 note，整份记录重新落库（空内容按删除处理）
async function saveRecordNote(item, value){
    const text = String(value || "").trim();
    if(text === ""){
        delete item.note;
    }else{
        item.note = text;
    }
    await saveReadings();
    recordNoteEditIndex = -1;
    renderRecordDetail();
}

/* ---------- 页签与页面跳转 ---------- */

let exchangeTab = "cards";//当前页签：cards / forge

//切页签：只换内容视图，顶栏不动（同信箱的寄出/收到）
function setExchangeTab(tab){
    exchangeTab = tab === "forge" ? "forge" : "cards";
    document.querySelectorAll(".exchangeTab").forEach(function(btn){
        btn.classList.toggle("active",btn.dataset.tab === exchangeTab);
    });
    document.getElementById("exchangeCardsView").classList.toggle("active",exchangeTab === "cards");
    document.getElementById("exchangeForgeView").classList.toggle("active",exchangeTab === "forge");
    if(exchangeTab === "forge"){
        enterForgePage();//保证至少有一个问题框
    }else{
        enterCardsPage();//按当前牌库重画抽牌方框
    }
}

//每次进交流页：默认停在「卡牌传讯」
function enterExchangePage(){
    setExchangeTab("cards");
}

document.querySelectorAll(".exchangeTab").forEach(function(btn){
    btn.addEventListener("click",function(){
        setExchangeTab(btn.dataset.tab);
    });
});
document.getElementById("exchangeBackBtn").addEventListener("click",function(){
    if(exchangeTab === "cards" && cardsHasUnsaved()){//3.1 卡牌传讯有未保存数据：先问一句
        document.getElementById("cardsExitModal").classList.add("show");
        return;
    }
    showPage("homePage");
});
document.getElementById("exchangeRecordsBtn").addEventListener("click",function(){
    showPage("recordsPage");
});
document.getElementById("recordsBackBtn").addEventListener("click",function(){
    showPage("exchangePage");
});
document.getElementById("recordDetailBackBtn").addEventListener("click",function(){
    recordNoteEditing = false;
    recordNoteEditIndex = -1;
    document.getElementById("recordDetailNoteBtn").classList.remove("is-on");
    showPage("recordsPage");
});
//注释编辑态开关：进编辑态后每条右侧出现 pen-line
document.getElementById("recordDetailNoteBtn").addEventListener("click",function(){
    recordNoteEditing = !recordNoteEditing;
    recordNoteEditIndex = -1;
    this.classList.toggle("is-on",recordNoteEditing);
    renderRecordDetail();
});
