//4.2 提醒 app 数据层：reminders 仓库（"all" 提醒事项 / "switches" 系统通知开关 / "copies" 系统通知文案）
//到点判定与调度接口都在这里；到点推送走 reminderNotifyHook → 云端调度登记（js/features/peer-push.js）
const REMINDER_STORE = "reminders";
const REMINDER_ITEMS_KEY = "all";
const REMINDER_SWITCH_KEY = "switches";
const REMINDER_COPIES_KEY = "copies";
//系统通知七个内置绑定项：key 与 switches 里的一一对应（3.37 起补查岗三条）
const REMINDER_SWITCH_KEYS = ["letterSent","letterReceived","message","call","inspectionReport","inspectionCheck","inspectionMissing"];
const DEFAULT_REMINDER_SWITCHES = {letterSent:true, letterReceived:true, message:true, call:true, inspectionReport:true, inspectionCheck:true, inspectionMissing:true};
//系统通知的全部条目 key（前七个可开关，后四个预留）——copies 按这个顺序建空数组
const REMINDER_NOTICE_KEYS = ["letterSent","letterReceived","message","call","inspectionReport","inspectionCheck","inspectionMissing","anniversaryNear","holiday","dailySummary","todoPending"];
//重复三档
const REMINDER_REPEAT_NONE = "none";
const REMINDER_REPEAT_DAILY = "daily";
const REMINDER_REPEAT_WEEKLY = "weekly";
const REMINDER_WEEKDAY_TEXT = ["周日","周一","周二","周三","周四","周五","周六"];
const REMINDER_TICK_MS = 30000;//30 秒查一次到点：误差足够小，也不至于太耗电

let reminderTimer = null;//调度定时器：只起一次
let reminderTickBound = false;//回到前台补查一次，只绑一次

function newReminderId(){
    return "rm_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2,6);
}
function newReminderCopyId(){
    return "rc_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2,6);
}

//本地日期键 YYYY-MM-DD
function reminderDateKey(date){
    return date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0") + "-" + String(date.getDate()).padStart(2, "0");
}
//YYYY-MM-DD → 本地 0 点的 Date；格式不对返回 null
function reminderParseDateKey(key){
    if(!/^\d{4}-\d{2}-\d{2}$/.test(String(key || ""))){
        return null;
    }
    const parts = String(key).split("-");
    const date = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    return isNaN(date.getTime()) ? null : date;
}
//按天顺延日期键：跨月 / 闰年交给 Date 自己算
function reminderShiftDateKey(key, days){
    const date = reminderParseDateKey(key);
    if(!date){
        return key;
    }
    date.setDate(date.getDate() + days);
    return reminderDateKey(date);
}
//该年月实际天数（闰年 2 月自动 29）
function reminderDaysInMonth(year, month){
    return new Date(year, month, 0).getDate();
}
//HH:MM 合法性
function isReminderClock(text){
    return /^\d{2}:\d{2}$/.test(String(text || ""));
}

//系统通知开关规整：只认布尔值，缺项补默认（老库 / 老备份没有这个键时回落全开）
function normalizeReminderSwitches(raw){
    const result = Object.assign({}, DEFAULT_REMINDER_SWITCHES);
    if(raw && typeof raw === "object"){
        REMINDER_SWITCH_KEYS.forEach(function(key){
            if(typeof raw[key] === "boolean"){
                result[key] = raw[key];
            }
        });
    }
    return result;
}

//系统通知文案规整：换行原样保留（缩进就是层级），只去掉首尾空行与结尾空白；同一 key 内按文字去重
function normalizeReminderCopyItem(raw){
    if(!raw || typeof raw !== "object"){
        return null;
    }
    const text = String(raw.text || "")
        .replace(/\r\n/g, "\n")
        .replace(/^(?:[ \t]*\n)+/, "")
        .replace(/\s+$/, "");
    if(text.trim() === ""){
        return null;
    }
    return {
        id: typeof raw.id === "string" && raw.id !== "" ? raw.id : newReminderCopyId(),
        text: text,
    };
}
function normalizeReminderCopies(raw){
    const result = {};
    REMINDER_NOTICE_KEYS.forEach(function(key){
        const source = raw && Array.isArray(raw[key]) ? raw[key] : [];
        const list = [];
        const seen = {};
        source.forEach(function(entry){
            const item = normalizeReminderCopyItem(entry);
            if(!item || seen[item.text]){
                return;
            }
            seen[item.text] = true;
            list.push(item);
        });
        result[key] = list;
    });
    return result;
}

