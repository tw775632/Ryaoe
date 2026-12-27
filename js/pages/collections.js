function renderTypeBar(){    //顶部类型切换条：字卡 / 词典拼句 / 拍一拍 / 表情包
    const bar = document.getElementById("typeBar");
    bar.innerHTML = "";
    Object.keys(COLLECTION_TYPES).forEach(function(typeKey){
        const type = COLLECTION_TYPES[typeKey];
        const btn = document.createElement("button");
        btn.className = "typeBtn";
        btn.textContent = type.name;
        if(typeKey === currentCollectionType){
            btn.classList.add("active");
        }
        if(!type.ready){//还没做的类型先灰掉
            btn.disabled = true;
            btn.title = "这个类型还没做";
        }
        btn.addEventListener("click",function(){
            switchCollectionType(typeKey);
        });
        bar.appendChild(btn);
    });
    //顶栏“新增字卡”跟着当前类型改名字：2.54 只改 aria-label/title，不写 textContent（否则会把图标 span 清掉）
    document.getElementById("newCardBtn").setAttribute("aria-label",
        "新增" + COLLECTION_TYPES[currentCollectionType].name);
    document.getElementById("newCardBtn").title =
        "新增" + COLLECTION_TYPES[currentCollectionType].name;
}

//切换类型：每个类型各自记住上次看的分组
function switchCollectionType(typeKey){
    if(typeKey === currentCollectionType){
        return;
    }
    //离开前，把当前类型看到的分组记下来（管理页没有分组，不记）
    if(!isMediaManageType(currentCollectionType)){
        currentGroupByType[currentCollectionType] = currentGroup;
    }
    currentCollectionType = typeKey;
    //切类型时清掉搜索、高亮、多选状态
    searchKeyword = "";
    highlightWord = "";
    document.getElementById("searchInput").value = "";
    selectMode = false;
    pickedWords = [];
    if(isMediaManageType(typeKey)){
        runSearch();
        renderWordsEditor();
        return;
    }
    currentGroup = currentGroupByType[typeKey] || defaultGroupNameOfType(typeKey);
    //目标类型还没有“未分组 / 未分类”时补一个并写库，刷新后仍在
    ensureUngroupedForType(typeKey);
    //记住的分组被删了就退回默认分组
    if(!findGroupByName(currentGroup)){
        currentGroup = defaultGroupName();
    }
    runSearch();
    renderWordsEditor();
}

function renderGroupBar(){
    const groupBar = document.getElementById("groupBar");
    groupBar.innerHTML = "";

    groupsOfCurrentType().forEach(function(group){
        const btn = document.createElement("button");
        btn.className="groupBtn";
        const chars = Array.from(group.name);
        if(chars.length > 4){
            btn.textContent = chars.slice(0,4).join("") + "…";
        }else{
            btn.textContent = group.name;
        }
        btn.title = group.name;
        if(group.name === currentGroup){
            btn.classList.add("active");
        }
        btn.addEventListener("click",function(){
            currentGroup = group.name;
            renderWordsEditor();
        });
        groupBar.appendChild(btn);
    });
}
//构建一张卡：文字 + 编辑 / 分组 / 删除；多选时显示勾选
function buildCardItem(word, group, index){
    const card = document.createElement("div");
    card.className="cardBtn";
    if(selectMode){
        if(pickedWords.indexOf(word) !== -1){
            card.classList.add("cardPicked");
        }
        card.addEventListener("click",function(){
            togglePick(word);
        });
    }
    const textSpan = document.createElement("span");
    textSpan.textContent = cardDisplayText(word);//拍一拍把 {a}/{b} 显示成 A / B

    const warpBtn = document.createElement("div");
    warpBtn.className = "cardActions";//三个按钮一起靠右边

    const editBtn = document.createElement("button");
    editBtn.className = "cardEdit";
    editBtn.dataset.icon = "pen-line";
    editBtn.setAttribute("aria-label", "编辑");
    editBtn.title = "编辑";
    editBtn.addEventListener("click",async function(){
        if(currentCollectionType === PAT_TYPE){
            openPatModal(word);//拍一拍走专用弹窗，能插入 A / B
            return;
        }
        const input = prompt("修改"+currentTypeName()+"内容，取消不保存",word);
        if(input === null){
            return;
        }
        const trimmed = input.trim();
        if(trimmed === "" || trimmed === word){
            return;
        }
        if(isWordExist(trimmed)){
            alert("字卡["+trimmed+"]已存在");
            return;
        }
        group.words[index] = trimmed;
        await saveCollectionData();
        renderWordsEditor();
    });

    const moveBtn = document.createElement("button");
    moveBtn.className = "cardMove";
    moveBtn.dataset.icon = "tag";
    moveBtn.setAttribute("aria-label", "分组");
    moveBtn.title = "分组";
    moveBtn.addEventListener("click",function(){
        openMoveModal(word,group.name);//记住是哪张卡、从哪个组出发
    });

    const delBtn = document.createElement("button");
    delBtn.className = "cardX";
    delBtn.dataset.icon = "X";//图标由 icons.js 填充，颜色仍由 .cardX 的 color 控制
    delBtn.setAttribute("aria-label", "删除");
    delBtn.title = "删除";
    delBtn.addEventListener("click",async function(){
        const ok = confirm("确定删除"+currentTypeName()+"["+cardDisplayText(word)+"]吗？");
        if(!ok){
            return;
        }
        group.words.splice(index,1);
        await saveCollectionData();
        renderWordsEditor();
    });
    warpBtn.appendChild(editBtn);
    warpBtn.appendChild(moveBtn);
    warpBtn.appendChild(delBtn);
    card.appendChild(textSpan);
    card.appendChild(warpBtn);
    if(selectMode){
        card.classList.add("cardSelectable");
        const tick = document.createElement("span");
        tick.className = "cardTick";
        tick.textContent = pickedWords.indexOf(word) !== -1 ? "✓" : "〇";
        card.insertBefore(tick,textSpan);
    }
    if(word === highlightWord){
        card.classList.add("cardHit");
        card.scrollIntoView({block:"center"});
    }
    return card;
}

//把一个分组的卡片铺进容器：聊天字卡页铺进 #cardList，情绪字卡铺进折叠栏
function renderCardsInto(container, group){
    group.words.forEach(function(word,index){
        container.appendChild(buildCardItem(word, group, index));
    });
}

function renderCardList(){
    if(currentCollectionType === EMOTION_CARD_TYPE){
        renderEmotionAccordions();//情绪字卡走折叠栏
        return;
    }
    const cardList = document.getElementById("cardList");
    cardList.innerHTML = "";
    const group = findGroupByName(currentGroup);
    if(!group){
        return;
    }
    renderCardsInto(cardList, group);
    renderSelectTools();
}
//4.1 字卡编辑页两层页签：聊天消息字卡（原有页面）/ 系统功能字卡（聊天心情）
let collectionTab = "chat";
let lastChatCollectionType = "wordCard";
let currentEmotionMain = "";//当前点进的主分组，空表示还没选
let emotionOpenGroup = "";
let emotionSearchKeyword = "";
let emotionSearchOpen = false;

function switchCollectionTab(tab){
    if(tab === collectionTab){
        return;
    }
    if(tab === "system"){
        if(currentCollectionType !== EMOTION_CARD_TYPE){
            lastChatCollectionType = currentCollectionType;
            if(!isMediaManageType(currentCollectionType)){
                currentGroupByType[currentCollectionType] = currentGroup;//记住聊天字卡页停在哪个分组
            }
        }
        collectionTab = "system";
        currentCollectionType = EMOTION_CARD_TYPE;
        currentEmotionMain = "";
        currentGroup = EMOTION_CARD_UNGROUPED;
        emotionOpenGroup = "";
        emotionSearchOpen = false;//先把类型条 / 操作键 / 主分组行摆出来，点主分组才进子页
        searchKeyword = "";
        highlightWord = "";
        emotionSearchKeyword = "";
        selectMode = false;
        pickedWords = [];
        document.getElementById("searchInput").value = "";
        document.getElementById("emotionSearchInput").value = "";
        renderWordsEditor();
        return;
    }
    //回到聊天消息字卡：恢复离开前的类型与分组
    collectionTab = "chat";
    currentCollectionType = lastChatCollectionType || "wordCard";
    currentGroup = currentGroupByType[currentCollectionType] || defaultGroupNameOfType(currentCollectionType);
    searchKeyword = "";
    highlightWord = "";
    selectMode = false;
    pickedWords = [];
    document.getElementById("searchInput").value = "";
    renderWordsEditor();
}

