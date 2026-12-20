/* ===== 2.9 emoji 库 =====
   存在独立的 emojis 仓库（数组，键 "all"），只给 peer 回复用：
   peer 每条文字消息独立 20% 把一个随机 emoji 拼到前面或后面（各 50%）。
   user 端不提供发送入口，用系统键盘自己打。 */

//1–2 个字符（按 Unicode 码点算，避免把代理对截成半个）
function emojiCharCount(value){
    return Array.from(value).length;
}

async function saveEmojiList(){
    await saveData("emojis","all",emojiList);
}

//字卡编辑页的 emoji 管理：查看 + 删除
function renderEmojiManager(){
    const grid = document.getElementById("emojiManageGrid");
    if(!grid){
        return;
    }
    grid.innerHTML = "";
    if(emojiList.length === 0){
        grid.classList.add("is-empty");
        const empty = document.createElement("p");
        empty.className = "stickerEmpty";
        empty.textContent = "还没有 emoji，点右上角添加";
        grid.appendChild(empty);
        return;
    }
    grid.classList.remove("is-empty");
    emojiList.forEach(function(value){
        const tile = document.createElement("div");
        tile.className = "emojiTile";

        const span = document.createElement("span");
        span.className = "emojiValue";
        span.textContent = value;
        tile.appendChild(span);

        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "stickerDelete";
        delBtn.dataset.icon = "X";//图标由 hydrateIcons 填
        delBtn.setAttribute("aria-label", "删除 emoji");
        delBtn.title = "删除 emoji";
        delBtn.addEventListener("click",function(){
            deleteEmoji(value);
        });
        tile.appendChild(delBtn);

        grid.appendChild(tile);
    });
    hydrateIcons(grid);
    checkIcons();
}

async function deleteEmoji(value){
    const index = emojiList.indexOf(value);
    if(index === -1){
        return;//已经删掉了：静默返回，不报错
    }
    if(!window.confirm("确定删除 emoji「" + value + "」吗？")){
        return;
    }
    emojiList.splice(index,1);
    await saveEmojiList();
    renderEmojiManager();
}

//添加：只接受 1–2 个字符，不允许重复
document.getElementById("emojiAddBtn").addEventListener("click",async function(){
    const raw = window.prompt("输入 emoji（1–2 个字符）", "");
    if(raw === null){
        return;
    }
    const value = raw.trim();
    if(value === "" || emojiCharCount(value) > 2){
        window.alert("emoji 只能是 1–2 个字符");
        return;
    }
    if(emojiList.indexOf(value) !== -1){
        window.alert("这个 emoji 已经有了");
        return;
    }
    emojiList.push(value);
    await saveEmojiList();
    renderEmojiManager();
});
