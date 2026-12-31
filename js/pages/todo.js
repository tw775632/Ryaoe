//3.4 待办页（第一轮：底座 + 清单页；3.41 第二轮：日期页 + 拖拽 + 小组件映射）
//顶栏两个页签「日期 / 清单」：
//  日期页 = 左执行（周一 → 周日七组）/ 右计划（当前清单的条目，拖到左边某一天即排期）
//  清单页 = 清单列表 → 清单详情（方框勾选 / 加条目 / 改名 / 删条目 / 删清单）
//主页第三行的小组件是「日期页 · 今天那一格」的映射：左列周数 + 日期，右列固定 4 个槽
//数据读写与 CRUD 全在 js/features/todo-store.js，两个页签共用同一份内存与同一套落库
const TODO_TAB_DATE = "date";
const TODO_TAB_LIST = "list";
const TODO_HOME_EMPTY = "还没有安排今天的任务";//主页小组件一条都没排时的一行字
const TODO_HOME_MAX = 4;//主页小组件固定 4 个槽
const TODO_DAY_TICK = 60000;//跨天巡检间隔：一分钟看一次本地日期有没有变
const TODO_WEEKDAYS = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];//日期页七列：周一起（ISO 周）
const TODO_DRAG_THRESHOLD = 6;//按下后移动超过 6px 才算拖（否则是点勾选）
const TODO_PRESS_MS = 600;//长按 600ms = 删条目

let todoTab = TODO_TAB_LIST;//当前页签
let todoOpenListId = "";//空串 = 停在清单列表，否则是当前打开的清单 id
let todoTextMode = "";//输入弹窗模式：newList / renameList / addItem
let todoTextTargetId = "";//输入弹窗对应的清单 id（renameList / addItem 用）
let todoConfirmMode = "";//删除确认模式：deleteList / deleteItem
let todoConfirmTargetId = "";//删除确认对应的 id
let todoHomeDayKey = "";//上次渲染小组件时的本地日期，用来发现跨天
let todoDateWeekStart = "";//日期页当前周的周一（YYYY-MM-DD）；空串 = 下次进页取本周
let todoDateListId = "";//日期页右栏选中的清单 id；空串 = 全部清单
let todoDrag = null;//拖拽中的状态：见 bindTodoDatePointer
let todoPressTimer = null;//长按（删条目）计时器
let todoSuppressClick = false;//刚拖完 / 刚长按：压掉随后那次 click
let todoToastTimer = null;//页内轻提示计时器

/* ===== 日期小工具 ===== */

//Date → YYYY.MM.DD（小组件日期小字）
function todoDotDate(date){
    return date.getFullYear() + "." + String(date.getMonth() + 1).padStart(2, "0") + "." + String(date.getDate()).padStart(2, "0");
}

//本地日期键 → 当天 00:00 的 Date
function todoDateFromKey(key){
    const parts = String(key || "").split("-");
    return new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
}

//Date → 本地日期键（与 store 里 todoTodayKey 同一套写法）
function todoKeyOfDate(date){
    return date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0") + "-" + String(date.getDate()).padStart(2, "0");
}

//加减天数：跨月跨年交给 Date 自己算
function todoAddDays(date, days){
    const next = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    next.setDate(next.getDate() + days);
    return next;
}

//本周周一：含 1 月 1 日的那一周算上一年最后一周（ISO 周），所以七列从周一起
function todoWeekMonday(date){
    const monday = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
    return monday;
}

//ISO 周数：先把日期挪到本周四，再和当年第一个周四比差值（2026-12-31 → 第 53 周；2027-01-01 仍属 2026 最后一周）
function todoIsoWeekNumber(date){
    const current = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    current.setDate(current.getDate() + 3 - ((current.getDay() + 6) % 7));
    const firstThursday = new Date(current.getFullYear(), 0, 4);
    firstThursday.setDate(firstThursday.getDate() + 3 - ((firstThursday.getDay() + 6) % 7));
    return 1 + Math.round((current.getTime() - firstThursday.getTime()) / 604800000);
}

/* ===== 主页待办小组件 ===== */

