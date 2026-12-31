//3.4 待办（第一轮：底座 + 清单页；3.41 第二轮：日期页 + 拖拽）
//数据落在 todos 仓库的 "all" 键，一份载荷同时装清单与条目：
//  清单 { id, name, createdAt }——createdAt 是 ISO 字符串，同 reminders 的写法
//  条目 { id, listId, title, done, doneAt, scheduledFor, order }
//   scheduledFor 是 "YYYY-MM-DD" 或 null：3.41 起由日期页拖拽写值，null = 还没排给哪一天
//   order 是同一清单内的排序号（从 0 起），读库时按 order 排好并重新编号，脏数据也不会乱序
//这里只管数据：读 / 写 / 增删改 / 排期 / 取某清单或某天的条目；界面在 js/pages/todo.js
const TODO_STORE = "todos";//IndexedDB 仓库名，DB_STORES 与 BACKUP_STORES 各同步一行
const TODO_KEY = "all";
const TODO_DAY_LIMIT = 4;//同一天最多 4 条未完成：勾掉的算完成，不再占位（小组件补位就靠这条）

let todoLists = [];//内存清单数组：界面直接读它，改完调 saveTodos 落库
let todoItems = [];//内存条目数组：同上（跨清单放在一起，按 listId 归属）
let todosLoaded = false;//是否已经从库里读过（与信件 / 碎片同一套懒加载标记）

/* ===== 小工具 ===== */

//清单 / 条目的唯一 id：时间 + 随机，够一天里点几百次不撞
function todoNewId(prefix){
    return prefix + "_" + Date.now().toString(36) + Math.random().toString(36).slice(2,7);
}

//本地日期键 YYYY-MM-DD：按本地时区算，不用 toISOString（那是 UTC，会差一天）
function todoTodayKey(){
    const now = new Date();
    return now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0") + "-" + String(now.getDate()).padStart(2, "0");
}

//"YYYY-MM-DD" 才算合法日期键，其余（含空串 / 脏数据）一律当 null = 没安排日期
function todoNormalizeDateKey(value){
    const text = typeof value === "string" ? value.trim() : "";
    return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null;
}

/* ===== 规整：读库 / 导入共用 ===== */

//整份待办库规整：补齐 id、丢掉空名与孤儿条目（listId 对不上任何清单）、
//每个清单内的条目按 order 排好并从 0 重新编号
function normalizeTodoStore(raw){
    const data = raw && typeof raw === "object" ? raw : {};
    const usedListId = {};
    const lists = [];
    (Array.isArray(data.lists) ? data.lists : []).forEach(function(item){
        if(!item || typeof item !== "object"){
            return;
        }
        const name = typeof item.name === "string" ? item.name.trim() : "";
        if(name === ""){
            return;
        }
        let id = typeof item.id === "string" && item.id !== "" ? item.id : "";
        if(id === "" || usedListId[id]){
            id = todoNewId("tl");
        }
        usedListId[id] = true;
        lists.push({
            id: id,
            name: name,
            createdAt: typeof item.createdAt === "string" && item.createdAt !== "" ? item.createdAt : new Date().toISOString()
        });
    });

    const usedItemId = {};
    const items = [];
    (Array.isArray(data.items) ? data.items : []).forEach(function(item, index){
        if(!item || typeof item !== "object"){
            return;
        }
        const listId = typeof item.listId === "string" ? item.listId : "";
        if(!usedListId[listId]){
            return;//清单不在（被删了 / 文件里缺这张清单）：条目就丢掉，别留孤儿
        }
        const title = typeof item.title === "string" ? item.title.trim() : "";
        if(title === ""){
            return;
        }
        let id = typeof item.id === "string" && item.id !== "" ? item.id : "";
        if(id === "" || usedItemId[id]){
            id = todoNewId("ti");
        }
        usedItemId[id] = true;
        const done = !!item.done;
        items.push({
            id: id,
            listId: listId,
            title: title,
            done: done,
            doneAt: done && typeof item.doneAt === "string" && item.doneAt !== "" ? item.doneAt : null,
            scheduledFor: todoNormalizeDateKey(item.scheduledFor),
            order: typeof item.order === "number" && isFinite(item.order) ? item.order : index
        });
    });

    //每个清单内按 order 排一遍，再把 order 压成 0、1、2……：外部改过的脏序号也能对齐
    lists.forEach(function(list){
        const own = items.filter(function(item){
            return item.listId === list.id;
        }).sort(function(a, b){
            return a.order - b.order;
        });
        own.forEach(function(item, index){
            item.order = index;
        });
    });
    //条目整体按「清单内顺序」重排：读取方（备份 / 界面）拿到的就是排好的
    const ordered = [];
    lists.forEach(function(list){
        items.filter(function(item){
            return item.listId === list.id;
        }).sort(function(a, b){
            return a.order - b.order;
        }).forEach(function(item){
            ordered.push(item);
        });
    });
    return { lists: lists, items: ordered };
}

