/* ===== 2.9 表情包 =====
   输入栏 smile 键拉起上拉栏：一行 4 个缩略图、纵向滚动，点图即发送并收起。
   图片只存 media（kind:"sticker"），消息里只留 mediaId；删除时先看 messages 是否还在引用：
   有引用只标记 frozen（历史照常显示），无引用才真删。 */

//打开：和功能面板互斥，共用同一层遮罩；面板只负责发送，导入 / 删除在字卡编辑页
function openStickerSheet(){
    closeComposerSheet();//先收功能面板（它会把遮罩一起收掉）
    renderStickerPanel();
    document.getElementById("composerMask").classList.add("show");
    document.getElementById("stickerSheet").classList.add("show");
    document.getElementById("input").blur();//收起键盘
}

function closeStickerSheet(){
    const sheet = document.getElementById("stickerSheet");
    sheet.classList.remove("show");
    if(!document.getElementById("composerSheet").classList.contains("show")){
        document.getElementById("composerMask").classList.remove("show");
    }
}

function isStickerSheetOpen(){
    return document.getElementById("stickerSheet").classList.contains("show");
}

//能进面板的只有未冻结的表情包
function stickerMediaList(){
    return mediaData.filter(function(item){
        return item && item.kind === MEDIA_KIND_STICKER && !item.frozen;
    });
}

//面板与字卡页管理共用：canSend 才绑发送；withDelete 才出删除键
function renderStickerGrid(gridId, options){
    const opts = options || {};
    const grid = document.getElementById(gridId);
    if(!grid){
        return;
    }
    grid.innerHTML = "";
    const list = stickerMediaList();
    if(list.length === 0){
        grid.classList.add("is-empty");
        const empty = document.createElement("p");
        empty.className = "stickerEmpty";
        empty.textContent = opts.emptyText || "还没有表情包";
        grid.appendChild(empty);
        return;
    }
    grid.classList.remove("is-empty");
    list.forEach(function(item){
        const tile = document.createElement("div");
        tile.className = "stickerTile";

        const box = document.createElement(opts.canSend ? "button" : "div");
        box.className = "stickerTileBtn";
        if(opts.canSend){
            box.type = "button";
            box.setAttribute("aria-label", "发送表情包");
            box.addEventListener("click",function(){
                sendSticker(item.id);
            });
        }
        const img = document.createElement("img");
        img.src = item.data;
        img.alt = "表情包";
        box.appendChild(img);
        tile.appendChild(box);

        if(opts.withDelete){
            const delBtn = document.createElement("button");
            delBtn.type = "button";
            delBtn.className = "stickerDelete";
            delBtn.dataset.icon = "X";//图标由 hydrateIcons 填
            delBtn.setAttribute("aria-label", "删除表情包");
            delBtn.title = "删除表情包";
            delBtn.addEventListener("click",function(event){
                event.stopPropagation();
                deleteSticker(item.id);
            });
            tile.appendChild(delBtn);
        }

        grid.appendChild(tile);
    });
    hydrateIcons(grid);
    checkIcons();
}

//发送面板：只发送，不带导入与删除
function renderStickerPanel(){
    renderStickerGrid("stickerGrid", {
        emptyText:"还没有表情包，去字卡页导入一些吧",
        canSend:true,
        withDelete:false
    });
}

//字卡页管理：查看 + 删除（导入键在面板标题行）
function renderStickerManager(){
    renderStickerGrid("stickerManageGrid", {
        emptyText:"还没有表情包，点右上角导入一些吧",
        canSend:false,
        withDelete:true
    });
}

//点缩略图：只写 mediaId 引用，不复制图片数据
async function sendSticker(mediaId){
    closeStickerSheet();
    const msg = {
        who:"user",
        type:"sticker",
        mediaId:mediaId,
        time:new Date().toLocaleString()
    };
    messagesData.push(msg);
    await saveData("messages","all",messagesData);
    try{
        appendMessage(msg);
    }catch(error){
        console.error("表情包渲染失败", error);
    }
}

//删除保护：被 messages 引用就不真删，只冻结隐藏；没人引用才真正移除
async function deleteSticker(mediaId){
    const item = mediaData.find(function(exist){
        return exist && exist.id === mediaId;
    });
    if(!item || item.kind !== MEDIA_KIND_STICKER){
        return;//已经删掉 / 不是表情包：静默返回，不报错
    }
    if(!window.confirm("确定删除这个表情包吗？聊天记录里已引用的会保留历史显示")){
        return;
    }
    const referenced = messagesData.some(function(msg){
        return msg && msg.type === "sticker" && msg.mediaId === mediaId;
    });
    if(referenced){
        item.frozen = true;//冻结：面板里消失，历史照常显示
        await saveData("media","all",mediaData);
    }else{
        mediaData = mediaData.filter(function(exist){
            return exist !== item;
        });
        rebuildMediaMap();
        await saveData("media","all",mediaData);
    }
    renderStickerPanel();
    renderStickerManager();
}

//读文件为 dataURL
function readStickerFile(file){
    return new Promise(function(resolve,reject){
        const reader = new FileReader();
        reader.onload = function(){ resolve(reader.result); };
        reader.onerror = function(){ reject(reader.error); };
        reader.readAsDataURL(file);
    });
}

//导入：同样的图片只留一份；之前被冻结的同图直接解冻复用
async function importStickerFiles(files){
    const list = Array.prototype.slice.call(files || []);
    let added = 0;
    let skipped = 0;
    let failed = 0;
    for(let i = 0; i < list.length; i++){
        const file = list[i];
        if(!/^image\//.test(file.type) || file.size > 20 * 1024 * 1024){
            skipped++;
            continue;
        }
        let dataUrl = "";
        try{
            dataUrl = await readStickerFile(file);
        }catch(error){
            failed++;
            continue;
        }
        const exist = mediaData.find(function(item){
            return item && item.kind === MEDIA_KIND_STICKER && item.data === dataUrl;
        });
        if(exist){
            if(exist.frozen){
                exist.frozen = false;//同一张图重新导入：解冻，不再存一份
                await saveData("media","all",mediaData);
                added++;
            }else{
                skipped++;
            }
            continue;
        }
        await addMedia(dataUrl, MEDIA_KIND_STICKER);
        added++;
    }
    renderStickerPanel();
    renderStickerManager();
    if(skipped > 0 || failed > 0){
        alert("已导入 " + added + " 个，跳过 " + skipped + " 个，失败 " + failed + " 个");
    }
}

document.getElementById("emojiBtn").addEventListener("click",function(){
    if(isStickerSheetOpen()){
        closeStickerSheet();
        return;
    }
    openStickerSheet();
});

const stickerManageImportBtn = document.getElementById("stickerManageImportBtn");
if(stickerManageImportBtn){
    stickerManageImportBtn.addEventListener("click",function(){
        const input = document.getElementById("stickerFileInput");
        input.value = "";//允许连续选同一批图
        input.click();
    });
}

document.getElementById("stickerFileInput").addEventListener("change",function(){
    //先把 FileList 拷成数组：清空 value 后原 FileList 会一起变空
    const files = Array.prototype.slice.call(this.files || []);
    this.value = "";//选完立刻清空，下一次照样能触发
    importStickerFiles(files);
});
