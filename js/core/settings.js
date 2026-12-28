//日期型设置：只接受 YYYY-MM-DD，其它一律当空（没备份过 / 没关过）
function normalizeDateKey(raw){
    if(typeof raw !== "string"){
        return "";
    }
    const trimmed = raw.trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? trimmed : "";
}

//备注规则：允许为空（清空就是回到「备注区」占位），trim 后最多 20 字
function normalizeRemark(raw){
    if(typeof raw !== "string"){
        return "";
    }
    return Array.from(raw.trim()).slice(0,20).join("");
}

//名字统一规则：非字符串、空白、空串回落到默认值；trim 后最多 8 个字符
function normalizeDisplayName(raw,fallback){
    if(typeof raw !== "string"){
        return fallback;
    }
    const trimmed = raw.trim();
    if(trimmed === ""){
        return fallback;
    }
    return Array.from(trimmed).slice(0,8).join("");
}
//2.67 标签库规整：只留字符串、trim、去重、去空；#未分类 强制存在并排第一
//老备份里没有这个字段（raw 不是数组）时整体回落到默认值
function normalizeFragmentTags(raw){
    const source = Array.isArray(raw) ? raw : defaultSettings.fragmentTags;
    const list = [];
    source.forEach(function(tag){
        if(typeof tag !== "string"){
            return;
        }
        const trimmed = tag.trim();
        if(trimmed === "" || list.indexOf(trimmed) !== -1){
            return;
        }
        list.push(trimmed);
    });
    const result = ["#未分类"];//第一位固定
    list.forEach(function(tag){
        if(tag !== "#未分类"){
            result.push(tag);
        }
    });
    return result;
}

//2.9 拍一拍分组规整：只留字符串、trim、去重、去空；「未分类」强制存在并排第一
//老备份里没有这个字段（raw 不是数组）时整体回落到默认值
function normalizeTapGroups(raw){
    const source = Array.isArray(raw) ? raw : defaultSettings.tapGroups;
    const list = [];
    source.forEach(function(name){
        if(typeof name !== "string"){
            return;
        }
        const trimmed = name.trim();
        if(trimmed === "" || trimmed === "未分类" || list.indexOf(trimmed) !== -1){
            return;
        }
        list.push(trimmed);
    });
    return ["未分类"].concat(list);//第一位固定
}

//2.8 纪念日日期：解析成 {year,month,day}；格式不对或日期不存在（如 2 月 30 号）都返回 null
function parseAnniversaryDate(raw){
    if(typeof raw !== "string"){
        return null;
    }
    const trimmed = raw.trim();
    if(!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)){
        return null;
    }
    const parts = trimmed.split("-");
    const year = Number(parts[0]);
    const month = Number(parts[1]);
    const day = Number(parts[2]);
    if(year < 1000 || month < 1 || month > 12 || day < 1){
        return null;
    }
    const lastDay = new Date(year, month, 0).getDate();//该年月实际天数：闰年 2 月自动是 29
    if(day > lastDay){
        return null;
    }
    return {year:year, month:month, day:day};
}

//2.8 纪念日日期规整：只留真实存在的 YYYY-MM-DD，坏值一律回落空（没设定）
function normalizeAnniversaryDate(raw){
    const parsed = parseAnniversaryDate(raw);
    if(!parsed){
        return "";
    }
    return parsed.year + "-" + String(parsed.month).padStart(2, "0") + "-" + String(parsed.day).padStart(2, "0");
}

//2.8 纪念日文本：单行，trim 后最多 15 个字符（按字符数算，不按字节）
function normalizeAnniversaryText(raw){
    if(typeof raw !== "string"){
        return "";
    }
    return Array.from(raw.trim()).slice(0, 15).join("");
}

//3.395 主页备忘正文：统一换行符，trim，最多两行（再多行直接截掉）；空串表示还没写过
//两行是小组件的显示上限，写库前就截断，免得界面上出现第三行看不见的字
function normalizeHomeNoteText(raw){
    if(typeof raw !== "string"){
        return "";
    }
    const lines = raw.replace(/\r\n?/g, "\n").replace(/\u00a0/g, " ").split("\n");
    return lines.slice(0, 2).map(function(line){
        return line.trim();
    }).join("\n").trim();
}

//2.852 免打扰整点：只认数字 / 数字字符串，四舍五入后夹在 0–23；其它一律回落默认
function normalizeHourSetting(raw,fallback){
    let value;
    if(typeof raw === "number"){
        value = raw;
    }else if(typeof raw === "string" && raw.trim() !== "" && !isNaN(Number(raw))){
        value = Number(raw);
    }else{
        return fallback;//null / undefined / 布尔 / 空串 / 乱码都回落默认
    }
    return Math.min(23, Math.max(0, Math.round(value)));
}

