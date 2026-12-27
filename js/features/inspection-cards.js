// ===== 3.35 查岗字卡（第一轮：只做卡库 + 编辑页；弹窗 / 抽卡 / 调度留到后面） =====
// 卡库：inspectionCards 仓库的 "all" 键 → { cards:[...] }
// 卡片两种，靠分组区分（kind 不单独落库，避免和分组对不上）：
//   地点卡：{ id, group:"地点", name:"家", actions:[{id,text}] }——一个地点名 + 若干条行为
//   文本卡：{ id, group:"情话"|"互动"|"未分组", text:"一句" }
// 分组固定四栏，顺序即界面顺序：地点 / 情话 / 互动 / 未分组
// 本轮不写 messages：聊天快照等抽卡那一轮再加，历史消息不会被这里影响
const INSPECTION_CARD_STORE = "inspectionCards";//IndexedDB 仓库名，DB_STORES 与 BACKUP_STORES 各同步一行
const INSPECTION_CARD_KEY = "all";
const INSPECTION_GROUP_PLACE = "地点";
const INSPECTION_GROUP_SWEET = "情话";
const INSPECTION_GROUP_INTERACT = "互动";
const INSPECTION_GROUP_UNGROUPED = "未分组";//新建卡的默认落点
const INSPECTION_GROUPS = [
    INSPECTION_GROUP_PLACE,
    INSPECTION_GROUP_SWEET,
    INSPECTION_GROUP_INTERACT,
    INSPECTION_GROUP_UNGROUPED,
];

let inspectionCards = [];//内存卡库：界面直接读它，改完调 saveInspectionCards 落库
let inspectionCardsLoaded = false;
let inspectionMode = false;//系统功能字卡当前是不是停在「查岗」
let inspectionGroup = INSPECTION_GROUP_UNGROUPED;//当前子分组，默认未分组（新建卡落这里）
let inspectionOpenCard = "";//当前展开的地点卡 id，空串表示都收起

// ---- 小工具：id、分组兜底、类型判定 ----

//卡片 / 行为的唯一 id：时间 + 随机，够一天里点几百次不撞
function inspectionNewId(prefix){
    return prefix + "_" + Date.now().toString(36) + Math.random().toString(36).slice(2,7);
}

//不认识的分组一律归到未分组，别让卡片因为分组名脏了就消失
function inspectionGroupOf(name){
    return INSPECTION_GROUPS.indexOf(name) !== -1 ? name : INSPECTION_GROUP_UNGROUPED;
}

//地点卡多一层行为；其余都是普通文本卡
function inspectionIsPlaceCard(card){
    return !!card && card.group === INSPECTION_GROUP_PLACE;
}

// ---- 规整：读库 / 导入共用 ----

//整份卡库规整：补齐 id、丢掉空卡、地点卡行为去空去重、文本卡按「分组 + 文案」去重
function normalizeInspectionCards(rawCards){
    if(!Array.isArray(rawCards)){
        return [];
    }
    const usedId = {};
    const usedText = {};
    const result = [];
    rawCards.forEach(function(raw){
        if(!raw || typeof raw !== "object"){
            return;
        }
        const group = inspectionGroupOf(typeof raw.group === "string" ? raw.group.trim() : "");
        let id = typeof raw.id === "string" && raw.id !== "" ? raw.id : "";
        if(id === "" || usedId[id]){
            id = inspectionNewId("ic");
        }
        if(group === INSPECTION_GROUP_PLACE){
            const name = typeof raw.name === "string" ? raw.name.trim() : "";
            if(name === ""){
                return;
            }
            const usedAction = {};
            const actions = [];
            (Array.isArray(raw.actions) ? raw.actions : []).forEach(function(item){
                const text = typeof item === "string" ? item : (item && typeof item.text === "string" ? item.text : "");
                const trimmed = text.trim();
                if(trimmed === "" || usedAction[trimmed]){
                    return;
                }
                usedAction[trimmed] = true;
                let actionId = item && typeof item.id === "string" && item.id !== "" && !usedId[item.id] ? item.id : "";
                if(actionId === ""){
                    actionId = inspectionNewId("ia");
                }
                usedId[actionId] = true;
                actions.push({ id:actionId, text:trimmed });
            });
            usedId[id] = true;
            result.push({ id:id, group:group, name:name, actions:actions });
            return;
        }
        const text = typeof raw.text === "string" ? raw.text.trim() : "";
        if(text === ""){
            return;
        }
        const key = group + "\u0000" + text;
        if(usedText[key]){
            return;
        }
        usedText[key] = true;
        usedId[id] = true;
        result.push({ id:id, group:group, text:text });
    });
    return result;
}

