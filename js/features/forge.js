//3.1 刀装问答：问题框 + 刀装制作 + 放大方框里的短动画 + 保存记录
//四种状态与概率集中在这里，以后调概率只改 rate（总和必须为 1）
const FORGE_STATES = [
    { key:"特上", rate:0.048, color:"#F0C94F" },//金：亮黄，提亮一档但仍不刺眼
    { key:"上",   rate:0.332, color:"#B9C8D8" },//银：浅灰蓝，提亮一档
    { key:"中",   rate:0.570, color:"#5DA271" },//绿
    { key:"并",   rate:0.050, color:"#6B6B6B" },//深灰
];
const FORGE_FLASH_MS = 180;//光闪过 → lens 出现
const FORGE_LENS_MS = 300;//lens 出现 → 上色
const FORGE_FILL_MS = 420;//上色 → 动画收尾（合计约 0.9 秒）

let forgeAnimToken = 0;//每次触发 +1：旧动画的回调发现号码变了就停手

//按官方概率抽一种状态（累加区间，最后一段兜底）
function forgeDrawState(){
    const roll = Math.random();
    let acc = 0;
    for(let i = 0; i < FORGE_STATES.length; i++){
        acc += FORGE_STATES[i].rate;
        if(roll < acc){
            return FORGE_STATES[i];
        }
    }
    return FORGE_STATES[FORGE_STATES.length - 1];
}

function forgeLensFills(){
    const lens = document.getElementById("forgeLens");
    return lens ? lens.querySelectorAll(".lens-fill") : [];
}

//把放大方框恢复成待制作：无光、无 lens、无颜色
function resetForgeStage(){
    forgeAnimToken++;
    const stage = document.getElementById("forgeStage");
    const lens = document.getElementById("forgeLens");
    const flash = document.getElementById("forgeStageFlash");
    stage.classList.remove("forging","settled");
    flash.classList.remove("run");
    lens.classList.remove("show");
    forgeLensFills().forEach(function(circle){
        circle.style.fill = "transparent";
    });
}

//动画：一道光闪过 → lens 出现 → lens 上色；总时长不到 1 秒，可重复触发
async function playForgeAnimation(state){
    const token = ++forgeAnimToken;
    const stage = document.getElementById("forgeStage");
    const lens = document.getElementById("forgeLens");
    const flash = document.getElementById("forgeStageFlash");
    stage.classList.add("forging");
    stage.classList.remove("settled");
    lens.classList.remove("show");
    forgeLensFills().forEach(function(circle){
        circle.style.fill = "transparent";//重新开始时先褪色，避免上一轮的残色
    });
    flash.classList.remove("run");
    void flash.offsetWidth;//强制回流：同一元素才能重新播放同一条动画
    flash.classList.add("run");
    await sleep(FORGE_FLASH_MS);
    if(token !== forgeAnimToken) return;
    lens.classList.add("show");
    await sleep(FORGE_LENS_MS);
    if(token !== forgeAnimToken) return;
    forgeLensFills().forEach(function(circle){
        circle.style.fill = state.color;//只填 lens-fill，外圈与高光不动
    });
    await sleep(FORGE_FILL_MS);
    if(token !== forgeAnimToken) return;
    stage.classList.remove("forging");
    stage.classList.add("settled");
}

//一个小问题框：第一行序号 + 问题输入，第二行「刀装制作」
function createForgeBox(index){
    const box = document.createElement("div");
    box.className = "forgeBox";

    const head = document.createElement("div");
    head.className = "forgeBoxHead";
    const num = document.createElement("span");
    num.className = "forgeBoxIndex";
    num.textContent = index + ".";
    const input = document.createElement("input");
    input.type = "text";
    input.className = "forgeBoxInput";
    input.placeholder = "写下你的问题";
    head.appendChild(num);
    head.appendChild(input);

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "forgeDrawBtn";
    btn.textContent = "刀装制作";

    box.appendChild(head);
    box.appendChild(btn);
    btn.addEventListener("click",function(){
        runForgeDraw(btn);
    });
    return box;
}

//点「刀装制作」：抽状态 → 播动画 → 按钮文字换成状态名并锁定
async function runForgeDraw(btn){
    if(btn.dataset.locked === "1") return;//默认锁定：避免误触把结果刷掉
    if(btn.dataset.running === "1") return;//动画没走完不接第二次
    const state = forgeDrawState();
    btn.dataset.running = "1";
    btn.classList.add("is-running");
    await playForgeAnimation(state);
    delete btn.dataset.running;
    btn.classList.remove("is-running");
    btn.dataset.result = state.key;
    btn.dataset.locked = "1";
    btn.textContent = "刀装·" + state.key;
    btn.classList.add("is-done","is-locked");
}

function appendForgeBox(){
    const list = document.getElementById("forgeList");
    if(!list) return;
    list.appendChild(createForgeBox(list.children.length + 1));
}

//清空整页：留一个空问题框，放大方框回到待制作
function forgeReset(){
    const list = document.getElementById("forgeList");
    if(!list) return;
    list.innerHTML = "";
    resetForgeStage();
    appendForgeBox();
}

//每次进页：没框就补一个，已有内容不动
function enterForgePage(){
    const list = document.getElementById("forgeList");
    if(!list) return;
    if(list.children.length === 0){
        forgeReset();
    }
}

//读出当前所有问题框；空问题且没结果的不进记录
function collectForgeItems(){
    const list = document.getElementById("forgeList");
    const items = [];
    if(!list) return items;
    list.querySelectorAll(".forgeBox").forEach(function(box){
        const input = box.querySelector(".forgeBoxInput");
        const btn = box.querySelector(".forgeDrawBtn");
        const question = input ? input.value.trim() : "";
        const result = btn && btn.dataset.result ? "刀装·" + btn.dataset.result : "";
        if(question === "" && result === ""){
            return;
        }
        items.push({ question:question, result:result });
    });
    return items;
}

function closeForgeSaveDialog(){
    document.getElementById("forgeSaveModal").classList.remove("show");
}

async function confirmForgeSave(){
    const items = collectForgeItems().filter(function(item){
        return item.question !== "";
    });
    if(items.length === 0){
        alert("还没有填写问题");
        return;
    }
    await addReadingRecord(READING_KIND_FORGE,items[0].question,items);//刀装没有总问题，标题取第一条
    closeForgeSaveDialog();
    forgeReset();//保存后清空，停在当前页可以继续下一次
}

document.getElementById("forgeAddBtn").addEventListener("click",function(){
    appendForgeBox();
});
document.getElementById("forgeSaveBtn").addEventListener("click",function(){
    document.getElementById("forgeSaveModal").classList.add("show");
});
document.getElementById("forgeConfirmBtn").addEventListener("click",function(){
    confirmForgeSave();
});
document.getElementById("forgeCancelBtn").addEventListener("click",function(){
    closeForgeSaveDialog();//取消：不清空，继续编辑
});
document.getElementById("forgeDiscardBtn").addEventListener("click",function(){
    closeForgeSaveDialog();
    forgeReset();//不保存：清空并回交流页
    showPage("exchangePage");
    setExchangeTab("forge");//回到交流后仍停在刀装问答
});