function renderCollectionTabs(){
    document.getElementById("collectionTabChat").classList.toggle("active", collectionTab === "chat");
    document.getElementById("collectionTabSystem").classList.toggle("active", collectionTab === "system");
}

function renderWordsEditor(){
    renderCollectionTabs();
    const systemMode = collectionTab === "system";
    document.getElementById("chatCardsPane").style.display = systemMode ? "none" : "";
    document.getElementById("systemCardsPane").style.display = systemMode ? "" : "none";
    if(systemMode){
        renderEmotionSystem();
        checkIcons();
        return;
    }
    renderTypeBar();
    const mediaMode = isMediaManageType(currentCollectionType);
    document.getElementById("collectionsPage").classList.toggle("mediaManageMode", mediaMode);
    document.getElementById("stickerManage").classList.toggle("is-active", currentCollectionType === "sticker");
    document.getElementById("emojiManage").classList.toggle("is-active", currentCollectionType === "emoji");
    if(mediaMode){
        if(currentCollectionType === "sticker"){
            renderStickerManager();
        }else{
            renderEmojiManager();
        }
        checkIcons();//管理面板里的删除键也是动态图标
        return;
    }
    renderGroupBar();
    renderCardList();
    hydrateIcons(document.getElementById("cardList"));//字卡上的 X 等动态图标
    checkIcons();//字卡页重绘后自检一次
}

// ===== 4.1 系统功能字卡：聊天心情（主分组 → 子分组） =====
function renderEmotionSystem(){
    //3.35 查岗：系统功能字卡下的第二个主分组；切在查岗时整屏交给 inspection-cards.js
    if(typeof inspectionSystemActive === "function" && inspectionSystemActive()){
        renderInspectionPane();
        return;
    }
    const opened = currentEmotionMain !== "";
    const keyword = emotionSearchKeyword.replace(/\s+/g,"");
    document.getElementById("emotionSearchArea").style.display = emotionSearchOpen ? "" : "none";
    const input = document.getElementById("emotionSearchInput");
    if(input.value !== emotionSearchKeyword){
        input.value = emotionSearchKeyword;
    }
    if(keyword !== ""){
        //搜索是全局的：不要求先选主分组，结果出来时主分组行和子分组页都收起来
        document.getElementById("emotionMainGroupBar").style.display = "none";
        document.getElementById("emotionCardPage").style.display = "none";
        renderEmotionSearchResults();
        return;
    }
    document.getElementById("emotionMainGroupBar").style.display = "";
    renderEmotionMainGroupBar();
    document.getElementById("emotionSearchResult").style.display = "none";
    document.getElementById("emotionAccordionList").style.display = "";
    if(!opened){
        document.getElementById("emotionCardPage").style.display = "none";
        return;
    }
    document.getElementById("emotionCardPage").style.display = "";
    renderEmotionAccordions();
}

//主分组行：未分组 / 情绪 / 心意 / 交流意图 / 自定义主分组
function renderEmotionMainGroupBar(){
    const bar = document.getElementById("emotionMainGroupBar");
    bar.innerHTML = "";
    emotionMainGroupsView().forEach(function(main){
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "groupBtn";
        if(main.name === currentEmotionMain){
            btn.classList.add("active");
        }
        const label = document.createElement("span");
        label.textContent = main.name;
        const count = document.createElement("span");
        count.className = "mainCount";
        count.textContent = emotionMainGroupCount(main.name) + "";
        btn.appendChild(label);
        btn.appendChild(count);
        btn.addEventListener("click",function(){
            if(selectMode){
                selectMode = false;
                pickedWords = [];
            }
            currentEmotionMain = main.name;
            const subs = emotionSubGroupsView(main.name);
            currentGroup = subs.length > 0 ? subs[0].name : EMOTION_CARD_UNGROUPED;
            emotionOpenGroup = currentGroup;
            emotionSearchOpen = false;
            emotionSearchKeyword = "";
            highlightWord = "";
            document.getElementById("emotionSearchInput").value = "";
            renderWordsEditor();
        });
        bar.appendChild(btn);
    });
}

//折叠栏：未分组 → 情绪 → 心意 → 交流意图；同一时间只展开一栏
function renderEmotionAccordions(){
    const list = document.getElementById("emotionAccordionList");
    list.innerHTML = "";
    const groups = groupsOfCurrentType();
    if(!findGroupByName(currentGroup)){
        currentGroup = groups.length > 0 ? groups[0].name : EMOTION_CARD_UNGROUPED;
    }
    if(emotionOpenGroup !== "" && !findGroupByName(emotionOpenGroup)){
        emotionOpenGroup = currentGroup;
    }
    groups.forEach(function(group){
        const expanded = group.name === emotionOpenGroup;
        const wrap = document.createElement("div");
        wrap.className = "emotionGroup" + (expanded ? "" : " collapsed");

        const head = document.createElement("button");
        head.className = "emotionGroupHead";
        head.type = "button";
        head.setAttribute("aria-expanded", expanded ? "true" : "false");
        const left = document.createElement("span");
        left.className = "emotionGroupLeft";
        const name = document.createElement("span");
        name.className = "emotionGroupName";
        name.textContent = group.name;
        const count = document.createElement("span");
        count.className = "emotionGroupCount";
        count.textContent = group.words.length + " 张";
        left.appendChild(name);
        left.appendChild(count);
        const arrow = document.createElement("span");
        arrow.className = "emotionGroupArrow";
        arrow.dataset.icon = "chevron-down";
        head.appendChild(left);
        head.appendChild(arrow);
        head.addEventListener("click",function(){
            emotionOpenGroup = expanded ? "" : group.name;
            currentGroup = group.name;
            if(selectMode){
                selectMode = false;
                pickedWords = [];
            }
            renderWordsEditor();
        });
        wrap.appendChild(head);

        const body = document.createElement("div");
        body.className = "emotionGroupBody";
        if(expanded){
            const actions = buildEmotionGroupActions(group);
            if(actions){
                body.appendChild(actions);
            }
            renderCardsInto(body, group);
        }
        wrap.appendChild(body);
        list.appendChild(wrap);
    });
    list.classList.toggle("selectMode", selectMode);
    renderEmotionSelectTools();
    hydrateIcons(list);
    checkIcons();
}

//折叠栏展开后的操作行：只保留「改名 / 删除」；新增卡片、新增分组走顶部操作键
//未分组不可改名不可删除，整行不渲染，不留空位
function buildEmotionGroupActions(group){
    if(group.fixed){
        return null;
    }
    const row = document.createElement("div");
    row.className = "emotionGroupActions";

    const rename = document.createElement("button");
    rename.type = "button";
    rename.textContent = "改名";
    rename.addEventListener("click",function(){
        renameGroups(group.name);
    });
    row.appendChild(rename);

    const del = document.createElement("button");
    del.type = "button";
    del.className = "danger";
    del.textContent = "删除";
    del.addEventListener("click",function(){
        deleteEmotionGroup(group.name);
    });
    row.appendChild(del);
    return row;
}

//删子分组只删分组本身：卡片回到主分组「未分组」，不跟着删
async function deleteEmotionGroup(name){
    const group = findGroupByName(name);
    if(!group || group.fixed){
        return;
    }
    const hint = group.words.length > 0
        ? "删除分组「"+name+"」？组内 "+group.words.length+" 张卡片会回到"+EMOTION_CARD_UNGROUPED+"。"
        : "删除分组「"+name+"」？";
    if(!confirm(hint)){
        return;
    }
    const model = emotionGroupsView();
    const ungrouped = model.subsByMain[EMOTION_CARD_UNGROUPED][0];
    group.words.forEach(function(word){
        if(ungrouped.words.indexOf(word) === -1){
            ungrouped.words.push(word);
        }
    });
    const subs = model.subsByMain[currentEmotionMain] || [];
    const pos = subs.indexOf(group);
    if(pos !== -1){
        subs.splice(pos,1);
    }
    //每个主分组至少留一个子分组：删空了就补一个同名默认项
    if(subs.length === 0){
        const main = model.mains.find(function(item){ return item.name === currentEmotionMain; });
        if(main){
            const fallback = {
                name:main.name,
                words:[],
                type:EMOTION_CARD_TYPE,
                kind:main.kind,
                main:main.name,
                fixed:false,
            };
            subs.push(fallback);
            model.subByName[fallback.name] = fallback;
        }
    }
    currentGroup = subs.length > 0 ? subs[0].name : EMOTION_CARD_UNGROUPED;
    emotionOpenGroup = currentGroup;
    selectMode = false;
    pickedWords = [];
    await saveCollectionData();
    renderWordsEditor();
}