//整份卡库落进内存：启动读库与导入后都走这里
function applyInspectionCardStore(raw){
    const data = raw && typeof raw === "object" ? raw : {};
    inspectionCards = normalizeInspectionCards(data.cards);
    inspectionCardsLoaded = true;
}

async function loadInspectionCardsOnce(){
    if(inspectionCardsLoaded){
        return;
    }
    const saved = await loadData(INSPECTION_CARD_STORE, INSPECTION_CARD_KEY);
    applyInspectionCardStore(saved);
}

//落库：整份卡库写回 "all" 键（键值结构，老库直接写入新键，不需要额外键）
async function saveInspectionCards(){
    await saveData(INSPECTION_CARD_STORE, INSPECTION_CARD_KEY, { cards:inspectionCards });
}

//备份 / 导入用：整份卡库
function inspectionCardStorePayload(){
    return { cards:inspectionCards };
}

// ---- 数据操作：只改内存，调用方改完自己落库 + 重画 ----

//某个子分组下的卡（保持库里的先后顺序）
function inspectionCardsInGroup(group){
    const target = inspectionGroupOf(group);
    return inspectionCards.filter(function(card){
        return card.group === target;
    });
}

function findInspectionCard(id){
    return inspectionCards.find(function(card){
        return card.id === id;
    }) || null;
}

//同一分组里文案是否已经存在；exceptId 用于改文案时排除自己
function inspectionTextExist(group, text, exceptId){
    return inspectionCards.some(function(card){
        if(card.id === exceptId || inspectionIsPlaceCard(card) || card.group !== group){
            return false;
        }
        return card.text === text;
    });
}

//地点名是否已经存在
function inspectionPlaceNameExist(name, exceptId){
    return inspectionCards.some(function(card){
        if(card.id === exceptId || !inspectionIsPlaceCard(card)){
            return false;
        }
        return card.name === name;
    });
}

//新增文本卡：落进指定分组（默认未分组），重名返回 null
function addInspectionTextCard(text, group){
    const trimmed = String(text || "").trim();
    if(trimmed === ""){
        return null;
    }
    const target = inspectionGroupOf(group);
    if(target === INSPECTION_GROUP_PLACE || inspectionTextExist(target, trimmed, "")){
        return null;
    }
    const card = { id:inspectionNewId("ic"), group:target, text:trimmed };
    inspectionCards.push(card);
    return card;
}

//新增地点卡：先建一个空壳，行为在卡内展开后一条条加
function addInspectionPlaceCard(name){
    const trimmed = String(name || "").trim();
    if(trimmed === "" || inspectionPlaceNameExist(trimmed, "")){
        return null;
    }
    const card = { id:inspectionNewId("ic"), group:INSPECTION_GROUP_PLACE, name:trimmed, actions:[] };
    inspectionCards.push(card);
    return card;
}

//改文本卡内容：重名返回 false
function updateInspectionTextCard(id, text){
    const card = findInspectionCard(id);
    const trimmed = String(text || "").trim();
    if(!card || inspectionIsPlaceCard(card) || trimmed === ""){
        return false;
    }
    if(inspectionTextExist(card.group, trimmed, card.id)){
        return false;
    }
    card.text = trimmed;
    return true;
}

