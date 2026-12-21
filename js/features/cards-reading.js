//3.1 卡牌传讯：临时牌库 + 横向牌堆选牌 + 抽牌动画
//牌库只存在内存：确认问题那一刻生成一次，抽走即移除，保存/退出/刷新即丢
let cardsDeck = "tarot";            //当前牌种：tarot / lenormand
let cardsQuestionLocked = false;    //确认后锁问题与牌种
let cardsSpreads = [{ name:"牌面1", card:null }];//抽牌方框：牌阵名 + 已抽到的牌
let cardsPile = [];                 //临时牌库：[{deck, cardName, position, number, playingCard, seq}]
let cardsPileTarget = -1;           //牌堆这一轮服务的小卡框下标
let cardsDrawing = false;           //抽牌动画进行中，挡掉重复点击
let cardsCenterIndex = -1;          //牌堆里当前居中的那张（从 0 起）

//卡背与牌堆的两个可调数字：宽、间距；高度按牌种比例换算
const CARDS_BACK = { w:78, gap:12, tarotH:139, lenormandH:104 };
const CARDS_HOLD_MS = 1200;         //抽出后放大展示时长
const CARDS_LEAVE_MS = 380;         //平移消失时长

function cardsWait(ms){
    return new Promise(function(resolve){ setTimeout(resolve, ms); });
}

function cardsDeckList(){
    return cardsDeck === "lenormand" ? lenormandDeck : tarotDeck;
}

//生成临时牌库：整副打乱 → 每张给一个序号 1..N；塔罗另掷正逆位，雷诺曼全正位
function buildCardsPile(){
    const list = cardsDeckList().slice();
    for(let i = list.length - 1; i > 0; i--){
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = list[i];
        list[i] = list[j];
        list[j] = tmp;
    }
    cardsPile = list.map(function(card, index){
        if(cardsDeck === "lenormand"){
            return {
                deck:"lenormand",
                number:card.number,
                cardName:card.name,
                playingCard:card.playingCard,
                position:"正位",
                seq:index + 1
            };
        }
        return {
            deck:"tarot",
            cardName:card.name,
            position:Math.random() < 0.5 ? "正位" : "逆位",
            seq:index + 1
        };
    });
    cardsCenterIndex = -1;
}

//随机一张牌：只在牌库没建立时兜底用（正常抽卡走牌堆）
function cardsRandomCard(){
    if(!cardsPile.length){
        buildCardsPile();
    }
    const card = cardsPile.shift();
    return card || null;
}

/* ---------- 小卡框 ---------- */

function renderCardsSpreads(){
    const list = document.getElementById("cardsSpreadList");
    if(!list) return;
    list.innerHTML = "";
    cardsSpreads.forEach(function(spread,index){
        const box = document.createElement("div");
        box.className = "cardsSpread";

        const head = document.createElement("div");
        head.className = "cardsSpreadHead";
        const num = document.createElement("span");
        num.className = "cardsSpreadIndex";
        num.textContent = (index + 1) + ".";
        const name = document.createElement("input");
        name.type = "text";
        name.className = "cardsSpreadName";
        name.value = spread.name;
        name.addEventListener("input",function(){
            spread.name = this.value;
        });
        head.appendChild(num);
        head.appendChild(name);

        const wrap = document.createElement("div");
        wrap.className = "cardsSlotWrap";
        const slot = document.createElement("button");
        slot.type = "button";
        const pileEmpty = cardsQuestionLocked && cardsPile.length === 0 && !spread.card;
        slot.className = "cardsSlot" + (spread.card ? " is-filled" : "") + (pileEmpty ? " is-empty" : "") + (cardsQuestionLocked ? "" : " is-waiting");
        slot.dataset.deck = cardsDeck;
        if(spread.card){
            slot.appendChild(buildDeckCardFace(spread.card));//真实卡面：与聊天区同一套视觉
        }else if(pileEmpty){
            slot.textContent = "牌已抽完";//牌堆空了：小卡框给个明确交代
        }else{
            const icon = document.createElement("span");
            icon.className = "btnIcon";
            icon.dataset.icon = "plus";
            slot.appendChild(icon);
        }
        slot.addEventListener("click",function(){
            openCardsPile(index);
        });
        wrap.appendChild(slot);

        box.appendChild(head);
        box.appendChild(wrap);
        list.appendChild(box);
    });
    hydrateIcons(list);
    checkIcons();
}

/* ---------- 牌堆 ---------- */

function cardsPileEl(){
    return document.getElementById("cardsPile");
}

//放大方框三态：hint（提示）/ pile（牌堆）/ draw（抽牌展示）
function setCardsStageState(state){
    const stage = document.getElementById("cardsStage");
    stage.classList.remove("stage-pile","stage-draw");
    if(state === "pile") stage.classList.add("stage-pile");
    if(state === "draw") stage.classList.add("stage-draw");
}

