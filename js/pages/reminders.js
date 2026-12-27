//4.2 提醒 app 页面：两个页签（提醒事项 / 系统通知）、折卡、添加提醒、日期时间滚轮
//数据结构与到点判定在 js/features/reminder-manager.js；这里只管画与交互

const REMINDER_TAB_ITEMS = "items";
const REMINDER_TAB_SYSTEM = "system";

//系统通知的内置条目：一条一张折卡（名字 + 开关 + 下拉），展开后管理推送文案
const SYSTEM_NOTICE_ITEMS = [
    {key:"letterSent", name:"寄信提醒"},
    {key:"letterReceived", name:"来信提醒"},
    {key:"message", name:"留言提醒"},
    {key:"call", name:"来电提醒"},
    {key:"inspectionReport", name:"报备提醒"},
    {key:"inspectionCheck", name:"检查提醒"},
    {key:"inspectionMissing", name:"思念提醒"},
];
//预留四项：同样有文案管理结构，但整卡置灰不可点（每日推送将来是「当天所有推送内容汇总」，层级用换行 / 缩进表示）
const SYSTEM_NOTICE_RESERVED_ITEMS = [
    {key:"anniversaryNear", name:"纪念日临近"},
    {key:"holiday", name:"节假日祝福"},
    {key:"dailySummary", name:"每日推送"},
    {key:"todoPending", name:"未完成待办提醒"},
];

let reminderTab = REMINDER_TAB_ITEMS;
let reminderOpenId = "";//提醒事项：当前展开的卡片 id（"" = 全收起）
let reminderAddOpen = false;//底部那张独立的「添加」卡是否展开
let reminderEditId = "";//正在编辑的提醒 id（"" = 没在编辑）
//添加 / 编辑共用的草稿：文字初值、日期时间与重复项（文字改动在输入框里现读）
let reminderDraftText = "";
let reminderDraftDate = "";
let reminderDraftTime = "";
let reminderDraftRepeat = REMINDER_REPEAT_NONE;
let reminderDeleteId = "";//等待二次确认删除的提醒 id
let reminderSysOpenKey = "";//系统通知：当前展开的条目 key
let reminderCopyAddKey = "";//正在新增文案的条目 key
let reminderCopyEditKey = "";//正在编辑文案的条目 key
let reminderCopyEditId = "";//正在编辑的文案 id

//滚轮弹窗的临时状态：点「确认」才回写到添加表单
let reminderPickMode = "";//"date" | "time"
let reminderPickState = {year:0, month:1, day:1, hour:0, minute:0};
let reminderPickYears = [];

/* ===== 页签 ===== */
function setReminderTab(tab){
    reminderTab = tab === REMINDER_TAB_SYSTEM ? REMINDER_TAB_SYSTEM : REMINDER_TAB_ITEMS;
    document.querySelectorAll(".reminderTab").forEach(function(btn){
        btn.classList.toggle("active", btn.dataset.tab === reminderTab);
    });
    document.getElementById("reminderItemsView").classList.toggle("active", reminderTab === REMINDER_TAB_ITEMS);
    document.getElementById("reminderSystemView").classList.toggle("active", reminderTab === REMINDER_TAB_SYSTEM);
}

//每次进提醒页：默认停在「提醒事项」，收掉上次没提交的添加 / 编辑与文案编辑态
function enterReminderPage(){
    reminderAddOpen = false;
    reminderEditId = "";
    reminderCopyAddKey = "";
    reminderCopyEditKey = "";
    reminderCopyEditId = "";
    setReminderTab(REMINDER_TAB_ITEMS);
    renderReminderItems();
    renderReminderSystem();
}

//到点结算后如果正停在提醒页，按新数据重画
function refreshReminderPageIfActive(){
    const page = document.getElementById("reminderPage");
    if(!page || !page.classList.contains("active")){
        return;
    }
    renderReminderItems();
}

/* ===== 提醒事项 ===== */
//草稿时刻的文字：2026年12月30日 18:30
function reminderDraftWhenText(){
    const date = reminderParseDateKey(reminderDraftDate);
    if(!date){
        return reminderDraftTime;
    }
    return date.getFullYear() + "年" + (date.getMonth() + 1) + "月" + date.getDate() + "日 " + reminderDraftTime;
}

