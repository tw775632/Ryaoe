//3.39 主页面改版：纪念日从「图片 + 天数」的大组件收成方形卡片，只留三行——日期 / 天数 / 自定义文本
//图片功能整体下线（旧图由 js/features/home-cleanup.js 一次性导出后从库里删掉）
const HOME_WIDGET_GUIDE_TEXT = "点这里设定纪念日";//未设定纪念日时最下面那行的引导字
const ANNIVERSARY_YEAR_FLOOR = 1900;//年份下限；当前选中年份更早时按它往下让，保证一定能表示
const ANNIVERSARY_YEAR_AHEAD = 50;//年份上限 = 今年 + 50

//弹窗里的临时状态：点「确认」才写进设置
let anniversaryWheelYear = 0;
let anniversaryWheelMonth = 1;
let anniversaryWheelDay = 1;
let anniversaryWheelYears = [];//年份列的可选值（数字）
let anniversaryWheelOpened = false;//没展开日期滚轮就点确认时，保留原来的日期不动

/* ===== 天数 ===== */
//该年月实际天数；month 传 1–12，下个月第 0 天就是本月最后一天（闰年 2 月自动 29）
function daysInMonth(year, month){
    return new Date(year, month, 0).getDate();
}

//纪念日和今天都归零到本地 0 点再相减，再除以一天取整：不受时区与 DST 的小时偏移影响
//返回 null = 没设定；0 = 就是今天；正数 = 过去多少天；负数 = 还有多少天
function anniversaryDayDiff(){
    const parsed = parseAnniversaryDate(appSettings.anniversaryDate);
    if(!parsed){
        return null;
    }
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const target = new Date(parsed.year, parsed.month - 1, parsed.day);
    return Math.round((today.getTime() - target.getTime()) / 86400000);
}

//日期小字统一成 YYYY.MM.DD：个位月日补零，等宽数字排出来才不会跳
function anniversaryDateText(parsed){
    if(!parsed){
        return "";
    }
    return parsed.year + "." + String(parsed.month).padStart(2, "0") + "." + String(parsed.day).padStart(2, "0");
}

/* ===== 渲染 ===== */
//三段式：上小字日期、中间很大的天数、下面自定义文本
//天数只放数字（今天放「今天」）：过去的纪念日给已过天数，未来的给还差的天数
function renderHomeWidget(){
    const dateEl = document.getElementById("homeAnnivDate");
    const daysEl = document.getElementById("homeAnnivDays");
    const textEl = document.getElementById("homeAnnivText");
    if(!dateEl || !daysEl || !textEl){
        return;
    }
    const parsed = parseAnniversaryDate(appSettings.anniversaryDate);
    if(!parsed){//未设定：只留一行引导字，日期与天数留空
        dateEl.textContent = "";
        daysEl.textContent = "";
        textEl.textContent = HOME_WIDGET_GUIDE_TEXT;
        textEl.classList.add("isGuide");
        return;
    }
    const diff = anniversaryDayDiff();
    dateEl.textContent = anniversaryDateText(parsed);
    daysEl.textContent = diff === 0 ? "今天" : String(Math.abs(diff));
    textEl.textContent = appSettings.anniversaryText;
    textEl.classList.remove("isGuide");
}

/* ===== 纪念日滚轮：三列各自吸附，铺列 / 读下标 / 吸附全部交给 js/ui/wheel.js ===== */
function buildAnniversaryYearList(focusYear){
    const max = Math.max(new Date().getFullYear() + ANNIVERSARY_YEAR_AHEAD, focusYear);
    const min = Math.min(ANNIVERSARY_YEAR_FLOOR, focusYear);
    const list = [];
    for(let year = min; year <= max; year++){
        list.push(year);
    }
    return list;
}

//年列停下：换新年份并按新年月重铺日的列（闰年 2 月 29 天靠这一步跟上）
function onAnniversaryYearSettle(index){
    const year = anniversaryWheelYears[index];
    if(year === undefined || year === anniversaryWheelYear){
        return;
    }
    anniversaryWheelYear = year;
    fillAnniversaryDayWheel();
}

function fillAnniversaryYearWheel(){
    anniversaryWheelYears = buildAnniversaryYearList(anniversaryWheelYear);
    const index = Math.max(0, anniversaryWheelYears.indexOf(anniversaryWheelYear));
    wheelFill("anniversaryYearWheel", "anniversaryYearTrack", anniversaryWheelYears.map(function(year){
        return year + "年";
    }), index, onAnniversaryYearSettle);
}

