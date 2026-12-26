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
   骨架走 js/ui/wheel.js：24 项铺进可滚容器，中间高亮带罩住的是哪项，就选中哪项。 */
function reminderHourText(hour){
    return String(hour).padStart(2, "0") + ":00";//设置行与滚轮都用 时:00 的两位格式
}
//滚轮可选值：00:00 … 23:00
function reminderHourList(){
    const texts = [];
    for(let hour = 0; hour < 24; hour++){
        texts.push(reminderHourText(hour));
    }
    return texts;
}
//设置行右侧显示当前时间（12:00）
function renderLetterReminderRow(){
    const state = document.getElementById("letterReminderState");
    if(!state) return;
    state.textContent = reminderHourText(appSettings.letterReminderHour);
}
//铺 24 项并滚到当前值；必须在弹窗 show 之后再滚，display:none 时 scrollTop 设不进去
function fillReminderWheel(hour){
    wheelFill("letterReminderWheel", "letterReminderTrack", reminderHourList(), hour);
}
function openLetterReminderPicker(){
    document.getElementById("letterReminderModal").classList.add("show");
    fillReminderWheel(appSettings.letterReminderHour);//先开窗再滚
}
function closeLetterReminderPicker(){
    document.getElementById("letterReminderModal").classList.remove("show");
}
document.getElementById("letterReminderRow").addEventListener("click", openLetterReminderPicker);
document.getElementById("letterReminderCancelBtn").addEventListener("click", closeLetterReminderPicker);//取消：不改设置
document.getElementById("letterReminderSaveBtn").addEventListener("click", async function(){
    //按滚轮实际位置取值：刚停下就点「确定」也不会读到旧值
    appSettings = normalizeSettings(Object.assign({},appSettings,{letterReminderHour:wheelIndex("letterReminderWheel", 24)}));//过一遍校验再存
    renderSettingsForm();//设置行立即刷新成新时间
    closeLetterReminderPicker();
    await saveSettings();
    //4.3 「提醒寄信」整点变了：寄信提醒的第一响按新时刻重新登记（22:45 那响不受影响）
    if(typeof noticePushSyncKind === "function"){
        noticePushSyncKind("letterSent").catch(function(error){
            console.warn("[信件通知] 寄信提醒同步失败", error);
        });
    }
});

/* ===== 2.852 免打扰时间：行内只显示区间，点开弹窗里并排两个整点滚轮 =====
   320 宽下行内塞两个滚轮会把整行撑得很长，所以行内保持一行文字，点开弹窗再滚；
   两列都用 js/ui/wheel.js 的骨架（行高 / 垫白 / 高亮带 / 吸附），起止各读各自的位置。 */
function dndHourText(hour){
    return String(hour).padStart(2, "0") + ":00";
}

//滚轮可选值：00:00 … 23:00
function dndHourList(){
    const texts = [];
    for(let hour = 0; hour < 24; hour++){
        texts.push(dndHourText(hour));
    }
    return texts;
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

function openDndPicker(){
    document.getElementById("dndModal").classList.add("show");
    wheelFill("dndStartWheel", "dndStartTrack", dndHourList(), appSettings.dndStartHour);//先开窗再滚
    wheelFill("dndEndWheel", "dndEndTrack", dndHourList(), appSettings.dndEndHour);
}

function closeDndPicker(){
    document.getElementById("dndModal").classList.remove("show");
}

document.getElementById("dndRow").addEventListener("click", openDndPicker);
document.getElementById("dndCancelBtn").addEventListener("click", closeDndPicker);//取消：不改设置
document.getElementById("dndSaveBtn").addEventListener("click", async function(){
    appSettings = normalizeSettings(Object.assign({}, appSettings, {
        dndStartHour: wheelIndex("dndStartWheel", 24),//起止两列各读各自的位置
        dndEndHour: wheelIndex("dndEndWheel", 24),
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
