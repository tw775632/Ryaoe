//时光碎片：总览页渲染 + 弹窗事件


/* ---------- 数据与统计 ---------- */


//统计：总数 / 本日 / 本周（周日 0 点起，到下周日 0 点止）
function countFragments(list) {
    const now = new Date();
    const todayKey = msgDayKey(now);
    const weekStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - now.getDay());
    const weekEnd = new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + 7);
    let today = 0;
    let week = 0;
    list.forEach(function (item) {
        const date = parseMsgTime(item && item.time);
        if (!date) {
            return;
        }
        if (msgDayKey(date) === todayKey) {
            today++;
        }
        if (date >= weekStart && date < weekEnd) {
            week++;
        }
    });
    return { total: list.length, today: today, week: week };
}
/* ---------- 视图构建 ---------- */


//总览页卡片：图 → 文字 → 标签 + 日期（2.66 去掉右上角删除键，删除入口留到 2.68）
function buildFragmentCard(item) {
    const card = document.createElement("div");
    card.className = "fragCard";
    bindFragmentTap(card, item && item.id);//2.68 轻点打开放大详情页

    //图片：2.66 起按 item.imageId 从 chatImageMap 取，取不到就显示占位底色
    const imageBox = document.createElement("div");
    imageBox.className = "fragCardImage";
    const src = item && item.imageId ? (chatImageMap[item.imageId] || "") : "";
    if (src) {
        const img = document.createElement("img");
        img.src = src;
        img.alt = "碎片图片";
        imageBox.appendChild(img);
    } else {
        imageBox.classList.add("empty");
    }
    card.appendChild(imageBox);

    //文字
    const text = document.createElement("div");
    text.className = "fragCardText";
    text.textContent = item.text || "";
    card.appendChild(text);

    //2.671 peer 回复区：七行里的后 3 行；2.70 起显示这块碎片收到的回复
    const peer = document.createElement("div");
    peer.className = "fragCardPeer";
    peer.textContent = fragmentPeerDisplayText(item && item.id);
    card.appendChild(peer);

    //标签 + 日期
    const foot = document.createElement("div");
    foot.className = "fragCardFoot";

    const tag = document.createElement("span");
    tag.className = "fragCardTag";
    tag.textContent = item.tag || "#未分类";
    foot.appendChild(tag);

    const date = parseMsgTime(item.time);
    if (date) {
        const time = document.createElement("span");
        time.className = "fragCardTime";
        time.textContent = formatMsgDay(date);
        foot.appendChild(time);
    }
    card.appendChild(foot);

    return card;
}

//2.67 当前筛选的标签：空串表示不筛选；只存内存，进页面重置
let fragmentsFilterTag = "";
let fragmentsTagBarOpen = false;//标签条是否展开（重绘后保持）

//统计横条：左边文字，右边两个圆形无边框按钮（筛选 / 管标签）
function buildFragmentStatBar(allList, showList) {
    const bar = document.createElement("div");
    bar.className = "fragStatBar";

    const statEl = document.createElement("div");
    statEl.className = "fragStat";
    statEl.textContent = fragmentsFilterTag
        ? "标签为" + fragmentsFilterTag + "的碎片有" + showList.length + "张"
        : "peer共珍藏了你发来的" + allList.length + "条碎片。";
    bar.appendChild(statEl);

    const actions = document.createElement("div");
    actions.className = "fragStatActions";

    //筛选开关：展开标签条；再点一次收起并取消筛选
    const filterBtn = document.createElement("button");
    filterBtn.type = "button";
    filterBtn.className = "fragStatBtn" + (fragmentsFilterTag ? " active" : "");
    filterBtn.setAttribute("aria-label", "按标签筛选");
    const filterIcon = document.createElement("span");
    filterIcon.className = "btnIcon";
    filterIcon.setAttribute("data-icon", "tag");
    filterBtn.appendChild(filterIcon);
    filterBtn.addEventListener("click", function () {
        if (fragmentsTagBarOpen) {//收起 = 取消筛选
            fragmentsTagBarOpen = false;
            fragmentsFilterTag = "";
        } else {
            fragmentsTagBarOpen = true;
        }
        renderFragmentsContent();
    });
    actions.appendChild(filterBtn);

    //标签管理：改名 / 删除
    const manageBtn = document.createElement("button");
    manageBtn.type = "button";
    manageBtn.className = "fragStatBtn";
    manageBtn.setAttribute("aria-label", "管理标签");
    const manageIcon = document.createElement("span");
    manageIcon.className = "btnIcon";
    manageIcon.setAttribute("data-icon", "tag-plus");
    manageBtn.appendChild(manageIcon);
    manageBtn.addEventListener("click", openFragmentTagModal);
    actions.appendChild(manageBtn);

    bar.appendChild(actions);
    return bar;
}