//草稿默认时刻：现在之后最近的 5 分钟整点
function resetReminderDraftWhen(){
    const now = new Date();
    now.setSeconds(0, 0);
    now.setMinutes(Math.ceil(now.getMinutes() / 5) * 5);
    reminderDraftDate = reminderDateKey(now);
    reminderDraftTime = String(now.getHours()).padStart(2, "0") + ":" + String(now.getMinutes()).padStart(2, "0");
}

//展开底部那张独立的「添加」卡：草稿从空白开始
function openReminderAdd(){
    reminderEditId = "";
    reminderAddOpen = true;
    reminderDraftText = "";
    reminderDraftRepeat = REMINDER_REPEAT_NONE;
    resetReminderDraftWhen();
    renderReminderItems();
    const input = document.getElementById("reminderDraftInput");
    if(input){
        input.focus();
    }
}

//点某条提醒的 pen-line：进入编辑态，并把已设的日期时间唤起滚轮弹窗作初始值
function startReminderEdit(id){
    const item = remindersData.find(function(entry){
        return entry && entry.id === id;
    });
    if(!item){
        return;
    }
    reminderAddOpen = false;
    reminderEditId = id;
    reminderOpenId = id;//正在编辑的这条保持展开，弹窗关掉就能看到表单
    reminderDraftText = item.text;
    reminderDraftDate = item.date;
    reminderDraftTime = item.time;
    reminderDraftRepeat = item.repeat;
    renderReminderItems();
    openReminderPicker();
}

//收起草稿（取消 / 存完）：添加卡回到收起状态，编辑卡退出编辑态
function closeReminderDraft(){
    reminderAddOpen = false;
    reminderEditId = "";
    renderReminderItems();
}

//纯图标、透明底的小键：编辑用系统蓝，删除用红色
function buildReminderIconButton(icon, label, variant, handler){
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "reminderIconBtn" + (variant ? " " + variant : "");
    btn.setAttribute("aria-label", label);
    btn.title = label;
    const span = document.createElement("span");
    span.className = "btnIcon";
    span.dataset.icon = icon;
    btn.appendChild(span);
    btn.addEventListener("click", handler);
    return btn;
}

function askReminderDelete(id){
    reminderDeleteId = id;
    document.getElementById("reminderDeleteModal").classList.add("show");
}

//二次确认后真删：写库失败就把这条塞回原位，别让界面和库不一致
async function confirmReminderDelete(){
    const id = reminderDeleteId;
    reminderDeleteId = "";
    document.getElementById("reminderDeleteModal").classList.remove("show");
    if(!id){
        return;
    }
    const index = remindersData.findIndex(function(entry){
        return entry && entry.id === id;
    });
    if(index < 0){
        return;
    }
    const removed = remindersData.splice(index, 1)[0];
    const saved = await saveReminders();
    if(!saved){
        remindersData.splice(index, 0, removed);
        return;
    }
    reminderNotifyHook(removed, "delete");//云端那条一起注销，删掉的提醒不能再推
    if(reminderEditId === id){
        reminderEditId = "";
    }
    if(reminderOpenId === id){
        reminderOpenId = "";
    }
    renderReminderItems();
}

//重复三档：只切选中态，不重画整张表单，免得把输入框里的文字清掉
function buildReminderRepeatRow(){
    const row = document.createElement("div");
    row.className = "reminderRepeatRow";
    [
        {value:REMINDER_REPEAT_NONE, label:"不重复"},
        {value:REMINDER_REPEAT_DAILY, label:"每天"},
        {value:REMINDER_REPEAT_WEEKLY, label:"每周"},
    ].forEach(function(option){
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "reminderRepeatChip" + (reminderDraftRepeat === option.value ? " active" : "");
        chip.dataset.repeat = option.value;
        chip.textContent = option.label;
        chip.addEventListener("click", function(){
            reminderDraftRepeat = option.value;
            row.querySelectorAll(".reminderRepeatChip").forEach(function(btn){
                btn.classList.toggle("active", btn.dataset.repeat === reminderDraftRepeat);
            });
        });
        row.appendChild(chip);
    });
    return row;
}