//一条：空心圆 + 文字；已完成加 isDone（样式里填 accent + 删除线）
function buildHomeTodoRow(item){
    const row = document.createElement("span");
    row.className = "homeTodoRow" + (item.done ? " isDone" : "");
    const check = document.createElement("span");
    check.className = "homeTodoCheck";
    const text = document.createElement("span");
    text.className = "homeTodoText";
    text.textContent = item.title;
    row.appendChild(check);
    row.appendChild(text);
    return row;
}

//小组件：左列周数 / 日期按当天算；右列固定 4 个槽——先放今天还没勾掉的（按 order），
//再放已勾掉的，不足 4 条其余留空槽；一条都没排才回到一行空态字
function renderHomeTodo(){
    const weekEl = document.getElementById("homeTodoWeek");
    const dateEl = document.getElementById("homeTodoDate");
    const listEl = document.getElementById("homeTodoList");
    if(!weekEl || !dateEl || !listEl){
        return;
    }
    const now = new Date();
    todoHomeDayKey = todoTodayKey();//记下这次渲染的日期，跨天时靠它触发重算
    weekEl.textContent = "第 " + todoIsoWeekNumber(now) + " 周";
    dateEl.textContent = todoDotDate(now);
    //同一天里未完成的排前面（勾掉一条，下一条就补上来），再按清单内 order
    const items = todoItemsScheduledFor(todoHomeDayKey).sort(function(a, b){
        return (a.done ? 1 : 0) - (b.done ? 1 : 0) || a.order - b.order;
    }).slice(0, TODO_HOME_MAX);
    listEl.innerHTML = "";
    if(items.length === 0){
        const empty = document.createElement("span");
        empty.className = "homeTodoEmpty";
        empty.textContent = TODO_HOME_EMPTY;
        listEl.appendChild(empty);
        return;
    }
    items.forEach(function(item){
        listEl.appendChild(buildHomeTodoRow(item));
    });
    for(let slot = items.length; slot < TODO_HOME_MAX; slot++){
        const blank = document.createElement("span");
        blank.className = "homeTodoSlot";//空槽：占住 22 高，行距始终一致
        listEl.appendChild(blank);
    }
}

//跨天：本地日期换了就重算周数与日期，不用退出重进
function refreshHomeTodoByDay(){
    if(todoTodayKey() !== todoHomeDayKey){
        renderHomeTodo();
    }
}

/* ===== 页签与视图切换 ===== */

//页签选中态：与 data-tab 对齐；日期页把顶栏换成「周数选择器 + 收窄页签」
function applyTodoTabUI(){
    document.querySelectorAll("#todoTabs .todoTab").forEach(function(btn){
        btn.classList.toggle("active", btn.dataset.tab === todoTab);
    });
    const isDate = todoTab === TODO_TAB_DATE;
    document.getElementById("todoHeader").classList.toggle("isDate", isDate);
    document.getElementById("todoTabs").classList.toggle("isCompact", isDate);
}

//三个视图只显示一个：清单列表 / 清单详情 / 日期页
function showTodoView(name){
    document.getElementById("todoListView").classList.toggle("active", name === "list");
    document.getElementById("todoDetailView").classList.toggle("active", name === "detail");
    document.getElementById("todoDateView").classList.toggle("active", name === "date");
}

//切页签：日期页画周视图；回清单页一律回到清单列表（不保留上次打开的详情）
function setTodoTab(tab){
    todoTab = tab === TODO_TAB_DATE ? TODO_TAB_DATE : TODO_TAB_LIST;
    applyTodoTabUI();
    closeTodoMenus();
    if(todoTab === TODO_TAB_DATE){
        enterTodoDateView();
        showTodoView("date");
        return;
    }
    todoOpenListId = "";
    renderTodoLists();
    showTodoView("list");
}

//进待办页（showPage("todoPage") 调）：回到「清单」页签的清单列表；下次进日期页也回本周
function enterTodoPage(){
    todoTab = TODO_TAB_LIST;
    todoOpenListId = "";
    todoDateWeekStart = "";
    todoDateListId = "";
    applyTodoTabUI();
    renderTodoLists();
    showTodoView("list");
}

/* ===== 清单列表 ===== */

//「已完成 / 总数」：完成数 accent 600，/总数 走浅一档
function buildTodoCountText(counts){
    const frag = document.createDocumentFragment();
    const done = document.createElement("b");
    done.textContent = String(counts.done);
    frag.appendChild(done);
    frag.appendChild(document.createTextNode("/" + counts.total));
    return frag;
}