function showCardsStageHint(text){
    document.getElementById("cardsStageHint").textContent = text;
    setCardsStageState("hint");
}

//画牌堆：卡背朝外，右压左；序号在左上角，抽走的牌不再出现
function renderCardsPile(){
    const pile = cardsPileEl();
    pile.dataset.deck = cardsDeck;
    pile.style.setProperty("--cards-back-w",CARDS_BACK.w + "px");
    pile.style.setProperty("--cards-back-gap",CARDS_BACK.gap + "px");
    pile.style.setProperty("--cards-back-h",(cardsDeck === "lenormand" ? CARDS_BACK.lenormandH : CARDS_BACK.tarotH) + "px");
    pile.innerHTML = "";
    cardsCenterIndex = -1;//重画后居中标记要从头算，否则旧下标会让新节点没有 is-center
    cardsPile.forEach(function(card){
        const item = document.createElement("button");
        item.type = "button";
        item.className = "cardsPileItem";
        item.dataset.seq = card.seq;
        const seq = document.createElement("span");
        seq.className = "cardsPileIndex";
        seq.textContent = card.seq;
        const icon = document.createElement("span");
        icon.className = "btnIcon";
        icon.dataset.icon = cardsDeck === "lenormand" ? "sparkles" : "galaxy";//牌背符号与牌种 badge 一致
        item.appendChild(seq);
        item.appendChild(icon);
        item.addEventListener("click",function(){
            if(cardsDrawing) return;
            if(item.classList.contains("is-center")){
                drawFromPile(card.seq);
            }else{
                item.scrollIntoView({ behavior:"smooth", inline:"center", block:"nearest" });
            }
        });
        pile.appendChild(item);
    });
    hydrateIcons(pile);
    checkIcons();
    updateCardsPileCenter();
}

//居中判定：离滚动区中线最近的那张，只有它抬高
function updateCardsPileCenter(){
    const pile = cardsPileEl();
    const items = pile.querySelectorAll(".cardsPileItem");
    if(items.length === 0){
        cardsCenterIndex = -1;
        return;
    }
    const rect = pile.getBoundingClientRect();
    const center = rect.left + rect.width / 2;
    let best = 0;
    let bestDist = Infinity;
    items.forEach(function(item,index){
        const r = item.getBoundingClientRect();
        const dist = Math.abs(r.left + r.width / 2 - center);
        if(dist < bestDist){
            bestDist = dist;
            best = index;
        }
    });
    if(best === cardsCenterIndex) return;
    cardsCenterIndex = best;
    items.forEach(function(item,index){
        item.classList.toggle("is-center",index === best);
    });
}

let cardsPileRaf = 0;
document.getElementById("cardsPile").addEventListener("scroll",function(){
    if(cardsPileRaf) return;
    cardsPileRaf = requestAnimationFrame(function(){
        cardsPileRaf = 0;
        updateCardsPileCenter();
    });
});

//点小卡框：未确认先提示；牌堆空了给提示；否则开牌堆
function openCardsPile(index){
    if(!cardsQuestionLocked){
        alert("请先输入你的问题并确认");
        document.getElementById("cardsQuestionInput").focus();
        return;
    }
    if(cardsDrawing) return;
    if(cardsSpreads[index] && cardsSpreads[index].card) return;//已经抽过就不再开牌堆
    if(cardsPile.length === 0){
        showCardsStageHint("牌已抽完");
        return;
    }
    cardsPileTarget = index;
    setCardsStageState("pile");
    renderCardsPile();
    const pile = cardsPileEl();
    pile.scrollLeft = 0;
    updateCardsPileCenter();
}

//抽牌：从牌堆移除 → 方框里放大 2 秒 → 平移消失 → 落到小卡框
async function drawFromPile(seq){
    if(cardsDrawing) return;
    const index = cardsPile.findIndex(function(card){ return card.seq === seq; });
    if(index < 0) return;
    const card = cardsPile[index];
    const target = cardsPileTarget;
    cardsDrawing = true;
    cardsPile.splice(index,1);//抽走即移除，序号保持不变

    const layer = document.getElementById("cardsDraw");
    layer.innerHTML = "";
    const face = buildDeckCardFace(card);
    face.classList.add("cardsDrawCard");
    layer.appendChild(face);
    hydrateIcons(layer);
    checkIcons();
    setCardsStageState("draw");

    await cardsWait(CARDS_HOLD_MS);
    face.classList.add("is-leaving");//平移到底边并淡出
    await cardsWait(CARDS_LEAVE_MS);

    layer.innerHTML = "";
    cardsSpreads[target].card = card;
    cardsDrawing = false;
    cardsCenterIndex = -1;
    if(cardsPile.length === 0){
        showCardsStageHint("牌已抽完");
    }else{
        showCardsStageHint("点下方卡框继续抽牌");
    }
    renderCardsSpreads();
}

/* ---------- 确认 / 重置 / 保存 ---------- */