//添加与编辑共用一张表单：文字、日期时间（日历键唤起滚轮）、重复三档
function buildReminderDraftForm(){
    const form = document.createElement("div");
    form.className = "reminderAddForm";

    const inputRow = document.createElement("div");
    inputRow.className = "reminderAddInputRow";
    const input = document.createElement("input");
    input.id = "reminderDraftInput";
    input.className = "reminderAddInput";
    input.type = "text";
    input.placeholder = "写一条提醒";
    input.value = reminderDraftText;
    const pickBtn = document.createElement("button");
    pickBtn.id = "reminderDraftPickBtn";
    pickBtn.className = "reminderAddPickBtn";
    pickBtn.type = "button";
    pickBtn.setAttribute("aria-label", "选择日期与时间");
    pickBtn.title = "选择日期与时间";
    const pickIcon = document.createElement("span");
    pickIcon.className = "btnIcon";
    pickIcon.dataset.icon = "calendar";
    pickBtn.appendChild(pickIcon);
    pickBtn.addEventListener("click", openReminderPicker);
    inputRow.appendChild(input);
    inputRow.appendChild(pickBtn);

    const when = document.createElement("div");
    when.id = "reminderDraftWhen";
    when.className = "reminderAddWhen";
    when.textContent = reminderDraftWhenText();

    const actions = document.createElement("div");
    actions.className = "reminderAddActions";
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "btn-text";
    cancel.textContent = "取消";
    cancel.addEventListener("click", closeReminderDraft);
    const save = document.createElement("button");
    save.id = "reminderDraftSaveBtn";
    save.type = "button";
    save.className = "btn-text";
    save.textContent = "保存";
    save.addEventListener("click", saveReminderDraft);
    actions.appendChild(cancel);
    actions.appendChild(save);

    form.appendChild(inputRow);
    form.appendChild(when);
    form.appendChild(buildReminderRepeatRow());
    form.appendChild(actions);
    return form;
}

//保存草稿：编辑分支就地改这条，新增分支追加一条；写库失败都回滚
async function saveReminderDraft(){
    const input = document.getElementById("reminderDraftInput");
    const text = String(input && input.value || "").trim();
    if(text === ""){
        if(input){
            input.focus();
        }
        return;
    }
    if(reminderEditId){
        const item = remindersData.find(function(entry){
            return entry && entry.id === reminderEditId;
        });
        if(!item){
            closeReminderDraft();
            return;
        }
        const backup = {text:item.text, date:item.date, time:item.time, repeat:item.repeat};
        item.text = text;
        item.date = reminderDraftDate;
        item.time = reminderDraftTime;
        item.repeat = reminderDraftRepeat;
        const saved = await saveReminders();
        if(!saved){
            Object.assign(item, backup);
            return;
        }
        reminderNotifyHook(item);//编辑后按新时间 / 新重复规则重登记
        reminderEditId = "";
        reminderOpenId = item.id;//编辑完保持这条展开，方便核对
        renderReminderItems();
        return;
    }
    const item = normalizeReminderItem({
        id:newReminderId(),
        text:text,
        date:reminderDraftDate,
        time:reminderDraftTime,
        repeat:reminderDraftRepeat,
        createdAt:new Date().toISOString(),
    });
    if(!item){
        return;
    }
    remindersData.push(item);
    const saved = await saveReminders();
    if(!saved){//写库失败：内存里也撤掉，别出现「刷新就没了」的假成功
        remindersData = remindersData.filter(function(entry){
            return entry && entry.id !== item.id;
        });
        return;
    }
    reminderNotifyHook(item);//新提醒登记到云端，到点由 cron 发推
    reminderAddOpen = false;//加完回到独立的「添加」卡原位
    reminderOpenId = "";
    renderReminderItems();
}

/* ===== 云端推送状态：云朵小键（灰=未登记 / 蓝=已登记 / 灰+感叹=失败） ===== */
let reminderCloudTipEl = null;
let reminderCloudTipTimer = 0;

function reminderCloudTipHide(){
    if(reminderCloudTipEl && reminderCloudTipEl.parentNode){
        reminderCloudTipEl.parentNode.removeChild(reminderCloudTipEl);
    }
    reminderCloudTipEl = null;
    if(reminderCloudTipTimer){
        clearTimeout(reminderCloudTipTimer);
        reminderCloudTipTimer = 0;
    }
}