//整份待办库落进内存：启动读库与导入后都走这里
function applyTodoStore(raw){
    const data = normalizeTodoStore(raw);
    todoLists = data.lists;
    todoItems = data.items;
    todosLoaded = true;
}

async function loadTodosOnce(){
    if(todosLoaded){
        return;
    }
    const saved = await loadData(TODO_STORE, TODO_KEY);
    applyTodoStore(saved);
}

//落库：整份写回 "all" 键（键值结构，老库直接写入新键，不需要额外键）
async function saveTodos(){
    await saveData(TODO_STORE, TODO_KEY, todoStorePayload());
}

//备份 / 导入用：整份待办库
function todoStorePayload(){
    return { lists: todoLists, items: todoItems };
}

/* ===== 读：清单 / 条目 ===== */

function todoListById(id){
    return todoLists.find(function(list){
        return list.id === id;
    }) || null;
}

//某个清单下的条目，按 order 从小到大（返回副本，调用方排序不影响内存）
function todoItemsOfList(listId){
    return todoItems.filter(function(item){
        return item.listId === listId;
    }).sort(function(a, b){
        return a.order - b.order;
    });
}

//清单的 已完成 / 总数：清单页与详情页头部都用它
function todoCountsOfList(listId){
    let done = 0;
    let total = 0;
    todoItems.forEach(function(item){
        if(item.listId !== listId){
            return;
        }
        total++;
        if(item.done){
            done++;
        }
    });
    return { done: done, total: total };
}

//某一天安排到的条目（日期页 / 主页小组件用）：scheduledFor === dateKey，按清单内顺序
function todoItemsScheduledFor(dateKey){
    const target = todoNormalizeDateKey(dateKey);
    if(target === null){
        return [];
    }
    return todoItems.filter(function(item){
        return item.scheduledFor === target;
    }).sort(function(a, b){
        return a.order - b.order;
    });
}

//某天已经占位的条数：只数还没勾掉的（3.41 的规则：同一天最多 4 条未完成）
function todoScheduledPendingCount(dateKey){
    const target = todoNormalizeDateKey(dateKey);
    if(target === null){
        return 0;
    }
    let count = 0;
    todoItems.forEach(function(item){
        if(item.scheduledFor === target && !item.done){
            count++;
        }
    });
    return count;
}

//把条目排到某一天：返回 ok / same（本来就在那天）/ full（那天已满 4 条）/ missing（没这条）
//只改 scheduledFor，不动 order——清单里的先后不被拖拽打乱
function scheduleTodoItem(id, dateKey){
    const item = todoItems.find(function(one){
        return one.id === id;
    });
    const target = todoNormalizeDateKey(dateKey);
    if(!item || target === null){
        return "missing";
    }
    if(item.scheduledFor === target){
        return "same";
    }
    if(!item.done && todoScheduledPendingCount(target) >= TODO_DAY_LIMIT){
        return "full";
    }
    item.scheduledFor = target;
    return "ok";
}