//新增分组弹窗：选主分组 → 新建子分组；不选 → 新建主分组
function openGroupModal(mainName){
    const select = document.getElementById("groupMainSelect");
    select.innerHTML = "";
    const empty = document.createElement("option");
    empty.value = "";
    empty.textContent = "不选（新建主分组）";
    select.appendChild(empty);
    emotionMainGroupsView().forEach(function(main){
        if(main.name === EMOTION_CARD_UNGROUPED){
            return;
        }
        const option = document.createElement("option");
        option.value = main.name;
        option.textContent = main.name;
        select.appendChild(option);
    });
    select.value = mainName && mainName !== EMOTION_CARD_UNGROUPED ? mainName : "";
    document.getElementById("groupNameInput").value = "";
    document.getElementById("groupModal").classList.add("show");
    document.getElementById("groupNameInput").focus();
}

async function saveGroupModal(){
    const input = document.getElementById("groupNameInput");
    const name = input.value.trim();
    if(name === ""){
        alert("请输入分组名称");
        return;
    }
    const mainName = document.getElementById("groupMainSelect").value;
    if(mainName !== ""){
        const sub = addEmotionSubGroup(mainName, name);
        if(!sub){
            alert("分组名重复或不可用");
            return;
        }
        currentEmotionMain = mainName;
        currentGroup = sub.name;
    }else{
        const main = addEmotionMainGroup(name);
        if(!main){
            alert("主分组名重复或不可用");
            return;
        }
        currentEmotionMain = main.name;
        currentGroup = main.groups[0];
    }
    emotionOpenGroup = currentGroup;
    emotionSearchKeyword = "";
    emotionSearchOpen = false;
    document.getElementById("emotionSearchInput").value = "";
    document.getElementById("groupModal").classList.remove("show");
    await saveCollectionData();
    renderWordsEditor();
}
function renderEmotionSearchResults(){
    const keyword = emotionSearchKeyword.replace(/\s+/g,"").toLowerCase();
    const resultBox = document.getElementById("emotionSearchResult");
    const list = document.getElementById("emotionAccordionList");
    resultBox.innerHTML = "";
    if(keyword === ""){
        resultBox.style.display = "none";
        list.style.display = "";
        renderEmotionAccordions();
        return;
    }
    list.style.display = "none";
    resultBox.style.display = "flex";

    const hits = [];
    emotionAllSubGroups().forEach(function(group){
        group.words.forEach(function(word){
            const plain = String(word).replace(/\s+/g,"").toLowerCase();
            if(plain.indexOf(keyword) !== -1){
                hits.push({group:group.name, main:group.main, word:word});
            }
        });
    });
    if(hits.length === 0){
        const empty = document.createElement("p");
        empty.className = "searchEmpty";
        empty.textContent = "没有找到包含"+emotionSearchKeyword.trim()+"的聊天心情";
        resultBox.appendChild(empty);
        return;
    }
    hits.forEach(function(hit){
        const item = document.createElement("button");
        item.className = "searchItem";
        item.type = "button";
        const wordSpan = document.createElement("span");
        wordSpan.textContent = hit.word;
        const groupSpan = document.createElement("span");
        groupSpan.className = "searchGroup";
        groupSpan.textContent = hit.main === EMOTION_CARD_UNGROUPED ? hit.group : hit.main + " / " + hit.group;
        item.appendChild(wordSpan);
        item.appendChild(groupSpan);
        item.addEventListener("click",function(){
            currentEmotionMain = hit.main;
            emotionOpenGroup = hit.group;
            currentGroup = hit.group;
            highlightWord = hit.word;
            emotionSearchKeyword = "";
            emotionSearchOpen = false;//点结果直接跳进那一条所在的主分组
            document.getElementById("emotionSearchInput").value = "";
            renderWordsEditor();
        });
        resultBox.appendChild(item);
    });
}

function renderEmotionSelectTools(){
    const group = findGroupByName(currentGroup);
    const nowWords = group ? group.words : [];
    pickedWords = pickedWords.filter(function(word){
        return nowWords.indexOf(word) !== -1;
    });
    document.getElementById("emotionSelectTools").style.display = selectMode ? "flex" : "none";
    const toggle = document.getElementById("systemSelectToggleBtn");
    toggle.classList.toggle("exitSelect", selectMode);
    toggle.setAttribute("aria-label", selectMode ? "退出多选" : "多选");
    document.getElementById("emotionSelectAllBtn").textContent =
        (nowWords.length > 0 && pickedWords.length === nowWords.length) ? "取消全选" : "全选";
    document.getElementById("emotionSelectedCount").textContent =
        pickedWords.length > 0 ? "已选 "+pickedWords.length+"张" : "";
}

//多选批量操作
let selectMode=false;//是否正在多选模式下
let pickedWords = [];//已选中的字卡
let batchMoveWords = [];//批量移动的字卡
let batchMoveFrom = "";//批量移动的出发分组

//把不属于当前分组的选中项丢掉并同步工具条
function renderSelectTools(){
    const tools = document.getElementById("selectTools");
    const cardList = document.getElementById("cardList");
    const group = findGroupByName(currentGroup);
        const nowWords = group ? group.words : [];

        //切过分组后，旧分组内选中的自动失效
        pickedWords = pickedWords.filter(function(word){
            return nowWords.indexOf(word) !== -1;
        });
        
        if(selectMode){
            tools.style.display = "flex";
            cardList.classList.add("selectMode");
        }else{
            tools.style.display = "none";
            cardList.classList.remove("selectMode");
        }

        //2.54 多选状态只切 class/aria-label，图标由 span.btnIcon 提供，不写 textContent
        document.getElementById("selectToggleBtn").classList.toggle("exitSelect", selectMode);
        document.getElementById("selectToggleBtn").setAttribute("aria-label",
             selectMode ? "退出多选" : "多选");
        document.getElementById("selectAllBtn").textContent = 
                (nowWords.length > 0 && pickedWords.length === nowWords.length) ? "取消全选" : "全选";
            document.getElementById("selectedCount").textContent =
                pickedWords.length>0 ? "已选 "+pickedWords.length+"张" : "";
}

//选中/取消选中一张
function togglePick(word){
    const pos = pickedWords.indexOf(word);
    if(pos !== -1){
        pickedWords.splice(pos,1);
    }else{
        pickedWords.push(word);
    }
    renderCardList();
}

//进入/退出多选模式（聊天字卡页与情绪字卡页共用）
function toggleSelectMode(){
    if(selectMode){
        selectMode = false;
        pickedWords = [];
        renderWordsEditor();
        return;
    }
    selectMode = true;
    pickedWords = [];
    highlightWord = "";
    if(currentCollectionType === EMOTION_CARD_TYPE){
        renderWordsEditor();
        return;
    }
    searchKeyword = "";
    document.getElementById("searchInput").value = "";
    runSearch();
    renderWordsEditor();
}

//全选/取消全选当前分组
function selectAllCurrentGroup(){
    const group = findGroupByName(currentGroup);
    if(!group){
        return;
    }
    if(pickedWords.length === group.words.length){
        pickedWords = [];
    }else{
        pickedWords = group.words.slice();
    }
    renderCardList();
}

//批量删除选中的卡
async function batchDeletePicked(){
    if(pickedWords.length === 0){
        alert("请选择要删除的字卡");
        return;
    }
    const ok = confirm("确定删除选中的"+pickedWords.length+"张字卡吗？");
    if(!ok){
        return;
    }
    const group = findGroupByName(currentGroup);
    if(!group){
        return;
    }
    group.words = group.words.filter(function(word){
        return pickedWords.indexOf(word) === -1;
    });
    pickedWords = [];
    await saveCollectionData();
    renderWordsEditor();
}

//批量重新分组
function openBatchMove(){
    if(pickedWords.length === 0){
        alert("请选择要更改分组的字卡");
        return;
    }
    batchMoveWords = pickedWords.slice();
    batchMoveFrom = currentGroup;
    document.getElementById("moveCardName").textContent = 
        "已选 "+batchMoveWords.length+" 个"+currentTypeName()+"（来自"+batchMoveFrom+"）";
    document.getElementById("newGroupNameInput").value = "";

    const select = document.getElementById("moveGroupSelect");
    select.innerHTML = "";
    const isEmotion = currentCollectionType === EMOTION_CARD_TYPE;
    const list = isEmotion ? emotionAllSubGroups() : groupsOfCurrentType();
    list.forEach(function(group){
        const option = document.createElement("option");
        option.value = group.name;
        option.textContent = isEmotion ? emotionSubGroupOptionText(group) : group.name;
        select.appendChild(option);
    });
    const subs = groupsOfCurrentType();
    select.value = isEmotion
        ? (subs[0] ? subs[0].name : "")
        : defaultGroupName();
    document.getElementById("moveModal").classList.add("show");
}