//轻量提示：底部一条小黑条，几秒自动消失，不弹窗、不拦操作
function reminderCloudTipShow(text){
    reminderCloudTipHide();
    const tip = document.createElement("div");
    tip.className = "reminderCloudTip";
    tip.textContent = text;
    document.body.appendChild(tip);
    reminderCloudTipEl = tip;
    reminderCloudTipTimer = setTimeout(reminderCloudTipHide, 3200);
}

function reminderCloudStateText(state){
    if(typeof peerPushReasonText !== "function"){
        return "云端状态未知";
    }
    return peerPushReasonText(state && state.reason ? state.reason : "none");
}

//状态小键本身：纯图标、透明底；点开只出提示，不展开卡片
function buildReminderCloudButton(id){
    const state = typeof peerPushCloudStateOf === "function" ? peerPushCloudStateOf(id) : {state:"none", reason:"none"};
    const kind = state.state === "ok" ? "ok"
        : (state.state === "failed" ? "failed" : (state.state === "expired" ? "expired" : "none"));
    const btn = document.createElement("span");
    btn.className = "reminderCloudBtn is-" + kind;
    btn.setAttribute("role", "button");
    btn.setAttribute("tabindex", "0");
    btn.setAttribute("aria-label", "云端推送状态");
    const icon = document.createElement("span");
    icon.className = "btnIcon";
    icon.dataset.icon = kind === "ok" ? "cloud-check" : (kind === "failed" ? "cloud-alert" : "cloud");
    btn.appendChild(icon);
    const tipText = reminderCloudStateText(state);
    btn.title = tipText;
    const show = function(event){
        if(event){
            event.preventDefault();
            event.stopPropagation();//别把卡片的展开 / 收起一起触发了
        }
        reminderCloudTipShow(tipText);
    };
    btn.addEventListener("click", show);
    btn.addEventListener("keydown", function(event){
        if(event.key === "Enter" || event.key === " "){
            show(event);
        }
    });
    return btn;
}

function buildReminderCard(item){
    const open = reminderOpenId === item.id;
    const card = document.createElement("div");
    card.className = "reminderCard" + (open ? " open" : "");

    const head = document.createElement("button");
    head.type = "button";
    head.className = "reminderCardHead";
    const name = document.createElement("span");
    name.className = "reminderCardName";
    name.textContent = item.text;
    const chevron = document.createElement("span");
    chevron.className = "btnIcon reminderChevron";
    chevron.dataset.icon = "chevron-down";
    head.appendChild(name);
    head.appendChild(buildReminderCloudButton(item.id));//云端登记状态：在展开键左侧
    head.appendChild(chevron);
    head.addEventListener("click", function(){
        reminderOpenId = open ? "" : item.id;
        if(open && reminderEditId === item.id){
            reminderEditId = "";
        }
        renderReminderItems();
    });

    const body = document.createElement("div");
    body.className = "reminderCardBody";
    const ruleRow = document.createElement("div");
    ruleRow.className = "reminderRuleRow";
    const line = document.createElement("div");
    line.className = "reminderRuleLine";
    line.textContent = reminderRuleLine(item);
    ruleRow.appendChild(line);
    ruleRow.appendChild(buildReminderIconButton("pen-line", "编辑提醒", "is-accent", function(){
        startReminderEdit(item.id);
    }));
    ruleRow.appendChild(buildReminderIconButton("X", "删除提醒", "is-danger", function(){
        askReminderDelete(item.id);
    }));
    body.appendChild(ruleRow);
    if(open && reminderEditId === item.id){
        body.appendChild(buildReminderDraftForm());
    }

    card.appendChild(head);
    card.appendChild(body);
    return card;
}

//独立的「添加」卡：永远排在列表最末，展开就是添加表单，存完 / 取消回到收起态
function buildReminderAddCard(){
    const card = document.createElement("div");
    card.className = "reminderCard reminderAddCard" + (reminderAddOpen ? " open" : "");

    const head = document.createElement("button");
    head.type = "button";
    head.className = "reminderCardHead";
    const name = document.createElement("span");
    name.className = "reminderCardName";
    name.textContent = "添加";
    const chevron = document.createElement("span");
    chevron.className = "btnIcon reminderChevron";
    chevron.dataset.icon = "chevron-down";
    head.appendChild(name);
    head.appendChild(chevron);
    head.addEventListener("click", function(){
        if(reminderAddOpen){//再点一次收起：回到「添加」原样
            reminderAddOpen = false;
            reminderEditId = "";
            renderReminderItems();
            return;
        }
        openReminderAdd();
    });

    card.appendChild(head);
    if(reminderAddOpen){
        const body = document.createElement("div");
        body.className = "reminderCardBody";
        body.appendChild(buildReminderDraftForm());
        card.appendChild(body);
    }
    return card;
}

