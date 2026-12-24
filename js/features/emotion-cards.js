// ===== 4.0 情绪字卡（4.1 改名为「聊天心情」并拆成 主分组 → 子分组） =====
// 卡库：emotionCards 仓库的 "all" 键 →
// { groups:{emotion:[子分组...],affection:[...],intent:[...]}, cards:[{kind,group,text}], mainGroups:[{name,kind,groups:[...]}] }
// 固定主分组：未分组 + 情绪 / 心意 / 交流意图；自定义主分组放在 mainGroups，kind 仍只用三个键
// 聊天消息里只存快照 {kind,group,text}，不存 id、不引用卡库：改卡库不影响历史消息
const EMOTION_CARD_TYPE = "emotionCard";//编辑页内部类型键（不在聊天字卡类型条里）
const EMOTION_CARD_UNGROUPED = "未分组";//固定主分组 / 固定子分组，不能改名不能删除
const EMOTION_CARD_LEGACY_GROUP = "未分类";//旧库默认分组名，读库时归到未分组
//大分类固定三类，顺序即主分组顺序；消息 pill 显示名固定，不随分组改名变化
const EMOTION_CARD_KINDS = [
    { key:"emotion", name:"情绪" },
    { key:"affection", name:"心意" },
    { key:"intent", name:"交流意图" },
];
const EMOTION_CARD_KIND_MAP = {};
EMOTION_CARD_KINDS.forEach(function(kind){
    EMOTION_CARD_KIND_MAP[kind.key] = kind.name;
});
//固定主分组：名字即界面显示名
const EMOTION_FIXED_MAINS = [
    { name:"情绪", kind:"emotion" },
    { name:"心意", kind:"affection" },
    { name:"交流意图", kind:"intent" },
];

//peer 普通文字回复的挂卡概率：先掷 15%，命中后情绪必出，心意 / 交流意图各 35% 独立
const EMOTION_CARD_HIT_RATE = 0.15;
const EMOTION_CARD_AFFECTION_RATE = 0.35;
const EMOTION_CARD_INTENT_RATE = 0.35;

let emotionCardGroups = { emotion:["情绪"], affection:["心意"], intent:["交流意图"] };
let emotionExtraMainGroups = [];//[{name,kind,groups:[子分组名]}]
let emotionCards = [];//[{kind,group,text}]
let emotionCardsLoaded = false;
let emotionGroupCache = null;//主分组 / 子分组视图缓存，保存后重建

function emotionCardKindName(kind){
    return EMOTION_CARD_KIND_MAP[kind] || "";
}

function isFixedEmotionMainName(name){
    return EMOTION_FIXED_MAINS.some(function(main){ return main.name === name; });
}

//固定三类子分组规整：去空白 / 去重 / 去掉旧默认名；空了就补一个同名默认子分组
function normalizeEmotionCardGroups(rawGroups){
    const result = {};
    EMOTION_FIXED_MAINS.forEach(function(main){
        const list = rawGroups && Array.isArray(rawGroups[main.kind]) ? rawGroups[main.kind] : [];
        const names = [];
        list.forEach(function(name){
            if(typeof name !== "string"){
                return;
            }
            const trimmed = name.trim();
            if(trimmed === "" || trimmed === EMOTION_CARD_LEGACY_GROUP || trimmed === EMOTION_CARD_UNGROUPED || names.indexOf(trimmed) !== -1){
                return;
            }
            names.push(trimmed);
        });
        result[main.kind] = names.length > 0 ? names : [main.name];
    });
    return result;
}

//自定义主分组规整：名字不能撞固定主分组 / 未分组 / 彼此；子分组至少留一个同名默认项
function normalizeExtraMainGroups(rawList, fixedGroups){
    if(!Array.isArray(rawList)){
        return [];
    }
    const usedMain = { "未分组":true };
    EMOTION_FIXED_MAINS.forEach(function(main){ usedMain[main.name] = true; });
    const usedSub = {};
    EMOTION_FIXED_MAINS.forEach(function(main){
        (fixedGroups[main.kind] || []).forEach(function(name){ usedSub[name] = true; });
    });

    const result = [];
    rawList.forEach(function(item){
        if(!item || typeof item.name !== "string"){
            return;
        }
        const name = item.name.trim();
        if(name === "" || usedMain[name]){
            return;
        }
        usedMain[name] = true;
        const kind = EMOTION_CARD_KIND_MAP[item.kind] ? item.kind : "emotion";
        const subNames = [];
        (Array.isArray(item.groups) ? item.groups : []).forEach(function(sub){
            if(typeof sub !== "string"){
                return;
            }
            const trimmed = sub.trim();
            if(trimmed === "" || trimmed === EMOTION_CARD_LEGACY_GROUP || trimmed === EMOTION_CARD_UNGROUPED || usedSub[trimmed] || subNames.indexOf(trimmed) !== -1){
                return;
            }
            subNames.push(trimmed);
            usedSub[trimmed] = true;
        });
        if(subNames.length === 0){
            subNames.push(name);
            usedSub[name] = true;
        }
        result.push({ name:name, kind:kind, groups:subNames });
    });
    return result;
}