//标签筛选条：横向可滚，单选；再点当前选中的标签就取消筛选
function buildFragmentTagBar() {
    const bar = document.createElement("div");
    bar.className = "fragTagBar" + (fragmentsTagBarOpen ? " show" : "");
    (appSettings.fragmentTags || []).forEach(function (tagName) {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "fragTagChip" + (tagName === fragmentsFilterTag ? " active" : "");
        chip.textContent = tagName;
        chip.addEventListener("click", function () {
            fragmentsFilterTag = fragmentsFilterTag === tagName ? "" : tagName;
            renderFragmentsContent();
        });
        bar.appendChild(chip);
    });
    return bar;
}

//2.69 视图状态：calendar（默认）/ waterfall / day
let fragmentsView = "calendar";
let fragmentsDayKey = "";
let fragmentsDayLabel = "";
let fragmentsCalendarScrollTop = 0;//从当天页返回月历时尽量恢复的位置

//2.67 进页面：重置筛选与视图，再渲染
async function renderFragmentsPage() {
    fragmentsFilterTag = "";
    fragmentsTagBarOpen = false;
    fragmentsView = "calendar";
    fragmentsDayKey = "";
    fragmentsCalendarScrollTop = 0;
    await renderFragmentsContent();
}

//2.69 顶栏同步：月历/瀑布流显示两个视图键，当天页换成日期标题并隐藏视图键
function syncFragmentsHeader() {
    const title = document.getElementById("fragmentsTitle");
    const switchBox = document.getElementById("fragmentsViewSwitch");
    if (!title || !switchBox) {
        return;
    }
    if (fragmentsView === "day") {
        title.textContent = fragmentsDayLabel || "碎片";
        switchBox.style.display = "none";
        return;
    }
    title.textContent = "时光碎片";
    switchBox.style.display = "";
    document.getElementById("fragmentsCalendarBtn").classList.toggle("active", fragmentsView === "calendar");
    document.getElementById("fragmentsWaterfallBtn").classList.toggle("active", fragmentsView === "waterfall");
}

//统一入口：按视图分发
async function renderFragmentsContent() {
    const body = document.getElementById("fragmentsBody");
    if (!body) {
        return;
    }
    body.innerHTML = "";
    syncFragmentsHeader();

    if (fragmentsView === "day") {
        await renderFragmentsDayView(body);
        return;
    }
    if (fragmentsView === "waterfall") {
        await renderFragmentsWaterfall(body);
        return;
    }
    await renderFragmentsCalendar(body);
}

//瀑布流视图：统计横条 + 标签条 + 两列卡片 / 空状态（2.67 原样搬进来）
async function renderFragmentsWaterfall(body) {
    const all = (await loadFragmentsOnce()).slice();//内存副本，排序不改原数组
    all.sort(function (a, b) {//2.701 从新到旧（时间解析不出的排到最后）
        const da = parseMsgTime(a && a.time);
        const db = parseMsgTime(b && b.time);
        return (db ? db.getTime() : 0) - (da ? da.getTime() : 0);
    });

    const list = fragmentsFilterTag
        ? all.filter(function (item) {
            return String((item && item.tag) || "").trim() === fragmentsFilterTag;
        })
        : all;

    body.appendChild(buildFragmentStatBar(all, list));
    body.appendChild(buildFragmentTagBar());
    hydrateIcons(body);//2.67 两个圆按钮的 svg 在这里填充

    if (list.length === 0) {
        const empty = document.createElement("div");
        empty.className = "fragEmpty";
        empty.textContent = fragmentsFilterTag
            ? "这个标签下还没有碎片"
            : "还没有时光碎片，去聊天页点「+」记录一条吧";
        body.appendChild(empty);
        return;
    }

    const grid = document.createElement("div");
    grid.className = "fragGrid";
    list.forEach(function (item) {
        grid.appendChild(buildFragmentCard(item));
    });
    body.appendChild(grid);
}

/* ---------- 2.69 月历视图 ---------- */

