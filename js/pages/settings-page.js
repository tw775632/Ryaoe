//每个设置项的步长与可点范围；范围之外仍由 normalizeSettings 兜底
const settingSteps = {
    waitSeconds: {step:0.5, min:0,  max:10},
    questionWaitSeconds: {step:1, min:3, max:60},//2.75 提问等待：3–60 秒，步长 1 秒
    minDelay:    {step:0.5, min:0,  max:60},
    maxDelay:    {step:0.5, min:0,  max:60},
};

//把当前设置写到标签页上的数字里：只改显示，不触发保存
function renderSettingsForm(){
    document.getElementById("minDelayInput").value = appSettings.minDelay;
    document.getElementById("maxDelayInput").value = appSettings.maxDelay;
    document.getElementById("waitValue").textContent = appSettings.waitSeconds;
    document.getElementById("questionWaitValue").textContent = appSettings.questionWaitSeconds;//2.75 提问等待时间
    renderDisplayCopy();//设置页与按钮上的显示名
    renderTypingState();//顶栏与提示条上的显示名
    renderKeepAliveSwitch();//2.59 系统页开关跟着设置回填（刷新 / 导入后一致）
    renderNotificationRow();//2.6 系统页「消息通知」的状态文字跟着权限回填
    renderLetterReminderRow();//2.61 聊天页「提醒寄信」的时间跟着设置回填
    renderDndRow();//2.852 通用页「免打扰时间」的区间跟着设置回填
}

//点一次加减：算新值 -> normalizeSettings 校正（最快≤最慢）-> 回填 -> 立刻存
async function changeSetting(key,delta){
    const rule = settingSteps[key];
    if(!rule){//2.75 防御：没有配置步长的键直接忽略，别让误绑的 .stepBtn 报 TypeError
        return;
    }
    //如果用户正在改的这项是速度框，以框里的当前值作为基数，避免加减和输入互相覆盖
    const liveValue = key === "minDelay" || key === "maxDelay"
        ? document.getElementById(key + "Input").value
        : null;
    const current = liveValue !== null
        ? Number(liveValue)
        : Number(appSettings[key]);
    const base = isNaN(current) ? rule.min : current;
    const next = Math.min(rule.max, Math.max(rule.min, base + delta * rule.step));
    const merged = Object.assign({},appSettings);//复制一份，让 normalize 返回新对象
    merged[key] = next;
    appSettings = normalizeSettings(merged);
    renderSettingsForm();
    await saveSettings();
}

//把不合法字符直接丢掉：只留数字和小数点，并且小数点最多一个
function sanitizeInputText(raw){
    const filtered = raw.replace(/[^0-9.]/g, "");      // 只留数字和小数点，其它字符直接丢弃
    const firstDot = filtered.indexOf(".");
    if(firstDot === -1){
        return filtered;
    }
    return filtered.slice(0, firstDot + 1) + filtered.slice(firstDot + 1).replace(/\./g, "");
}

//两个速度框：边打边过滤，允许“空/只一个点/结尾是点”的中间态
["minDelayInput", "maxDelayInput"].forEach(function(id){
    const box = document.getElementById(id);
    box.addEventListener("input", function(){
        const filtered = sanitizeInputText(box.value);
        if(filtered !== box.value){//有被丢掉的字符才写回，避免每次都移动光标
            box.value = filtered;
        }
    });
    //失焦或回车：按 normalizeSettings 校正范围并回填成规整数值，然后立刻保存
    box.addEventListener("change", async function(){
        const key = id === "minDelayInput" ? "minDelay" : "maxDelay";
        const merged = Object.assign({}, appSettings);
        merged[key] = box.value;
        appSettings = normalizeSettings(merged);
        renderSettingsForm();
        await saveSettings();
    });
});


