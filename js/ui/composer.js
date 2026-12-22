//底部面板：每页一行四个、两行八个，条目都从 COMPOSER_SHEET_ITEMS 自动分页，页数不写死
const COMPOSER_PAGE_COLS = 4;
const COMPOSER_PAGE_ROWS = 2;
const COMPOSER_PAGE_SIZE = COMPOSER_PAGE_COLS * COMPOSER_PAGE_ROWS;//一页八个
//2.581 上拉栏功能键：本版只有「图片」，其余格位留空不放占位方块
const COMPOSER_SHEET_ITEMS = [
    {label:"图片", icon:"image", action:"image"},
    {label:"碎片", icon:"puzzle", action:"fragments"},
    {label:"提问", icon:"message-circle-question-mark", action:"question"},
     {label:"通话", icon:"phone", action:"call"},//2.851 通话（纯装饰，不申请任何权限）
];

//2.583 分页状态：当前页、手势起点与位移、是否已算作拖动
let composerPageIndex = 0;
let composerPageCount = 1;
let composerDragActive = false;
let composerDragMoved = false;
let composerDragStartX = 0;
let composerDragStartY = 0;
let composerDragDX = 0;
let composerDragStartTime = 0;

//面板开合：同一套 DOM 只切 class，连点也不会叠出多个遮罩
function openComposerSheet(){
    if(typeof closeStickerSheet === "function"){
        closeStickerSheet();//2.9 两个上拉栏互斥，别叠在一起
    }
    document.getElementById("composerMask").classList.add("show");
    document.getElementById("composerSheet").classList.add("show");
    layoutComposerPages();//④ 打开时才量两行高度（关着的时候不量）
    document.getElementById("input").blur();//收起键盘，别和面板叠在一起
}
function closeComposerSheet(){
    document.getElementById("composerMask").classList.remove("show");
    document.getElementById("composerSheet").classList.remove("show");
}
function isComposerSheetOpen(){
    return document.getElementById("composerSheet").classList.contains("show");
}

//单个功能键：以后往 COMPOSER_SHEET_ITEMS 加条目，这里不用改
function buildComposerItem(item){
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "composerItem";
    const square = document.createElement("span");
    square.className = "composerItemSquare";//白色无描边圆角方块
    const icon = document.createElement("span");
    icon.className = "btnIcon";
    icon.dataset.icon = item.icon;//图标走统一体系，由 hydrateIcons 填 svg
    square.appendChild(icon);
    const name = document.createElement("span");
    name.className = "composerItemName";
    name.textContent = item.label;//方块下方写名字
    btn.appendChild(square);
    btn.appendChild(name);
    btn.addEventListener("click",function(){
        if(composerDragMoved){//刚才是滑动手势，这次不算点功能键
            composerDragMoved = false;
            return;
        }
        if(item.action === "image"){
            openChatImagePicker();//2.581 选图入口
        }
        if(item.action === "fragments"){
            openFragmentsModal();//选碎片入口
        }
        if(item.action === "question"){
            openQuestionModal();//2.75 提问入口
             }
        if(item.action === "call"){
            openCallStartModal();//2.851 通话入口
        }
    });
    return btn;
}

//生成面板：按每页八个切页，页数由条目数量推出来；高度按两行格子固定
function initComposerSheet(){
    const sheet = document.getElementById("composerSheet");
    sheet.style.height = "";//高度不再写死，下面按两行格子量出来
    sheet.innerHTML = "";
    const pager = document.createElement("div");
    pager.id = "composerPager";
    const track = document.createElement("div");
    track.id = "composerTrack";
    pager.appendChild(track);
    const dots = document.createElement("div");
    dots.id = "composerDots";
    sheet.appendChild(pager);
    sheet.appendChild(dots);

    //按 8 个一页切；一条都没有时也给一页空的，避免出现 0 页
    composerPageCount = Math.max(1, Math.ceil(COMPOSER_SHEET_ITEMS.length / COMPOSER_PAGE_SIZE));
    for(let pageIndex = 0; pageIndex < composerPageCount; pageIndex++){
        const page = document.createElement("div");
        page.className = "composerPage";
        COMPOSER_SHEET_ITEMS
            .slice(pageIndex * COMPOSER_PAGE_SIZE, (pageIndex + 1) * COMPOSER_PAGE_SIZE)
            .forEach(function(item){ page.appendChild(buildComposerItem(item)); });
        track.appendChild(page);
    }

    //圆点：一页一个，点它直接跳页；只有一页时整排隐藏
    for(let i = 0; i < composerPageCount; i++){
        const dot = document.createElement("button");
        dot.type = "button";
        dot.setAttribute("aria-label", "第" + (i + 1) + "页");
        dot.addEventListener("click", function(){ goComposerPage(i, true); });
        dots.appendChild(dot);
    }
    dots.classList.toggle("hidden", composerPageCount <= 1);

    bindComposerSwipe(pager);
    layoutComposerPages();//量出两行格子的高度
    goComposerPage(0, false);//从第一页开始
    hydrateIcons(sheet);//动态生成的图标补填一次
    checkIcons();//面板生成后自检一次
}

