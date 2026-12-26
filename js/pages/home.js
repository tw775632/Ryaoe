const HOME_APPS = [//2.53-A 主页面：手机桌面式排布
//软件表：按添加顺序排列；位置固定，不做拖拽排序
    {name:"聊天", page:"chatPage", icon:"message-circle-more"},
    {name:"信箱", page:"mailboxPage", icon:"mail"},//2.57.1 信箱入口
    {name:"时光碎片", page:"fragmentsPage", icon:"gift"},//时光碎片入口
    {name:"交流", page:"exchangePage", icon:"user-round-star"},//3.1 交流：进交流骨架页
    {name:"提醒", page:"reminderPage", icon:"bell"},//4.2 提醒：提醒事项 / 系统通知
];
//2.8 软件区固定两行、每行 4 个：一页 8 格，超出才翻到下一页
const HOME_COLUMNS = 4;
const HOME_ROWS_PER_PAGE = 2;
const HOME_PER_PAGE = HOME_COLUMNS * HOME_ROWS_PER_PAGE;
let homePageIndex = 0;//当前桌面页

//3.0 轻提示：复用主页面里那颗提示胶囊，显示 1.8 秒后淡出；连续点击只重置计时
let homeHintTimer = null;
function showHomeHint(text){
    const hint = document.getElementById("homeHint");
    if(!hint){
        return;
    }
    clearTimeout(homeHintTimer);
    hint.textContent = text;
    hint.classList.add("show");
    homeHintTimer = setTimeout(function(){
        hint.classList.remove("show");
    }, 1800);
}

function goHomePage(index){
    const pages = document.querySelectorAll(".homeAppPage");
    if(pages.length === 0) return;
    homePageIndex = Math.max(0, Math.min(index, pages.length - 1));
    document.getElementById("homePages").style.transform = "translateX(" + (-homePageIndex * 100) + "%)";
    document.querySelectorAll(".homeDot").forEach(function(dot, i){
        dot.classList.toggle("active", i === homePageIndex);
    });
}

//按固定每页 8 格分页（软件区高度由 CSS 定死，两行 + 圆点 + 底栏永远在屏内）
function renderHome(){
    const pagesBox = document.getElementById("homePages");
    const dotsBox = document.getElementById("homeDots");
    if(!pagesBox || !dotsBox) return;
    const pageCount = Math.max(1, Math.ceil(HOME_APPS.length / HOME_PER_PAGE));
    if(homePageIndex >= pageCount) homePageIndex = pageCount - 1;

    pagesBox.innerHTML = "";
    dotsBox.innerHTML = "";
    for(let p = 0; p < pageCount; p++){
        const pageEl = document.createElement("div");
        pageEl.className = "homeAppPage";
        HOME_APPS.slice(p * HOME_PER_PAGE, (p + 1) * HOME_PER_PAGE).forEach(function(app){
            const btn = document.createElement("button");
            btn.className = "homeApp";
            btn.type = "button";
            const icon = document.createElement("span");
            icon.className = "homeAppIcon";
            icon.dataset.icon = app.icon;//统一由 icons.js 填充
            const name = document.createElement("span");
            name.className = "homeAppName";
            name.textContent = app.name;
            btn.appendChild(icon);
            btn.appendChild(name);
            btn.addEventListener("click", function(){
                if(app.comingSoon){//3.0 占位入口：只给一句轻提示，不跳空页面
                    showHomeHint("交流功能即将上线");
                    return;
                }
                showPage(app.page);
            });
            pageEl.appendChild(btn);
        });
        pagesBox.appendChild(pageEl);

        const dot = document.createElement("button");
        dot.className = "homeDot" + (p === homePageIndex ? " active" : "");
        dot.type = "button";
        dot.setAttribute("aria-label", "第" + (p + 1) + "页");
        dot.addEventListener("click", function(){ goHomePage(p); });
        dotsBox.appendChild(dot);
    }
    goHomePage(homePageIndex);
    hydrateIcons(pagesBox);//主页面重绘后补填软件图标
    checkIcons();//主页面重绘后自检一次
}

//左右滑动翻页：水平位移超过 40px 才翻页，避免误触
(function(){
    const pager = document.getElementById("homePager");
    let startX = null;
    pager.addEventListener("pointerdown", function(event){ startX = event.clientX; });
    pager.addEventListener("pointerup", function(event){
        if(startX === null) return;
        const dx = event.clientX - startX;
        startX = null;
        if(Math.abs(dx) > 40) goHomePage(homePageIndex + (dx < 0 ? 1 : -1));
    });
    pager.addEventListener("pointercancel", function(){ startX = null; });
})();