document.getElementById("selectToggleBtn").addEventListener("click",toggleSelectMode);
document.getElementById("selectAllBtn").addEventListener("click",selectAllCurrentGroup);
document.getElementById("emotionSelectAllBtn").addEventListener("click",selectAllCurrentGroup);
document.getElementById("batchDeleteBtn").addEventListener("click",batchDeletePicked);
document.getElementById("emotionBatchDeleteBtn").addEventListener("click",batchDeletePicked);
document.getElementById("batchMoveBtn").addEventListener("click",openBatchMove);
document.getElementById("emotionBatchMoveBtn").addEventListener("click",openBatchMove);

//两层页签：聊天消息字卡 / 系统功能字卡
document.getElementById("collectionTabChat").addEventListener("click",function(){
    switchCollectionTab("chat");
});
document.getElementById("collectionTabSystem").addEventListener("click",function(){
    switchCollectionTab("system");
});

//系统功能字卡：类型条下的操作键 / 两个分组弹窗
document.getElementById("systemNewGroupBtn").addEventListener("click",function(){
    openGroupModal(currentEmotionMain);
});
document.getElementById("systemNewCardBtn").addEventListener("click",function(){
    openCardModal(currentEmotionMain || "", "");
});
document.getElementById("systemSelectToggleBtn").addEventListener("click",function(){
    if(!currentEmotionMain){
        alert("请先选择一个主分组");
        return;
    }
    toggleSelectMode();
});
document.getElementById("systemSearchToggleBtn").addEventListener("click",function(){
    emotionSearchOpen = !emotionSearchOpen;
    if(!emotionSearchOpen){
        emotionSearchKeyword = "";
        document.getElementById("emotionSearchInput").value = "";
    }
    renderEmotionSystem();
    if(emotionSearchOpen){
        document.getElementById("emotionSearchInput").focus();
    }
});
document.getElementById("groupCancelBtn").addEventListener("click",function(){
    document.getElementById("groupModal").classList.remove("show");
});
document.getElementById("groupSaveBtn").addEventListener("click",saveGroupModal);
document.getElementById("cardMainGroupSelect").addEventListener("change",function(){
    refreshCardSubSelect(this.value, "");
    document.getElementById("cardSubGroupRow").style.display = this.value ? "" : "none";
});
document.getElementById("emotionSearchInput").addEventListener("input",function(){
    emotionSearchKeyword = this.value;
    renderEmotionSystem();
});

//点空白处取消高亮
document.getElementById("collectionsPage").addEventListener("click",function(event){
    if(highlightWord === ""){
        return;
    }
    if(event.target.closest(".cardBtn")){
        return;
    }
    if(event.target.closest("#searchResult")){
        return;
    }
    if(event.target.closest("#emotionSearchResult")){
        return;
    }
    highlightWord = "";
    renderWordsEditor();
});
//搜索字卡
let searchKeyword = "";//搜索关键词,空字符串表示没有在查找
let highlightWord = "";//高亮显示的字卡,空字符串表示不高亮显示

//在“当前类型”里找（去空白、转小写、包含匹配
function runSearch(){
    const keyword = searchKeyword.replace(/\s+/g,"").toLowerCase();
    const resultBox = document.getElementById("searchResult");
    const cardList = document.getElementById("cardList");
    resultBox.innerHTML = "";

    if(keyword === ""){
        resultBox.style.display = "none";
        cardList.style.display = "";
        return;
    }

    //把命中的字卡连同它的分组一起收集起来
    const hits = [];
    groupsOfCurrentType().forEach(function(group){
        group.words.forEach(function(word){
            const plain = String(word).replace(/\s+/g,"").toLowerCase();
            if(plain.indexOf(keyword) !== -1){
                hits.push({name:group.name,word:word});
            }
        });
    });

    resultBox.style.display = "flex";
    cardList.style.display = "none";

    if(hits.length === 0){
        const empty = document.createElement("p");
        empty.className = "searchEmpty";
        empty.textContent = "没有找到包含"+searchKeyword.trim()+"的"+currentTypeName();
        resultBox.appendChild(empty);
        return;
    }

    hits.forEach(function(hit){
        const item = document.createElement("button");
        item.className="searchItem";

        const wordSpan = document.createElement("span");
        wordSpan.textContent = cardDisplayText(hit.word);

        const groupSpan = document.createElement("span");
        groupSpan.className = "searchGroup";
        groupSpan.textContent = hit.name;

        item.appendChild(wordSpan);
        item.appendChild(groupSpan);
        item.addEventListener("click",function(event){
            event.stopPropagation();
            currentGroup = hit.name;
            highlightWord = hit.word;
            searchKeyword = "";
            document.getElementById("searchInput").value = "";
            runSearch();
            renderWordsEditor();
            setSearchOpen(false);//2.58 跳到卡片后收起搜索
        });
        resultBox.appendChild(item);
    });
}

//边打边搜
document.getElementById("searchInput").addEventListener("input",function(){
    searchKeyword = this.value;
    runSearch();
});

//2.58 搜索按钮：同一颗按钮切换图标——search 展开、search-x 收起
function setSearchIcon(name){
    const btn = document.getElementById("searchToggleBtn");
    const span = btn.querySelector("[data-icon]");
    if(!span || span.getAttribute("data-icon") === name) return;
    span.setAttribute("data-icon", name);
    span.removeAttribute("data-icon-filled");//换键后要重新填一次 svg
    hydrateIcons(btn);
    btn.classList.toggle("searching", name === "search-x");//红色只在 search-x 时出现
    btn.setAttribute("aria-label", name === "search-x" ? "收起搜索" : "搜索字卡");
    btn.title = name === "search-x" ? "收起搜索" : "搜索字卡";
}

//2.58 搜索框按需展开：默认收起不占位置，展开时聚焦输入框
function setSearchOpen(open){
    const area = document.getElementById("searchArea");
    if(open){
        area.classList.add("show");
        setSearchIcon("search-x");//图标原地变成红色 search-x
        setTimeout(function(){
            document.getElementById("searchInput").focus();//展开后直接可打字
        },0);
        return;
    }
    area.classList.remove("show");
    setSearchIcon("search");//还原成放大镜
    //收起时统一清掉关键词：筛选取消、完整列表恢复
    searchKeyword = "";
    document.getElementById("searchInput").value = "";
    runSearch();
}

//点搜索按钮：开 / 关都是这一颗按钮自己
document.getElementById("searchToggleBtn").addEventListener("click",function(event){
    event.stopPropagation();
    setSearchOpen(!document.getElementById("searchArea").classList.contains("show"));
});

//点空白或操作字卡卡片时收起；搜索框与搜索按钮自己的点击不算
document.addEventListener("click",function(event){
    if(collectionTab === "system"){
        return;//系统功能字卡子页不用聊天字卡页的搜索收起逻辑
    }
    const area = document.getElementById("searchArea");
    if(!area.classList.contains("show")) return;
    if(event.target.closest("#searchArea")) return;
    if(event.target.closest("#searchToggleBtn")) return;
    setSearchOpen(false);
});


//判断某类型里是是否已经有这张字卡
function isWordExistInType(word,type){
    if(type === PAT_TYPE){
        return patGroupsView().some(function(g){
            return g.words.indexOf(word) !== -1;
        });
    }
    return wordGroups.some(function(g){
        return (g.type || "wordCard") === type && g.words.indexOf(word)!== -1;
    });
}

//判断一个字卡是否全局存在（聊天心情跨主分组也算重复，避免同名卡在两个折叠栏里丢一张）
function isWordExist(word){
    if(currentCollectionType === EMOTION_CARD_TYPE){
        const model = emotionGroupsView();
        return Object.keys(model.subsByMain).some(function(mainName){
            return model.subsByMain[mainName].some(function(group){
                return group.words.indexOf(word) !== -1;
            });
        });
    }
    return groupsOfCurrentType().some(function(g){
        return g.words.indexOf(word)!== -1;
    });
}
//把一个分组里的重复字卡去除，留下先出现的
function dedupeWordGroups(list){
    const seen = new Set();
    const result = [];
    list.forEach(function(group){
        const groupType = group.type || "wordCard";
        const cleanWord = [];
        group.words.forEach(function(word){
            const key = groupType + "\u0000" + word;
            if(!seen.has(key)){
                seen.add(key);
                cleanWord.push(word);
        }
    });
    result.push({name:group.name,words:cleanWord,type:group.type});
});
return result;
}
//填充新增字卡弹窗的「子分组」下拉
function refreshCardSubSelect(mainName, preferredSub){
    const select = document.getElementById("cardGroupSelect");
    select.innerHTML = "";
    if(!mainName){
        return;
    }
    const subs = emotionSubGroupsView(mainName);
    subs.forEach(function(sub){
        const option = document.createElement("option");
        option.value = sub.name;
        option.textContent = sub.name;
        select.appendChild(option);
    });
    const target = preferredSub && subs.some(function(sub){ return sub.name === preferredSub; })
        ? preferredSub
        : (subs[0] ? subs[0].name : "");
    if(target){
        select.value = target;
    }
}