//卡片规整：只认三类、非空文案；旧「未分类」统一成未分组；同 kind + group + text 去重
function normalizeEmotionCardList(rawCards){
    if(!Array.isArray(rawCards)){
        return [];
    }
    const seen = {};
    const result = [];
    rawCards.forEach(function(card){
        if(!card || typeof card !== "object" || !EMOTION_CARD_KIND_MAP[card.kind]){
            return;
        }
        const text = typeof card.text === "string" ? card.text.trim() : "";
        if(text === ""){
            return;
        }
        let group = typeof card.group === "string" ? card.group.trim() : "";
        if(group === "" || group === EMOTION_CARD_LEGACY_GROUP){
            group = EMOTION_CARD_UNGROUPED;
        }
        const key = card.kind + "\u0000" + group + "\u0000" + text;
        if(seen[key]){
            return;
        }
        seen[key] = true;
        result.push({ kind:card.kind, group:group, text:text });
    });
    return result;
}

//整份卡库落进内存：启动读库与导入后都走这里
function applyEmotionCardStore(raw){
    const data = raw && typeof raw === "object" ? raw : {};
    emotionCardGroups = normalizeEmotionCardGroups(data.groups);
    emotionExtraMainGroups = normalizeExtraMainGroups(data.mainGroups, emotionCardGroups);
    emotionCards = normalizeEmotionCardList(data.cards);
    //卡片里出现了没登记的子分组：补到对应大类的固定主分组，别让卡片消失
    const known = {};
    EMOTION_FIXED_MAINS.forEach(function(main){
        emotionCardGroups[main.kind].forEach(function(name){ known[name] = true; });
    });
    emotionExtraMainGroups.forEach(function(main){
        main.groups.forEach(function(name){ known[name] = true; });
    });
    emotionCards.forEach(function(card){
        if(card.group !== EMOTION_CARD_UNGROUPED && !known[card.group]){
            const main = EMOTION_FIXED_MAINS.find(function(item){ return item.kind === card.kind; });
            if(main && emotionCardGroups[card.kind].indexOf(card.group) === -1){
                emotionCardGroups[card.kind].push(card.group);
                known[card.group] = true;
            }
        }
    });
    resetEmotionGroupCache();
    emotionCardsLoaded = true;
}

async function loadEmotionCardsOnce(){
    if(emotionCardsLoaded){
        return;
    }
    const saved = await loadData("emotionCards","all");
    applyEmotionCardStore(saved);
}

function resetEmotionGroupCache(){
    emotionGroupCache = null;
}

//主分组视图：未分组 → 情绪 → 心意 → 交流意图 → 自定义主分组
function emotionMainGroupsView(){
    const mains = [{
        name:EMOTION_CARD_UNGROUPED,
        kind:null,
        fixed:true,
        groups:[EMOTION_CARD_UNGROUPED],
    }];
    EMOTION_FIXED_MAINS.forEach(function(main){
        mains.push({
            name:main.name,
            kind:main.kind,
            fixed:true,
            groups:(emotionCardGroups[main.kind] || [main.name]).slice(),
        });
    });
    emotionExtraMainGroups.forEach(function(main){
        mains.push({
            name:main.name,
            kind:main.kind,
            fixed:false,
            groups:main.groups.slice(),
        });
    });
    return mains;
}

//全量视图：主分组 + 每个主分组下的子分组（卡片按 group 名落到子分组）
function buildEmotionGroupsView(){
    const mains = emotionMainGroupsView();
    const subsByMain = {};
    const subByName = {};
    const ungroupedSub = {
        name:EMOTION_CARD_UNGROUPED,
        words:[],
        type:EMOTION_CARD_TYPE,
        kind:null,
        main:EMOTION_CARD_UNGROUPED,
        fixed:true,
    };
    mains.forEach(function(main){
        const subs = [];
        if(main.name === EMOTION_CARD_UNGROUPED){
            subs.push(ungroupedSub);
        }else{
            main.groups.forEach(function(name){
                const sub = {
                    name:name,
                    words:[],
                    type:EMOTION_CARD_TYPE,
                    kind:main.kind,
                    main:main.name,
                    fixed:false,
                };
                subs.push(sub);
                if(!subByName[name]){
                    subByName[name] = sub;
                }
            });
        }
        subsByMain[main.name] = subs;
    });

    //同一张卡文案只挂一个子分组，避免多个分组操作时互相串卡
    const seenText = {};
    emotionCards.forEach(function(card){
        if(!card || typeof card.text !== "string" || card.text === "" || seenText[card.text]){
            return;
        }
        seenText[card.text] = true;
        let sub = null;
        if(card.group && card.group !== EMOTION_CARD_UNGROUPED){
            sub = subByName[card.group] || null;
        }
        if(!sub){
            sub = ungroupedSub;
        }
        sub.words.push(card.text);
    });
    return { mains:mains, subsByMain:subsByMain, subByName:subByName };
}