//牌种锁定：确认后两个 badge 不可切换，保存或退出后解锁
function setCardsDeckLocked(locked){
    document.querySelectorAll(".cardsDeckBadge").forEach(function(btn){
        btn.disabled = locked;
        btn.classList.toggle("is-locked",locked);
    });
}

//确认总问题：锁输入、锁牌种、生成这一次传讯的临时牌库
function confirmCardsQuestion(){
    const input = document.getElementById("cardsQuestionInput");
    if(input.value.trim() === ""){
        input.focus();
        return;
    }
    cardsQuestionLocked = true;
    document.getElementById("cardsQuestionRow").classList.add("is-locked");
    document.getElementById("cardsQuestionConfirmBtn").textContent = "已确认";
    setCardsDeckLocked(true);
    buildCardsPile();
    showCardsStageHint("点下方卡框开始抽牌");
    renderCardsSpreads();
}

//清空整页：一个问题 + 一个空牌阵，临时牌库销毁
function cardsReset(){
    cardsQuestionLocked = false;
    cardsPile = [];
    cardsPileTarget = -1;
    cardsDrawing = false;
    cardsCenterIndex = -1;
    const input = document.getElementById("cardsQuestionInput");
    input.value = "";
    document.getElementById("cardsQuestionRow").classList.remove("is-locked");
    document.getElementById("cardsQuestionConfirmBtn").textContent = "确认";
    setCardsDeckLocked(false);
    cardsSpreads = [{ name:"牌面1", card:null }];
    document.getElementById("cardsPile").innerHTML = "";
    document.getElementById("cardsDraw").innerHTML = "";
    showCardsStageHint("点下方卡框开始抽牌");
    renderCardsSpreads();
}

//有没存下来的东西：问题、牌库、已抽的牌任一存在即算
function cardsHasUnsaved(){
    if(cardsQuestionLocked) return true;
    if(cardsPile.length > 0) return true;
    const input = document.getElementById("cardsQuestionInput");
    if(input && input.value.trim() !== "") return true;
    return cardsSpreads.some(function(spread){ return !!spread.card; });
}

//每次进页：按当前牌库重画（已有内容保留）
function enterCardsPage(){
    renderCardsSpreads();
}

async function saveCardsReading(){
    const input = document.getElementById("cardsQuestionInput");
    const question = input.value.trim();
    if(question === ""){
        alert("请先输入你的问题");
        return;
    }
    const items = cardsSpreads.map(function(spread){
        const card = spread.card;
        return {
            question:String(spread.name || "").trim() || "未命名牌阵",
            cardName:card ? card.cardName : "",
            position:card ? (card.position || "正位") : "",
            number:card ? card.seq : 0,
            result:card ? (card.cardName + " · " + (card.position || "正位") + " · 序号" + card.seq) : ""
        };
    });
    await addReadingRecord(READING_KIND_CARDS,question,items,{ deck:cardsDeck });
    cardsReset();
}

function closeCardsSaveDialog(){
    document.getElementById("cardsSaveModal").classList.remove("show");
}

/* ---------- 事件绑定 ---------- */

document.getElementById("cardsAddSpreadBtn").addEventListener("click",function(){
    cardsSpreads.push({ name:"牌面" + (cardsSpreads.length + 1), card:null });
    renderCardsSpreads();
});
document.getElementById("cardsQuestionConfirmBtn").addEventListener("click",function(){
    confirmCardsQuestion();
});
document.getElementById("cardsSaveBtn").addEventListener("click",function(){
    document.getElementById("cardsSaveModal").classList.add("show");
});
document.getElementById("cardsCancelBtn").addEventListener("click",closeCardsSaveDialog);
document.getElementById("cardsConfirmBtn").addEventListener("click",async function(){
    closeCardsSaveDialog();
    await saveCardsReading();
});
document.getElementById("cardsDiscardBtn").addEventListener("click",function(){
    closeCardsSaveDialog();
    cardsReset();//不保存：清空本次传讯，停在当前页
});
document.getElementById("cardsExitCancelBtn").addEventListener("click",function(){
    document.getElementById("cardsExitModal").classList.remove("show");
});
document.getElementById("cardsExitConfirmBtn").addEventListener("click",function(){
    document.getElementById("cardsExitModal").classList.remove("show");
    cardsReset();
    showPage("homePage");//退出：不保存，直接回主页面
});
document.querySelectorAll(".cardsDeckBadge").forEach(function(btn){
    btn.addEventListener("click",function(){
        if(cardsQuestionLocked) return;//确认后牌种锁死
        const deck = btn.dataset.deck;
        if(deck === cardsDeck) return;
        cardsDeck = deck;
        document.querySelectorAll(".cardsDeckBadge").forEach(function(badge){
            badge.classList.toggle("active",badge.dataset.deck === deck);
        });
        cardsPile = [];//换牌种：这一次的临时牌库作废
        cardsSpreads.forEach(function(spread){ spread.card = null; });
        renderCardsSpreads();
    });
});