//打开弹窗：聊天字卡页只有一个分组选择；聊天心情先选主分组，再出子分组
function openCardModal(preferredMain, preferredSub){
    if(currentCollectionType === PAT_TYPE){
        openPatModal("");//拍一拍：走带「插入A/B」的专用弹窗
        return;
    }
    document.getElementById("cardTitleInput").value = "";
    //弹窗文案跟着当前类型走（字卡 / 聊天心情 / …）
    document.getElementById("cardModalTitle").textContent = "新增" + currentTypeName();
    document.getElementById("cardTitleInput").placeholder = "每行一条" + currentTypeName() + "，回车换行";

    const mainRow = document.getElementById("cardMainGroupRow");
    const subRow = document.getElementById("cardSubGroupRow");
    const mainSelect = document.getElementById("cardMainGroupSelect");
    const groupSelect = document.getElementById("cardGroupSelect");

    if(currentCollectionType === EMOTION_CARD_TYPE){
        mainRow.style.display = "";
        subRow.style.display = "";
        document.getElementById("cardGroupLabelText").textContent = "子分组：";
        mainSelect.innerHTML = "";
        const blank = document.createElement("option");
        blank.value = "";
        blank.textContent = "请选择主分组";
        mainSelect.appendChild(blank);
        emotionMainGroupsView().forEach(function(main){
            const option = document.createElement("option");
            option.value = main.name;
            option.textContent = main.name;
            mainSelect.appendChild(option);
        });
        const mainName = preferredMain || currentEmotionMain || "";
        mainSelect.value = mainName;
        refreshCardSubSelect(mainName, preferredSub);
        if(!mainName){
            subRow.style.display = "none";//没选主分组前不出现第二个选择栏
        }
    }else{
        mainRow.style.display = "none";
        subRow.style.display = "";
        document.getElementById("cardGroupLabelText").textContent = "分组：";
        groupSelect.innerHTML = "";
        groupsOfCurrentType().forEach(function(group){
            const option = document.createElement("option");
            option.value = group.name;
            option.textContent = group.name;
            groupSelect.appendChild(option);
        });
        const target = preferredSub && findGroupByName(preferredSub) ? preferredSub : defaultGroupName();
        groupSelect.value = findGroupByName(target) ? target : defaultGroupName();
    }

    document.getElementById("cardModal").classList.add("show");
    document.getElementById("cardTitleInput").focus();
}
//关闭弹窗
function closeCardModal(){
    document.getElementById("cardModal").classList.remove("show");
}

//聊天心情：所有主分组下的子分组拍平，移动分组时能跨主分组
function emotionAllSubGroups(){
    const model = emotionGroupsView();
    const list = [];
    Object.keys(model.subsByMain).forEach(function(mainName){
        model.subsByMain[mainName].forEach(function(sub){
            list.push(sub);
        });
    });
    return list;
}

function emotionSubGroupOptionText(sub){
    return sub.main === EMOTION_CARD_UNGROUPED ? sub.name : sub.main + " / " + sub.name;
}

function emotionFindSubGroup(name){
    const model = emotionGroupsView();
    if(name === EMOTION_CARD_UNGROUPED){
        return model.subsByMain[EMOTION_CARD_UNGROUPED][0] || null;
    }
    return model.subByName[name] || null;
}

//移动字卡
let movingWord = "";//正在移动的字卡
let movingFrom = "";//正在从哪个分组移动字卡

function openMoveModal(word,fromGroupName){
    movingWord = word;
    movingFrom = fromGroupName;
    batchMoveWords = [];
    batchMoveFrom = "";
    document.getElementById("moveModalTitle").textContent = "分组" + currentTypeName();
    document.getElementById("moveCardName").textContent = currentTypeName()+"："+cardDisplayText(word);
    document.getElementById("newGroupNameInput").value = "";////每次打开清空“新分组”输入框

    const select = document.getElementById("moveGroupSelect");
    select.innerHTML = "";
    const isEmotion = currentCollectionType === EMOTION_CARD_TYPE;
    const list = isEmotion ? emotionAllSubGroups() : groupsOfCurrentType();
    list.forEach(function(group){
        const option = document.createElement("option");
        option.value = group.name;
        option.textContent = isEmotion ? emotionSubGroupOptionText(group) : group.name;
        select.appendChild(option);
    });
    const subs = groupsOfCurrentType();
    select.value = isEmotion
        ? (subs[0] ? subs[0].name : "")
        : defaultGroupName();//默认收回未分组 / 未分类
    document.getElementById("moveModal").classList.add("show");
}
function closeMoveModal(){
    document.getElementById("moveModal").classList.remove("show");
    batchMoveWords = [];
    batchMoveFrom = "";
}
document.getElementById("moveCancelBtn").addEventListener("click",function(){
    closeMoveModal();
});
document.getElementById("moveConfirmBtn").addEventListener("click",async function(){
    const newName = document.getElementById("newGroupNameInput").value.trim();
    //填了新名字就以新名字为准，没填就用下拉里的
    const targetName = newName !==""?newName:document.getElementById("moveGroupSelect").value;
    
    if(batchMoveWords.length > 0){
        if(newName !== "" && findGroupByName(newName)){
            alert("分组重复");
            return;
        }
        if(targetName === batchMoveFrom){
            alert("目标分组与当前分组相同");
            return;
        }
        let toGroup = currentCollectionType === EMOTION_CARD_TYPE
            ? emotionFindSubGroup(targetName)
            : findGroupByName(targetName);
        if(!toGroup){
            toGroup = addGroupToCurrentType(targetName);
        }
        if(!toGroup){
            alert("当前主分组下不能新增这个分组");
            return;
        }
        const fromGroup = findGroupByName(batchMoveFrom);
        batchMoveWords.forEach(function(word){
            const pos = fromGroup.words.indexOf(word);
            if(pos === -1){
                return;
            }
            if(toGroup.words.indexOf(word) !== -1){
                alert("目标分组里已有这个"+currentTypeName());
                return;
            }
            fromGroup.words.splice(pos,1);//从原分组移除
            toGroup.words.push(word);//加入目标分组
        });
        pickedWords = [];
        await saveCollectionData();
        closeMoveModal();
        currentGroup = toGroup.name;
        if(currentCollectionType === EMOTION_CARD_TYPE){
            currentEmotionMain = toGroup.main;
            emotionOpenGroup = toGroup.name;
        }
        renderWordsEditor();
        return;
    }

    if(targetName === movingFrom){
        alert("这个"+currentTypeName()+"已经在这个分组里了");
        return;
    }
    //输入的新名字和已有分组重复，提示并取消
    if(newName !== "" && findGroupByName(newName)){
        alert("分组重复");
        return;
    }
    let toGroup = currentCollectionType === EMOTION_CARD_TYPE
        ? emotionFindSubGroup(targetName)
        : findGroupByName(targetName);
//目标分组里已有同一张字卡，提示并取消
    if(toGroup && toGroup.words.indexOf(movingWord) !== -1){
        alert("目标分组里已有这个"+currentTypeName());
        return;
    }
    if (!toGroup){//名字不存在，新建分组
        toGroup = addGroupToCurrentType(targetName);
    }
    if(!toGroup){
        alert("当前主分组下不能新增这个分组");
        return;
    }
    const fromGroup = findGroupByName(movingFrom);
    const pos = fromGroup.words.indexOf(movingWord);
    if(pos !== -1){
        fromGroup.words.splice(pos,1);//从原分组移除
    }
        toGroup.words.push(movingWord);//加入目标分组
        
        await saveCollectionData();
        closeMoveModal();
        currentGroup = toGroup.name;
        if(currentCollectionType === EMOTION_CARD_TYPE){
            currentEmotionMain = toGroup.main;
            emotionOpenGroup = toGroup.name;
        }
        renderWordsEditor();
    });
    