function renderReminderItems(){
    const box = document.getElementById("reminderList");
    if(!box){
        return;
    }
    box.innerHTML = "";
    activeReminders().forEach(function(item){
        box.appendChild(buildReminderCard(item));
    });
    box.appendChild(buildReminderAddCard());//添加卡永远独立存在（放在列表最末）
    hydrateIcons(box);
    checkIcons();
}

/* ===== 系统通知 ===== */
//条目头：名字 + 开关（可选项）+ 下拉；整行可点展开
function buildSystemNoticeHead(item, disabled){
    const head = document.createElement("div");
    head.className = "reminderCardHead";
    const name = document.createElement("span");
    name.className = "reminderCardName";
    name.textContent = item.name;
    head.appendChild(name);
    if(!disabled){
        const sw = document.createElement("button");
        sw.type = "button";
        sw.className = "switch";
        sw.setAttribute("role", "switch");
        sw.setAttribute("aria-label", item.name);
        sw.setAttribute("aria-checked", reminderSwitches[item.key] === true ? "true" : "false");
        const knob = document.createElement("span");
        knob.className = "switchKnob";
        sw.appendChild(knob);
        sw.addEventListener("click", async function(event){
            event.stopPropagation();//点开关只切开关，不展开卡片
            reminderSwitches[item.key] = reminderSwitches[item.key] !== true;
            renderReminderSystem();
            await saveReminderSwitches();
            //4.3 开关联动云端：开 → 补登记；关 → 把已登记的这几条注销（call 由 notice-push 转到 call-push.js 排期）
            if(typeof noticePushSyncKind === "function"){
                noticePushSyncKind(item.key).catch(function(error){
                    console.warn("[信件通知] 开关同步失败", error);
                });
            }
        });
        head.appendChild(sw);
    }
    const chevron = document.createElement("span");
    chevron.className = "btnIcon reminderChevron";
    chevron.dataset.icon = "chevron-down";
    head.appendChild(chevron);
    return head;
}

//一条文案：文字 + 编辑 / 删除；编辑态下这一行换成多行输入
function buildSystemCopyRow(key, copy){
    if(reminderCopyEditKey === key && reminderCopyEditId === copy.id){
        return buildSystemCopyEditor(key, copy.id, copy.text, "edit");
    }
    const row = document.createElement("div");
    row.className = "reminderCopyRow";
    const text = document.createElement("div");
    text.className = "reminderCopyText";
    text.textContent = copy.text;//换行与缩进原样显示：层级就是字面缩进
    row.appendChild(text);
    row.appendChild(buildReminderIconButton("pen-line", "编辑文案", "is-accent", function(){
        reminderCopyEditKey = key;
        reminderCopyEditId = copy.id;
        reminderCopyAddKey = "";
        renderReminderSystem();
    }));
    row.appendChild(buildReminderIconButton("X", "删除文案", "is-danger", function(){
        deleteSystemCopy(key, copy.id);
    }));
    return row;
}

//文案编辑 / 新增共用：多行输入，换行原样保存
function buildSystemCopyEditor(key, copyId, initialText, mode){
    const wrap = document.createElement("div");
    wrap.className = "reminderCopyEditor";
    const area = document.createElement("textarea");
    area.className = "reminderCopyInput";
    area.rows = 3;
    area.placeholder = "写一条推送文案，换行保留";
    area.value = initialText;
    const actions = document.createElement("div");
    actions.className = "reminderAddActions";
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "btn-text";
    cancel.textContent = "取消";
    cancel.addEventListener("click", function(){
        resetSystemCopyEditState();
        renderReminderSystem();
    });
    const save = document.createElement("button");
    save.type = "button";
    save.className = "btn-text";
    save.textContent = "保存";
    save.addEventListener("click", function(){
        saveSystemCopy(key, copyId, area.value, mode);
    });
    actions.appendChild(cancel);
    actions.appendChild(save);
    wrap.appendChild(area);
    wrap.appendChild(actions);
    return wrap;
}