//所有「− 值 ＋」按钮统一绑一次，以后加项只加 HTML 不用再加监听
document.querySelectorAll(".stepBtn").forEach(function(btn){
    btn.addEventListener("click",function(){
        changeSetting(btn.dataset.key, Number(btn.dataset.delta));
    });
});

/* ===== 2.61 提醒寄信：0–23 点滚轮 =====
   做法：24 项铺在可滚容器里，上下各垫 2 行，容器高 5 行，
   中间固定一条高亮带——滚到中间的是哪项，就选中哪项（scrollTop ÷ 行高四舍五入）。 */
const REMINDER_WHEEL_ROW = 44; //一行 44px，和 CSS 的 .wheelItem 高度保持一致
let reminderWheelHour = 12;    //弹窗里的临时选中值：点「确定」才写进设置
function reminderHourText(hour){
    return String(hour).padStart(2, "0") + ":00";//设置行与滚轮都用 时:00 的两位格式
}
//设置行右侧显示当前时间（12:00）
function renderLetterReminderRow(){
    const state = document.getElementById("letterReminderState");
    if(!state) return;
    state.textContent = reminderHourText(appSettings.letterReminderHour);
}
//当前滚到中间那一项：吸附后一定是整数行，四舍五入再夹一遍范围
function reminderWheelIndex(){
    const wheel = document.getElementById("letterReminderWheel");
    return Math.min(23, Math.max(0, Math.round(wheel.scrollTop / REMINDER_WHEEL_ROW)));
}
//把中间那一项加深；滚动时一直跟着更新
function markReminderWheelActive(){
    const track = document.getElementById("letterReminderTrack");
    const index = reminderWheelIndex();
    Array.prototype.forEach.call(track.children, function(row, i){
        row.classList.toggle("active", i === index);
    });
    reminderWheelHour = index;
}
//铺 24 项并滚到当前值；必须在弹窗 show 之后再滚，display:none 时 scrollTop 设不进去
function fillReminderWheel(hour){
    const track = document.getElementById("letterReminderTrack");
    const wheel = document.getElementById("letterReminderWheel");
    track.innerHTML = "";
    for(let h = 0; h < 24; h++){
        const row = document.createElement("div");
        row.className = "wheelItem";
        row.textContent = reminderHourText(h);
        track.appendChild(row);
    }
    void wheel.offsetHeight;                 //先让布版生效，再写 scrollTop，避免滚不到位
    wheel.scrollTop = hour * REMINDER_WHEEL_ROW;//选中项正好落在中间高亮带
    markReminderWheelActive();
}
function openLetterReminderPicker(){
    document.getElementById("letterReminderModal").classList.add("show");
    fillReminderWheel(appSettings.letterReminderHour);//先开窗再滚
}
function closeLetterReminderPicker(){
    document.getElementById("letterReminderModal").classList.remove("show");
}
document.getElementById("letterReminderWheel").addEventListener("scroll", markReminderWheelActive);//滚到哪项就高亮哪项
document.getElementById("letterReminderRow").addEventListener("click", openLetterReminderPicker);
document.getElementById("letterReminderCancelBtn").addEventListener("click", closeLetterReminderPicker);//取消：不改设置
document.getElementById("letterReminderSaveBtn").addEventListener("click", async function(){
    appSettings = normalizeSettings(Object.assign({},appSettings,{letterReminderHour:reminderWheelHour}));//过一遍校验再存
    renderSettingsForm();//设置行立即刷新成新时间
    closeLetterReminderPicker();
    await saveSettings();
});

/* ===== 2.852 免打扰时间：行内只显示区间，点开弹窗里并排两个整点滚轮 =====
   320 宽下行内塞两个 5 行高的滚轮会把整行撑到 220px，设置页会被顶得很长；
   所以行内保持一行文字，点开弹窗再滚——滚轮本身完全复用 2.61 提醒寄信那套（行高 / 垫白 / 高亮带 / 吸附）。 */
