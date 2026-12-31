//3.39 主页面改版：单页四行，去掉圆点翻页与左右滑动
//第一行左上 2×2 入口 = 提醒 + 三个「未做」占位；第四行右下 2×2 入口 = 聊天 / 信箱 / 时光碎片 / 交流
//外观定稿见 .selfcheck/home-mockups/src/mockup.html；这里只管「格子放什么、点了去哪」
const HOME_APPS_TOP = [//第一行左侧：只有提醒能用，其余三个是占位，不可点
    {name:"提醒", page:"reminderPage", icon:"bell"},//4.2 提醒：提醒事项 / 系统通知
    {name:"未做", icon:"circle-dashed", soon:true},//占位：虚线圆图标 + 不可点
    {name:"未做", icon:"circle-dashed", soon:true},
    {name:"未做", icon:"circle-dashed", soon:true},
];
const HOME_APPS_BOTTOM = [//第四行右侧：四个真实入口
    {name:"聊天", page:"chatPage", icon:"message-circle-more"},
    {name:"信箱", page:"mailboxPage", icon:"mail"},//2.57.1 信箱入口
    {name:"时光碎片", page:"fragmentsPage", icon:"gift"},//时光碎片入口
    {name:"交流", page:"exchangePage", icon:"user-round-star"},//3.1 交流
];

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

//单个入口：入口块（图标 + 名称）；占位项只加 isSoon，不绑点击，点了没有任何反应
function buildHomeEntry(app){
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "homeEntry" + (app.soon ? " isSoon" : "");
    if(app.soon){
        btn.setAttribute("aria-disabled", "true");//只是标注，不加 disabled：disabled 会让图标自检拿不到占位
    }
    const tile = document.createElement("span");
    tile.className = "homeEntryTile";
    const icon = document.createElement("span");
    icon.className = "homeEntryIcon";
    icon.dataset.icon = app.icon;//统一由 icons.js 填充
    const name = document.createElement("span");
    name.className = "homeEntryName";
    name.textContent = app.name;
    tile.appendChild(icon);
    btn.appendChild(tile);
    btn.appendChild(name);
    if(!app.soon){
        btn.addEventListener("click", function(){
            showPage(app.page);
        });
    }
    return btn;
}

//按固定格子表重画两处入口：格子数与设计稿一一对应，不再分页
function renderHome(){
    const topGrid = document.getElementById("homeTopGrid");
    const bottomGrid = document.getElementById("homeBottomGrid");
    if(!topGrid || !bottomGrid){
        return;
    }
    topGrid.innerHTML = "";
    bottomGrid.innerHTML = "";
    HOME_APPS_TOP.forEach(function(app){
        topGrid.appendChild(buildHomeEntry(app));
    });
    HOME_APPS_BOTTOM.forEach(function(app){
        bottomGrid.appendChild(buildHomeEntry(app));
    });
    hydrateIcons(document.getElementById("homePage"));//主页面重绘后补填入口图标
    checkIcons();//主页面重绘后自检一次
    if(typeof renderHomeTodo === "function"){
        renderHomeTodo();//3.4 待办小组件：周数 / 日期与今天的前四条跟着一起刷新
    }
}

//3.4 待办组件：整块可点，进待办页（清单 / 日期两个页签都在那一页）
document.getElementById("homeTodoCard").addEventListener("click", function(){
    showPage("todoPage");
});