//面板高度 = 两行格子的高度：量一行实际高度乘两行再加行间距，翻到第二页时高度不跳
function layoutComposerPages(){
    //④ 面板没打开就不量：关着的时候 resize 只是空转，量了也没人看
    if(!isComposerSheetOpen()){
        return;
    }
    const pager = document.getElementById("composerPager");
    if(!pager){
        return;
    }
    const page = pager.querySelector(".composerPage");
    const item = page ? page.querySelector(".composerItem") : null;
    if(!item){
        return;//没有条目就没法量，保持自动高度
    }
    const rowHeight = item.getBoundingClientRect().height;
    const rowGap = parseFloat(getComputedStyle(page).rowGap) || 0;
    pager.style.height = (rowHeight * COMPOSER_PAGE_ROWS + rowGap * (COMPOSER_PAGE_ROWS - 1)) + "px";
}

//切到第几页：animate 为 false 时立刻到位（初始化用）；圆点当前页同步变中灰
function goComposerPage(index, animate){
    const track = document.getElementById("composerTrack");
    const dots = document.getElementById("composerDots");
    if(!track){
        return;
    }
    composerPageIndex = Math.max(0, Math.min(index, composerPageCount - 1));
    track.style.transition = animate ? "transform 0.25s ease" : "none";
    track.style.transform = "translateX(" + (-composerPageIndex * 100) + "%)";
    if(dots){
        Array.prototype.forEach.call(dots.children, function(dot, i){
            dot.classList.toggle("active", i === composerPageIndex);
        });
    }
}

//横向手势：只有多页时才接管，单页完全不动
function bindComposerSwipe(pager){
    pager.addEventListener("pointerdown", function(event){
        if(composerPageCount <= 1){
            return;//单页没有可翻的
        }
        if(event.pointerType === "mouse" && event.button !== 0){
            return;
        }
        composerDragActive = true;
        composerDragMoved = false;
        composerDragStartX = event.clientX;
        composerDragStartY = event.clientY;
        composerDragDX = 0;
        composerDragStartTime = Date.now();
        const track = document.getElementById("composerTrack");
        track.style.transition = "none";//跟手期间不要过渡
        //move / up 挂到 document 上：手指移出面板也照样跟手
        document.addEventListener("pointermove", onComposerDragMove);
        document.addEventListener("pointerup", onComposerDragEnd);
        document.addEventListener("pointercancel", onComposerDragEnd);
    });
}

function onComposerDragMove(event){
    if(!composerDragActive){
        return;
    }
    const dx = event.clientX - composerDragStartX;
    const dy = event.clientY - composerDragStartY;
    if(!composerDragMoved && Math.abs(dx) < 10 && Math.abs(dy) < 10){
        return;//小抖动先不当成拖动
    }
    if(!composerDragMoved && Math.abs(dy) > Math.abs(dx)){
        //竖直方向的手势：不接管，回弹到当前页，这次也不算点击
        composerDragActive = false;
        composerDragMoved = true;
        detachComposerDrag();
        goComposerPage(composerPageIndex, true);
        return;
    }
    composerDragMoved = true;
    composerDragDX = dx;
    let offset = dx;
    //到首尾还继续拖：加阻尼，别拉出一条空白
    if((composerPageIndex === 0 && dx > 0) || (composerPageIndex === composerPageCount - 1 && dx < 0)){
        offset = dx * 0.3;
    }
    const track = document.getElementById("composerTrack");
    track.style.transform = "translateX(calc(" + (-composerPageIndex * 100) + "% + " + offset + "px))";
}

function onComposerDragEnd(){
    if(!composerDragActive){
        return;
    }
    composerDragActive = false;
    detachComposerDrag();
    if(!composerDragMoved){
        return;//没拖动：交给 click 去点功能键
    }
    const pager = document.getElementById("composerPager");
    const pageWidth = pager ? pager.clientWidth : 0;
    const passedQuarter = Math.abs(composerDragDX) > pageWidth / 4;//超过约四分之一页宽
    const quickFlick = Math.abs(composerDragDX) > 24 && (Date.now() - composerDragStartTime) < 300;//快速一甩
    let target = composerPageIndex;
    if(passedQuarter || quickFlick){
        target += composerDragDX < 0 ? 1 : -1;
    }
    goComposerPage(target, true);
}