//日期键 → 「12月15日」（本年）或「2025年12月15日」
function fragmentMonthDayTitle(date) {
    const month = date.getMonth() + 1;
    const day = date.getDate();
    if (date.getFullYear() === new Date().getFullYear()) {
        return month + "月" + day + "日";
    }
    return date.getFullYear() + "年" + month + "月" + day + "日";
}

//"2026-12-15" → 「2026年12月15日」
function fragmentFullDayTitle(dayKey) {
    const date = parseMsgTime(dayKey);
    if (!date) {
        return dayKey;
    }
    return date.getFullYear() + "年" + (date.getMonth() + 1) + "月" + date.getDate() + "日";
}

//某天取哪张缩略图：优先 #收藏，没有就取当天第一条（列表已按时间升序）
function pickFragmentForDay(items) {
    if (!items || items.length === 0) {
        return null;
    }
    const favorite = items.find(function (item) {
        return item && item.tag === "#收藏";
    });
    return favorite || items[0];
}

function buildFragmentDayCell(date, dayKey, items) {
    const cell = document.createElement("div");
    cell.className = "fragDay";

    const head = document.createElement("div");
    head.className = "fragDayHead";
    head.textContent = date.getDate() + " " + "日一二三四五六".charAt(date.getDay());
    cell.appendChild(head);

    const thumb = document.createElement("div");
    thumb.className = "fragDayThumb";
    const picked = pickFragmentForDay(items);
    const src = picked && picked.imageId ? (chatImageMap[picked.imageId] || "") : "";
    if (src) {
        const img = document.createElement("img");
        img.src = src;
        img.alt = "碎片缩略图";
        thumb.appendChild(img);
    } else {
        thumb.classList.add("empty");//没碎片 / 没图：浅底占位
    }
    cell.appendChild(thumb);

    if (items.length > 0) {
        cell.classList.add("hasData");
        cell.addEventListener("click", function () {//空日期不可点
            openFragmentDay(dayKey, fragmentMonthDayTitle(date));
        });
    }
    return cell;
}

//月历：最早一条碎片所在月 → 本月，升序；每月一张卡片，一行四个日期格
async function renderFragmentsCalendar(body) {
    const list = (await loadFragmentsOnce()).slice();
    list.sort(function (a, b) {
        const da = parseMsgTime(a && a.time);
        const db = parseMsgTime(b && b.time);
        return (da ? da.getTime() : 0) - (db ? db.getTime() : 0);
    });

    const monthMap = {};//"2026-12" → { year, month, days: { "2026-12-15": [items] } }
    let earliest = null;
    list.forEach(function (item) {
        const date = parseMsgTime(item && item.time);
        if (!date) {
            return;
        }
        if (!earliest || date < earliest) {
            earliest = date;
        }
        const monthKey = date.getFullYear() + "-" + (date.getMonth() + 1);
        if (!monthMap[monthKey]) {
            monthMap[monthKey] = { year: date.getFullYear(), month: date.getMonth() + 1, days: {} };
        }
        const dayKey = msgDayKey(date);
        if (!monthMap[monthKey].days[dayKey]) {
            monthMap[monthKey].days[dayKey] = [];
        }
        monthMap[monthKey].days[dayKey].push(item);
    });

    const now = new Date();
    const endMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    let cursor = earliest
        ? new Date(earliest.getFullYear(), earliest.getMonth(), 1)
        : new Date(now.getFullYear(), now.getMonth(), 1);

    while (cursor <= endMonth) {
        const monthKey = cursor.getFullYear() + "-" + (cursor.getMonth() + 1);
        const monthInfo = monthMap[monthKey] || { year: cursor.getFullYear(), month: cursor.getMonth() + 1, days: {} };

        const monthCard = document.createElement("div");
        monthCard.className = "fragMonth";
        monthCard.dataset.monthKey = monthKey;

        const head = document.createElement("div");
        head.className = "fragMonthHead";
        const title = document.createElement("span");
        title.className = "fragMonthTitle";
        title.textContent = monthInfo.month + "月";
        head.appendChild(title);

        let total = 0;
        Object.keys(monthInfo.days).forEach(function (key) {
            total += monthInfo.days[key].length;
        });
        const count = document.createElement("span");
        count.className = "fragMonthCount";
        count.textContent = "共 " + total + " 张";
        head.appendChild(count);
        monthCard.appendChild(head);

        const grid = document.createElement("div");
        grid.className = "fragMonthGrid";
        const dayCount = new Date(monthInfo.year, monthInfo.month, 0).getDate();
        for (let day = 1; day <= dayCount; day++) {
            const date = new Date(monthInfo.year, monthInfo.month - 1, day);
            const dayKey = msgDayKey(date);
            grid.appendChild(buildFragmentDayCell(date, dayKey, monthInfo.days[dayKey] || []));
        }
        monthCard.appendChild(grid);
        body.appendChild(monthCard);

        cursor = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1);
    }

    //默认滚到本月，而不是顶部
    const currentKey = now.getFullYear() + "-" + (now.getMonth() + 1);
    const currentCard = body.querySelector('[data-month-key="' + currentKey + '"]');
    if (currentCard && typeof currentCard.scrollIntoView === "function") {
        currentCard.scrollIntoView({ block: "end" });
    }
}