//读到的设置和默认值合并：缺项补默认，越界拉回范围
function normalizeSettings(saved){
    const result = Object.assign({},defaultSettings);
    if(saved && typeof saved === "object"){
        Object.keys(defaultSettings).forEach(function(key){
            if(NAME_SETTING_KEYS.indexOf(key) !== -1){
                return;//文字项在下面单独处理
            }
            if(FLAG_SETTING_KEYS.indexOf(key) !== -1){
                return;//2.59 布尔项在下面单独处理
            }
            if(LIST_SETTING_KEYS.indexOf(key) !== -1){
                return;//2.67 数组项在下面单独处理
            }
            const value = Number(saved[key]);
            if(!isNaN(value)){
                result[key] = value;
            }
        });
        result.userName = normalizeDisplayName(saved.userName, defaultSettings.userName);
        result.peerName = normalizeDisplayName(saved.peerName, defaultSettings.peerName);
        result.peerRemark = normalizeRemark(saved.peerRemark);//备注可以为空
        result.lastBackupAt = normalizeDateKey(saved.lastBackupAt);
        result.backupReminderDismissedDate = normalizeDateKey(saved.backupReminderDismissedDate);
        //2.59 老备份里没有这个键时回落关闭：只有明确 true 才算开
        result.keepAliveEnabled = saved.keepAliveEnabled === true;
        //2.8 老备份没有这两项时 normalize 收到 undefined，回落成空（= 未设定）
        result.anniversaryDate = normalizeAnniversaryDate(saved.anniversaryDate);
        result.anniversaryText = normalizeAnniversaryText(saved.anniversaryText);
        //3.395 主页备忘：老备份同样没有这两项，回落成空（= 还没写过）
        result.homeNoteText = normalizeHomeNoteText(saved.homeNoteText);
        result.homeNoteUpdatedAt = normalizeDateKey(saved.homeNoteUpdatedAt);
    }
    result.waitSeconds = Math.min(10, Math.max(0, result.waitSeconds));//等待上限 10 秒，和界面一致
    result.questionWaitSeconds = Math.min(60, Math.max(3, Math.round(result.questionWaitSeconds || defaultSettings.questionWaitSeconds)));//2.75 提问等待夹在 3–60 的整秒
    result.minDelay = Math.min(60, Math.max(0, result.minDelay));//最快 0–60 秒
    result.maxDelay = Math.min(60, Math.max(result.minDelay, result.maxDelay));//最慢不小于最快，且不超过 60
    result.letterReminderHour = Math.min(23, Math.max(0, Math.round(result.letterReminderHour)));//2.61 提醒寄信夹在 0–23 的整点
    //2.852 免打扰两个整点：按备份里的原始值校验（null / 非数字回落默认），再夹到 0–23
    result.dndStartHour = normalizeHourSetting(saved && typeof saved === "object" ? saved.dndStartHour : undefined, defaultSettings.dndStartHour);
    result.dndEndHour = normalizeHourSetting(saved && typeof saved === "object" ? saved.dndEndHour : undefined, defaultSettings.dndEndHour);
    result.fragmentTags = normalizeFragmentTags(saved && typeof saved === "object" ? saved.fragmentTags : null);//2.67 标签库
    result.tapGroups = normalizeTapGroups(saved && typeof saved === "object" ? saved.tapGroups : null);//2.9 拍一拍分组
    return result;
}
//数据里 who 仍是 "user"/"peer"，界面显示统一走这里；改名只影响显示
function displayNameOf(who){
    if(who === "user"){
        return appSettings.userName;
    }
    if(who === "peer"){
        return appSettings.peerName;
    }
    return who;
}

//把界面上写死的 user/peer 文案换成当前显示名
function renderDisplayCopy(){
    const waitLabel = document.getElementById("waitSettingLabel");
    if(waitLabel){
        waitLabel.textContent = "听 "+displayNameOf("user")+" 说完";
    }
    const peerBtn = document.getElementById("peerSend");
    if(peerBtn){
        peerBtn.textContent = displayNameOf("peer")+"Send";
    }
}

async function saveSettings(){
    await saveData("settings", "all", appSettings);
}
//2.47 聊天详情页直接调用：校验 -> 保存 -> 刷新所有显示；返回规整后的名字
async function setDisplayNames(user,peer){
    appSettings = normalizeSettings(Object.assign({},appSettings,{
        userName:user,
        peerName:peer,
    }));
    await saveSettings();
    renderSettingsForm();//设置页标签、提示条、顶栏
    renderMessages();//历史消息署名
    renderChatDetailForm();//详情页头像与称呼
    return {userName:appSettings.userName, peerName:appSettings.peerName};
}