//按行拆分，每行算一张字卡
document.getElementById("modalSaveBtn").addEventListener("click",async function(){
    const text = document.getElementById("cardTitleInput").value;
    const lines = text.split("\n");
    let group = null;
    let mainName = "";
    if(currentCollectionType === EMOTION_CARD_TYPE){
        mainName = document.getElementById("cardMainGroupSelect").value;
        if(mainName === ""){
            alert("请选择主分组");
            return;
        }
        const subName = document.getElementById("cardGroupSelect").value;
        group = emotionSubGroupsView(mainName).find(function(sub){ return sub.name === subName; }) || null;
        if(!group){
            alert("请选择子分组");
            return;
        }
    }else{
        const groupName = document.getElementById("cardGroupSelect").value;
        group = findGroupByName(groupName);
        if(!group){
            return;
        }
    }

    let addedCount = 0;
    let skipCount = 0;
    lines.forEach(function(line){
        const word = line.trim();
        if(word === ""){
            return;
        }
        if(isWordExist(word)){
            skipCount++;
            return;
        }
        group.words.push(word);
        addedCount++;
    });
    if(addedCount === 0){
        alert("没有新增"+currentTypeName()+"(空行、重复已跳过)");
        return;
    }
    await saveCollectionData();
    closeCardModal();
    if(currentCollectionType === EMOTION_CARD_TYPE){
        currentEmotionMain = mainName;
        currentGroup = group.name;
        emotionOpenGroup = group.name;//新增完直接展开目标折叠栏
        highlightWord = "";
    }else{
        currentGroup = group.name;
    }
    renderWordsEditor();
    if(skipCount > 0){
        alert("已添加"+addedCount+"条"+currentTypeName()+",已跳过"+skipCount+"条"+currentTypeName());
    }
});
document.getElementById("modalCancelBtn").addEventListener("click",function(){
    closeCardModal();
});
//顶栏新增按钮打开弹窗
document.getElementById("newCardBtn").addEventListener("click",function(){
    openCardModal();
});
document.getElementById("newGroupBtn").addEventListener("click",async function(){
    const name = prompt("请输入分组名称");
    if(name === null)return;
    const trimmed = name.trim();
    if(trimmed === "")return;
    if(trimmed === defaultGroupName()){
        alert(defaultGroupName()+"不能新增");
        return;
    }
    if(findGroupByName(trimmed)){
        alert("分组重复");
        return;
    }
        addGroupToCurrentType(trimmed);
        currentGroup = trimmed;
        await saveCollectionData();
        renderWordsEditor();
});
//分组管理面板
function closeGroupsPanel(){
    document.getElementById("groupPanelModal").classList.remove("show");
    batchMoveWords = [];
    batchMoveFrom = "";
}
    //点击展开键，出现面板
    document.getElementById("groupPanelBtn").addEventListener("click",function(){
        renderGroupPanelRow();
        document.getElementById("groupPanelModal").classList.add("show");
    });
    //关闭面板
    document.getElementById("groupPanelCloseBtn").addEventListener("click",function(){
        closeGroupsPanel();
    });

//把当前类型的分组变成面板里的一行：组名+上移+下移+改名+删除
function renderGroupPanelRow(){
    if(currentCollectionType === EMOTION_CARD_TYPE){
        return;//情绪字卡走折叠栏，不用旧的分组管理面板
    }
    const box = document.getElementById("groupPanelRows");
    box.innerHTML = "";
    const list = groupsOfCurrentType();//只看当前类型
    list.forEach(function(group,index){
        const row = document.createElement("div")
        row.className = "groupRow";

        //点组名=切换到这个分组，并且关掉面板
        const nameBtn = document.createElement("button");
        nameBtn.className = "groupRowName";
        nameBtn.textContent = group.name;
        if(group.name === currentGroup){
            nameBtn.classList.add("active");
        }
        nameBtn.addEventListener("click",function(){
            currentGroup = group.name;
            renderWordsEditor();
            closeGroupsPanel();
        });
        row.appendChild(nameBtn);
        
        if(group.name !== defaultGroupName()){//未分组 / 未分类固定第一
            const upBtn = document.createElement("button");
            upBtn.className = "groupMiniBtn iconOnlyBtn";
            upBtn.dataset.icon = "arrow-up";//图标由 hydrateIcons 填充
            upBtn.setAttribute("aria-label", "上移");
            upBtn.title = "上移";
            if(index <= 1){//前面是默认分组，不能上移
                upBtn.disabled = true;
            }
            upBtn.addEventListener("click",async function(){
                await moveGroup(group,-1)
            });
            row.appendChild(upBtn);

            const downBtn = document.createElement("button");
            downBtn.className = "groupMiniBtn iconOnlyBtn";
            downBtn.dataset.icon = "arrow-down";
            downBtn.setAttribute("aria-label", "下移");
            downBtn.title = "下移";
            if(index >= list.length - 1){//本类型最后一个
                downBtn.disabled = true;
            }
            downBtn.addEventListener("click",async function(){
                await moveGroup(group,1)
            });
            row.appendChild(downBtn);

            const renameBtn = document.createElement("button");
            renameBtn.className = "groupMiniBtn iconOnlyBtn";
            renameBtn.dataset.icon = "pen-line";
            renameBtn.setAttribute("aria-label", "改名");
            renameBtn.title = "改名";
            renameBtn.addEventListener("click",async function(){
                await renameGroups(group.name);
            });
            row.appendChild(renameBtn);

            const delBtn = document.createElement("button");
            delBtn.className = "groupMiniBtn danger";
            delBtn.textContent = "删除";
            delBtn.addEventListener("click",function(){
                openDeleteGroup(group.name);
            });
            row.appendChild(delBtn);
        }
        box.appendChild(row);
    });
    hydrateIcons(box);//面板里的上移/下移/改名图标
    checkIcons();//分组管理重绘后自检一次
}

//调整分组顺序：只在当前类型内换，默认分组永远置顶
async function moveGroup(group,delta){
    const list = groupsOfCurrentType();
    const pos = list.indexOf(group);
    const targetPos = pos + delta;
    if(pos < 1 || targetPos < 1 || targetPos >= list.length){
        return;
    }
    const targetGroup = list[targetPos];
    if(currentCollectionType === PAT_TYPE || currentCollectionType === EMOTION_CARD_TYPE){
        list[pos] = targetGroup;//list 就是拍一拍 / 情绪字卡的视图，原地换即可
        list[targetPos] = group;
    }else{
        const gi = wordGroups.indexOf(group);
        const ti = wordGroups.indexOf(targetGroup);
        wordGroups[gi] = targetGroup;
        wordGroups[ti] = group;
    }
    await saveCollectionData();
    renderGroupBar();
    renderGroupPanelRow();
}

//重命名：只改一个分组
async function renameGroups(oldName){
    const group = findGroupByName(oldName);
    if (!group){
        return;
    }
    const input = prompt("请输入新分组名称");
    if(input === null){
        return;
    }
    const trimmed = input.trim();
    if(trimmed === ""||trimmed === oldName){
        return;
    }
    if(trimmed === defaultGroupName()){
        alert("不能改名为"+defaultGroupName());
        return;
    }
    if(currentCollectionType === EMOTION_CARD_TYPE){
        if(trimmed === EMOTION_CARD_UNGROUPED || isFixedEmotionMainName(trimmed)){
            alert("不能改名为"+trimmed);
            return;
        }
        const model = emotionGroupsView();
        if(model.subByName[trimmed] && model.subByName[trimmed] !== group){
            alert("分组重复");
            return;
        }
        if(model.mains.some(function(main){ return main.name === trimmed; })){
            alert("分组重复");
            return;
        }
    }else if(groupsOfCurrentType().some(function(g){
        return g.name === trimmed;
    })){
        alert("分组重复");
        return;
    }
    group.name = trimmed;
    if(currentGroup === oldName){
        currentGroup = trimmed;
    }
    if(currentCollectionType === EMOTION_CARD_TYPE && emotionOpenGroup === oldName){
        emotionOpenGroup = trimmed;//折叠栏跟着改名，别自动收起
    }
    await saveCollectionData();
    renderWordsEditor();
    if(currentCollectionType !== EMOTION_CARD_TYPE){
        renderGroupPanelRow();
    }
}

//删除分组
let deletingGroupName = "";

function openDeleteGroup(name){
    deletingGroupName = name;
    const typeName = currentTypeName();
    document.getElementById("deleteGroupText").textContent = "分组" + name;
    document.getElementById("deleteGroupHint").textContent = "组内还有"+typeName+"，请选择如何处理";
    document.getElementById("deleteGroupAllBtn").textContent = "删除分组及组内所有"+typeName;
    document.getElementById("deleteGroupKeepBtn").textContent = "只删除分组、"+typeName+"并入"+defaultGroupName();
    document.getElementById("deleteGroupModal").classList.add("show");
   }
   function closeDeleteGroup(){
    document.getElementById("deleteGroupModal").classList.remove("show");
    deletingGroupName = "";
   }