function emotionGroupsView(){
    if(!emotionGroupCache){
        emotionGroupCache = buildEmotionGroupsView();
    }
    return emotionGroupCache;
}

//某个主分组下的子分组：未分组只有一个固定子分组
function emotionSubGroupsView(mainName){
    return emotionGroupsView().subsByMain[mainName] || [];
}

function emotionMainGroupCount(mainName){
    return emotionSubGroupsView(mainName).reduce(function(total, sub){
        return total + sub.words.length;
    },0);
}

//视图 → 卡片记录：子分组决定 kind；未分组里的卡保留原大类
function syncEmotionCardsFromView(){
    const model = emotionGroupsView();
    const kindByText = {};
    emotionCards.forEach(function(card){
        if(card && typeof card.text === "string" && !kindByText[card.text]){
            kindByText[card.text] = card.kind;
        }
    });

    const next = [];
    Object.keys(model.subsByMain).forEach(function(mainName){
        model.subsByMain[mainName].forEach(function(sub){
            sub.words.forEach(function(text){
                next.push({
                    kind:sub.kind || kindByText[text] || "emotion",
                    group:sub.name,
                    text:text,
                });
            });
        });
    });
    emotionCards = next;

    EMOTION_FIXED_MAINS.forEach(function(main){
        const subs = model.subsByMain[main.name] || [];
        const names = subs.map(function(sub){ return sub.name; }).filter(function(name){ return !!name; });
        emotionCardGroups[main.kind] = names.length > 0 ? names : [main.name];
    });
    emotionExtraMainGroups.forEach(function(main){
        const subs = model.subsByMain[main.name] || [];
        const names = subs.map(function(sub){ return sub.name; }).filter(function(name){ return !!name; });
        main.groups = names.length > 0 ? names : [main.name];
    });
    resetEmotionGroupCache();
}

async function saveEmotionCollection(){
    syncEmotionCardsFromView();
    await saveData("emotionCards","all",{
        groups:emotionCardGroups,
        cards:emotionCards,
        mainGroups:emotionExtraMainGroups,
    });
    resetEmotionGroupCache();//下次从落库数据重建视图，和刷新后的结果一致
}

//备份 / 导入用：整份卡库（主分组 + 子分组 + 卡片）
function emotionCardStorePayload(){
    return {
        groups:emotionCardGroups,
        cards:emotionCards,
        mainGroups:emotionExtraMainGroups,
    };
}

//新增子分组：挂到指定主分组下；名字全局唯一
function addEmotionSubGroup(mainName, name){
    const trimmed = String(name || "").trim();
    if(trimmed === "" || trimmed === EMOTION_CARD_UNGROUPED || isFixedEmotionMainName(trimmed)){
        return null;
    }
    const model = emotionGroupsView();
    if(model.subByName[trimmed]){
        return null;
    }
    const main = model.mains.find(function(item){ return item.name === mainName; });
    if(!main || main.name === EMOTION_CARD_UNGROUPED){
        return null;
    }
    const sub = {
        name:trimmed,
        words:[],
        type:EMOTION_CARD_TYPE,
        kind:main.kind,
        main:main.name,
        fixed:false,
    };
    model.subsByMain[main.name].push(sub);
    model.subByName[trimmed] = sub;
    return sub;
}

//新增主分组：kind 先按 emotion 走（卡片 pill 仍是 情绪），默认带一个同名子分组
function addEmotionMainGroup(name){
    const trimmed = String(name || "").trim();
    if(trimmed === "" || trimmed === EMOTION_CARD_UNGROUPED || isFixedEmotionMainName(trimmed)){
        return null;
    }
    if(emotionMainGroupsView().some(function(main){ return main.name === trimmed; })){
        return null;
    }
    if(emotionGroupsView().subByName[trimmed]){
        return null;
    }
    emotionExtraMainGroups.push({ name:trimmed, kind:"emotion", groups:[trimmed] });
    resetEmotionGroupCache();
    return emotionMainGroupsView().find(function(main){ return main.name === trimmed; });
}