function buildTodoListRow(list){
    const row = document.createElement("button");
    row.type = "button";
    row.className = "todoGlass todoListRow";
    row.dataset.id = list.id;
    const name = document.createElement("span");
    name.className = "todoListName";
    name.textContent = list.name;
    const count = document.createElement("span");
    count.className = "todoListCount";
    count.appendChild(buildTodoCountText(todoCountsOfList(list.id)));
    const chev = document.createElement("span");
    chev.className = "todoListChev";
    chev.dataset.icon = "chevron-right";
    row.appendChild(name);
    row.appendChild(count);
    row.appendChild(chev);
    return row;
}

function renderTodoLists(){
    const board = document.getElementById("todoListBoard");
    if(!board){
        return;
    }
    board.innerHTML = "";
    if(todoLists.length === 0){
        const empty = document.createElement("div");
        empty.className = "todoEmpty";
        empty.textContent = "还没有清单，点下面新建一个";
        board.appendChild(empty);
        return;
    }
    todoLists.forEach(function(list){
        board.appendChild(buildTodoListRow(list));
    });
    hydrateIcons(board);//箭头图标
}

/* ===== 清单详情 ===== */

//一条：勾选框 + 文字 + 行尾删除；已完成加 isDone（方框填 accent + 白勾、文字变淡带删除线）
function buildTodoItemRow(item){
    const row = document.createElement("div");
    row.className = "todoItem" + (item.done ? " isDone" : "");
    row.dataset.id = item.id;

    const box = document.createElement("button");
    box.type = "button";
    box.className = "todoBox";
    box.dataset.action = "toggle";
    box.setAttribute("aria-pressed", item.done ? "true" : "false");
    box.setAttribute("aria-label", item.done ? "取消完成" : "标记完成");

    const text = document.createElement("span");
    text.className = "todoItemText";
    text.textContent = item.title;

    const del = document.createElement("button");
    del.type = "button";
    del.className = "todoItemDel";
    del.dataset.action = "delete";
    del.setAttribute("aria-label", "删除这条");
    const delIcon = document.createElement("span");
    delIcon.dataset.icon = "X";
    del.appendChild(delIcon);

    row.appendChild(box);
    row.appendChild(text);
    row.appendChild(del);
    return row;
}

function renderTodoDetail(){
    const list = todoListById(todoOpenListId);
    if(!list){
        showTodoView("list");
        return;
    }
    const nameEl = document.getElementById("todoDetailName");
    const countEl = document.getElementById("todoDetailCount");
    nameEl.textContent = list.name;
    countEl.innerHTML = "";
    countEl.appendChild(buildTodoCountText(todoCountsOfList(list.id)));

    const card = document.getElementById("todoItemCard");
    card.innerHTML = "";
    const items = todoItemsOfList(list.id);
    if(items.length === 0){
        const empty = document.createElement("div");
        empty.className = "todoItemEmpty";
        empty.textContent = "还没有条目，点下面添加一条";
        card.appendChild(empty);
        return;
    }
    items.forEach(function(item){
        card.appendChild(buildTodoItemRow(item));
    });
    hydrateIcons(card);//行尾的 X
}

//打开某个清单的详情
function openTodoList(id){
    if(!todoListById(id)){
        return;
    }
    todoOpenListId = id;
    renderTodoDetail();
    showTodoView("detail");
}

/* ===== 日期页：左执行（周一 → 周日）/ 右计划（当前清单） ===== */

//进日期页：第一次进来取本周，选中的清单不在了就回到「全部清单」
function enterTodoDateView(){
    if(todoDateWeekStart === ""){
        todoDateWeekStart = todoKeyOfDate(todoWeekMonday(new Date()));
    }
    if(todoDateListId !== "" && !todoListById(todoDateListId)){
        todoDateListId = "";
    }
    renderTodoDatePage();
}

function renderTodoDatePage(){
    renderTodoWeekLabel();
    renderTodoDays();
    renderTodoPlanPick();
    renderTodoPlanList();
}

//顶栏左侧「第 N 周」：按当前查看周（周一）算 ISO 周数
function renderTodoWeekLabel(){
    const monday = todoDateFromKey(todoDateWeekStart);
    document.getElementById("todoWeekPickText").textContent = "第 " + todoIsoWeekNumber(monday) + " 周";
}