//分组与组内字卡一起删除
document.getElementById("deleteGroupAllBtn").addEventListener("click",async function(){
    const group = findGroupByName(deletingGroupName);
    if (!group){
        closeDeleteGroup();
        return;
    }
    //按对象反查它在所属数据源里的位置再删（拍一拍 / 情绪字卡的视图数组可直接改，字卡要动 wordGroups）
    const source = currentCollectionType === PAT_TYPE
        ? patGroupsView()
        : (currentCollectionType === EMOTION_CARD_TYPE ? emotionGroupsView() : wordGroups);
    const groupPos = source.indexOf(group);
    if(groupPos !== -1){
        source.splice(groupPos,1);
    }
    if(currentGroup === deletingGroupName){
        currentGroup = defaultGroupName();
    }
    await saveCollectionData();
    closeDeleteGroup();
    renderWordsEditor();
    renderGroupPanelRow();
});

//选项二：只删除分组，字卡并入未分组
document.getElementById("deleteGroupKeepBtn").addEventListener("click",async function(){
    const group = findGroupByName(deletingGroupName);//只在当前类型里找
    if(!group){
        closeDeleteGroup();
        return;
    }
    const groupType = group.type || "wordCard";
    const ungrouped = (currentCollectionType === PAT_TYPE || currentCollectionType === EMOTION_CARD_TYPE)
        ? groupsOfCurrentType().find(function(g){ return g.name === defaultGroupName(); })
        : wordGroups.find(function(g){
            return g.name === defaultGroupName() && (g.type || "wordCard") === groupType;
        });
    if(ungrouped){
        group.words.forEach(function(word){
            if(ungrouped.words.indexOf(word) === -1){
                ungrouped.words.push(word);
            }
        });
    }
    //卡片已并入默认分组，这个分组本身也要删掉
    const source = currentCollectionType === PAT_TYPE
        ? patGroupsView()
        : (currentCollectionType === EMOTION_CARD_TYPE ? emotionGroupsView() : wordGroups);
    const groupPos = source.indexOf(group);
    if(groupPos !== -1){
        source.splice(groupPos,1);
    }
    if(currentGroup === deletingGroupName){
        currentGroup = defaultGroupName();
    }
    await saveCollectionData();
    closeDeleteGroup();
    renderWordsEditor();
    renderGroupPanelRow();
});
    //选项三：取消
    document.getElementById("deleteGroupCancelBtn").addEventListener("click",function(){
        closeDeleteGroup();
    });

// ===== 2.9 拍一拍数据层 =====
//pats 仓库里是 {id,text,group,time}，界面沿用字卡那套「分组 → 词」结构：
//这里把记录拼成同样的视图，下面的分组 / 移动 / 删除 / 弹窗逻辑全部共用，不再复制一份
const PAT_TYPE = "patTap";
const PAT_DEFAULT_GROUP = "未分类";
let patGroupCache = null;//拍一拍分组视图，界面直接改它，保存时再写回 pats 与 tapGroups

function newPatId(){
    return "pat_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2,8);
}

//记录 + tapGroups → 视图：分组顺序按 tapGroups，记录里的分组名找不到就兜底补一个
function buildPatGroupsView(){
    const names = (appSettings.tapGroups || []).slice();
    if(names.indexOf(PAT_DEFAULT_GROUP) === -1){
        names.unshift(PAT_DEFAULT_GROUP);
    }
    const groups = names.map(function(name){
        return {name:name, words:[], type:PAT_TYPE};
    });
    patRecords.forEach(function(record){
        if(!record || typeof record.text !== "string" || record.text === ""){
            return;
        }
        const groupName = record.group || PAT_DEFAULT_GROUP;
        let group = groups.find(function(g){ return g.name === groupName; });
        if(!group){
            group = {name:groupName, words:[], type:PAT_TYPE};
            groups.push(group);
        }
        if(group.words.indexOf(record.text) === -1){
            group.words.push(record.text);
        }
    });
    return groups;
}

function patGroupsView(){
    if(!patGroupCache){
        patGroupCache = buildPatGroupsView();
    }
    return patGroupCache;
}

//设置 / 导入改了 tapGroups 后重建视图
function resetPatGroupsCache(){
    patGroupCache = null;
}

//视图 → 记录：id / 创建时间按文案沿用，删掉的卡片自然消失
function syncPatsFromView(){
    const byText = {};
    patRecords.forEach(function(record){
        if(record && typeof record.text === "string" && !byText[record.text]){
            byText[record.text] = record;
        }
    });
    const view = patGroupsView();
    const next = [];
    view.forEach(function(group){
        group.words.forEach(function(text){
            const old = byText[text];
            next.push({
                id: old && old.id ? old.id : newPatId(),
                text: text,
                group: group.name,
                time: old && old.time ? old.time : new Date().toLocaleString(),
            });
        });
    });
    patRecords = next;
    appSettings.tapGroups = view.map(function(group){ return group.name; });
}

//拍一拍落库：记录进 pats，分组顺序进 settings.tapGroups
async function savePatRecords(){
    syncPatsFromView();
    await saveData("pats", "all", patRecords);
    await saveSettings();
}

//当前类型落库：字卡走 collections，拍一拍走 pats + tapGroups，情绪字卡走 emotionCards
async function saveCollectionData(){
    if(currentCollectionType === PAT_TYPE){
        await savePatRecords();
        return;
    }
    if(currentCollectionType === EMOTION_CARD_TYPE){
        await saveEmotionCollection();
        return;
    }
    await saveData("collections", "all", wordGroups);
}

//卡片上的展示文案：占位符 {a}/{b} 显示成 A / B
function patCardText(text){
    return String(text || "").replace(/\{a\}/g,"A").replace(/\{b\}/g,"B");
}

//界面上取卡片文字：拍一拍显示 A/B，其余原样
function cardDisplayText(word){
    return currentCollectionType === PAT_TYPE ? patCardText(word) : word;
}

//默认分组名：字卡 / 聊天心情是未分组，拍一拍是未分类
function defaultGroupNameOfType(typeKey){
    return typeKey === PAT_TYPE ? "未分类" : "未分组";
}

function defaultGroupName(){
    return defaultGroupNameOfType(currentCollectionType);
}

//按当前类型新建一个分组并挂到对应的数据源上
function addGroupToCurrentType(name){
    const group = {name:name, words:[], type:currentCollectionType};
    if(currentCollectionType === PAT_TYPE){
        patGroupsView().push(group);
    }else if(currentCollectionType === EMOTION_CARD_TYPE){
        //4.1 情绪字卡：新分组是当前主分组下的子分组
        return addEmotionSubGroup(currentEmotionMain, name);
    }else{
        wordGroups.push(group);
    }
    return group;
}

//导入：pats 按 id 去重（没 id 比文案 + 分组），合并进视图
function mergePatRecords(incoming){
    if(!Array.isArray(incoming)){
        return 0;
    }
    const view = patGroupsView();
    let added = 0;
    incoming.forEach(function(item){
        if(!item || typeof item.text !== "string"){
            return;
        }
        const text = item.text.trim();
        if(text === ""){
            return;
        }
        const exist = patRecords.some(function(old){
            if(!old){
                return false;
            }
            if(item.id && old.id){
                return old.id === item.id;
            }
            return old.text === text && (old.group || "") === (item.group || "");
        }) || view.some(function(g){ return g.words.indexOf(text) !== -1; });
        if(exist){
            return;
        }
        const groupName = typeof item.group === "string" && item.group.trim() !== "" ? item.group.trim() : PAT_DEFAULT_GROUP;
        let group = view.find(function(g){ return g.name === groupName; });
        if(!group){
            group = {name:groupName, words:[], type:PAT_TYPE};
            view.push(group);
        }
        group.words.push(text);
        patRecords.push({
            id: item.id || newPatId(),
            text: text,
            group: groupName,
            time: item.time || new Date().toLocaleString(),
        });
        added++;
    });
    return added;
}