function resetSystemCopyEditState(){
    reminderCopyAddKey = "";
    reminderCopyEditKey = "";
    reminderCopyEditId = "";
}

async function saveSystemCopy(key, copyId, rawText, mode){
    const normalized = normalizeReminderCopyItem({id:copyId, text:rawText});
    if(!normalized){//空内容当取消，不写空文案
        resetSystemCopyEditState();
        renderReminderSystem();
        return;
    }
    const list = systemNoticeCopies(key);
    if(mode === "edit"){
        const target = list.find(function(entry){
            return entry && entry.id === copyId;
        });
        if(!target){
            resetSystemCopyEditState();
            renderReminderSystem();
            return;
        }
        const backup = target.text;
        target.text = normalized.text;
        const saved = await saveReminderCopies();
        if(!saved){
            target.text = backup;
            return;
        }
    }else{
        const duplicate = list.some(function(entry){
            return entry && entry.text === normalized.text;
        });
        if(duplicate){//同一条目里同样的文案只留一条
            resetSystemCopyEditState();
            renderReminderSystem();
            return;
        }
        list.push({id:newReminderCopyId(), text:normalized.text});
        const saved = await saveReminderCopies();
        if(!saved){
            list.pop();
            return;
        }
    }
    resetSystemCopyEditState();
    renderReminderSystem();
    //4.3 文案改了：已登记的 job 下次同步换成新文案（三条信件通知走信件同步；call 转到 call-push.js）
    if(typeof noticePushSyncKind === "function"){
        noticePushSyncKind(key).catch(function(error){
            console.warn("[信件通知] 文案同步失败", error);
        });
    }
}

async function deleteSystemCopy(key, copyId){
    const list = systemNoticeCopies(key);
    const index = list.findIndex(function(entry){
        return entry && entry.id === copyId;
    });
    if(index < 0){
        return;
    }
    const removed = list.splice(index, 1)[0];
    const saved = await saveReminderCopies();
    if(!saved){
        list.splice(index, 0, removed);
        return;
    }
    if(reminderCopyEditId === copyId){
        resetSystemCopyEditState();
    }
    renderReminderSystem();
    //4.3 删掉文案后已登记的 job 换成剩下的（一条都不剩就换兜底句）
    if(typeof noticePushSyncKind === "function"){
        noticePushSyncKind(key).catch(function(error){
            console.warn("[信件通知] 文案同步失败", error);
        });
    }
}

//展开区最底部一行「添加」：和提醒事项那套折卡语言一致
function buildSystemCopyAddRow(key){
    const row = document.createElement("button");
    row.type = "button";
    row.className = "reminderAddRow";
    const icon = document.createElement("span");
    icon.className = "btnIcon";
    icon.dataset.icon = "plus";
    const text = document.createElement("span");
    text.textContent = "添加";
    row.appendChild(icon);
    row.appendChild(text);
    row.addEventListener("click", function(){
        reminderCopyAddKey = key;
        reminderCopyEditKey = "";
        reminderCopyEditId = "";
        renderReminderSystem();
    });
    return row;
}

//一个系统条目 = 一张折卡：收起只有名字 + 开关，展开是文案列表 + 添加
function buildSystemNoticeCard(item, disabled){
    const open = !disabled && reminderSysOpenKey === item.key;
    const card = document.createElement("div");
    card.className = "reminderCard" + (open ? " open" : "") + (disabled ? " is-disabled" : "");
    const head = buildSystemNoticeHead(item, disabled);
    if(!disabled){
        const toggle = function(){
            reminderSysOpenKey = open ? "" : item.key;
            if(open){
                resetSystemCopyEditState();
            }
            renderReminderSystem();
        };
        //头部是 div（里面要放开关按钮，不能嵌套 button），补上 role / 键盘可达
        head.setAttribute("role", "button");
        head.tabIndex = 0;
        head.setAttribute("aria-expanded", open ? "true" : "false");
        head.setAttribute("aria-label", item.name);
        head.addEventListener("click", toggle);
        head.addEventListener("keydown", function(event){
            if(event.key === "Enter" || event.key === " "){
                event.preventDefault();
                toggle();
            }
        });
    }
    card.appendChild(head);

    const body = document.createElement("div");
    body.className = "reminderCardBody";
    systemNoticeCopies(item.key).forEach(function(copy){
        body.appendChild(buildSystemCopyRow(item.key, copy));
    });
    if(!disabled && reminderCopyAddKey === item.key){
        body.appendChild(buildSystemCopyEditor(item.key, "", "", "add"));
    }else{
        body.appendChild(buildSystemCopyAddRow(item.key));
    }
    card.appendChild(body);
    return card;
}