//一条提醒规整：文字必须非空；日期 / 时间 / 重复坏值各回落默认
function normalizeReminderItem(raw){
    if(!raw || typeof raw !== "object"){
        return null;
    }
    const text = String(raw.text || "").trim();
    if(text === ""){
        return null;
    }
    let repeat = REMINDER_REPEAT_NONE;
    if(raw.repeat === REMINDER_REPEAT_DAILY){
        repeat = REMINDER_REPEAT_DAILY;
    }else if(raw.repeat === REMINDER_REPEAT_WEEKLY){
        repeat = REMINDER_REPEAT_WEEKLY;
    }
    return {
        id: typeof raw.id === "string" && raw.id !== "" ? raw.id : newReminderId(),
        text: text,
        date: reminderParseDateKey(raw.date) ? String(raw.date) : reminderDateKey(new Date()),
        time: isReminderClock(raw.time) ? String(raw.time) : "09:00",
        repeat: repeat,
        createdAt: typeof raw.createdAt === "string" && raw.createdAt !== "" ? raw.createdAt : new Date().toISOString(),
        firedAt: typeof raw.firedAt === "string" ? raw.firedAt : "",
        lastFiredAt: typeof raw.lastFiredAt === "string" ? raw.lastFiredAt : "",
    };
}

//懒加载：与信件 / 碎片同一套，读过就不再回库
async function loadRemindersOnce(){
    if(remindersLoaded){
        return;
    }
    const savedItems = await loadData(REMINDER_STORE, REMINDER_ITEMS_KEY);
    remindersData = Array.isArray(savedItems) ? savedItems.map(normalizeReminderItem).filter(Boolean) : [];
    const savedSwitches = await loadData(REMINDER_STORE, REMINDER_SWITCH_KEY);
    reminderSwitches = normalizeReminderSwitches(savedSwitches);
    const savedCopies = await loadData(REMINDER_STORE, REMINDER_COPIES_KEY);
    reminderCopies = normalizeReminderCopies(savedCopies);
    remindersLoaded = true;
}

async function saveReminders(){
    return saveData(REMINDER_STORE, REMINDER_ITEMS_KEY, remindersData);
}
async function saveReminderSwitches(){
    return saveData(REMINDER_STORE, REMINDER_SWITCH_KEY, reminderSwitches);
}
async function saveReminderCopies(){
    return saveData(REMINDER_STORE, REMINDER_COPIES_KEY, reminderCopies);
}

//某条系统通知的文案列表（没有就是空数组）
function systemNoticeCopies(key){
    return Array.isArray(reminderCopies[key]) ? reminderCopies[key] : [];
}
//推送时从该条目的文案里随机取一条；没有文案返回空串（第二步接推送时调这里）
function pickSystemNoticeCopy(key){
    const list = systemNoticeCopies(key);
    if(list.length === 0){
        return "";
    }
    return list[Math.floor(Math.random() * list.length)].text;
}

//到点时刻：日期 + 时间拼成本地时间；解析不出来返回 null
function reminderDueDate(item){
    const date = reminderParseDateKey(item && item.date);
    if(!date || !isReminderClock(item.time)){
        return null;
    }
    const clock = String(item.time).split(":");
    date.setHours(Number(clock[0]), Number(clock[1]), 0, 0);
    return date;
}