//周数下拉：上一周 / 回到本周 / 下一周
function renderTodoWeekMenu(){
    const menu = document.getElementById("todoWeekMenu");
    menu.innerHTML = "";
    [["上一周", -1], ["回到本周", 0], ["下一周", 1]].forEach(function(pair){
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "todoMenuItem";
        btn.dataset.weekOffset = String(pair[1]);
        btn.textContent = pair[0];
        menu.appendChild(btn);
    });
}

//一天里的一条：圆勾 13 + 文字；已完成填蓝加删除线；整行可拖
function buildTodoDayItem(item){
    const row = document.createElement("div");
    row.className = "todoDayItem" + (item.done ? " isDone" : "");
    row.dataset.itemId = item.id;
    row.dataset.dragItem = "1";

    const check = document.createElement("button");
    check.type = "button";
    check.className = "todoDayCheck";
    check.dataset.toggle = "1";
    check.setAttribute("aria-label", item.done ? "取消完成" : "标记完成");

    const text = document.createElement("span");
    text.className = "todoDayText";
    text.textContent = item.title;

    row.appendChild(check);
    row.appendChild(text);
    return row;
}

//左栏：周一 → 周日七组，组头「周几 + 日期块」（今天红底），组下是排到这一天的条目
function renderTodoDays(){
    const wrap = document.getElementById("todoDays");
    wrap.innerHTML = "";
    const monday = todoDateFromKey(todoDateWeekStart);
    const todayKey = todoTodayKey();
    for(let index = 0; index < 7; index++){
        const day = todoAddDays(monday, index);
        const dateKey = todoKeyOfDate(day);
        const group = document.createElement("div");
        group.className = "todoDayGroup" + (dateKey === todayKey ? " isToday" : "");
        group.dataset.date = dateKey;//落点判定用它写 scheduledFor

        const head = document.createElement("div");
        head.className = "todoDayHead";
        const name = document.createElement("span");
        name.className = "todoDayName";
        name.textContent = TODO_WEEKDAYS[index];
        const num = document.createElement("span");
        num.className = "todoDayNum";
        num.textContent = String(day.getDate());
        head.appendChild(name);
        head.appendChild(num);
        group.appendChild(head);

        const list = document.createElement("div");
        list.className = "todoDayItems";
        todoItemsScheduledFor(dateKey).forEach(function(item){
            list.appendChild(buildTodoDayItem(item));
        });
        group.appendChild(list);
        wrap.appendChild(group);
    }
}

//右栏顶部下拉的当前值：全部清单 / 某个清单
function renderTodoPlanPick(){
    const list = todoDateListId === "" ? null : todoListById(todoDateListId);
    document.getElementById("todoPlanPickText").textContent = list ? list.name : "全部清单";
}

//右栏下拉：全部清单 + 每个清单（选中的高亮）
function renderTodoPlanMenu(){
    const menu = document.getElementById("todoPlanMenu");
    menu.innerHTML = "";
    const options = [{ id: "", name: "全部清单" }].concat(todoLists.map(function(list){
        return { id: list.id, name: list.name };
    }));
    options.forEach(function(option){
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "todoMenuItem" + (option.id === todoDateListId ? " active" : "");
        btn.dataset.listId = option.id;
        btn.textContent = option.name;
        menu.appendChild(btn);
    });
}

//右栏要显示的条目：选中清单 → 该清单按 order；全部清单 → 按清单顺序依次接上
function todoDatePlanItems(){
    if(todoDateListId !== ""){
        return todoItemsOfList(todoDateListId);
    }
    const all = [];
    todoLists.forEach(function(list){
        todoItemsOfList(list.id).forEach(function(item){
            all.push(item);
        });
    });
    return all;
}

//右栏条目：5px 圆点 + 文字；已排到某天的圆点变 accent；整行可拖
function buildTodoPlanItem(item){
    const row = document.createElement("div");
    row.className = "todoPlanItem" + (item.scheduledFor === null ? "" : " isScheduled");
    row.dataset.itemId = item.id;
    row.dataset.dragItem = "1";
    const dot = document.createElement("span");
    dot.className = "todoPlanDot";
    const text = document.createElement("span");
    text.className = "todoPlanText";
    text.textContent = item.title;
    row.appendChild(dot);
    row.appendChild(text);
    return row;
}

