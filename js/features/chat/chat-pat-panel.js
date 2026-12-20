/* ===== 2.9 拍一拍发送面板 =====
   双击 peer 头像拉出：无遮罩、贴底（输入栏上方 20px）、标题与分组行常驻，只有卡片区滚动。
   分组顺序：全部 → 未分类 → 其他（按现有 tapGroups 顺序）。点卡片即发送并关闭，peer 不回拍。 */

const PAT_PANEL_ALL = "__all__";//「全部」不是真实分组，用内部键区分同名分组
const PAT_PANEL_TAP_WINDOW = 320;//两次点击的间隔阈值（毫秒）
const PAT_PANEL_TAP_MOVE = 10;//允许的位移（像素），超过就算滑动
const PAT_PANEL_TAP_HOLD = 700;//按住超过这个时长不算点击
const PAT_PANEL_CARD_GAP = 8;//与 .patPanelList 的 gap 保持一致
const PAT_PANEL_LIST_PAD = 24;//与 .patPanelList 的上下内边距之和（8 + 16）保持一致
const PAT_PANEL_CARD_FALLBACK_H = 43;//空态时按字卡卡片的常规高度兜底

let patPanelGroup = PAT_PANEL_ALL;//当前选中的分组键，每次打开都回到「全部」
let patPanelOpenedAt = 0;//打开时刻，用来忽略「开面板的那一下」点击

//分组行数据：全部固定第一，未分类固定第二，其余按 tapGroups 顺序（记录里多出来的分组补在后面）
function patPanelGroupList(){
    const names = [];
    (appSettings.tapGroups || []).forEach(function(name){
        if(names.indexOf(name) === -1){
            names.push(name);
        }
    });
    patGroupsView().forEach(function(group){
        if(names.indexOf(group.name) === -1){
            names.push(group.name);
        }
    });
    const list = [{key:PAT_PANEL_ALL, label:"全部"}];
    list.push({key:PAT_DEFAULT_GROUP, label:PAT_DEFAULT_GROUP});//未分类永远排第二
    names.forEach(function(name){
        if(name !== PAT_DEFAULT_GROUP){
            list.push({key:name, label:name});
        }
    });
    return list;
}

function renderPatPanelGroups(){
    const box = document.getElementById("patPanelGroups");
    box.innerHTML = "";
    patPanelGroupList().forEach(function(item){
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "groupBtn";
        btn.textContent = item.label;
        if(item.key === patPanelGroup){
            btn.classList.add("active");
        }
        btn.addEventListener("click",function(event){
            //这个键会被重建，事件冒到 document 时已经脱离面板，手动挡住避免误判成「点外部」
            event.stopPropagation();
            patPanelGroup = item.key;
            renderPatPanelGroups();
            renderPatPanelList();
        });
        box.appendChild(btn);
    });
}

//当前分组下的记录：全部 / 未分类 / 某个具体分组
function patPanelRecords(){
    if(patPanelGroup === PAT_PANEL_ALL){
        return patRecords.slice();
    }
    if(patPanelGroup === PAT_DEFAULT_GROUP){
        return patRecords.filter(function(record){
            return record && (record.group || PAT_DEFAULT_GROUP) === PAT_DEFAULT_GROUP;
        });
    }
    return patRecords.filter(function(record){
        return record && record.group === patPanelGroup;
    });
}

//卡片区高度：正好放 3 张卡 + 2 个间距 + 上下内边距，超出的在区域内部滚
function sizePatPanelList(){
    const list = document.getElementById("patPanelList");
    const card = list.querySelector(".patPanelCard");
    const measured = card ? card.offsetHeight : 0;
    //面板还没显示时卡片量出来是 0，用字卡常规高度兜底，避免列表被算成只剩内边距
    const cardHeight = measured > 0 ? measured : PAT_PANEL_CARD_FALLBACK_H;
    list.style.height = (cardHeight * 3 + PAT_PANEL_CARD_GAP * 2 + PAT_PANEL_LIST_PAD) + "px";
}

function renderPatPanelList(){
    const list = document.getElementById("patPanelList");
    list.innerHTML = "";
    const records = patPanelRecords();
    if(records.length === 0){
        list.classList.add("is-empty");
        const empty = document.createElement("p");
        empty.className = "patPanelEmpty";
        empty.textContent = "还没有拍一拍，去添加一些吧";
        list.appendChild(empty);
        sizePatPanelList();
        return;
    }
    list.classList.remove("is-empty");
    records.forEach(function(record){
        const card = document.createElement("button");
        card.type = "button";
        card.className = "cardBtn patPanelCard";
        const text = document.createElement("span");
        text.textContent = patCardText(record.text);//占位符显示成 A / B
        card.appendChild(text);
        card.addEventListener("click",function(){
            sendPatFromPanel(record);
        });
        list.appendChild(card);
    });
    sizePatPanelList();
}

//贴底位置：面板底边 = 输入栏顶边往上 20px
function positionPatPanel(){
    const panel = document.getElementById("patPanel");
    const inputArea = document.getElementById("inputArea");
    if(!panel || !inputArea){
        return;
    }
    const inputTop = inputArea.getBoundingClientRect().top;
    const gap = 20;
    panel.style.bottom = Math.max(0, window.innerHeight - inputTop + gap) + "px";
}