function fillAnniversaryMonthWheel(){
    const texts = [];
    for(let month = 1; month <= 12; month++){
        texts.push(month + "月");
    }
    wheelFill("anniversaryMonthWheel", "anniversaryMonthTrack", texts, anniversaryWheelMonth - 1, function(index){
        const month = index + 1;
        if(month === anniversaryWheelMonth){
            return;
        }
        anniversaryWheelMonth = month;
        fillAnniversaryDayWheel();//月份变了，日列长度跟着变
    });
}

//日的列按当前年月重建：闰年 2 月是 29 天；选中的日超出就夹到月末
function fillAnniversaryDayWheel(){
    const total = daysInMonth(anniversaryWheelYear, anniversaryWheelMonth);
    if(anniversaryWheelDay > total){
        anniversaryWheelDay = total;
    }
    const texts = [];
    for(let day = 1; day <= total; day++){
        texts.push(day + "日");
    }
    wheelFill("anniversaryDayWheel", "anniversaryDayTrack", texts, anniversaryWheelDay - 1, function(index){
        anniversaryWheelDay = index + 1;
    });
}

function openAnniversaryModal(){
    const parsed = parseAnniversaryDate(appSettings.anniversaryDate);
    const now = new Date();
    anniversaryWheelYear = parsed ? parsed.year : now.getFullYear();
    anniversaryWheelMonth = parsed ? parsed.month : now.getMonth() + 1;
    anniversaryWheelDay = parsed ? parsed.day : now.getDate();
    anniversaryWheelOpened = false;
    anniversaryWheelYears = [];
    document.getElementById("anniversaryTextInput").value = appSettings.anniversaryText;
    document.getElementById("anniversaryWheelArea").classList.remove("open");
    document.getElementById("anniversaryModal").classList.add("show");
}

function closeAnniversaryModal(){
    document.getElementById("anniversaryModal").classList.remove("show");
}

//点「设定纪念日」才展开日期选择：必须先展开再铺，display:none 时 scrollTop 设不进去
function openAnniversaryWheels(){
    anniversaryWheelOpened = true;
    document.getElementById("anniversaryWheelArea").classList.add("open");
    fillAnniversaryYearWheel();
    fillAnniversaryMonthWheel();
    fillAnniversaryDayWheel();
}

/* ===== 事件 ===== */
//整张方形纪念日卡片可点：打开纪念日弹窗（日期 + 自定义文本）
document.getElementById("homeAnniversaryCard").addEventListener("click", openAnniversaryModal);
document.getElementById("anniversaryPickBtn").addEventListener("click", openAnniversaryWheels);
document.getElementById("anniversaryCancelBtn").addEventListener("click", closeAnniversaryModal);
document.getElementById("anniversaryModal").addEventListener("click", function(event){
    if(event.target === this){
        closeAnniversaryModal();//点遮罩关闭
    }
});

//文本上限 15 个字符：按字符数截断，别让 emoji 之类占两位
document.getElementById("anniversaryTextInput").addEventListener("input", function(){
    const limited = Array.from(this.value).slice(0, 15).join("");
    if(limited !== this.value){
        this.value = limited;
    }
});

//三列的滚动监听由 js/ui/wheel.js 在第一次铺列时统一绑定，这里不用再绑

//确认：文本总是保存；日期只有展开过滚轮才覆盖，没展开就保留原来的
document.getElementById("anniversaryConfirmBtn").addEventListener("click", async function(){
    const text = normalizeAnniversaryText(document.getElementById("anniversaryTextInput").value);
    if(anniversaryWheelOpened){//按滚轮实际位置再校一次：刚滚完就点确认时吸附回调可能还没跑
        anniversaryWheelYear = anniversaryWheelYears[wheelIndex("anniversaryYearWheel", anniversaryWheelYears.length)] || anniversaryWheelYear;
        anniversaryWheelMonth = wheelIndex("anniversaryMonthWheel", 12) + 1;
        anniversaryWheelDay = wheelIndex("anniversaryDayWheel", daysInMonth(anniversaryWheelYear, anniversaryWheelMonth)) + 1;
    }
    const date = anniversaryWheelOpened
        ? anniversaryWheelYear + "-" + String(anniversaryWheelMonth).padStart(2, "0") + "-" + String(anniversaryWheelDay).padStart(2, "0")
        : appSettings.anniversaryDate;
    appSettings = normalizeSettings(Object.assign({}, appSettings, {
        anniversaryDate: date,
        anniversaryText: text,
    }));
    closeAnniversaryModal();
    renderHomeWidget();//先按新值重绘，再落库
    await saveSettings();
});