//改地点名：重名返回 false
function renameInspectionPlaceCard(id, name){
    const card = findInspectionCard(id);
    const trimmed = String(name || "").trim();
    if(!card || !inspectionIsPlaceCard(card) || trimmed === ""){
        return false;
    }
    if(inspectionPlaceNameExist(trimmed, card.id)){
        return false;
    }
    card.name = trimmed;
    return true;
}

//删卡：地点卡连同它的行为一起删
function deleteInspectionCard(id){
    const pos = inspectionCards.findIndex(function(card){
        return card.id === id;
    });
    if(pos === -1){
        return false;
    }
    inspectionCards.splice(pos,1);
    if(inspectionOpenCard === id){
        inspectionOpenCard = "";
    }
    return true;
}

//给地点卡加一条行为：卡内重名返回 null
function addInspectionAction(cardId, text){
    const card = findInspectionCard(cardId);
    const trimmed = String(text || "").trim();
    if(!card || !inspectionIsPlaceCard(card) || trimmed === ""){
        return null;
    }
    const exist = card.actions.some(function(action){ return action.text === trimmed; });
    if(exist){
        return null;
    }
    const action = { id:inspectionNewId("ia"), text:trimmed };
    card.actions.push(action);
    return action;
}

//改一条行为：卡内重名返回 false
function updateInspectionAction(cardId, actionId, text){
    const card = findInspectionCard(cardId);
    const trimmed = String(text || "").trim();
    if(!card || !inspectionIsPlaceCard(card) || trimmed === ""){
        return false;
    }
    const action = card.actions.find(function(item){ return item.id === actionId; });
    if(!action){
        return false;
    }
    const dup = card.actions.some(function(item){
        return item.id !== actionId && item.text === trimmed;
    });
    if(dup){
        return false;
    }
    action.text = trimmed;
    return true;
}

//删一条行为
function deleteInspectionAction(cardId, actionId){
    const card = findInspectionCard(cardId);
    if(!card || !inspectionIsPlaceCard(card)){
        return false;
    }
    const pos = card.actions.findIndex(function(action){ return action.id === actionId; });
    if(pos === -1){
        return false;
    }
    card.actions.splice(pos,1);
    return true;
}

//---- 导入：地点卡按名字合并行为，文本卡按「分组 + 文案」去重 ----
function mergeInspectionCards(raw){
    const incoming = normalizeInspectionCards(Array.isArray(raw) ? raw : (raw && raw.cards));
    let added = 0;
    incoming.forEach(function(card){
        if(card.group === INSPECTION_GROUP_PLACE){
            const exist = inspectionCards.find(function(old){
                return inspectionIsPlaceCard(old) && old.name === card.name;
            });
            if(!exist){
                inspectionCards.push(card);
                added++;
                return;
            }
            card.actions.forEach(function(action){
                const dup = exist.actions.some(function(old){ return old.text === action.text; });
                if(dup){
                    return;
                }
                exist.actions.push({ id:inspectionNewId("ia"), text:action.text });
                added++;
            });
            return;
        }
        if(inspectionTextExist(card.group, card.text, "")){
            return;
        }
        inspectionCards.push(card);
        added++;
    });
    return added;
}

// ===== 界面：主分组页签（聊天心情 / 查岗）→ 子分组页签 → 折叠卡 =====

//collections.js 的 renderEmotionSystem 靠它判断要不要让出系统功能字卡这一屏
function inspectionSystemActive(){
    return inspectionMode;
}

//隐藏 / 恢复聊天心情那套 DOM：查岗只借用系统功能字卡这一屏，不碰情绪字卡的数据与渲染
function inspectionApplyChrome(){
    const ids = ["systemTopBar","emotionSearchArea","emotionSearchResult","emotionMainGroupBar","emotionCardPage"];
    ids.forEach(function(id){
        const el = document.getElementById(id);
        if(el){
            el.style.display = inspectionMode ? "none" : "";
        }
    });
    const pane = document.getElementById("inspectionPane");
    if(pane){
        pane.style.display = inspectionMode ? "" : "none";
    }
}