//导入：文件里单独带了 tapGroups 就并集进来（未分类始终第一）
function mergeTapGroups(names){
    if(!Array.isArray(names)){
        return 0;
    }
    const view = patGroupsView();
    let added = 0;
    names.forEach(function(name){
        if(typeof name !== "string"){
            return;
        }
        const trimmed = name.trim();
        if(trimmed === "" || view.some(function(g){ return g.name === trimmed; })){
            return;
        }
        view.push({name:trimmed, words:[], type:PAT_TYPE});
        added++;
    });
    return added;
}

    //词库类型表
    //key:分组类型,value:分组对象
    //3.0 类型条顺序即这里的键顺序：字卡 → 拍一拍 → 表情包 → emoji → 词典拼句
    const COLLECTION_TYPES = {
        wordCard:{name:"字卡", ready:true},
        patTap:{name:"拍一拍",ready:true},//2.9 拍一拍管理页复用本页，数据源换成 pats
        sticker:{name:"表情包",ready:true},//2.9 管理页：导入 / 查看 / 删除
        emoji:{name:"emoji",ready:true},//2.9 emoji 库：添加 / 删除，只给 peer 回复用
        dictWord:{name:"词典拼句",ready:false},
    };

//表情包与 emoji 不走分组视图，由各自的管理面板接管字卡区
function isMediaManageType(typeKey){
    return typeKey === "sticker" || typeKey === "emoji";
}
    let currentCollectionType = "wordCard";

//当前类型的中文名：界面文案统一从这里取，避免把“字卡”写死
function currentTypeName(){
    if(currentCollectionType === EMOTION_CARD_TYPE){
        return "聊天心情";//系统功能字卡里的第一个类型
    }
    return COLLECTION_TYPES[currentCollectionType].name;
}

//给每个组补类型，保证words一定是数组；原地改，保留其他未知的字段
function ensureGroupTypes(list){
    list.forEach(function(group){
        if(!group.type){
            group.type = "wordCard";
        }
        if(!Array.isArray(group.words)){
            group.words = [];
        }
    });
    return list;
}

//保证每个有数据的类型都有一个“未分组”，并排在该类型最前面
function normalizeUngroupedGroups(list){
    const result = [];
    Object.keys(COLLECTION_TYPES).forEach(function(typeKey){
        const groupsOfType = list.filter(function(g){
            return (g.type || "wordCard") === typeKey;
        });
        if(groupsOfType.length === 0){
            return;//这个类型还没有数据，先不造空组
        }
        const ungrouped = groupsOfType.find(function(g){
            return g.name === "未分组";
        });
        result.push(ungrouped || {name:"未分组",words:[],type:typeKey});
        groupsOfType.forEach(function(g){
            if(g.name !== "未分组"){
                result.push(g);
            }
        });
    });
    //兜底：不认识类型的组原样放到最后，别丢
    list.forEach(function(g){
        const t = g.type || "wordCard";
        if(!COLLECTION_TYPES[t]){
            result.push(g);
        }
    });
    return result;
}

//确保某个类型有且只有一个“未分组 / 未分类”：缺了就补上、排到该类型最前，并写库
async function ensureUngroupedForType(typeKey){
    if(isMediaManageType(typeKey)){
        return;//表情包 / emoji 没有分组，别往字卡分组里造空组
    }
    if(typeKey === PAT_TYPE){
        patGroupsView();//视图建出来就天然带「未分类」，不用写库
        return;
    }
    if(typeKey === EMOTION_CARD_TYPE){
        emotionGroupsView();//4.0 折叠栏视图天然带「未分组」
        return;
    }
    const exists = wordGroups.some(function(g){
        return g.name === "未分组" && (g.type || "wordCard") === typeKey;
    });
    if(exists){
        return;
    }
    wordGroups.push({name:"未分组",words:[],type:typeKey});
    wordGroups = normalizeUngroupedGroups(wordGroups);//合并现有分组，不重复、不丢字卡
    await saveData("collections", "all", wordGroups);
}
//当前类型的所有组：老数据没有type的按字卡算；拍一拍 / 情绪字卡走各自的视图
function groupsOfCurrentType(){
    if(isMediaManageType(currentCollectionType)){
        return [];
    }
    if(currentCollectionType === PAT_TYPE){
        return patGroupsView();
    }
    if(currentCollectionType === EMOTION_CARD_TYPE){
        return emotionSubGroupsView(currentEmotionMain);//4.1 当前主分组下的子分组
    }
    return wordGroups.filter(function(g){
        return (g.type || "wordCard") === currentCollectionType;
    });
}
//按名字在当前类型里找组，找不到返回undefined
function findGroupByName(name){
    return groupsOfCurrentType().find(function(g){
        return g.name === name;
    });
}

// ===== 2.9 拍一拍新增 / 编辑弹窗 =====
//插入 A / B 时在字母两侧写入零宽空格，保存时只把成对的标记换成 {a}/{b}；
//文案里本来就有的 A / B 没有标记，不会被替换
const PAT_TOKEN_A = "\u200BA\u200B";
const PAT_TOKEN_B = "\u200BB\u200B";
let editingPatText = "";//空串表示新增，有值表示正在编辑这条（按库里文案定位）

//库里 → 弹窗：{a}/{b} 还原成带标记的 A / B
function patStoredToDraft(text){
    return String(text || "").replace(/\{a\}/g, PAT_TOKEN_A).replace(/\{b\}/g, PAT_TOKEN_B);
}

//弹窗 → 库里：成对标记换成占位符，残留的零宽空格清掉
function patDraftToStored(draft){
    let text = String(draft || "");
    text = text.replace(/\u200BA\u200B/g, "{a}").replace(/\u200BB\u200B/g, "{b}");
    return text.replace(/\u200B/g, "");
}

//定位这条文案在哪个分组
function groupNameOfPat(text){
    const group = groupsOfCurrentType().find(function(g){
        return g.words.indexOf(text) !== -1;
    });
    return group ? group.name : defaultGroupName();
}

function openPatModal(text){
    editingPatText = text || "";
    const isEdit = editingPatText !== "";
    document.getElementById("patModalTitle").textContent = isEdit ? "编辑拍一拍" : "新增拍一拍";
    const input = document.getElementById("patTextInput");
    input.value = isEdit ? patStoredToDraft(editingPatText) : "";

    const select = document.getElementById("patGroupSelect");
    select.innerHTML = "";
    groupsOfCurrentType().forEach(function(group){
        const option = document.createElement("option");
        option.value = group.name;
        option.textContent = group.name;
        select.appendChild(option);
    });
    //新增默认落「未分类」；编辑回到这条所在的分组
    select.value = isEdit ? groupNameOfPat(editingPatText) : defaultGroupName();

    document.getElementById("patModal").classList.add("show");
    setTimeout(function(){ input.focus(); },0);
}

function closePatModal(){
    document.getElementById("patModal").classList.remove("show");
    editingPatText = "";
}

//在光标处插入 A / B：标记包住字母，光标落在标记后面，继续打字不会插进标记里
function insertPatToken(letter){
    const input = document.getElementById("patTextInput");
    const start = input.selectionStart === null ? input.value.length : input.selectionStart;
    const end = input.selectionEnd === null ? start : input.selectionEnd;
    const token = "\u200B" + letter + "\u200B";
    input.value = input.value.slice(0,start) + token + input.value.slice(end);
    const caret = start + token.length;
    input.setSelectionRange(caret, caret);
    input.focus();
}

async function savePatFromModal(){
    const text = patDraftToStored(document.getElementById("patTextInput").value).trim();
    if(text === ""){
        alert("请输入拍一拍内容");
        return;
    }
    //编辑时允许保留自己原来的文案，但不能和别的卡片重名
    const duplicate = groupsOfCurrentType().some(function(g){
        return g.words.indexOf(text) !== -1 && text !== editingPatText;
    });
    if(duplicate){
        alert("拍一拍["+patCardText(text)+"]已存在");
        return;
    }
    const groupName = document.getElementById("patGroupSelect").value || defaultGroupName();
    const target = findGroupByName(groupName) || addGroupToCurrentType(groupName);
    if(editingPatText !== ""){
        const oldGroup = groupsOfCurrentType().find(function(g){
            return g.words.indexOf(editingPatText) !== -1;
        });
        //同组、文案没改就原地不动，避免卡片被挪到组尾
        if(oldGroup && !(text === editingPatText && oldGroup === target)){
            oldGroup.words.splice(oldGroup.words.indexOf(editingPatText),1);
        }
    }
    if(target.words.indexOf(text) === -1){
        target.words.push(text);
    }
    editingPatText = "";
    await saveCollectionData();
    closePatModal();
    currentGroup = target.name;
    renderWordsEditor();
}

document.getElementById("patInsertABtn").addEventListener("click",function(){
    insertPatToken("A");
});
document.getElementById("patInsertBBtn").addEventListener("click",function(){
    insertPatToken("B");
});
document.getElementById("patSaveBtn").addEventListener("click",savePatFromModal);
document.getElementById("patCancelBtn").addEventListener("click",closePatModal);