/* ---------- 2.69 当天页 ---------- */

function openFragmentDay(dayKey, label) {
    const body = document.getElementById("fragmentsBody");
    fragmentsCalendarScrollTop = body ? body.scrollTop : 0;//记住月历位置
    fragmentsDayKey = dayKey;
    fragmentsDayLabel = label;
    fragmentsView = "day";
    renderFragmentsContent();
}

async function renderFragmentsDayView(body) {
    const list = (await loadFragmentsOnce()).slice().filter(function (item) {
        const date = parseMsgTime(item && item.time);
        return date && msgDayKey(date) === fragmentsDayKey;
    });
    list.sort(function (a, b) {//2.701 从新到旧（时间解析不出的排到最后）
        const da = parseMsgTime(a && a.time);
        const db = parseMsgTime(b && b.time);
        return (db ? db.getTime() : 0) - (da ? da.getTime() : 0);
    });

    const info = document.createElement("div");
    info.className = "fragStat";
    info.textContent = fragmentFullDayTitle(fragmentsDayKey) + "，peer收到" + list.length + "张碎片";
    body.appendChild(info);

    if (list.length === 0) {
        const empty = document.createElement("div");
        empty.className = "fragEmpty";
        empty.textContent = "这一天还没有碎片";
        body.appendChild(empty);
        return;
    }

    const grid = document.createElement("div");
    grid.className = "fragGrid";
    list.forEach(function (item) {
        grid.appendChild(buildFragmentCard(item));
    });
    body.appendChild(grid);
}

//返回月历：尽量恢复原来的滚动位置
function backToFragmentsCalendar() {
    fragmentsView = "calendar";
    fragmentsDayKey = "";
    const body = document.getElementById("fragmentsBody");
    renderFragmentsContent().then(function () {
        if (body) {
            body.scrollTop = fragmentsCalendarScrollTop;
        }
    });
}

/* ---------- 弹窗开合 ---------- */

/* 2.851 修复：碎片弹窗的配图与标签下拉。
   这一段的绑定和变量此前在源码里丢了（closeFragmentsModal / 发送键还在引用 fragmentsPickedImageId
   与 clearFragmentsPickedImage，但两者都不存在），结果是：点「点击添加图片」没反应、
   标签下拉是空的、点发送直接抛 ReferenceError。这里按原来的 2.66 / 2.67 形态补回来。 */

let fragmentsPickedImageId = "";//待发配图：images 仓库里的键，发送后由 saveNewFragment 使用

//按当前标签库重建下拉：每次打开弹窗都重建，改名 / 删除标签后不会留下旧项
function rebuildFragmentsTagOptions() {
    const select = document.getElementById("fragmentsTagInput");
    if (!select) {
        return;
    }
    const previous = select.value;
    select.innerHTML = "";
    (appSettings.fragmentTags || []).forEach(function (tagName) {
        const option = document.createElement("option");
        option.value = tagName;
        option.textContent = tagName;
        select.appendChild(option);
    });
    select.value = previous || "#未分类";
    if (!select.value) {
        select.value = "#未分类";//下拉里没有上一项时回落到合法默认值
    }
}

//清掉待发配图：只清预览与内存里的 id，images 仓里已经存下的那张不删
function clearFragmentsPickedImage() {
    fragmentsPickedImageId = "";
    const box = document.getElementById("fragmentsImgplaceholder");
    if (!box) {
        return;
    }
    box.classList.remove("hasImage");
    box.innerHTML = '<span class="btnIcon" data-icon="image"></span>';//2.9 占位恢复成 image 图标
    hydrateIcons(box);
}

