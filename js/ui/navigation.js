function showPage(pageId){
    pages.forEach(function(page){
        page.classList.remove("active");
    });
    document.getElementById(pageId).classList.add("active");
    //3.39 主页面改版：只有桌面这层铺浅色底（磨砂组件要对着浅色底才透得出层次），别的页面保持原样
    //3.4 待办页也是整页磨砂卡，跟着一起铺这层浅色底
    document.getElementById("app").classList.toggle("isHome", pageId === "homePage" || pageId === "todoPage");
    //底栏选中态：当前页签蓝色，其余深灰
    barBtn.forEach(function(btn){
        btn.classList.toggle("active", btn.dataset.page === pageId);
    });
    const bottomBar = document.getElementById("bottomBar");
    if(pageId === "chatPage" || pageId === "chatDetailPage" || pageId === "chatHistoryPage" || pageId === "questionFinderPage" || pageId === "mailboxPage" || pageId === "fragmentsPage" || pageId === "exchangePage" || pageId === "recordsPage" || pageId === "recordDetailPage" || pageId === "reminderPage" || pageId === "todoPage"){//聊天页、详情页、查找聊天记录页、查找问题卡片页、信箱、时光碎片、3.1 交流各页、4.2 提醒页、3.4 待办页都不显示底栏
        bottomBar.style.display = "none";
        if(pageId === "chatPage"){
            if(typeof enterChatPageRender === "function"){
                enterChatPageRender();//⑤ 进页先只渲染最近一段，往上翻再一批批补
            }
            const chatArea = document.getElementById("chatArea");
            if(!pendingJumpDate){//从日历跳转进来时不贴底，等渲染完成后再定位到目标日期
                chatArea.scrollTop = chatArea.scrollHeight;
            }
        }
    }else{
        bottomBar.style.display = "flex";
    }
    if(pageId !== "chatPage"){
        closeComposerSheet();//离开聊天页时把底部面板收掉
    }
    if(pageId === "settingPage"){//每次进设置页，按当前设置回填
        renderSettingsForm();
    }
    if(pageId === "chatDetailPage"){//每次进详情页，把当前名字回填到输入框
        renderChatDetailForm();
    }
    if(pageId === "chatHistoryPage"){//每次进查找页都重算月历，并滚到当前月份
        renderChatHistory();
    }
    if(pageId === "questionFinderPage"){//2.76 每次进查找问题页：清空搜索状态并重画列表
        resetQuestionFinder();
    }
    if(pageId === "homePage"){//回到桌面时重画入口格子（3.39 起单页四行，没有分页）
        renderHome();
    }
    if(pageId === "mailboxPage"){//2.57.1 每次进信箱都回到「寄出的信」并重算状态行与列表
        mailboxSide = "sent";
        renderMailbox();
    }
        if(pageId === "fragmentsPage"){//每次进时光碎片页，重算总览页
        renderFragmentsPage().catch(function(error){
            console.error("时光碎片页渲染失败", error);
        });
    }
    if(pageId === "exchangePage"){//3.1 每次进交流都回到「卡牌传讯」页签（同信箱）
        enterExchangePage();
    }
    if(pageId === "recordsPage"){//3.1 每次进记录页都重读记录库再画
        renderRecordsPage().catch(function(error){
            console.error("记录页渲染失败", error);
        });
    }
    if(pageId === "recordDetailPage"){//3.1 详情页按当前记录 id 重画
        renderRecordDetail();
    }
    if(pageId === "reminderPage"){//4.2 每次进提醒页都回到「提醒事项」并重画两个列表
        enterReminderPage();
    }
    if(pageId === "todoPage"){//3.4 每次进待办页都回到「清单」页签的清单列表
        enterTodoPage();
    }
}


document.getElementById("backHomeBtn").addEventListener("click",function(){
        showPage("homePage");
    });
document.getElementById("chatMoreBtn").addEventListener("click",function(){
    showPage("chatDetailPage");//顶栏「…」进入聊天详情
});
document.getElementById("chatDetailBackBtn").addEventListener("click",function(){
    showPage("chatPage");//返回聊天页，名字不回退
});

barBtn.forEach(function(btn){
    btn.addEventListener("click",function(){
        showPage(btn.dataset.page);
    });
});

//3.39 首屏就是桌面：底栏第一个页签一开始就是选中态（以前要等第一次 showPage 才点蓝）
barBtn.forEach(function(btn){
    btn.classList.toggle("active", btn.dataset.page === "homePage");
});