//两个主分组页签的选中态：查岗黑底时聊天心情退回白底
function renderInspectionMainTabs(){
    const mood = document.getElementById("systemTypeChatMood");
    const inspection = document.getElementById("systemTypeInspection");
    if(mood){
        mood.classList.toggle("active", !inspectionMode);
    }
    if(inspection){
        inspection.classList.toggle("active", inspectionMode);
    }
}

//切进 / 切出查岗：on=true 进查岗，false 回聊天心情
function switchInspectionMode(on){
    const next = !!on;
    if(inspectionMode === next){
        return;
    }
    inspectionMode = next;
    inspectionOpenCard = "";
    renderInspectionMainTabs();
    inspectionApplyChrome();//把这一屏交还给对应的模式（查岗 → 聊天心情）
    renderWordsEditor();//两个模式的显隐与重画都走这里，切页签不各自散落
}

//查岗这一屏：子分组页签 + 卡片列表
function renderInspectionPane(){
    if(!inspectionCardsLoaded){//启动读库还没回来时先占位，读完再重画一次
        loadInspectionCardsOnce().then(function(){
            if(inspectionMode){
                renderInspectionPane();
            }
        });
    }
    inspectionApplyChrome();
    renderInspectionMainTabs();
    renderInspectionSubBar();
    renderInspectionList();
    checkIcons();
}

//子分组四栏：地点 / 情话 / 互动 / 未分组，右侧带张数
function renderInspectionSubBar(){
    const bar = document.getElementById("inspectionSubBar");
    if(!bar){
        return;
    }
    bar.innerHTML = "";
    INSPECTION_GROUPS.forEach(function(group){
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "groupBtn";
        if(group === inspectionGroup){
            btn.classList.add("active");
        }
        const label = document.createElement("span");
        label.textContent = group;
        const count = document.createElement("span");
        count.className = "mainCount";
        count.textContent = inspectionCardsInGroup(group).length + "";
        btn.appendChild(label);
        btn.appendChild(count);
        btn.addEventListener("click",function(){
            inspectionGroup = group;
            inspectionOpenCard = "";
            renderInspectionList();
            renderInspectionSubBar();
        });
        bar.appendChild(btn);
    });
}

//卡片列表：当前子分组的卡 + 末尾一张「新增」卡
function renderInspectionList(){
    const list = document.getElementById("inspectionList");
    if(!list){
        return;
    }
    list.innerHTML = "";
    const cards = inspectionCardsInGroup(inspectionGroup);
    if(cards.length === 0){
        const empty = document.createElement("p");
        empty.className = "inspectionEmpty";
        if(inspectionGroup === INSPECTION_GROUP_PLACE){
            empty.textContent = "还没有地点，点下面「新增地点」，再在卡里加行为";
        }else if(inspectionGroup === INSPECTION_GROUP_UNGROUPED){
            empty.textContent = "还没有卡，点下面「新增卡」写一句";
        }else{
            empty.textContent = "还没有" + inspectionGroup + "，点下面新增一句";
        }
        list.appendChild(empty);
    }
    cards.forEach(function(card){
        list.appendChild(inspectionIsPlaceCard(card) ? buildInspectionPlaceCard(card) : buildInspectionTextCard(card));
    });
    list.appendChild(buildInspectionAddCard());
    hydrateIcons(list);
    checkIcons();
}