function detachComposerDrag(){
    document.removeEventListener("pointermove", onComposerDragMove);
    document.removeEventListener("pointerup", onComposerDragEnd);
    document.removeEventListener("pointercancel", onComposerDragEnd);
}

//窗口宽度变了（转屏 / 改窗口）格子会变宽，重新量一次两行高度
window.addEventListener("resize", function(){ layoutComposerPages(); });

//2.581 点「图片」：先收起上拉栏，再拉起系统选图（不设 multiple）
function openChatImagePicker(){
    const fileInput = document.getElementById("chatImageFileInput");
    fileInput.value = "";//允许连续选同一张图
    fileInput.click();
    closeComposerSheet();
}
document.getElementById("chatImageFileInput").addEventListener("change",function(){
    const file = this.files && this.files[0];
    this.value = "";//选完立刻清空，下一次照样能触发
    handleChatImageFile(file);
});

//点「碎片」：打开碎片填写页面
function openFragmentsModal(){
     //step0：按当前标签库重建下拉（2.851 修复：下拉此前一直是空的）
    rebuildFragmentsTagOptions();
    //step1：清空输入框
    document.getElementById("fragmentsInput").value = "";//清空输入框
    document.getElementById("fragmentsTagInput").value = "#未分类";//默认标签为#未分类
    clearFragmentsPickedImage();//2.851 每次打开都从「没有配图」开始   
     //step2：打开弹窗
    document.getElementById("fragmentsModal").classList.add("show");
    closeComposerSheet();//顺手收起底栏
}




document.getElementById("composerPlusBtn").addEventListener("click",function(){
    if(isComposerSheetOpen()){
        closeComposerSheet();
    }else{
        openComposerSheet();
    }
});
document.getElementById("composerMask").addEventListener("click",function(){
    closeComposerSheet();
    if(typeof closeStickerSheet === "function"){
        closeStickerSheet();//2.9 表情包上拉栏共用同一层遮罩
    }
});
document.getElementById("recordBtn").addEventListener("click",function(){
    alert("Recording 还没做");//语音条预留入口，先占位
});
initComposerSheet();//页面加载即生成一次占位按钮

//彻底关闭双指缩放：只拦 iOS 的 gesture 手势；touch-action 已禁掉双指，单指点击/滚动不受影响
["gesturestart","gesturechange"].forEach(function(type){
    document.addEventListener(type, function(e){ e.preventDefault(); }, { passive: false });
});

//手机键盘：把根容器高度贴到 visualViewport，键盘收起自动复原
//① 所有视口事件先合到同一帧：同一帧内来多少个事件，最多只算一次、写一次
//   写 --app-height 会让整页重排（300 条消息实测 18ms），所以只在高度真的变了才写
const KEYBOARD_OPEN_DELTA = 80;//可视高度比静止高度矮这么多，才算键盘展开
const KEYBOARD_SETTLE_MS = 220;//键盘动画停下来后再补一次贴底
const VIEWPORT_SETTLE_MS = 260;//最后一次视口事件之后再对一次最终值
let viewportSyncScheduled = false;
let appliedViewportHeight = null;//上次写进 --app-height 的值
let appliedViewportOffset = null;//上次写进 --app-offset 的值
let restingViewportHeight = window.innerHeight;//键盘收起时的可视高度，用来判断键盘开合
let keyboardExpanded = false;//键盘是否展开（⑤ 键盘展开时收窄消息渲染）
let viewportSettleTimer = null;
let viewportFinalTimer = null;

function isChatPageActive(){
    const chatPage = document.getElementById("chatPage");
    return !!(chatPage && chatPage.classList.contains("active"));
}
//正在打字的输入框：别的页面只有这种情况才需要跟着键盘改高度（写信 / 填弹窗）
function isTypingElement(){
    const el = document.activeElement;
    if(!el){
        return false;
    }
    return el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable === true;
}
//键盘动画结束后补一次贴底：动画中间每帧都贴底会强制重排，这里只在停下来后补一下
//（展开那一刻本来就在底部才补，用户中途上滑就不抢滚动位置）
function settleChatScrollToBottom(){
    if(!isChatPageActive()){
        return;
    }
    const chatArea = document.getElementById("chatArea");
    if(!chatArea){
        return;
    }
    chatArea.scrollTop = chatArea.scrollHeight;
}

