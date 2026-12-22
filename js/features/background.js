//2.63 背景图：聊天背景 + 主页面壁纸
//压缩参数对齐聊天图片那套（长边 1600 / JPEG 0.82），但不裁剪、保持原比例
const BACKGROUND_MAX_EDGE = 1600;//长边上限
const BACKGROUND_QUALITY = 0.82;//重画成 JPEG 的质量

let backgroundPickSlot = null;//当前操作的是哪个位置：chat / home

//把选中的图缩到长边上限以内，保持原比例，只缩不放；透明图垫白底再转 JPEG
async function prepareBackgroundImage(file){
    const original = await readImageFileAsDataUrl(file);//先读成 dataURL（chat-image.js 里的通用函数）
    const image = await decodeImageDataUrl(original);//解码拿原始宽高，解不出来会抛错
    const width = image.naturalWidth || image.width;
    const height = image.naturalHeight || image.height;
    if(!width || !height){
        throw new Error("size unknown");//尺寸都拿不到就当读图失败
    }
    const scale = Math.min(1, BACKGROUND_MAX_EDGE / Math.max(width, height));//只缩不放
    const targetWidth = Math.max(1, Math.round(width * scale));
    const targetHeight = Math.max(1, Math.round(height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";//透明图转 JPEG 时垫白底
    ctx.fillRect(0, 0, targetWidth, targetHeight);
    ctx.drawImage(image, 0, 0, targetWidth, targetHeight);//按目标尺寸重画，比例不变、不裁剪
    return canvas.toDataURL("image/jpeg", BACKGROUND_QUALITY);
}

//按位置取固定 id 与 kind
function backgroundKindOf(slot){
    return slot === "home" ? MEDIA_KIND_HOME_WALLPAPER : MEDIA_KIND_CHAT_BACKGROUND;
}

//保存：固定 id 覆盖式写入（和头像一样，同一个位置只留一条），写库成功后再改内存
async function saveBackgroundImage(slot, dataUrl){
    const id = BACKGROUND_KEYS[slot];
    const nextMedia = mediaData.filter(function(item){ return !item || item.id !== id; });//先摘掉同 id 的旧记录
    nextMedia.push({
        id: id,
        kind: backgroundKindOf(slot),
        mime: mediaMimeOf(dataUrl),
        data: dataUrl,
        createdAt: Date.now(),
    });
    await saveData("media", "all", nextMedia);//先在副本上拼好，再一次写入
    mediaData = nextMedia;
    rebuildMediaMap();
    backgroundUrls[slot] = dataUrl;
}

//恢复默认：删掉固定 id 那条记录并清缓存；media 不可用时 saveData 自己会跳过，不报错
async function clearBackgroundImage(slot){
    const id = BACKGROUND_KEYS[slot];
    const nextMedia = mediaData.filter(function(item){ return !item || item.id !== id; });
    await saveData("media", "all", nextMedia);
    mediaData = nextMedia;
    rebuildMediaMap();
    backgroundUrls[slot] = "";
}

//初始化时读一次：两个固定 id 都在 mediaMap 里，取不到就是空串（轻量恢复后没有 media 也不报错）
async function loadBackgroundUrls(){
    const slots = ["chat", "home"];
    for(let i = 0; i < slots.length; i++){
        const slot = slots[i];
        const item = mediaMap[BACKGROUND_KEYS[slot]];
        backgroundUrls[slot] = item && isEmbeddedDataUrl(item.data) ? item.data : "";
    }
}

//把缓存里的图铺到背景层；没有图就清空 background-image，背景层透明，和原来一样
function renderBackgrounds(){
    const layers = {
        chat: document.getElementById("chatBackgroundLayer"),
        home: document.getElementById("homeWallpaperLayer"),
    };
    Object.keys(layers).forEach(function(slot){
        const layer = layers[slot];
        if(!layer){
            return;
        }
        const url = backgroundUrls[slot];
        layer.style.backgroundImage = url ? 'url("' + url + '")' : "";
    });
    //3.2 有聊天壁纸才给 #app 挂 has-chat-bg：气泡 / 卡片据此切成磨砂玻璃，没壁纸保持实色
    //设图、清除、启动恢复、导入恢复都会走到 renderBackgrounds，状态只有这一个出口
    const appEl = document.getElementById("app");
    if(appEl){
        appEl.classList.toggle("has-chat-bg", !!backgroundUrls.chat);
    }
}

//选图：先清 value，才能连续选同一张
function openBackgroundPicker(slot){
    backgroundPickSlot = slot;
    const input = document.getElementById(slot === "home" ? "homeWallpaperFileInput" : "chatBackgroundFileInput");
    input.value = "";
    input.click();
}

//入口点击：没有背景直接选图；已有背景先弹出「选择图片 / 恢复默认 / 取消」
function openBackgroundEntry(slot){
    backgroundPickSlot = slot;
    if(!backgroundUrls[slot]){
        openBackgroundPicker(slot);//没有背景：直接拉起选图
        return;
    }
    document.getElementById("backgroundChoiceTitle").textContent = slot === "home" ? "主页面壁纸" : "当前聊天背景";
    document.getElementById("backgroundChoiceModal").classList.add("show");
}

function closeBackgroundChoice(){
    document.getElementById("backgroundChoiceModal").classList.remove("show");
}

//选完图：解码 / 压缩 / 写库任一步失败都静默退出，不留半截状态
async function handleBackgroundFile(slot, file){
    if(!file || !/^image\//.test(file.type)){
        return;//非图片文件当没选
    }
    let dataUrl;
    try{
        dataUrl = await prepareBackgroundImage(file);
    }catch(error){
        return;//解码或压缩失败：保持原背景不动
    }
    if(!dataUrl){
        return;
    }
    try{
        await saveBackgroundImage(slot, dataUrl);
    }catch(error){
        return;//写库失败：内存与页面也都不改
    }
    renderBackgrounds();
}

//两处入口
document.getElementById("chatBackgroundEntryBtn").addEventListener("click", function(){
    openBackgroundEntry("chat");
});
document.getElementById("homeWallpaperEntryBtn").addEventListener("click", function(){
    openBackgroundEntry("home");
});

//小窗三个按钮：选图 / 恢复默认 / 取消
document.getElementById("backgroundChooseBtn").addEventListener("click", function(){
    const slot = backgroundPickSlot;
    closeBackgroundChoice();
    if(slot){
        openBackgroundPicker(slot);
    }
});
document.getElementById("backgroundResetBtn").addEventListener("click", async function(){
    const slot = backgroundPickSlot;
    closeBackgroundChoice();
    if(!slot){
        return;
    }
    await clearBackgroundImage(slot);
    renderBackgrounds();//立刻还原成默认底色
});
document.getElementById("backgroundCancelBtn").addEventListener("click", closeBackgroundChoice);
document.getElementById("backgroundChoiceModal").addEventListener("click", function(event){
    if(event.target === this){
        closeBackgroundChoice();//点遮罩关闭
    }
});

//两个隐藏 input：选完清 value，同一张图也能再选一次
[["chatBackgroundFileInput", "chat"], ["homeWallpaperFileInput", "home"]].forEach(function(pair){
    document.getElementById(pair[0]).addEventListener("change", function(){
        const file = this.files && this.files[0];
        this.value = "";
        if(file){
            handleBackgroundFile(pair[1], file);
        }
    });
});
