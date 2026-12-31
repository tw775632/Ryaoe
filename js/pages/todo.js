//3.4 待办页（第一轮：底座 + 清单页；日期页与拖拽下一轮）
//顶栏两个页签「日期 / 清单」：本轮只做清单（清单列表 → 清单详情），日期页只放一句占位
//清单详情：方框勾选条目（完成变淡带删除线）、顶部清单名与计数、加条目 / 点名字改名 / 删条目 / 删清单
//主页第三行的待办小组件也由这里渲染：左列周数 + 日期跟着当天走，右列是今天的前 4 条
//数据读写与 CRUD 全在 js/features/todo-store.js
const TODO_TAB_DATE = "date";
const TODO_TAB_LIST = "list";
const TODO_HOME_EMPTY = "还没有安排今天的任务";//主页小组件右列空态（本轮 scheduledFor 还是 null，默认就是这行）
const TODO_HOME_MAX = 4;//主页小组件最多四条
const TODO_DAY_TICK = 60000;//跨天巡检间隔：一分钟看一次本地日期有没有变

let todoTab = TODO_TAB_LIST;//当前页签
let todoOpenListId = "";//空串 = 停在清单列表，否则是当前打开的清单 id
let todoTextMode = "";//输入弹窗模式：newList / renameList / addItem
let todoTextTargetId = "";//输入弹窗对应的清单 id（renameList / addItem 用）
let todoDeleteListId = "";//待确认删除的清单 id
let todoHomeDayKey = "";//上次渲染小组件时的本地日期，用来发现跨天

/* ===== 日期小工具 ===== */

//Date → YYYY.MM.DD（小组件日期小字）
function todoDotDate(date){
    return date.getFullYear() + "." + String(date.getMonth() + 1).padStart(2, "0") + "." + String(date.getDate()).padStart(2, "0");
}

//ISO 周数：先把日期挪到本周四，再和当年第一个周四比差值（2026-12-31 → 第 52 周）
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

//小组件：左列周数 / 日期按当天算，右列取 scheduledFor === 今天 的前四条，没有就一行空态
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
    const items = todoItemsScheduledFor(todoHomeDayKey).slice(0, TODO_HOME_MAX);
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
}

//跨天：本地日期换了就重算周数与日期，不用退出重进
function refreshHomeTodoByDay(){
    if(todoTodayKey() !== todoHomeDayKey){
        renderHomeTodo();
    }
}

/* ===== 页签与视图切换 ===== */

//页签选中态：与 data-tab 对齐
function applyTodoTabUI(){
    document.querySelectorAll("#todoTabs .todoTab").forEach(function(btn){
        btn.classList.toggle("active", btn.dataset.tab === todoTab);
    });
}

//三个视图只显示一个：清单列表 / 清单详情 / 日期占位
function showTodoView(name){
    document.getElementById("todoListView").classList.toggle("active", name === "list");
    document.getElementById("todoDetailView").classList.toggle("active", name === "detail");
    document.getElementById("todoDateView").classList.toggle("active", name === "date");
}

//切页签：日期页只切占位；回清单页一律回到清单列表（不保留上次打开的详情）
function setTodoTab(tab){
    todoTab = tab === TODO_TAB_DATE ? TODO_TAB_DATE : TODO_TAB_LIST;
    applyTodoTabUI();
    if(todoTab === TODO_TAB_DATE){
        showTodoView("date");
        return;
    }
    todoOpenListId = "";
    renderTodoLists();
    showTodoView("list");
}

//进待办页（showPage("todoPage") 调）：回到「清单」页签的清单列表
function enterTodoPage(){
    todoTab = TODO_TAB_LIST;
    todoOpenListId = "";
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

/* ===== 删除确认 ===== */

function openTodoDeleteConfirm(){
    const list = todoListById(todoOpenListId);
    if(!list){
        return;
    }
    todoDeleteListId = list.id;
    document.getElementById("todoConfirmTitle").textContent = "删除「" + list.name + "」和里面的条目？";
    document.getElementById("todoConfirmModal").classList.add("show");
}

function closeTodoDeleteConfirm(){
    document.getElementById("todoConfirmModal").classList.remove("show");
    todoDeleteListId = "";
}

//确认删除：清单与它的条目一起删，回清单列表
async function confirmTodoDelete(){
    const id = todoDeleteListId;
    closeTodoDeleteConfirm();
    if(!deleteTodoList(id)){
        return;
    }
    todoOpenListId = "";
    await saveTodos();
    renderTodoLists();
    showTodoView("list");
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
document.getElementById("todoListDeleteBtn").addEventListener("click", openTodoDeleteConfirm);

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
    renderTodoDetail();
    renderTodoLists();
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
document.getElementById("todoConfirmCancelBtn").addEventListener("click", closeTodoDeleteConfirm);
document.getElementById("todoConfirmModal").addEventListener("click", function(event){
    if(event.target === this){
        closeTodoDeleteConfirm();
    }
});
document.getElementById("todoConfirmOkBtn").addEventListener("click", confirmTodoDelete);

//前台恢复 / 每分钟巡检：发现跨天就把小组件的周数与日期刷新
document.addEventListener("visibilitychange", function(){
    if(!document.hidden){
        refreshHomeTodoByDay();
    }
});
setInterval(refreshHomeTodoByDay, TODO_DAY_TICK);