function scheduleViewportSync(){
    if(viewportSyncScheduled){
        return;
    }
    viewportSyncScheduled = true;
    requestAnimationFrame(function(){
        viewportSyncScheduled = false;
        syncViewportHeight();
        //键盘 / 转屏动画的最后一步，iOS 有时只报中间态的 height / offsetTop：
        //事件停下来后再对一次最终值，避免整页停在「缩小 + 下移」的中间位置
        clearTimeout(viewportFinalTimer);
        viewportFinalTimer = setTimeout(function(){
            viewportFinalTimer = null;
            syncViewportHeight();
        }, VIEWPORT_SETTLE_MS);
    });
}

function syncViewportHeight(){
    const vv = window.visualViewport;
    const layoutHeight = document.documentElement.clientHeight || window.innerHeight;//布局视口高度
    const visualHeight = Math.round(vv ? vv.height : window.innerHeight);
    //页面上沿永远贴住可视区顶：高度不超过布局视口，位移不超过「布局高度 - 可视高度」，
    //超过就会把整页推到可视区外（顶部留空、只剩一条），这是键盘动画中间态最常踩的坑
    const height = Math.max(1, Math.min(visualHeight, layoutHeight));
    const maxOffset = Math.max(0, layoutHeight - height);
    const offsetTop = Math.max(0, Math.min(Math.round(vv ? vv.offsetTop : 0), maxOffset));
    const typing = isTypingElement();
    const heightChanged = appliedViewportHeight === null || Math.abs(height - appliedViewportHeight) > 2;
    const offsetChanged = appliedViewportOffset === null || Math.abs(offsetTop - appliedViewportOffset) > 2;
    //② 非聊天页短路：没在打字、高度也没变，别的页面不必跟着重算整页高度
    if(!isChatPageActive() && !typing && !heightChanged && !offsetChanged){
        return;
    }
    if(!typing){
        restingViewportHeight = height;//没在打字：此刻就是静止高度，转屏 / 改窗口也顺带更新
    }
    //⑤ 键盘开合判定：输入框聚焦且可视高度明显变矮才算展开，跨过阈值才算一次开 / 合
    const expanded = typing && height < restingViewportHeight - KEYBOARD_OPEN_DELTA;
    const expandedChanged = expanded !== keyboardExpanded;
    if(!heightChanged && !offsetChanged && !expandedChanged){
        return;//① 没有实质变化：不写变量、不重排
    }
    const chatActive = isChatPageActive();
    const chatArea = chatActive ? document.getElementById("chatArea") : null;
    const wasAtBottom = chatArea ? (chatArea.scrollHeight - chatArea.scrollTop - chatArea.clientHeight < 40) : false;
    //⑤ 键盘开合：先收窄 / 还原消息 DOM，再写 --app-height，这次整页重排就只算最近几条气泡
    //   毛玻璃特效保持原样，不降档
    if(expandedChanged){
        if(expanded){
            if(typeof enterCompactChat === "function"){
                enterCompactChat();
            }
        }else if(typeof exitCompactChat === "function"){
            exitCompactChat();
        }
    }
    if(heightChanged){
        appliedViewportHeight = height;
        document.documentElement.style.setProperty("--app-height", height + "px");
    }
    if(offsetChanged){
        appliedViewportOffset = offsetTop;
        document.documentElement.style.setProperty("--app-offset", offsetTop + "px");
    }
    if(expandedChanged){
        keyboardExpanded = expanded;
        if(window.scrollY !== 0){
            window.scrollTo(0, 0);//页面自身不滚，避免和 --app-height 重复计算留出空档
        }
        if(chatActive && wasAtBottom){
            chatArea.scrollTop = chatArea.scrollHeight;//原本就在底部才跟到最新一条
        }
        if(expanded){
            clearTimeout(viewportSettleTimer);
            if(wasAtBottom){
                viewportSettleTimer = setTimeout(function(){
                    viewportSettleTimer = null;
                    settleChatScrollToBottom();//键盘展开动画结束后补一次贴底
                }, KEYBOARD_SETTLE_MS);
            }
        }
    }
    if(expandedChanged || heightChanged){
        applyLetterWritePadding();//2.61 键盘弹起 / 收起时输入区高度变了，重算写信留白（弹窗没开直接返回）
    }
}
if(window.visualViewport){
    //resize 与 scroll 都要听：键盘弹起时高度变化走 resize，iOS 对齐可视区顶的位移变化走 scroll，
    //少了 scroll 会把中间态的下移量留在页面上（顶部一段空白、页面只剩一条）
    window.visualViewport.addEventListener("resize", scheduleViewportSync);
    window.visualViewport.addEventListener("scroll", scheduleViewportSync);
}
window.addEventListener("resize", scheduleViewportSync);
document.addEventListener("focusout", scheduleViewportSync);//兜底：失焦后可能不再有 resize，补一次让高度复位
syncViewportHeight();