//拖回右栏 = 取消排期（只清 scheduledFor，条目本身留着）
function unscheduleTodoItem(id){
    const item = todoItems.find(function(one){
        return one.id === id;
    });
    if(!item || item.scheduledFor === null){
        return false;
    }
    item.scheduledFor = null;
    return true;
}

//清单名是否已经存在；exceptId 用于改名时排除自己
function todoListNameExist(name, exceptId){
    return todoLists.some(function(list){
        return list.id !== exceptId && list.name === name;
    });
}

/* ===== 增删改：只改内存，调用方改完自己落库 + 重画 ===== */

//新建清单：空名 / 重名返回 null（界面据此提示，不静默吞掉）
function createTodoList(name){
    const trimmed = String(name || "").trim();
    if(trimmed === "" || todoListNameExist(trimmed, "")){
        return null;
    }
    const list = { id: todoNewId("tl"), name: trimmed, createdAt: new Date().toISOString() };
    todoLists.push(list);
    return list;
}

//清单改名：空名 / 重名返回 false
function renameTodoList(id, name){
    const list = todoListById(id);
    const trimmed = String(name || "").trim();
    if(!list || trimmed === "" || todoListNameExist(trimmed, id)){
        return false;
    }
    list.name = trimmed;
    return true;
}

//删清单：连同它的条目一起删掉（条目离开清单就没有归属了）
function deleteTodoList(id){
    const before = todoLists.length;
    todoLists = todoLists.filter(function(list){
        return list.id !== id;
    });
    if(todoLists.length === before){
        return false;
    }
    todoItems = todoItems.filter(function(item){
        return item.listId !== id;
    });
    return true;
}

//加条目：落在清单末尾（order = 现有最大 + 1），空内容或清单不存在返回 null
function addTodoItem(listId, title){
    const list = todoListById(listId);
    const trimmed = String(title || "").trim();
    if(!list || trimmed === ""){
        return null;
    }
    const own = todoItemsOfList(listId);
    const order = own.length === 0 ? 0 : own[own.length - 1].order + 1;
    const item = {
        id: todoNewId("ti"),
        listId: listId,
        title: trimmed,
        done: false,
        doneAt: null,
        scheduledFor: null,
        order: order
    };
    todoItems.push(item);
    return item;
}

//勾选 / 取消勾选：完成时记下 doneAt，取消时清空
function toggleTodoItemDone(id){
    const item = todoItems.find(function(one){
        return one.id === id;
    });
    if(!item){
        return null;
    }
    item.done = !item.done;
    item.doneAt = item.done ? new Date().toISOString() : null;
    return item;
}

function deleteTodoItem(id){
    const before = todoItems.length;
    todoItems = todoItems.filter(function(item){
        return item.id !== id;
    });
    return todoItems.length !== before;
}

/* ===== 导入：同 id 覆盖、新 id 追加 ===== */

//把备份里的待办并进内存：清单与条目都按 id 判断，同 id 整条覆盖、没见过的追加；
//返回各类处理条数，导入统计窗用。写完内存后调用方 saveTodos + 重画
function mergeTodoBackup(raw){
    const incoming = normalizeTodoStore(raw);
    const summary = { lists: 0, items: 0 };
    const listIndex = {};
    todoLists.forEach(function(list, index){
        listIndex[list.id] = index;
    });
    incoming.lists.forEach(function(list){
        if(listIndex[list.id] !== undefined){
            todoLists[listIndex[list.id]] = list;
        }else{
            listIndex[list.id] = todoLists.length;
            todoLists.push(list);
        }
        summary.lists++;
    });
    const itemIndex = {};
    todoItems.forEach(function(item, index){
        itemIndex[item.id] = index;
    });
    incoming.items.forEach(function(item){
        if(itemIndex[item.id] !== undefined){
            todoItems[itemIndex[item.id]] = item;
        }else{
            itemIndex[item.id] = todoItems.length;
            todoItems.push(item);
        }
        summary.items++;
    });
    return summary;
}
