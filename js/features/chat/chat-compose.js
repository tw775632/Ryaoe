//2.56.1 待发引用：只存文本与称呼快照，原消息改动/删除不影响；发送时随消息写入
let pendingQuote = null;
function showQuotePreview(){
    const bar = document.getElementById("quotePreview");
    const textEl = document.getElementById("quotePreviewText");
    textEl.textContent = pendingQuote ? (pendingQuote.name + "：" + pendingQuote.text) : "";//2.56.1 带「昵称：」前缀
    bar.style.display = pendingQuote ? "flex" : "none";
}
function clearPendingQuote(){
    pendingQuote = null;
    showQuotePreview();
}
document.getElementById("quoteCancelBtn").addEventListener("click", function(){
    clearPendingQuote();//取消待发引用，不动已发送的消息
    input.focus();
});

//输入框自适应高度：最多 4 行，超过后框内滚动
//③ 行高 / 内边距 / 边框这些常量只在第一次量，之后每键只读 scrollHeight，行数没变就不写 height
const INPUT_MAX_ROWS = 4;
let inputMetrics = null;//{ lineHeight, paddingV, borderV }：常量只量一次
let inputAppliedRows = 0;//上次写下的行数（0 = 还没量过），据此判断要不要改高度
let inputScrollOn = false;//上次写下的 overflow 状态
let inputLastLength = 0;//上次量时的内容长度，用来判断这一键是不是在删字
function measureInputMetrics(){
    if(inputMetrics){
        return inputMetrics;
    }
    const style = getComputedStyle(input);
    inputMetrics = {
        lineHeight: parseFloat(style.lineHeight) || 20,
        paddingV: (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0),
        borderV: (parseFloat(style.borderTopWidth) || 0) + (parseFloat(style.borderBottomWidth) || 0)
    };
    return inputMetrics;
}
function autoResizeInput(){
    const metrics = measureInputMetrics();
    const lineHeight = metrics.lineHeight;
    const boxExtra = metrics.paddingV + metrics.borderV;//行高之外，盒子还要占的内边距 + 边框
    const isEmpty = input.value === "";
    const valueLength = input.value.length;
    const shrank = valueLength < inputLastLength;//这一键是不是把内容改短了
    let probed = false;
    inputLastLength = valueLength;
    let lines = inputAppliedRows || 1;
    if(isEmpty){
        lines = 1;//空内容直接按一行算，避免 placeholder 换行影响 scrollHeight
    }else if(input.scrollHeight > input.clientHeight){
        //长高了：scrollHeight 已经是完整内容高度（含内边距），直接换算行数，不必先把 height 写成 auto
        lines = Math.max(1, Math.ceil((input.scrollHeight - metrics.paddingV - 1) / lineHeight));
    }else if(shrank && lines > 1){
        //只有内容变短时才回退到 auto 重量一次：看能不能落回更少的行
        input.style.height = "auto";
        lines = Math.max(1, Math.ceil((input.scrollHeight - metrics.paddingV - 1) / lineHeight));
        probed = true;
    }
    const boxLines = Math.min(lines, INPUT_MAX_ROWS);
    const scrollOn = !isEmpty && lines > INPUT_MAX_ROWS;//第 5 行起框内滚动
    if(!probed && inputAppliedRows > 0 && boxLines === inputAppliedRows && scrollOn === inputScrollOn){
        return;//行数与滚动状态都没变：不写 height，不碰布局
    }
    inputAppliedRows = boxLines;
    inputScrollOn = scrollOn;
    input.style.height = (boxLines * lineHeight + boxExtra) + "px";
    input.style.overflowY = scrollOn ? "auto" : "hidden";
}

//程序清空输入框也会触发 input 事件，这里用标记排除，不算用户在打字
input.addEventListener("input",function(){
    autoResizeInput();
    if(isProgrammaticInput){
        return;
    }
    noteUserTyping();
});

//发送函数：只由回车触发（Send 按钮已移除）
async function sendMessage() {
        if(input.value.trim() === "") return;

        //3.2 先等消息库读完：库没就绪时写 messages 会用空数组覆盖旧历史，
        //启动被其他标签页挡住时也会在这里停下来，而不是把消息塞进内存假装发出去
        const ready = await waitMessagesReady();
        if(!ready){
            alert("聊天记录还没加载好：如果另一个旧页面开着，请关闭后刷新本页面再试");
            return;
        }
        const text = input.value;
        if(text.trim() === ""){
            return;
        }

        //池子空就不发（现在池子里必有塔罗，留着兜底）
        if(pickReplies(1).length === 0){
            alert("还没有字卡，先添加几张吧");
            return;
        }

        //先把 user 消息入库、清空输入框并保持焦点
        const newMsg = { who:"user",text:text, time:new Date().toLocaleString() };
        if(pendingQuote){//2.56.1 引用一并写入：{ text, name } 快照
            newMsg.quote = { text: pendingQuote.text, name: pendingQuote.name };
        }
        messagesData.push(newMsg);
        const saved = await saveData("messages","all",messagesData);
        if(!saved){
            //没写进去就撤回内存里的这条，输入框不清空，避免刷新后既没消息又丢历史
            if(messagesData[messagesData.length - 1] === newMsg){
                messagesData.pop();
            }
            alert("数据库未就绪，消息没有保存，请刷新页面后再试");
            return;
        }
        appendMessage(newMsg);//2.9 只追加这一条，不再重绘全部历史消息
        isProgrammaticInput = true;//这行清空是程序做的，不能算“用户在打字”
        input.value = "";
        input.focus();
        autoResizeInput();//发送后回落到一行高度
        isProgrammaticInput = false;
        clearPendingQuote();//发送后清掉待发引用，预览框同时隐藏

        //进入「听 user 说完」窗口：已有待回复批次就合并，只回一次
        beginUserReplyWindow();
    }

        //按Enter键发送消息
input.addEventListener("keydown",function(event){
    if(event.key === "Enter"&& !event.isComposing){
        event.preventDefault();//回车发送，不在输入框里换行
        sendMessage();
    }
    });