function renderTodoPlanList(){
    const wrap = document.getElementById("todoPlanList");
    wrap.innerHTML = "";
    const items = todoDatePlanItems();
    if(items.length === 0){
        const empty = document.createElement("div");
        empty.className = "todoPlanEmpty";
        empty.textContent = todoDateListId === "" ? "还没有条目" : "这个清单还没有条目";
        wrap.appendChild(empty);
        return;
    }
    items.forEach(function(item){
        wrap.appendChild(buildTodoPlanItem(item));
    });
}

/* ===== 页内轻提示 ===== */

function showTodoToast(text){
    const toast = document.getElementById("todoToast");
    toast.textContent = text;
    toast.classList.add("show");
    clearTimeout(todoToastTimer);
    todoToastTimer = setTimeout(function(){
        toast.classList.remove("show");
    }, 1800);
}

/* ===== 改完统一重画：清单 / 详情 / 日期页 / 主页小组件 ===== */

//勾选、删条目、排期、取消排期之后都走这里（落库由调用方先做）
function todoAfterChange(){
    renderTodoLists();
    if(todoOpenListId !== "" && document.getElementById("todoDetailView").classList.contains("active")){
        renderTodoDetail();
    }
    if(todoTab === TODO_TAB_DATE){
        renderTodoDays();
        renderTodoPlanList();
    }
    renderHomeTodo();
}

/* ===== 菜单开合 ===== */

//关掉所有下拉；except 传某一个菜单时留它开着
function closeTodoMenus(except){
    ["todoWeekMenu", "todoPlanMenu"].forEach(function(id){
        const menu = document.getElementById(id);
        if(menu && menu !== except){
            menu.classList.remove("show");
        }
    });
}

/* ===== 输入弹窗：新建清单 / 改名 / 加条目共用一个 ===== */

function renderTodoTextHint(text, isError){
    const hint = document.getElementById("todoTextHint");
    hint.textContent = text || "";
    hint.classList.toggle("isError", !!isError);
}

function openTodoTextModal(mode, targetId){
    const title = document.getElementById("todoTextTitle");
    const input = document.getElementById("todoTextInput");
    todoTextMode = mode;
    todoTextTargetId = targetId || "";
    renderTodoTextHint("");
    if(mode === "renameList"){
        const list = todoListById(todoTextTargetId);
        if(!list){
            return;
        }
        title.textContent = "改清单名";
        input.value = list.name;
    }else if(mode === "addItem"){
        if(!todoListById(todoTextTargetId)){
            return;
        }
        title.textContent = "添加条目";
        input.value = "";
    }else{
        todoTextMode = "newList";
        title.textContent = "新建清单";
        input.value = "";
    }
    document.getElementById("todoTextModal").classList.add("show");
    input.focus();
    const end = input.value.length;
    input.setSelectionRange(end, end);//改名时光标落到末尾，接着改
}

function closeTodoTextModal(){
    document.getElementById("todoTextModal").classList.remove("show");
    todoTextMode = "";
    todoTextTargetId = "";
}

//确认：按模式分别新建清单 / 改名 / 加条目；空内容与重名都在弹窗里说一句，不静默失败
async function submitTodoText(){
    const value = document.getElementById("todoTextInput").value.trim();
    const emptyTip = todoTextMode === "addItem" ? "写一条内容吧" : "写一个名字吧";
    if(value === ""){
        renderTodoTextHint(emptyTip, true);
        return;
    }
    if(todoTextMode === "newList"){
        const list = createTodoList(value);
        if(!list){
            renderTodoTextHint("这个名字已经有了", true);
            return;
        }
        closeTodoTextModal();
        await saveTodos();
        renderTodoLists();
        return;
    }
    if(todoTextMode === "renameList"){
        if(!renameTodoList(todoTextTargetId, value)){
            renderTodoTextHint("这个名字已经有了", true);
            return;
        }
        closeTodoTextModal();
        await saveTodos();
        renderTodoLists();//列表页的名字同步
        renderTodoDetail();
        return;
    }
    if(todoTextMode === "addItem"){
        const item = addTodoItem(todoTextTargetId, value);
        if(!item){
            renderTodoTextHint("这个清单不在了", true);
            return;
        }
        closeTodoTextModal();
        await saveTodos();
        renderTodoDetail();
        renderTodoLists();//列表页的计数同步
    }
}