//地点卡：头部 = 地点名 + 行为条数 + 改名 / 删除 + 箭头；展开后是行为列表
function buildInspectionPlaceCard(card){
    const expanded = inspectionOpenCard === card.id;
    const wrap = document.createElement("div");
    wrap.className = "emotionGroup" + (expanded ? "" : " collapsed");

    const head = document.createElement("div");
    head.className = "emotionGroupHead";
    head.setAttribute("role","button");
    head.setAttribute("aria-expanded", expanded ? "true" : "false");

    const left = document.createElement("span");
    left.className = "emotionGroupLeft";
    const name = document.createElement("span");
    name.className = "emotionGroupName";
    name.textContent = card.name;
    const count = document.createElement("span");
    count.className = "emotionGroupCount";
    count.textContent = card.actions.length + " 条";
    left.appendChild(name);
    left.appendChild(count);

    const actions = document.createElement("span");
    actions.className = "cardActions inspectionCardActions";

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "cardEdit";
    editBtn.dataset.icon = "pen-line";
    editBtn.setAttribute("aria-label","改地点名");
    editBtn.title = "改地点名";
    editBtn.addEventListener("click",async function(event){
        event.stopPropagation();//别把点击冒泡成「展开 / 收起」
        const input = prompt("修改地点名，取消不保存", card.name);
        if(input === null){
            return;
        }
        const trimmed = input.trim();
        if(trimmed === "" || trimmed === card.name){
            return;
        }
        if(!renameInspectionPlaceCard(card.id, trimmed)){
            alert("地点["+trimmed+"]已存在");
            return;
        }
        await saveInspectionCards();
        renderInspectionPane();
    });

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "cardX";
    delBtn.dataset.icon = "X";
    delBtn.setAttribute("aria-label","删除地点");
    delBtn.title = "删除地点";
    delBtn.addEventListener("click",async function(event){
        event.stopPropagation();
        const hint = card.actions.length > 0
            ? "删除地点["+card.name+"]？卡内 "+card.actions.length+" 条行为一起删。"
            : "删除地点["+card.name+"]？";
        if(!confirm(hint)){
            return;
        }
        deleteInspectionCard(card.id);
        await saveInspectionCards();
        renderInspectionPane();
    });
    actions.appendChild(editBtn);
    actions.appendChild(delBtn);

    const arrow = document.createElement("span");
    arrow.className = "emotionGroupArrow";
    arrow.dataset.icon = "chevron-down";

    head.appendChild(left);
    head.appendChild(actions);
    head.appendChild(arrow);
    head.addEventListener("click",function(){
        inspectionOpenCard = expanded ? "" : card.id;
        renderInspectionList();
    });
    wrap.appendChild(head);

    const body = document.createElement("div");
    body.className = "emotionGroupBody";
    if(expanded){
        if(card.actions.length === 0){
            const empty = document.createElement("p");
            empty.className = "inspectionEmpty";
            empty.textContent = "还没有行为，点下面「添加行为」写一条";
            body.appendChild(empty);
        }
        card.actions.forEach(function(action){
            body.appendChild(buildInspectionActionRow(card, action));
        });
        body.appendChild(buildInspectionAddActionBtn(card));
    }
    wrap.appendChild(body);
    return wrap;
}

//一条行为：文案 + 改 / 删
function buildInspectionActionRow(card, action){
    const row = document.createElement("div");
    row.className = "inspectionActionRow";
    const text = document.createElement("span");
    text.textContent = action.text;

    const actions = document.createElement("span");
    actions.className = "cardActions";

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "cardEdit";
    editBtn.dataset.icon = "pen-line";
    editBtn.setAttribute("aria-label","改行为");
    editBtn.title = "改行为";
    editBtn.addEventListener("click",async function(){
        const input = prompt("修改行为，取消不保存", action.text);
        if(input === null){
            return;
        }
        const trimmed = input.trim();
        if(trimmed === "" || trimmed === action.text){
            return;
        }
        if(!updateInspectionAction(card.id, action.id, trimmed)){
            alert("这个地点里已有同样的一条行为");
            return;
        }
        await saveInspectionCards();
        renderInspectionPane();
    });

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "cardX";
    delBtn.dataset.icon = "X";
    delBtn.setAttribute("aria-label","删除行为");
    delBtn.title = "删除行为";
    delBtn.addEventListener("click",async function(){
        if(!confirm("删除这条行为？")){
            return;
        }
        deleteInspectionAction(card.id, action.id);
        await saveInspectionCards();
        renderInspectionPane();
    });
    actions.appendChild(editBtn);
    actions.appendChild(delBtn);

    row.appendChild(text);
    row.appendChild(actions);
    return row;
}