function openPatPanel(){
    patPanelGroup = PAT_PANEL_ALL;//默认选中「全部」
    renderPatPanelGroups();
    renderPatPanelList();
    const panel = document.getElementById("patPanel");
    panel.classList.add("show");
    sizePatPanelList();//显示后按真实卡片高度再量一次（隐藏时量不到高度）
    positionPatPanel();
    patPanelOpenedAt = Date.now();
    //放到下一轮再挂「点外部关闭」：开面板这一下的 click 不该把它关掉
    setTimeout(function(){
        document.addEventListener("click", onPatPanelOutsideClick);
    },0);
}

function closePatPanel(){
    const panel = document.getElementById("patPanel");
    if(!panel.classList.contains("show")){
        return;
    }
    panel.classList.remove("show");
    document.removeEventListener("click", onPatPanelOutsideClick);
}

//点面板外空白才关；点面板内部（含卡片滚动、分组切换）不关
function onPatPanelOutsideClick(event){
    const panel = document.getElementById("patPanel");
    if(!panel.classList.contains("show")){
        document.removeEventListener("click", onPatPanelOutsideClick);
        return;
    }
    if(event.target.closest("#patPanel")){
        return;
    }
    const rect = panel.getBoundingClientRect();
    if(event.clientX >= rect.left && event.clientX <= rect.right
        && event.clientY >= rect.top && event.clientY <= rect.bottom){
        return;//落在面板范围内也算内部（例如分组键刚被重建、节点已脱离 DOM）
    }
    if(Date.now() - patPanelOpenedAt < 350){
        return;//开面板的那一下
    }
    closePatPanel();
}

//发送：写入 user 侧拍一拍，text 在发送这一刻替换成称呼快照
async function sendPatFromPanel(record){
    if(!record || typeof record.text !== "string"){
        return;
    }
    const patMsg = {
        who:"user",
        type:"pat",
        text:renderPatSnapshot(record.text, "user"),
        patId:record.id,
        time:new Date().toLocaleString()
    };
    closePatPanel();
    messagesData.push(patMsg);
    await saveData("messages","all",messagesData);
    try{
        appendMessage(patMsg);
    }catch(error){
        console.error("拍一拍渲染失败", error);
    }
    shakeChatArea();
}

//只让消息区轻轻抖一下，不晃整页
function shakeChatArea(){
    const area = document.getElementById("chatArea");
    if(!area){
        return;
    }
    area.classList.remove("patShake");
    void area.offsetWidth;//强制重排，连续发送也能重新播放
    area.classList.add("patShake");
    setTimeout(function(){
        area.classList.remove("patShake");
    },240);
}

//双击判定：自己数两次点击的时间窗与位移，不依赖 dblclick（iOS Safari 不可靠）
function bindPeerAvatarPat(avatar){
    if(!avatar){
        return;
    }
    avatar.style.touchAction = "manipulation";//禁用双击缩放，保留滚动
    let downX = 0;
    let downY = 0;
    let downAt = 0;
    let lastTapAt = 0;
    let lastX = 0;
    let lastY = 0;
    avatar.addEventListener("pointerdown", function(event){
        if(event.button !== undefined && event.button !== 0){
            return;
        }
        downX = event.clientX;
        downY = event.clientY;
        downAt = Date.now();
    });
    avatar.addEventListener("pointerup", function(event){
        if(event.button !== undefined && event.button !== 0){
            return;
        }
        const dx = Math.abs(event.clientX - downX);
        const dy = Math.abs(event.clientY - downY);
        if(dx > PAT_PANEL_TAP_MOVE || dy > PAT_PANEL_TAP_MOVE || Date.now() - downAt > PAT_PANEL_TAP_HOLD){
            lastTapAt = 0;//滑动 / 长按都不算点击
            return;
        }
        const now = Date.now();
        if(now - lastTapAt <= PAT_PANEL_TAP_WINDOW
            && Math.abs(event.clientX - lastX) <= PAT_PANEL_TAP_MOVE
            && Math.abs(event.clientY - lastY) <= PAT_PANEL_TAP_MOVE){
            lastTapAt = 0;//这一下算双击，清掉窗口避免三击再开
            openPatPanel();
            return;
        }
        lastTapAt = now;
        lastX = event.clientX;
        lastY = event.clientY;
    });
    avatar.addEventListener("pointercancel", function(){
        lastTapAt = 0;
    });
}

document.getElementById("patPanelCloseBtn").addEventListener("click",function(){
    closePatPanel();
});

//尺寸变化（横竖屏、键盘上推）时重新贴底
window.addEventListener("resize",function(){
    if(document.getElementById("patPanel").classList.contains("show")){
        positionPatPanel();
    }
});
if(window.visualViewport){
    window.visualViewport.addEventListener("resize",function(){
        if(document.getElementById("patPanel").classList.contains("show")){
            positionPatPanel();
        }
    });
}