//重复情况的文字：不重复 / 每天重复 / 每周五重复
function reminderRepeatText(item){
    if(item.repeat === REMINDER_REPEAT_DAILY){
        return "每天重复";
    }
    if(item.repeat === REMINDER_REPEAT_WEEKLY){
        const date = reminderParseDateKey(item.date);
        return (date ? "每" + REMINDER_WEEKDAY_TEXT[date.getDay()] + "重复" : "每周重复");
    }
    return "不重复";
}
//日期时间文字：2026年12月30日 18:30
function reminderWhenText(item){
    const date = reminderParseDateKey(item.date);
    if(!date){
        return item.time;
    }
    return date.getFullYear() + "年" + (date.getMonth() + 1) + "月" + date.getDate() + "日 " + item.time;
}
//展开后显示的那一行：文字 / 重复情况 / 日期时间
function reminderRuleLine(item){
    return item.text + " / " + reminderRepeatText(item) + " / " + reminderWhenText(item);
}

//列表用：未触发的排前面，按到点时间从早到晚；已触发的（不重复）不在列表出现
function activeReminders(){
    return remindersData.filter(function(item){
        return item && !item.firedAt;
    }).sort(function(a,b){
        const da = reminderDueDate(a);
        const db = reminderDueDate(b);
        return (da ? da.getTime() : 0) - (db ? db.getTime() : 0);
    });
}

//到点判定：重复项顺延到下一次（补算关闭期间漏掉的多次），不重复项标记已触发后隐藏
//返回本次是否有改动（有改动才落库）
async function settleDueReminders(){
    const now = new Date();
    let changed = false;
    const settled = [];//到点处理过的条目：落库后统一同步云端（顺延后的新时间 / 一次性的注销）
    remindersData.forEach(function(item){
        if(!item || item.firedAt){
            return;
        }
        const due = reminderDueDate(item);
        if(!due || due.getTime() > now.getTime()){
            return;
        }
        item.lastFiredAt = now.toISOString();
        if(item.repeat === REMINDER_REPEAT_DAILY || item.repeat === REMINDER_REPEAT_WEEKLY){
            const step = item.repeat === REMINDER_REPEAT_DAILY ? 1 : 7;
            let guard = 0;//关闭很久时一次补算：最多顺延 1000 次，别死循环
            while(guard < 1000){
                const next = reminderDueDate(item);
                if(!next || next.getTime() > now.getTime()){
                    break;
                }
                item.date = reminderShiftDateKey(item.date, step);
                guard++;
            }
        }else{
            item.firedAt = item.lastFiredAt;//不重复：标记已触发，列表里隐藏，数据仍保留
        }
        changed = true;
        settled.push(item);
    });
    if(!changed){
        return false;
    }
    await saveReminders();
    //顺延后的新时间重新登记；一次性的注销云端那条（两边都以「推进后的时间」为准，不会差一次）
    settled.forEach(function(item){
        reminderNotifyHook(item);
    });
    if(typeof refreshReminderPageIfActive === "function"){
        refreshReminderPageIfActive();
    }
    return true;
}

//云端登记的到点时刻：本地日期 + 时间 → UTC 毫秒；算不出来返回 0
function reminderDueTimestamp(item){
    const due = reminderDueDate(item);
    return due ? due.getTime() : 0;
}

//登记内容：通用调度对象（id / 类型 / 到点 / 重复 / 标题正文 / 类型自己的附加字段）
//重复规则同时进 repeat（Worker 推进用）与 extra（该类型自己的数据），Worker 不解析 extra
function reminderScheduleJob(item){
    return {
        id: item.id,
        type: "reminder",
        dueAt: reminderDueTimestamp(item),
        repeat: item.repeat,
        title: "提醒",
        body: item.text,
        extra: {repeat:item.repeat, date:item.date, time:item.time},
    };
}

//到点通知的唯一出口：新增 / 编辑 / 到点顺延都登记，删除则注销（action = "delete"）
//没开推送或没订阅时由 peerPushScheduleSave 自己跳过并留状态，这里不报错
function reminderNotifyHook(item, action){
    if(!item || !item.id){
        return;
    }
    if(typeof peerPushScheduleSave !== "function" || typeof peerPushScheduleDelete !== "function"){
        return;//推送模块没加载：提醒本身照常工作
    }
    if(action === "delete" || item.firedAt){
        return peerPushScheduleDelete(item.id);
    }
    if(reminderDueTimestamp(item) <= 0){
        return;
    }
    return peerPushScheduleSave(reminderScheduleJob(item));
}