function renderReminderSystem(){
    const box = document.getElementById("reminderSystemList");
    if(!box){
        return;
    }
    box.innerHTML = "";
    SYSTEM_NOTICE_ITEMS.forEach(function(item){
        box.appendChild(buildSystemNoticeCard(item, false));
    });
    SYSTEM_NOTICE_RESERVED_ITEMS.forEach(function(item){
        box.appendChild(buildSystemNoticeCard(item, true));//同样有文案结构，但现在置灰不可点
    });
    hydrateIcons(box);
    checkIcons();
}

/* ===== 日期 / 时间滚轮弹窗 ===== */
function reminderPickYearsList(){
    const current = new Date().getFullYear();
    const max = Math.max(current + 10, reminderPickState.year);
    const min = Math.min(current - 1, reminderPickState.year);
    const list = [];
    for(let year = min; year <= max; year++){
        list.push(year);
    }
    return list;
}

function fillReminderPickYearWheel(){
    reminderPickYears = reminderPickYearsList();
    const index = Math.max(0, reminderPickYears.indexOf(reminderPickState.year));
    wheelFill("reminderYearWheel", "reminderYearTrack", reminderPickYears.map(function(year){
        return year + "年";
    }), index, function(settled){
        const year = reminderPickYears[settled];
        if(year === undefined || year === reminderPickState.year){
            return;
        }
        reminderPickState.year = year;
        fillReminderPickDayWheel();
        updateReminderPickSummary();
    });
}

function fillReminderPickMonthWheel(){
    const texts = [];
    for(let month = 1; month <= 12; month++){
        texts.push(month + "月");
    }
    wheelFill("reminderMonthWheel", "reminderMonthTrack", texts, reminderPickState.month - 1, function(settled){
        const month = settled + 1;
        if(month === reminderPickState.month){
            return;
        }
        reminderPickState.month = month;
        fillReminderPickDayWheel();
        updateReminderPickSummary();
    });
}

function fillReminderPickDayWheel(){
    const total = reminderDaysInMonth(reminderPickState.year, reminderPickState.month);
    if(reminderPickState.day > total){
        reminderPickState.day = total;
    }
    const texts = [];
    for(let day = 1; day <= total; day++){
        texts.push(day + "日");
    }
    wheelFill("reminderDayWheel", "reminderDayTrack", texts, reminderPickState.day - 1, function(settled){
        reminderPickState.day = settled + 1;
        updateReminderPickSummary();
    });
}

function fillReminderPickHourWheel(){
    const texts = [];
    for(let hour = 0; hour < 24; hour++){
        texts.push(String(hour).padStart(2, "0") + " 时");
    }
    wheelFill("reminderHourWheel", "reminderHourTrack", texts, reminderPickState.hour, function(settled){
        reminderPickState.hour = settled;
        updateReminderPickSummary();
    });
}

//分钟每 5 分钟一格：00 / 05 … 55
function fillReminderPickMinuteWheel(){
    const texts = [];
    for(let minute = 0; minute < 60; minute += 5){
        texts.push(String(minute).padStart(2, "0") + " 分");
    }
    const index = Math.min(11, Math.floor(reminderPickState.minute / 5));
    wheelFill("reminderMinuteWheel", "reminderMinuteTrack", texts, index, function(settled){
        reminderPickState.minute = settled * 5;
        updateReminderPickSummary();
    });
}

function reminderPickSummaryText(){
    return reminderPickState.year + "年" + reminderPickState.month + "月" + reminderPickState.day + "日 "
        + String(reminderPickState.hour).padStart(2, "0") + ":" + String(reminderPickState.minute).padStart(2, "0");
}

function updateReminderPickSummary(){
    const summary = document.getElementById("reminderPickSummary");
    if(summary){
        summary.textContent = reminderPickSummaryText();
    }
}