//某个子分组是不是「未分组」这个固定项
function isUngroupedSubGroup(sub){
    return !!sub && sub.name === EMOTION_CARD_UNGROUPED;
}

//从该类卡库里随机取一张，返回消息快照；空库返回 null
function pickEmotionCardSnapshot(kind){
    const pool = emotionCards.filter(function(card){
        return card && card.kind === kind && typeof card.text === "string" && card.text !== "";
    });
    if(pool.length === 0){
        return null;
    }
    const card = pool[Math.floor(Math.random() * pool.length)];
    return {
        kind:card.kind,
        group:card.group || EMOTION_CARD_UNGROUPED,
        text:card.text,
    };
}

//peer 普通文字回复挂卡：先掷 15%，不中返回 null；
//命中后情绪必出，心意与交流意图各 35% 独立，顺序固定 情绪 → 心意 → 交流意图
function rollEmotionCardsForReply(){
    if(Math.random() >= EMOTION_CARD_HIT_RATE){
        return null;
    }
    const kinds = ["emotion"];
    if(Math.random() < EMOTION_CARD_AFFECTION_RATE){
        kinds.push("affection");
    }
    if(Math.random() < EMOTION_CARD_INTENT_RATE){
        kinds.push("intent");
    }
    const cards = [];
    kinds.forEach(function(kind){
        const card = pickEmotionCardSnapshot(kind);
        if(card){
            cards.push(card);
        }
    });
    return cards.length > 0 ? cards : null;
}

//导入：按 kind + group + text 去重合并；主分组 / 子分组取并集，不覆盖本机同名项
function mergeEmotionCards(raw){
    const data = raw && typeof raw === "object" ? raw : {};
    const incomingCards = Array.isArray(data) ? data : data.cards;
    const incomingGroups = Array.isArray(data) ? null : data.groups;
    const incomingMains = Array.isArray(data) ? null : data.mainGroups;
    const existing = {};
    emotionCards.forEach(function(card){
        existing[card.kind + "\u0000" + card.group + "\u0000" + card.text] = true;
    });
    let added = 0;
    normalizeEmotionCardList(incomingCards).forEach(function(card){
        const key = card.kind + "\u0000" + card.group + "\u0000" + card.text;
        if(existing[key]){
            return;
        }
        existing[key] = true;
        emotionCards.push(card);
        added++;
    });
    if(incomingGroups && typeof incomingGroups === "object"){
        EMOTION_FIXED_MAINS.forEach(function(main){
            const list = Array.isArray(incomingGroups[main.kind]) ? incomingGroups[main.kind] : [];
            list.forEach(function(name){
                if(typeof name !== "string"){
                    return;
                }
                const trimmed = name.trim();
                if(trimmed === "" || trimmed === EMOTION_CARD_LEGACY_GROUP || trimmed === EMOTION_CARD_UNGROUPED){
                    return;
                }
                if(emotionCardGroups[main.kind].indexOf(trimmed) === -1){
                    emotionCardGroups[main.kind].push(trimmed);
                }
            });
        });
    }
    if(Array.isArray(incomingMains)){
        incomingMains.forEach(function(item){
            if(!item || typeof item.name !== "string"){
                return;
            }
            const trimmed = item.name.trim();
            if(trimmed === "" || trimmed === EMOTION_CARD_UNGROUPED || isFixedEmotionMainName(trimmed)){
                return;
            }
            let main = emotionExtraMainGroups.find(function(old){ return old.name === trimmed; });
            if(!main){
                main = { name:trimmed, kind:EMOTION_CARD_KIND_MAP[item.kind] ? item.kind : "emotion", groups:[trimmed] };
                emotionExtraMainGroups.push(main);
            }
            (Array.isArray(item.groups) ? item.groups : []).forEach(function(name){
                if(typeof name !== "string"){
                    return;
                }
                const sub = name.trim();
                if(sub === "" || sub === EMOTION_CARD_LEGACY_GROUP || sub === EMOTION_CARD_UNGROUPED){
                    return;
                }
                if(main.groups.indexOf(sub) === -1){
                    main.groups.push(sub);
                }
            });
        });
    }
    //导入里出现了没登记的子分组：补到对应大类的固定主分组，别让卡片消失
    const known = {};
    EMOTION_FIXED_MAINS.forEach(function(main){
        (emotionCardGroups[main.kind] || []).forEach(function(name){ known[name] = true; });
    });
    emotionExtraMainGroups.forEach(function(main){
        main.groups.forEach(function(name){ known[name] = true; });
    });
    emotionCards.forEach(function(card){
        if(card.group !== EMOTION_CARD_UNGROUPED && !known[card.group]){
            emotionCardGroups[card.kind].push(card.group);
            known[card.group] = true;
        }
    });
    resetEmotionGroupCache();
    return added;
}