//全量登记一次：老数据、离线期间登记失败的、以及启动 / 刚开推送时补齐
//已过点的分两种：一次性已触发（firedAt 有值）与时间不完整——都留一个状态码给云朵图标看，不去登记
async function syncRemindersToCloud(){
    let attempted = 0;
    let expired = 0;
    const pending = [];
    remindersData.forEach(function(item){
        if(!item || !item.id){
            return;
        }
        if(item.firedAt){
            expired++;
            if(typeof peerPushCloudStateSet === "function"){
                peerPushCloudStateSet(item.id, "expired", "fired");
            }
            return;
        }
        if(reminderDueTimestamp(item) <= 0){
            if(typeof peerPushCloudStateSet === "function"){
                peerPushCloudStateSet(item.id, "failed", "bad-time");
            }
            return;
        }
        pending.push(item);
    });
    for(const item of pending){
        await reminderNotifyHook(item);
        attempted++;
    }
    return {attempted:attempted, expired:expired};
}

//调度：启动查一次，之后每 30 秒查一次；回到前台补查一次（后台定时器可能被节流）
function startReminderScheduler(){
    if(reminderTimer){
        return;
    }
    settleDueReminders().then(function(){
        return syncRemindersToCloud();//到点处理后把剩下的也都登记一次，云端与本地对齐
    }).catch(function(error){
        console.warn("提醒到点检查失败", error);
    });
    reminderTimer = setInterval(function(){
        settleDueReminders().catch(function(error){
            console.warn("提醒到点检查失败", error);
        });
    }, REMINDER_TICK_MS);
    if(!reminderTickBound){
        reminderTickBound = true;
        document.addEventListener("visibilitychange", function(){
            if(document.visibilityState === "visible"){
                settleDueReminders().catch(function(){});
            }
        });
    }
}

//备份 / 导出用：提醒事项 + 开关 + 系统通知文案一起带走
function reminderBackupPayload(){
    return {items:remindersData, switches:reminderSwitches, copies:reminderCopies};
}

//导入用：提醒按 id 去重合并；开关只覆盖文件里出现的键；文案按文字去重并集
async function mergeReminderBackup(raw){
    let itemsAdded = 0;
    let switchesChanged = 0;
    let copiesAdded = 0;
    if(raw && typeof raw === "object"){
        if(Array.isArray(raw.items)){
            raw.items.forEach(function(entry){
                const item = normalizeReminderItem(entry);
                if(!item){
                    return;
                }
                const exist = remindersData.some(function(old){
                    return old && old.id === item.id;
                });
                if(exist){
                    return;
                }
                remindersData.push(item);
                itemsAdded++;
            });
        }
        if(raw.switches && typeof raw.switches === "object"){
            REMINDER_SWITCH_KEYS.forEach(function(key){
                if(typeof raw.switches[key] === "boolean" && reminderSwitches[key] !== raw.switches[key]){
                    reminderSwitches[key] = raw.switches[key];
                    switchesChanged++;
                }
            });
        }
        if(raw.copies && typeof raw.copies === "object"){
            const incomingCopies = normalizeReminderCopies(raw.copies);
            REMINDER_NOTICE_KEYS.forEach(function(key){
                const target = systemNoticeCopies(key);
                incomingCopies[key].forEach(function(copy){
                    const exist = target.some(function(old){
                        return old.text === copy.text;
                    });
                    if(exist){
                        return;
                    }
                    target.push({id:newReminderCopyId(), text:copy.text});//id 重发一份，避免与来源设备撞号
                    copiesAdded++;
                });
                reminderCopies[key] = target;
            });
        }
    }
    if(itemsAdded > 0){
        await saveReminders();
    }
    if(switchesChanged > 0){
        await saveReminderSwitches();
    }
    if(copiesAdded > 0){
        await saveReminderCopies();
    }
    return {items:itemsAdded, switches:switchesChanged, copies:copiesAdded};
}