/* ===== 删除确认（删清单 / 删条目共用一颗弹窗） ===== */

function openTodoConfirm(mode, id, title){
    todoConfirmMode = mode;
    todoConfirmTargetId = id;
    document.getElementById("todoConfirmTitle").textContent = title;
    document.getElementById("todoConfirmModal").classList.add("show");
}

function closeTodoConfirm(){
    document.getElementById("todoConfirmModal").classList.remove("show");
    todoConfirmMode = "";
    todoConfirmTargetId = "";
}

//确认删除：删清单连带条目、回清单列表；删条目留在原地重画
async function confirmTodoAction(){
    const mode = todoConfirmMode;
    const id = todoConfirmTargetId;
    closeTodoConfirm();
    if(mode === "deleteList"){
        if(!deleteTodoList(id)){
            return;
        }
        todoOpenListId = "";
        if(todoDateListId === id){
            todoDateListId = "";
        }
        await saveTodos();
        todoAfterChange();
        renderTodoLists();
        showTodoView("list");
        return;
    }
    if(mode === "deleteItem"){
        if(!deleteTodoItem(id)){
            return;
        }
        await saveTodos();
        todoAfterChange();
    }
}

/* ===== 事件 ===== */

//顶栏：返回主页面
document.getElementById("todoBackBtn").addEventListener("click", function(){
    showPage("homePage");
});

//顶栏：两个页签
document.getElementById("todoTabs").addEventListener("click", function(event){
    const btn = event.target.closest(".todoTab");
    if(btn){
        setTodoTab(btn.dataset.tab);
    }
});

//清单列表：点一行进详情
document.getElementById("todoListBoard").addEventListener("click", function(event){
    const row = event.target.closest(".todoListRow");
    if(row){
        openTodoList(row.dataset.id);
    }
});

//清单列表底部：新建清单
document.getElementById("todoListAddBtn").addEventListener("click", function(){
    openTodoTextModal("newList", "");
});

//详情：返回清单列表
document.getElementById("todoDetailBackBtn").addEventListener("click", function(){
    todoOpenListId = "";
    renderTodoLists();
    showTodoView("list");
});

//详情：点清单名改名
document.getElementById("todoDetailName").addEventListener("click", function(){
    openTodoTextModal("renameList", todoOpenListId);
});

//详情：加条目
document.getElementById("todoItemAddBtn").addEventListener("click", function(){
    openTodoTextModal("addItem", todoOpenListId);
});

//详情：删清单（二次确认）
document.getElementById("todoListDeleteBtn").addEventListener("click", function(){
    const list = todoListById(todoOpenListId);
    if(list){
        openTodoConfirm("deleteList", list.id, "删除「" + list.name + "」和里面的条目？");
    }
});

//条目卡：勾选 / 取消 / 删条目；改完立刻落库并重画详情与列表计数
document.getElementById("todoItemCard").addEventListener("click", async function(event){
    const btn = event.target.closest("[data-action]");
    if(!btn){
        return;
    }
    const row = btn.closest(".todoItem");
    if(!row){
        return;
    }
    if(btn.dataset.action === "toggle"){
        toggleTodoItemDone(row.dataset.id);
    }else if(btn.dataset.action === "delete"){
        deleteTodoItem(row.dataset.id);
    }
    await saveTodos();
    todoAfterChange();
});

//输入弹窗：取消 / 点遮罩关闭 / 确认；回车等同确认
document.getElementById("todoTextCancelBtn").addEventListener("click", closeTodoTextModal);
document.getElementById("todoTextModal").addEventListener("click", function(event){
    if(event.target === this){
        closeTodoTextModal();
    }
});
document.getElementById("todoTextConfirmBtn").addEventListener("click", submitTodoText);
document.getElementById("todoTextInput").addEventListener("keydown", function(event){
    if(event.key === "Enter"){
        event.preventDefault();
        submitTodoText();
    }
});

//删除确认弹窗：取消 / 点遮罩关闭 / 确认
document.getElementById("todoConfirmCancelBtn").addEventListener("click", closeTodoConfirm);
document.getElementById("todoConfirmModal").addEventListener("click", function(event){
    if(event.target === this){
        closeTodoConfirm();
    }
});
document.getElementById("todoConfirmOkBtn").addEventListener("click", confirmTodoAction);

/* ===== 日期页：周数下拉 / 清单下拉 ===== */