//选完图：非图片 / 读图失败都静默忽略；成功后压进 images 仓库并立刻显示预览
async function handleFragmentsImageFile(file) {
    if (!file || !/^image\//.test(file.type)) {
        return;
    }
    let prepared;
    try {
        prepared = await prepareChatImage(file);//2.66 复用聊天图片那套压缩：长边 1600 / JPEG 0.82
    } catch (error) {
        return;
    }
    const imageId = await addChatImage(prepared.dataUrl);
    fragmentsPickedImageId = imageId;
    const box = document.getElementById("fragmentsImgplaceholder");
    if (!box) {
        return;
    }
    box.innerHTML = "";
    box.classList.add("hasImage");
    const img = document.createElement("img");
    img.src = prepared.dataUrl;
    img.alt = "碎片配图";
    box.appendChild(img);
}

//点占位框拉起系统选图（#fragmentsImgBtn 本阶段仍是隐藏状态，入口就是这块占位）
document.getElementById("fragmentsImgplaceholder").addEventListener("click", function () {
    const input = document.getElementById("fragmentsImageFileInput");
    if (!input) {
        return;
    }
    input.value = "";//允许连续选同一张
    input.click();
});
document.getElementById("fragmentsImageFileInput").addEventListener("change", function () {
    const file = this.files && this.files[0];
    this.value = "";
    if (file) {
        handleFragmentsImageFile(file);
    }
});

function closeFragmentsModal() {
    document.getElementById("fragmentsModal").classList.remove("show");
    document.getElementById("fragmentsInput").value = "";
    document.getElementById("fragmentsTagInput").value = "#未分类";//回到合法默认值，不要置空
    clearFragmentsPickedImage();//2.66 关窗就清掉待发图片（images 里已存的那张不删）
}

/* ---------- 事件监听 ---------- */

//顶栏返回：当天页先回月历，其余情况回主页面
document.getElementById("fragmentsBackBtn").addEventListener("click", function () {
    if (fragmentsView === "day") {
        backToFragmentsCalendar();
        return;
    }
    showPage("homePage");
});

//2.69 视图切换键
document.getElementById("fragmentsCalendarBtn").addEventListener("click", function () {
    if (fragmentsView === "calendar") {
        return;
    }
    fragmentsView = "calendar";
    fragmentsDayKey = "";
    renderFragmentsContent();
});
document.getElementById("fragmentsWaterfallBtn").addEventListener("click", function () {
    if (fragmentsView === "waterfall") {
        return;
    }
    fragmentsView = "waterfall";
    fragmentsDayKey = "";
    renderFragmentsContent();
});

//保存：2.66 起必须「有图 + 有文字」，缺一个就退回输入框，不弹提示
document.getElementById("fragmentsSaveBtn").addEventListener("click", async function () {
    const input = document.getElementById("fragmentsInput");
    const tagSelect = document.getElementById("fragmentsTagInput");
    const text = input.value.trim();
    if (text === "") {//文字不能为空
        input.focus();
        return;
    }
    if (!fragmentsPickedImageId) {//2.66 没有配图也不许发送
        input.focus();
        return;
    }
    await saveNewFragment(text, tagSelect.value || "#未分类", fragmentsPickedImageId);
    closeFragmentsModal();
});

//取消
document.getElementById("fragmentsCancelBtn").addEventListener("click", function () {
    closeFragmentsModal();
});

/* ---------- 2.67 标签管理弹窗 ---------- */

//打开：重建下拉（第一项「新建标签」并默认选中）并清空输入框
function openFragmentTagModal() {
    const select = document.getElementById("fragmentTagSelect");
    select.innerHTML = "";
    const createOption = document.createElement("option");//2.671 新建入口
    createOption.value = "";
    createOption.textContent = "（新建标签）";
    select.appendChild(createOption);
    (appSettings.fragmentTags || []).forEach(function (tagName) {
        const option = document.createElement("option");
        option.value = tagName;
        option.textContent = tagName;
        select.appendChild(option);
    });
    select.value = "";
    document.getElementById("fragmentTagNameInput").value = "";
    document.getElementById("fragmentTagModal").classList.add("show");
}

function closeFragmentTagModal() {
    document.getElementById("fragmentTagModal").classList.remove("show");
    document.getElementById("fragmentTagNameInput").value = "";
}