//把当前可见那组滚轮的位置收回状态里：切页签 / 点确认前都先收一次
function captureReminderPickFromWheels(){
    if(reminderPickMode === "date" && reminderPickYears.length > 0){
        reminderPickState.year = reminderPickYears[wheelIndex("reminderYearWheel", reminderPickYears.length)] || reminderPickState.year;
        reminderPickState.month = wheelIndex("reminderMonthWheel", 12) + 1;
        reminderPickState.day = wheelIndex("reminderDayWheel", reminderDaysInMonth(reminderPickState.year, reminderPickState.month)) + 1;
    }else if(reminderPickMode === "time"){
        reminderPickState.hour = wheelIndex("reminderHourWheel", 24);
        reminderPickState.minute = wheelIndex("reminderMinuteWheel", 12) * 5;
    }
    updateReminderPickSummary();
}

function setReminderPickMode(mode){
    captureReminderPickFromWheels();
    reminderPickMode = mode === "time" ? "time" : "date";
    document.getElementById("reminderDateWheels").classList.toggle("active", reminderPickMode === "date");
    document.getElementById("reminderTimeWheels").classList.toggle("active", reminderPickMode === "time");
    document.getElementById("reminderPickDateBtn").classList.toggle("is-on", reminderPickMode === "date");
    document.getElementById("reminderPickTimeBtn").classList.toggle("is-on", reminderPickMode === "time");
    //必须先显示再铺列：display:none 下写 scrollTop 不生效
    if(reminderPickMode === "date"){
        fillReminderPickYearWheel();
        fillReminderPickMonthWheel();
        fillReminderPickDayWheel();
    }else{
        fillReminderPickHourWheel();
        fillReminderPickMinuteWheel();
    }
    updateReminderPickSummary();
}

function openReminderPicker(){
    const date = reminderParseDateKey(reminderDraftDate) || new Date();
    const clock = String(reminderDraftTime || "09:00").split(":");
    reminderPickState.year = date.getFullYear();
    reminderPickState.month = date.getMonth() + 1;
    reminderPickState.day = date.getDate();
    reminderPickState.hour = Math.min(23, Math.max(0, Number(clock[0]) || 0));
    reminderPickState.minute = Math.min(55, Math.max(0, Math.round((Number(clock[1]) || 0) / 5) * 5));
    reminderPickYears = [];
    document.getElementById("reminderPickerModal").classList.add("show");
    setReminderPickMode("date");
}

function closeReminderPicker(){
    document.getElementById("reminderPickerModal").classList.remove("show");
    reminderPickMode = "";
}

document.getElementById("reminderPickDateBtn").addEventListener("click", function(){
    setReminderPickMode("date");
});
document.getElementById("reminderPickTimeBtn").addEventListener("click", function(){
    setReminderPickMode("time");
});
document.getElementById("reminderPickCancelBtn").addEventListener("click", closeReminderPicker);
document.getElementById("reminderPickerModal").addEventListener("click", function(event){
    if(event.target === this){
        closeReminderPicker();
    }
});
document.getElementById("reminderPickConfirmBtn").addEventListener("click", function(){
    captureReminderPickFromWheels();
    reminderDraftDate = reminderPickState.year + "-"
        + String(reminderPickState.month).padStart(2, "0") + "-"
        + String(reminderPickState.day).padStart(2, "0");
    reminderDraftTime = String(reminderPickState.hour).padStart(2, "0") + ":" + String(reminderPickState.minute).padStart(2, "0");
    closeReminderPicker();
    const when = document.getElementById("reminderDraftWhen");
    if(when){
        when.textContent = reminderDraftTimeText();
    }
});

/* ===== 删除提醒的二次确认 ===== */
document.getElementById("reminderDeleteConfirmBtn").addEventListener("click", confirmReminderDelete);
document.getElementById("reminderDeleteCancelBtn").addEventListener("click", function(){
    reminderDeleteId = "";
    document.getElementById("reminderDeleteModal").classList.remove("show");
});
document.getElementById("reminderDeleteModal").addEventListener("click", function(event){
    if(event.target === this){
        reminderDeleteId = "";
        this.classList.remove("show");
    }
});

/* ===== 事件：返回 / 页签 ===== */
document.getElementById("reminderBackBtn").addEventListener("click", function(){
    showPage("homePage");
});
document.querySelectorAll(".reminderTab").forEach(function(btn){
    btn.addEventListener("click", function(){
        setReminderTab(btn.dataset.tab);
    });
});