//周数选择器：点一下开合；菜单里三个选项（上一周 / 回到本周 / 下一周）
document.getElementById("todoWeekPick").addEventListener("click", function(event){
    event.stopPropagation();
    const menu = document.getElementById("todoWeekMenu");
    const willShow = !menu.classList.contains("show");
    closeTodoMenus();
    if(willShow){
        menu.classList.add("show");
    }
});

document.getElementById("todoWeekMenu").addEventListener("click", function(event){
    const btn = event.target.closest(".todoMenuItem");
    if(!btn){
        return;
    }
    const offset = Number(btn.dataset.weekOffset);
    if(offset === 0){
        todoDateWeekStart = todoKeyOfDate(todoWeekMonday(new Date()));//回到本周
    }else{
        todoDateWeekStart = todoKeyOfDate(todoAddDays(todoDateFromKey(todoDateWeekStart), offset * 7));
    }
    closeTodoMenus();
    renderTodoDatePage();
});

//清单下拉：点一下开合；选中哪个清单就只显示它的条目
document.getElementById("todoPlanPick").addEventListener("click", function(event){
    event.stopPropagation();
    renderTodoPlanMenu();
    const menu = document.getElementById("todoPlanMenu");
    const willShow = !menu.classList.contains("show");
    closeTodoMenus();
    if(willShow){
        menu.classList.add("show");
    }
});

document.getElementById("todoPlanMenu").addEventListener("click", function(event){
    const btn = event.target.closest(".todoMenuItem");
    if(!btn){
        return;
    }
    todoDateListId = btn.dataset.listId || "";
    closeTodoMenus();
    renderTodoPlanPick();
    renderTodoPlanList();
});

//点别处收菜单（点下拉本体与菜单内部不关）
document.addEventListener("click", function(event){
    if(event.target.closest("#todoWeekPick, #todoPlanPick, .todoMenu")){
        return;
    }
    closeTodoMenus();
});

/* ===== 日期页：勾选（与清单详情同一套数据） ===== */

document.getElementById("todoDateView").addEventListener("click", async function(event){
    if(todoSuppressClick){
        return;
    }
    const check = event.target.closest(".todoDayCheck");
    if(!check){
        return;
    }
    const row = check.closest("[data-item-id]");
    if(!row){
        return;
    }
    if(!toggleTodoItemDone(row.dataset.itemId)){
        return;
    }
    await saveTodos();
    todoAfterChange();
});

/* ===== 日期页：拖拽排期 ===== */

//拖动浮层：一块跟手的玻璃，pointer-events: none 不挡落点判定
const todoGhostEl = document.createElement("div");
todoGhostEl.id = "todoGhost";
document.body.appendChild(todoGhostEl);

function moveTodoGhost(x, y){
    todoGhostEl.style.left = x + "px";
    todoGhostEl.style.top = y + "px";
}

//落点：左边某一天 / 右栏面板 / 都不是
function todoDropTargetAt(x, y){
    const under = document.elementFromPoint(x, y);
    if(!under){
        return null;
    }
    const day = under.closest(".todoDayGroup");
    if(day){
        return { type: "day", el: day, dateKey: day.dataset.date };
    }
    const plan = under.closest("#todoPlan");
    if(plan){
        return { type: "plan", el: plan };
    }
    return null;
}

//拖动时的高亮：目标那一天铺白；从已排的条目拖回右栏时，面板加 accent 描边
function highlightTodoDropTarget(x, y){
    const target = todoDropTargetAt(x, y);
    document.querySelectorAll(".todoDayGroup.isDrop").forEach(function(el){
        if(!target || target.type !== "day" || el !== target.el){
            el.classList.remove("isDrop");
        }
    });
    if(target && target.type === "day"){
        target.el.classList.add("isDrop");
    }
    const plan = document.getElementById("todoPlan");
    const canCancel = todoDrag && todoDrag.item.scheduledFor !== null;
    plan.classList.toggle("isDrop", !!target && target.type === "plan" && canCancel);
}

function startTodoDrag(){
    todoDrag.active = true;
    todoSuppressClick = true;
    todoGhostEl.textContent = todoDrag.item.title;
    todoGhostEl.classList.add("show");
    todoDrag.sourceEl.classList.add("isDragging");
    moveTodoGhost(todoDrag.x, todoDrag.y);
}