//地点卡展开后的「添加行为」
function buildInspectionAddActionBtn(card){
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "inspectionAddBtn";
    btn.textContent = "＋ 添加行为";
    btn.addEventListener("click",async function(){
        const input = prompt("新增一条行为，取消不保存", "");
        if(input === null){
            return;
        }
        const trimmed = input.trim();
        if(trimmed === ""){
            return;
        }
        if(!addInspectionAction(card.id, trimmed)){
            alert("这个地点里已有同样的一条行为");
            return;
        }
        await saveInspectionCards();
        renderInspectionPane();
    });
    return btn;
}

//普通文本卡：一句一条，改 / 删
function buildInspectionTextCard(card){
    const row = document.createElement("div");
    row.className = "cardBtn";
    const text = document.createElement("span");
    text.textContent = card.text;

    const actions = document.createElement("div");
    actions.className = "cardActions";

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "cardEdit";
    editBtn.dataset.icon = "pen-line";
    editBtn.setAttribute("aria-label","编辑");
    editBtn.title = "编辑";
    editBtn.addEventListener("click",async function(){
        const input = prompt("修改"+card.group+"内容，取消不保存", card.text);
        if(input === null){
            return;
        }
        const trimmed = input.trim();
        if(trimmed === "" || trimmed === card.text){
            return;
        }
        if(!updateInspectionTextCard(card.id, trimmed)){
            alert(card.group+"里已有这张卡");
            return;
        }
        await saveInspectionCards();
        renderInspectionPane();
    });

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "cardX";
    delBtn.dataset.icon = "X";
    delBtn.setAttribute("aria-label","删除");
    delBtn.title = "删除";
    delBtn.addEventListener("click",async function(){
        if(!confirm("删除"+card.group+"["+card.text+"]？")){
            return;
        }
        deleteInspectionCard(card.id);
        await saveInspectionCards();
        renderInspectionPane();
    });
    actions.appendChild(editBtn);
    actions.appendChild(delBtn);

    row.appendChild(text);
    row.appendChild(actions);
    return row;
}

//列表末尾的「新增」卡：地点建空壳并展开，文本卡一句一条
function buildInspectionAddCard(){
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "inspectionAddBtn";
    const isPlace = inspectionGroup === INSPECTION_GROUP_PLACE;
    btn.textContent = isPlace
        ? "＋ 新增地点"
        : (inspectionGroup === INSPECTION_GROUP_UNGROUPED ? "＋ 新增卡" : "＋ 新增" + inspectionGroup);
    btn.addEventListener("click",async function(){
        const input = prompt(isPlace ? "地点名，例如：家 / 公司" : "新增"+inspectionGroup+"，一句一条", "");
        if(input === null){
            return;
        }
        const trimmed = input.trim();
        if(trimmed === ""){
            return;
        }
        if(isPlace){
            const card = addInspectionPlaceCard(trimmed);
            if(!card){
                alert("地点["+trimmed+"]已存在");
                return;
            }
            inspectionOpenCard = card.id;//新建地点直接展开，接着加行为
        }else if(!addInspectionTextCard(trimmed, inspectionGroup)){
            alert(inspectionGroup+"里已有这张卡");
            return;
        }
        await saveInspectionCards();
        renderInspectionPane();
    });
    return btn;
}

//两个主分组页签的点击：查岗 / 聊天心情
document.getElementById("systemTypeInspection").addEventListener("click",function(){
    switchInspectionMode(true);
});
document.getElementById("systemTypeChatMood").addEventListener("click",function(){
    switchInspectionMode(false);
});
