//2.75 提问功能：上拉栏「提问」→ 弹窗填写 → 聊天区提问卡片 → 到点随机出结果
const QUESTION_MODE_CHOICE = "choice";
const QUESTION_MODE_SCORE = "score";

let questionMode = QUESTION_MODE_CHOICE;//当前弹窗选中的模式
let questionMaxPick = 1;//选择题「最多选择」的条数，永远夹在 1..选项条数 之间

/* ---------- 小工具 ---------- */

//等待秒数：与 normalizeSettings 同一套范围（3–60 整秒）
function questionWaitMs(){
    const seconds = Math.min(60, Math.max(3, Math.round(Number(appSettings.questionWaitSeconds) || 10)));
    return seconds * 1000;
}

//选项条数：按行切、trim、丢空行
function readQuestionOptions(){
    return document.getElementById("questionOptionsInput").value
        .split("\n")
        .map(function(line){ return line.trim(); })
        .filter(function(line){ return line !== ""; });
}

//1~10 的小方块一行：selected 传数字时那一个反色高亮，传 0 只画普通态
function buildQuestionScoreRow(selected){
    const row = document.createElement("div");
    row.className = "questionScoreInline";
    for(let score = 1; score <= 10; score++){
        const square = document.createElement("span");
        square.className = "questionScoreSquare" + (score === selected ? " selected" : "");
        square.textContent = score;
        row.appendChild(square);
    }
    return row;
}

//2.76 提问卡片的正文：等待文案 / 选择题结果 / 打分题结果 + 方块行；聊天与查找页共用同一套
function buildQuestionStatusBody(msg){
    const body = document.createElement("div");
    body.className = "msgQuestionBody";
    const result = msg.questionResult;
    if(!result){
        const hint = document.createElement("div");
        hint.className = "msgQuestionHint";
        hint.textContent = "peer正在思考……";
        body.appendChild(hint);
    }else if(msg.questionMode === QUESTION_MODE_SCORE){
        const line = document.createElement("div");
        line.className = "msgQuestionAnswer";
        line.textContent = displayNameOf("peer") + "：" + result.score + "分";
        body.appendChild(line);
        body.appendChild(buildQuestionScoreRow(result.score));//选中的那个反色
    }else{
        const picked = Array.isArray(result.picked) ? result.picked : [];
        const options = Array.isArray(msg.questionOptions) ? msg.questionOptions : [];
        if(options.length > 0){
            //2.9 选项卡：字母 badge（A→Z）+ 10px 间距 + 选项文本；选中的 badge 反色
            const list = document.createElement("div");
            list.className = "questionOptionList";
            options.forEach(function(option, index){
                const row = document.createElement("div");
                row.className = "questionOption" + (picked.indexOf(option) >= 0 ? " selected" : "");
                const badge = document.createElement("span");
                badge.className = "questionOptionBadge";
                badge.textContent = String.fromCharCode(65 + (index % 26));
                const optionText = document.createElement("span");
                optionText.className = "questionOptionText";
                optionText.textContent = option;
                row.appendChild(badge);
                row.appendChild(optionText);
                list.appendChild(row);
            });
            body.appendChild(list);
        }
        const line = document.createElement("div");
        line.className = "msgQuestionAnswer";
        line.textContent = displayNameOf("peer") + "：" + picked.join("、");
        body.appendChild(line);
    }
    return body;
}

/* ---------- 弹窗 ---------- */

//X 永远夹在 1..选项条数 之间：选项变少时 X 自动跟着降，不从根上留「少于 X」的情况
function clampQuestionMaxPick(){
    const count = Math.max(1, readQuestionOptions().length);
    if(questionMaxPick > count){ questionMaxPick = count; }
    if(questionMaxPick < 1){ questionMaxPick = 1; }
    document.getElementById("questionMaxPickValue").textContent = questionMaxPick;
    document.getElementById("questionMaxPickMinus").disabled = questionMaxPick <= 1;
    document.getElementById("questionMaxPickPlus").disabled = questionMaxPick >= count;
}

//按当前模式切面板与高亮，并重新夹一次 X
function renderQuestionModal(){
    document.getElementById("questionChoicePanel").style.display = questionMode === QUESTION_MODE_CHOICE ? "" : "none";
    document.getElementById("questionScorePanel").style.display = questionMode === QUESTION_MODE_SCORE ? "" : "none";
    document.getElementById("questionChoiceBtn").classList.toggle("active", questionMode === QUESTION_MODE_CHOICE);
    document.getElementById("questionScoreBtn").classList.toggle("active", questionMode === QUESTION_MODE_SCORE);
    clampQuestionMaxPick();
}

function openQuestionModal(){
    questionMode = QUESTION_MODE_CHOICE;
    questionMaxPick = 1;
    document.getElementById("questionTextInput").value = "";
    document.getElementById("questionOptionsInput").value = "";
    document.getElementById("questionTextInput").style.height = "";
    renderQuestionModal();
    document.getElementById("questionModal").classList.add("show");
    closeComposerSheet();//顺手收起上下拉面板
}