let dndDraftStart = 23;//弹窗里的临时值：点「确定」才写进设置
let dndDraftEnd = 8;

function dndHourText(hour){
    return String(hour).padStart(2, "0") + ":00";
}

//设置行右侧：显示 23:00 – 08:00；两端相同就是「未启用」
function renderDndRow(){
    const state = document.getElementById("dndState");
    if(!state){
        return;
    }
    state.textContent = appSettings.dndStartHour === appSettings.dndEndHour
        ? "未启用"
        : dndHourText(appSettings.dndStartHour) + " – " + dndHourText(appSettings.dndEndHour);
}

function dndWheelIndex(wheelId){
    const wheel = document.getElementById(wheelId);
    return Math.min(23, Math.max(0, Math.round(wheel.scrollTop / REMINDER_WHEEL_ROW)));
}

//铺 24 项并滚到当前值：必须在弹窗 show 之后再调，display:none 时 scrollTop 写不进去
function fillDndWheel(wheelId, trackId, hour){
    const track = document.getElementById(trackId);
    const wheel = document.getElementById(wheelId);
    track.innerHTML = "";
    for(let h = 0; h < 24; h++){
        const row = document.createElement("div");
        row.className = "wheelItem";
        row.textContent = dndHourText(h);
        track.appendChild(row);
    }
    void wheel.offsetHeight;//先让布版生效
    wheel.scrollTop = hour * REMINDER_WHEEL_ROW;
}

//滚到哪项就高亮哪项，同时把草稿值记下来
function markDndWheels(){
    dndDraftStart = dndWheelIndex("dndStartWheel");
    dndDraftEnd = dndWheelIndex("dndEndWheel");
    Array.prototype.forEach.call(document.getElementById("dndStartTrack").children, function(row, i){
        row.classList.toggle("active", i === dndDraftStart);
    });
    Array.prototype.forEach.call(document.getElementById("dndEndTrack").children, function(row, i){
        row.classList.toggle("active", i === dndDraftEnd);
    });
}

function openDndPicker(){
    dndDraftStart = appSettings.dndStartHour;
    dndDraftEnd = appSettings.dndEndHour;
    document.getElementById("dndModal").classList.add("show");
    fillDndWheel("dndStartWheel", "dndStartTrack", dndDraftStart);//先开窗再滚
    fillDndWheel("dndEndWheel", "dndEndTrack", dndDraftEnd);
    markDndWheels();
}

function closeDndPicker(){
    document.getElementById("dndModal").classList.remove("show");
}

document.getElementById("dndRow").addEventListener("click", openDndPicker);
document.getElementById("dndStartWheel").addEventListener("scroll", markDndWheels);
document.getElementById("dndEndWheel").addEventListener("scroll", markDndWheels);
document.getElementById("dndCancelBtn").addEventListener("click", closeDndPicker);//取消：不改设置
document.getElementById("dndSaveBtn").addEventListener("click", async function(){
    appSettings = normalizeSettings(Object.assign({}, appSettings, {
        dndStartHour: dndDraftStart,
        dndEndHour: dndDraftEnd,
    }));
    renderSettingsForm();//行内区间立刻刷新
    closeDndPicker();
    await saveSettings();
});

//设置页标签：点了切换下方内容，默认停在「通用」
function switchSettingTab(tabKey){
    document.querySelectorAll(".settingTab").forEach(function(btn){
        btn.classList.toggle("active", btn.dataset.tab === tabKey);
    });
    document.querySelectorAll(".settingPane").forEach(function(pane){
        pane.classList.toggle("active", pane.dataset.tab === tabKey);
    });
    if(tabKey === "chat"){//切回聊天时按当前设置回填
        renderSettingsForm();
    }
}
document.querySelectorAll(".settingTab").forEach(function(btn){
    btn.addEventListener("click",function(){
        switchSettingTab(btn.dataset.tab);
    });
});
switchSettingTab("general");//首次打开默认通用