//确认：空项=新建；已有标签=改名（输入为空则只关闭）；名字统一走 normalizeTagName
async function confirmFragmentTagModal() {
    const oldTag = document.getElementById("fragmentTagSelect").value;
    const newTag = normalizeTagName(document.getElementById("fragmentTagNameInput").value);
    if (oldTag === "") {//2.671 新建标签
        if (newTag === "") {
            alert("请输入标签名");
            return;
        }
        if ((appSettings.fragmentTags || []).indexOf(newTag) !== -1) {
            alert("标签重复");
            return;
        }
        await saveFragmentTags((appSettings.fragmentTags || []).concat([newTag]));
        closeFragmentTagModal();
        await renderFragmentsContent();
        return;
    }
    if (newTag === "") {//已有标签 + 输入为空 = 不改名，直接关掉
        closeFragmentTagModal();
        return;
    }
    if (oldTag === "#未分类") {
        alert("#未分类不能改名");
        return;
    }
    if (newTag === oldTag) {
        closeFragmentTagModal();
        return;
    }
    if ((appSettings.fragmentTags || []).indexOf(newTag) !== -1) {
        alert("标签重复");
        return;
    }
    await renameFragmentTag(oldTag, newTag);
    if (fragmentsFilterTag === oldTag) {//筛选正用着旧名字：跟着换
        fragmentsFilterTag = newTag;
    }
    closeFragmentTagModal();
    await renderFragmentsContent();
}

//删除：二次确认；#未分类 不可删；该标签下的碎片归 #未分类
async function removeFragmentTag() {
    const tag = document.getElementById("fragmentTagSelect").value;
    if (tag === "") {//2.671 下拉停在「新建标签」时没有可删对象
        alert("请先选择一个已有标签");
        return;
    }
    if (tag === "#未分类") {
        alert("#未分类不能删除");
        return;
    }
    if (!confirm("删除标签" + tag + "？这个标签下的碎片会归到#未分类。")) {
        return;
    }
    await deleteFragmentTag(tag);
    if (fragmentsFilterTag === tag) {//筛选正用着这个标签：清空筛选
        fragmentsFilterTag = "";
    }
    closeFragmentTagModal();
    await renderFragmentsContent();
}

document.getElementById("fragmentTagConfirmBtn").addEventListener("click", confirmFragmentTagModal);
document.getElementById("fragmentTagDeleteBtn").addEventListener("click", removeFragmentTag);
document.getElementById("fragmentTagCancelBtn").addEventListener("click", closeFragmentTagModal);

/* ---------- 2.68 放大详情页 ---------- */

let fragmentDetailId = "";
let fragmentDetailOpen = false;
let fragmentDetailEditMode = false;
let fragmentDetailPageScrollTop = 0;

//背景不许滚：卡片内部允许滚，卡片外的滑动 / 滚轮一律拦掉（同 imageViewer 的做法）
function blockFragmentDetailScroll(event) {
    if (event.target && event.target.closest && event.target.closest("#fragmentDetailCard")) {
        return;
    }
    event.preventDefault();
}

function fragmentDetailLabel(who) {
    return displayNameOf(who) + "：";
}

async function openFragmentDetail(id) {
    if (!id) {
        return;
    }
    await loadFragmentsOnce();
    if (!findFragmentById(id)) {
        return;//碎片已被删掉：不开空壳
    }
    fragmentDetailId = id;
    fragmentDetailEditMode = false;
    fragmentDetailPageScrollTop = window.scrollY || document.documentElement.scrollTop || 0;//记住位置
    const modal = document.getElementById("fragmentDetailModal");
    modal.classList.add("show");
    modal.setAttribute("aria-hidden", "false");
    fragmentDetailOpen = true;
    renderFragmentDetail();
    document.addEventListener("touchmove", blockFragmentDetailScroll, { passive: false });
    document.addEventListener("wheel", blockFragmentDetailScroll, { passive: false });
}

function closeFragmentDetail() {
    if (!fragmentDetailOpen) {
        return;
    }
    fragmentDetailOpen = false;
    fragmentDetailEditMode = false;
    closeFragmentTagPopover();//2.70 关详情页顺手收起标签浮层
    const modal = document.getElementById("fragmentDetailModal");
    modal.classList.remove("show");
    modal.setAttribute("aria-hidden", "true");
    document.removeEventListener("touchmove", blockFragmentDetailScroll);
    document.removeEventListener("wheel", blockFragmentDetailScroll);
    window.scrollTo(0, fragmentDetailPageScrollTop);//关闭后滚动位置不变
    fragmentDetailId = "";
}