function clearTodoDragVisual(drag){
    todoGhostEl.classList.remove("show");
    document.querySelectorAll(".todoDayGroup.isDrop").forEach(function(el){
        el.classList.remove("isDrop");
    });
    document.getElementById("todoPlan").classList.remove("isDrop");
    if(drag && drag.sourceEl){
        drag.sourceEl.classList.remove("isDragging");
    }
}

//松手：落在某天 → 写 scheduledFor（满 4 条拒绝并提示）；落在右栏 → 取消安排
async function finishTodoDrop(drag, x, y){
    const target = todoDropTargetAt(x, y);
    if(!target){
        return;
    }
    if(target.type === "day"){
        const result = scheduleTodoItem(drag.itemId, target.dateKey);
        if(result === "full"){
            showTodoToast("这一天已经排满 " + TODO_DAY_LIMIT + " 条");
            return;
        }
        if(result !== "ok"){
            return;//same：本来就在这一天，不用动
        }
    }else if(target.type === "plan"){
        if(!unscheduleTodoItem(drag.itemId)){
            return;
        }
        showTodoToast("已取消这一天的安排");
    }else{
        return;
    }
    await saveTodos();
    todoAfterChange();
}

//按下：先当「可能拖 / 可能长按删」，移动超过 6px 转拖拽，撑满 600ms 转删除
document.getElementById("todoDateView").addEventListener("pointerdown", function(event){
    if(event.pointerType === "mouse" && event.button !== 0){
        return;
    }
    const row = event.target.closest("[data-item-id]");
    if(!row){
        return;
    }
    const item = todoItems.find(function(one){
        return one.id === row.dataset.itemId;
    });
    if(!item){
        return;
    }
    clearTimeout(todoPressTimer);
    todoDrag = {
        itemId: item.id,
        item: item,
        sourceEl: row,
        startX: event.clientX,
        startY: event.clientY,
        x: event.clientX,
        y: event.clientY,
        active: false
    };
    todoPressTimer = setTimeout(function(){
        if(!todoDrag || todoDrag.active){
            return;
        }
        const target = todoDrag.item;
        const rowEl = todoDrag.sourceEl;
        todoDrag = null;
        todoSuppressClick = true;//压掉长按后紧跟的 click，别顺手勾上
        rowEl.classList.remove("isDragging");
        openTodoConfirm("deleteItem", target.id, "删除「" + target.title + "」？");
        setTimeout(function(){
            todoSuppressClick = false;
        }, 400);
    }, TODO_PRESS_MS);
});

document.addEventListener("pointermove", function(event){
    if(!todoDrag){
        return;
    }
    todoDrag.x = event.clientX;
    todoDrag.y = event.clientY;
    if(!todoDrag.active){
        if(Math.abs(event.clientX - todoDrag.startX) < TODO_DRAG_THRESHOLD
            && Math.abs(event.clientY - todoDrag.startY) < TODO_DRAG_THRESHOLD){
            return;//还没到拖的距离：先不动
        }
        clearTimeout(todoPressTimer);
        startTodoDrag();
    }
    moveTodoGhost(event.clientX, event.clientY);
    highlightTodoDropTarget(event.clientX, event.clientY);
});

document.addEventListener("pointerup", function(event){
    if(!todoDrag){
        return;
    }
    clearTimeout(todoPressTimer);
    const drag = todoDrag;
    todoDrag = null;
    if(!drag.active){
        return;//没拖：交给 click 处理勾选
    }
    clearTodoDragVisual(drag);
    finishTodoDrop(drag, event.clientX, event.clientY);
    setTimeout(function(){
        todoSuppressClick = false;//拖完紧接着那一次 click 要压掉，之后再放开
    }, 0);
});

document.addEventListener("pointercancel", function(){
    if(!todoDrag){
        return;
    }
    clearTimeout(todoPressTimer);
    const drag = todoDrag;
    todoDrag = null;
    clearTodoDragVisual(drag);
});

//前台恢复 / 每分钟巡检：发现跨天就把小组件的周数与日期刷新
document.addEventListener("visibilitychange", function(){
    if(!document.hidden){
        refreshHomeTodoByDay();
    }
});
setInterval(refreshHomeTodoByDay, TODO_DAY_TICK);

//周数下拉的三个选项建一次就够（文案固定）
renderTodoWeekMenu();