//取消只关窗：不动已填内容？本版按「取消只关不清库」处理，重新打开时重置为干净状态
function closeQuestionModal(){
    document.getElementById("questionModal").classList.remove("show");
}

/* ---------- 发送 ---------- */

async function sendQuestionMessage(){
    const textInput = document.getElementById("questionTextInput");
    const optionsInput = document.getElementById("questionOptionsInput");
    const text = textInput.value.trim();
    const options = readQuestionOptions();

    if(text === ""){//问题为空不发，只把焦点放回去
        textInput.focus();
        return;
    }
    if(questionMode === QUESTION_MODE_CHOICE && options.length < 2){//少于两条选项不发
        optionsInput.focus();
        return;
    }

    const msg = {
        who:"user",
        type:"question",
        time:new Date().toLocaleString(),
        questionMode:questionMode,
        questionText:text,
        questionOptions:questionMode === QUESTION_MODE_CHOICE ? options : [],
        questionMaxPick:questionMode === QUESTION_MODE_CHOICE ? questionMaxPick : 0,
        questionResult:null//初始为空，到点再写
    };

    //3.1 等消息库读完再入内存：启动窗口里直接 push 会被随后读到的旧数组覆盖
    await waitMessagesReady();
    messagesData.push(msg);
    await saveData("messages","all",messagesData);
    renderMessages();
    closeQuestionModal();
    scheduleQuestionResult(msg);//本版不触发 peer 普通回复批次
}

/* ---------- 到点出结果 ---------- */

//2.9 选择题：在 1~X 里随机取条数（含 1 和 X），再随机抽不重复选项；选项少于 X 时取全部
function buildQuestionResult(msg){
    if(msg.questionMode === QUESTION_MODE_SCORE){
        return { score: 1 + Math.floor(Math.random() * 10) };
    }
    const pool = Array.isArray(msg.questionOptions) ? msg.questionOptions.slice() : [];
    const cap = Math.max(1, msg.questionMaxPick || 1);
    const take = pool.length <= cap ? pool.length : 1 + Math.floor(Math.random() * cap);
    const picked = [];
    while(picked.length < take && pool.length > 0){
        const index = Math.floor(Math.random() * pool.length);
        picked.push(pool.splice(index, 1)[0]);
    }
    return { picked: picked };
}

//结果写回消息并落库：不是只放内存定时器，刷新后仍在
async function resolveQuestionMessage(msg){
    if(!msg || msg.type !== "question" || msg.questionResult){
        return;
    }
    msg.questionResult = buildQuestionResult(msg);
    await saveData("messages","all",messagesData);
    renderMessages();
}

//计时基准取消息里的提问时间：启动补算时不会从打开页面重新计
function scheduleQuestionResult(msg){
    const askedAt = parseMsgTime(msg.time);
    const elapsed = askedAt ? Date.now() - askedAt.getTime() : 0;
    const remain = Math.max(0, questionWaitMs() - elapsed);
    setTimeout(function(){
        resolveQuestionMessage(msg);
    }, remain);
}

//启动补算：已过等待时间还没结果的补一次，没到点的接着等剩下的时间
function restoreQuestionResultsOnBoot(){
    messagesData.forEach(function(msg){
        if(!msg || msg.type !== "question" || msg.questionResult){
            return;
        }
        const askedAt = parseMsgTime(msg.time);
        if(!askedAt){
            return;
        }
        if(Date.now() - askedAt.getTime() >= questionWaitMs()){
            resolveQuestionMessage(msg);
        }else{
            scheduleQuestionResult(msg);
        }
    });
}

/* ---------- 弹窗内交互 ---------- */

document.getElementById("questionChoiceBtn").addEventListener("click", function(){
    questionMode = QUESTION_MODE_CHOICE;
    renderQuestionModal();//切模式只切面板，选项与 X 都留着
});
document.getElementById("questionScoreBtn").addEventListener("click", function(){
    questionMode = QUESTION_MODE_SCORE;
    renderQuestionModal();
});
document.getElementById("questionOptionsInput").addEventListener("input", function(){
    clampQuestionMaxPick();//选项变少 → X 自动跟着降
});
document.getElementById("questionMaxPickMinus").addEventListener("click", function(){
    questionMaxPick -= 1;
    clampQuestionMaxPick();
});
document.getElementById("questionMaxPickPlus").addEventListener("click", function(){
    questionMaxPick += 1;
    clampQuestionMaxPick();
});
document.getElementById("questionTextInput").addEventListener("input", function(){
    this.style.height = "auto";//自动撑到约两行
    this.style.height = Math.min(this.scrollHeight, 56) + "px";
});
document.getElementById("questionSendBtn").addEventListener("click", sendQuestionMessage);
document.getElementById("questionCancelBtn").addEventListener("click", closeQuestionModal);

//打分题面板里 1~10 方块：纯装饰，不绑任何点击
(function buildScorePreview(){
    const grid = document.getElementById("questionScoreGrid");
    if(!grid){
        return;
    }
    for(let score = 1; score <= 10; score++){
        const square = document.createElement("span");
        square.className = "questionScoreSquare";
        square.textContent = score;
        grid.appendChild(square);
    }
})();