//按当前碎片重画详情页；编辑态下不覆盖正在编辑的输入框
function renderFragmentDetail() {
    const fragment = findFragmentById(fragmentDetailId);
    if (!fragment) {
        closeFragmentDetail();
        return;
    }

    const imgBox = document.getElementById("fragmentDetailImage");
    imgBox.innerHTML = "";
    const src = fragment.imageId ? (chatImageMap[fragment.imageId] || "") : "";
    if (src) {
        imgBox.classList.remove("empty");
        const img = document.createElement("img");
        img.src = src;
        img.alt = "碎片图片";
        imgBox.appendChild(img);
    } else {
        imgBox.classList.add("empty");
    }

    if (!fragmentDetailEditMode) {
        document.getElementById("fragmentDetailText").textContent =
            fragmentDetailLabel("user") + (fragment.text || "");
        const oldActions = document.getElementById("fragmentDetailTextActions");
        if (oldActions) {
            oldActions.remove();
        }
    }

    //2.70 peer 回复：拼接显示；没有回复就显示淡字「暂无回复」
    const replyText = fragmentPeerDisplayText(fragment.id);
    document.getElementById("fragmentDetailPeer").textContent =
        fragmentDetailLabel("peer") + (replyText || "暂无回复");
    document.getElementById("fragmentDetailNoteBtn").disabled = !firstFragmentReply(fragment.id);//没有回复就禁用注释键
    document.getElementById("fragmentDetailTag").textContent = fragment.tag || "#未分类";
    hydrateIcons(document.getElementById("fragmentDetailCard"));
}

//2.70 这块碎片的第一条 peer 回复（注释入口用）
function firstFragmentReply(fragmentId){
    if(!fragmentId){
        return null;
    }
    return messagesData.find(function(msg){
        return msg && msg.replyFragId === fragmentId;
    }) || null;
}

//2.70 注释 / 回复变化后，详情页开着就跟着刷新（编辑文字时不覆盖输入框）
function refreshFragmentDetailIfOpen(){
    if(fragmentDetailOpen && !fragmentDetailEditMode){
        renderFragmentDetail();
    }
}

//2.70 标签浮层：列出全部标签，当前标签高亮，点一下立刻换
function closeFragmentTagPopover(){
    const pop = document.getElementById("fragmentDetailTagPopover");
    if(pop){
        pop.classList.remove("show");
    }
}

function toggleFragmentTagPopover(){
    const pop = document.getElementById("fragmentDetailTagPopover");
    if(!pop){
        return;
    }
    if(pop.classList.contains("show")){
        closeFragmentTagPopover();
        return;
    }
    const fragment = findFragmentById(fragmentDetailId);
    if(!fragment){
        return;
    }
    pop.innerHTML = "";
    (appSettings.fragmentTags || []).forEach(function(tagName){
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "fragTagPick" + (tagName === fragment.tag ? " active" : "");
        btn.textContent = tagName;
        btn.addEventListener("click", async function(event){
            event.stopPropagation();
            await updateFragmentTag(fragmentDetailId, tagName);
            closeFragmentTagPopover();
            renderFragmentDetail();
            await renderFragmentsContent();//瀑布流 / 月历同步
        });
        pop.appendChild(btn);
    });
    pop.classList.add("show");
}

//改文：就地换成 textarea + 保存 / 取消
function startFragmentTextEdit() {
    const fragment = findFragmentById(fragmentDetailId);
    if (!fragment || fragmentDetailEditMode) {
        return;
    }
    fragmentDetailEditMode = true;
    const textBox = document.getElementById("fragmentDetailText");
    textBox.innerHTML = "";

    const label = document.createElement("div");
    label.className = "fragmentDetailLabel";
    label.textContent = fragmentDetailLabel("user");
    textBox.appendChild(label);

    const area = document.createElement("textarea");
    area.id = "fragmentDetailTextInput";
    area.value = fragment.text || "";
    area.rows = 3;
    area.addEventListener("input", function () {//自动撑高，最多到 CSS 里的 max-height
        area.style.height = "auto";
        area.style.height = area.scrollHeight + "px";
    });
    textBox.appendChild(area);

    const actions = document.createElement("div");
    actions.id = "fragmentDetailTextActions";
    const saveBtn = document.createElement("button");
    saveBtn.type = "button";
    saveBtn.textContent = "保存";
    saveBtn.addEventListener("click", saveFragmentTextEdit);
    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.textContent = "取消";
    cancelBtn.addEventListener("click", cancelFragmentTextEdit);
    actions.appendChild(saveBtn);
    actions.appendChild(cancelBtn);
    textBox.parentNode.insertBefore(actions, textBox.nextSibling);

    area.focus();
    area.setSelectionRange(area.value.length, area.value.length);
}

async function saveFragmentTextEdit() {
    const area = document.getElementById("fragmentDetailTextInput");
    if (!area) {
        return;
    }
    const text = area.value.trim();
    if (text === "") {//文字不能为空
        area.focus();
        return;
    }
    await updateFragmentText(fragmentDetailId, text);
    fragmentDetailEditMode = false;
    renderFragmentDetail();
    await renderFragmentsContent();//瀑布流同步
}

function cancelFragmentTextEdit() {
    fragmentDetailEditMode = false;
    renderFragmentDetail();
}

//旧图还有别的碎片在用时不能删
async function removeFragmentImageIfUnused(imageId) {
    if (!imageId) {
        return;
    }
    await loadFragmentsOnce();
    const stillUsed = fragmentsData.some(function (item) {
        return item && item.imageId === imageId;
    });
    if (stillUsed) {
        return;
    }
    await removeChatImage(imageId);
}

//改图：压缩 → 存新图 → 换 id → 旧图没人用就删 → 重绘三处
async function handleFragmentDetailImage(file) {
    if (!file || !/^image\//.test(file.type)) {
        return;
    }
    const fragment = findFragmentById(fragmentDetailId);
    if (!fragment) {
        return;
    }
    let prepared;
    try {
        prepared = await prepareChatImage(file);
    } catch (error) {
        alert("图片读取失败，换一张试试");
        return;
    }
    const oldImageId = fragment.imageId;
    const newImageId = await addChatImage(prepared.dataUrl);
    await updateFragmentImageId(fragmentDetailId, newImageId);
    await removeFragmentImageIfUnused(oldImageId);
    renderFragmentDetail();
    await renderFragmentsContent();
}

//删除：碎片记录 + 墓碑 + 图（没人共用才删）+ 关页
async function removeFragmentFromDetail() {
    const fragment = findFragmentById(fragmentDetailId);
    if (!fragment) {
        return;
    }
    if (!confirm("删除这块时光碎片？聊天里会留一行灰字。")) {
        return;
    }
    const id = fragment.id;
    const imageId = fragment.imageId;
    await deleteFragment(id);
    await removeFragmentImageIfUnused(imageId);
    closeFragmentDetail();
    await renderFragmentsContent();
}

document.getElementById("fragmentDetailImageBtn").addEventListener("click", function () {
    const picker = document.getElementById("fragmentDetailImageInput");
    picker.value = "";
    picker.click();
});
document.getElementById("fragmentDetailTextBtn").addEventListener("click", startFragmentTextEdit);
document.getElementById("fragmentDetailDeleteBtn").addEventListener("click", removeFragmentFromDetail);
document.getElementById("fragmentDetailTagBtn").addEventListener("click", function (event) {
    event.stopPropagation();
    toggleFragmentTagPopover();
});
document.getElementById("fragmentDetailNoteBtn").addEventListener("click", function () {
    //2.70 注释这块碎片的第一条 peer 回复：复用现有注释弹窗
    const reply = firstFragmentReply(fragmentDetailId);
    if (!reply) {
        return;//没有回复时按钮是 disabled，这里只是兜底
    }
    openNoteDialog(reply);
});
//点浮层外关闭
document.addEventListener("click", function (event) {
    const pop = document.getElementById("fragmentDetailTagPopover");
    if (!pop || !pop.classList.contains("show")) {
        return;
    }
    if (pop.contains(event.target) || event.target === document.getElementById("fragmentDetailTagBtn")) {
        return;
    }
    closeFragmentTagPopover();
});
document.getElementById("fragmentDetailImageInput").addEventListener("change", function () {
    const file = this.files && this.files[0];
    this.value = "";
    handleFragmentDetailImage(file);
});
document.getElementById("fragmentDetailCloseBtn").addEventListener("click", closeFragmentDetail);
document.getElementById("fragmentDetailModal").addEventListener("click", function (event) {
    if (event.target === this) {//只认点遮罩，卡片内部点击不关
        closeFragmentDetail();
    }
});
document.addEventListener("keydown", function (event) {
    if (fragmentDetailOpen && event.key === "Escape") {
        closeFragmentDetail();
    }
});
