//导入全部数据：按钮只负责打开文件选择框，真正的处理在 #importFile 的 change 里
document.getElementById("importBtn").addEventListener("click", function () {
    document.getElementById("importFile").click();
});
//选完文件立刻导入；先清空 value，同一个文件可以重复导入
document.getElementById("importFile").addEventListener("change", async function () {
    const fileInput = this;
    const file = fileInput.files[0];
    if (!file) {
        return;
    }
    fileInput.value = "";

    const reader = new FileReader();
    reader.readAsText(file);

    reader.onload = async function (event) {
        const text = event.target.result;
        let data;
        try {
            data = JSON.parse(text);                 // 解析 JSON，格式不对就报错
        } catch (e) {
            alert("文件不是合法 JSON");
            return;
        }

        //导入统计：collections 按类型分开记，以后加新类型不用改这里
        const typeStats = {};
        Object.keys(COLLECTION_TYPES).forEach(function (typeKey) {
            typeStats[typeKey] = {
                name: COLLECTION_TYPES[typeKey].name,
                groupsAdded: 0,
                groupsSkipped: 0,
                cardsAdded: 0,
                cardsSkipped: 0,
            };
        });
        //整个导入过程的总账，聊天/设置先占位，后面填
        const importSummary = {
            collections: typeStats,
            chat: { imported: false, days: 0, count: 0 },
            fragments: { imported: false, count: 0 },
            letters: { imported: false, count: 0 },//2.576 信件：导入了几封
            pats: { imported: false, count: 0, groups: 0 },//2.9 拍一拍
            readings: { imported: false, count: 0 },//3.1 交流记录
            emotionCards: { imported: false, count: 0 },//4.0 情绪字卡
            reminders: { imported: false, items: 0, switches: 0, copies: 0 },//4.2 提醒事项 + 系统通知开关 / 文案
            inspectionCards: { imported: false, count: 0 },//3.35 查岗字卡
            todos: { imported: false, lists: 0, items: 0 },//3.4 待办：清单 + 条目
            settings: false,
        };

        // 导入字卡：兼容旧对象格式和新数组格式
        const incomingGroups = normalizeGroupList(data);
        if (incomingGroups.length > 0) {
            incomingGroups.forEach(function (incoming) {
                const groupName = String(incoming.name || "").trim();
                if (groupName === "") {
                    return;
                }
                const groupType = incoming.type || "wordCard";
                if (!typeStats[groupType]) {//以后出现新类型也兜底，不报错
                    typeStats[groupType] = {
                        name: groupType,
                        groupsAdded: 0,
                        groupsSkipped: 0,
                        cardsAdded: 0,
                        cardsSkipped: 0,
                    };
                }
                const stat = typeStats[groupType];
                //同类型、同名称的分组才算同一个
                let target = wordGroups.find(function (g) {
                    return g.name === groupName && (g.type || "wordCard") === groupType;
                });
                if (!target) {
                    target = { name: groupName, words: [], type: groupType };
                    wordGroups.push(target);
                    stat.groupsAdded++;
                } else {
                    stat.groupsSkipped++;
                }
                //该类型里已有的字卡直接跳过
                (incoming.words || []).forEach(function (word) {
                    if (!isWordExistInType(word, groupType)) {
                        target.words.push(word);
                        stat.cardsAdded++;
                    } else {
                        stat.cardsSkipped++;
                    }
                });
            });

            //去重 + 保证每个类型都有自己的“未分组”
            wordGroups = normalizeUngroupedGroups(dedupeWordGroups(wordGroups));
            await saveData("collections", "all", wordGroups);
        }

        // 导入消息
        if (data.messagesData !== undefined) {
            messagesData = data.messagesData;
            await saveData("messages", "all", messagesData);
            //统计：条数 + 覆盖多少天
            const daySet = new Set();
            messagesData.forEach(function (msg) {
                const day = String(msg.time || "").split(/[ T,]/)[0];//只取日期部分
                if (day !== "") {
                    daySet.add(day);
                }
            });
            importSummary.chat.imported = true;
            importSummary.chat.count = messagesData.length;
            importSummary.chat.days = daySet.size;
        }
        //导入设置：老备份没有这一项就保持当前设置
        if (data.settings !== undefined) {
            appSettings = normalizeSettings(data.settings);
            await saveSettings();
            resetPatGroupsCache();//2.9 分组名随设置一起换了，拍一拍视图重建
            renderSettingsForm();//按当前设置回填
            applyKeepAliveState();//2.59 导入的开关状态立刻生效（老备份缺键 → 关闭）
            importSummary.settings = true;
        }
        //2.9 拍一拍：记录按 id 去重合并；分组名单独带了的并集进来（未分类始终第一）
        let patGroupsAdded = 0;
        if (Array.isArray(data.tapGroups)) {
            patGroupsAdded = mergeTapGroups(data.tapGroups);
        }
        let patsAdded = 0;
        if (Array.isArray(data.pats) && data.pats.length > 0) {
            patsAdded = mergePatRecords(data.pats);
        }
        if (patsAdded > 0 || patGroupsAdded > 0) {
            await savePatRecords();
            importSummary.pats.imported = true;
            importSummary.pats.count = patsAdded;
            importSummary.pats.groups = patGroupsAdded;
        }
        //2.9 emoji 库：按值去重合并，只加不覆盖本地
        if (Array.isArray(data.emojis) && data.emojis.length > 0) {
            let emojiAdded = 0;
            data.emojis.forEach(function (value) {
                if (typeof value !== "string" || value === "" || emojiList.indexOf(value) !== -1) {
                    return;
                }
                emojiList.push(value);
                emojiAdded++;
            });
            if (emojiAdded > 0) {
                await saveEmojiList();
                renderEmojiManager();
            }
        }
        //2.58 导入媒体仓库：按 id 合并，已有的跳过
        //轻量化文件没有 media 字段，跳过这里即可，图片消息会显示占位而不是报错
        if (Array.isArray(data.media) && data.media.length > 0) {
            let mediaAdded = 0;
            data.media.forEach(function (item) {
                if (!item || !item.id) {
                    return;
                }
                //3.39 旧大组件已下线：备份里那两条按位置覆盖的判据不再导回，避免把刚清掉的图又写进 media
                if (item.id === HOME_WIDGET_MEDIA_ID || item.kind === HOME_WIDGET_MEDIA_KIND) {
                    return;
                }
                const existIndex = mediaData.findIndex(function (exist) { return exist && exist.id === item.id; });
                if (existIndex === -1) {
                    mediaData.push(item);
                    mediaAdded++;
                    return;
                }
                //2.574 头像 id 固定代表「这个位置」，备份里有就覆盖本机，其余媒体仍按 id 去重跳过
                //2.63 背景图同样是固定 id（聊天背景 / 主页面壁纸），按位置覆盖
                if (item.kind === MEDIA_KIND_AVATAR || item.kind === MEDIA_KIND_CHAT_BACKGROUND || item.kind === MEDIA_KIND_HOME_WALLPAPER) {
                    if (mediaData[existIndex].data !== item.data) {
                        mediaData[existIndex] = item;
                        mediaAdded++;
                    }
                }
            });
            if (mediaAdded > 0) {
                rebuildMediaMap();
                await saveData("media", "all", mediaData);
            }
        }
        //2.64 导入聊天图片：images 是「id → dataURL」的键值仓库，按 id 合并，已有的跳过
        //轻量化文件没有 images 字段，跳过这里即可，聊天图片会显示「不在本机」占位而不是报错
        if (data.images && typeof data.images === "object" && !Array.isArray(data.images)) {
            let imageAdded = 0;
            const imageIds = Object.keys(data.images);
            for (let i = 0; i < imageIds.length; i++) {
                const imageId = imageIds[i];
                if (imageId.indexOf(CHAT_IMAGE_KEY_PREFIX) !== 0) {
                    continue;//只认聊天图片的键（img_ 开头），别把别的记录写进 images
                }
                const existImage = await loadData("images", imageId);
                if (existImage !== null && existImage !== undefined) {
                    continue;//同 id 已在，跳过
                }
                await saveData("images", imageId, data.images[imageId]);
                imageAdded++;
            }
            if (imageAdded > 0) {
                await loadChatImages();//重新读进内存，下面 renderMessages 才取得到
            }
        }
        //2.65 时光碎片：优先按 id 去重，老数据没有 id 才用 text+time
if(Array.isArray(data.fragments) && data.fragments.length > 0){
    await loadFragmentsOnce();
    let fragmentAdded = 0;
    data.fragments.forEach(function(item){
        if(!item || typeof item !== "object" || typeof item.text !== "string"){
            return;
        }
                const exist = fragmentsData.some(function (old) {
                    if (!old) {
                        return false;
                    }
                    if (item.id && old.id) {
                        return old.id === item.id;//有 id 只认 id
                    }
                    return old.text === item.text && old.time === item.time;//没 id 才比内容
                });
                if (exist) {
                    return;
                }
                fragmentsData.push({
                    id: item.id || newFragmentId(),
                    text: item.text,
                    tag: item.tag || "#未分类",
                    imageId: item.imageId || "",
                    time: item.time || "",
                    peerReplyIds: Array.isArray(item.peerReplyIds) ? item.peerReplyIds : []
                });
                fragmentAdded++;
            });
            //2.576 导入的碎片必须落库，否则刷新后全丢
            if (fragmentAdded > 0) {
                await saveFragments();//fragments 仓库的 "fragments" 键，和碎片模块用同一个写法
                importSummary.fragments.imported = true;
                importSummary.fragments.count = fragmentAdded;
            }
        }
        //2.576 导入信件：备份里 letters 是数组且非空才处理
        //按 id 去重合并进内存 lettersData，再整份落库（letters 仓库的 "all" 键，与信箱 saveLetters 一致）
        //内存和库必须一起更新：lettersLoaded 启动就是 true，loadLettersOnce 不会再回读，只写库等于白写
        if (Array.isArray(data.letters) && data.letters.length > 0) {
            await loadLettersOnce();//启动时已读过，这里只兜底
            let letterAdded = 0;
            data.letters.forEach(function (item) {
                if (!item || typeof item !== "object") {
                    return;
                }
                const exist = lettersData.some(function (old) {
                    if (!old) {
                        return false;
                    }
                    if (item.id && old.id) {
                        return old.id === item.id;//有 id 只认 id：每日来信 id 是 R+日期，同 id 就是同一封
                    }
                    return old.direction === item.direction && old.date === item.date && old.body === item.body;//没 id 才比内容
                });
                if (exist) {
                    return;
                }
                lettersData.push(item);
                letterAdded++;
            });
            if (letterAdded > 0) {
                await saveLetters();
                importSummary.letters.imported = true;
                importSummary.letters.count = letterAdded;
                //正停在信箱页就立刻重绘，不用等下次进页
                const mailboxPage = document.getElementById("mailboxPage");
                if (mailboxPage && mailboxPage.classList.contains("active")) {
                    await renderMailbox();
                }
            }
        }
        //3.1 交流记录：按 id 去重合并进内存 readingsData，再整份落库（readings 仓库的 "all" 键）
        if (Array.isArray(data.readings) && data.readings.length > 0) {
            await loadReadingsOnce();
            let readingAdded = 0;
            data.readings.forEach(function (item) {
                if (!item || typeof item !== "object") {
                    return;
                }
                const exist = readingsData.some(function (old) {
                    return old && old.id === item.id;
                });
                if (exist) {
                    return;
                }
                readingsData.push({
                    id: item.id || newReadingId(),
                    kind: item.kind === READING_KIND_CARDS ? READING_KIND_CARDS : READING_KIND_FORGE,
                    title: String(item.title || "").trim() || "未命名记录",
                    items: Array.isArray(item.items) ? item.items : [],
                    time: item.time || ""
                });
                readingAdded++;
            });
            if (readingAdded > 0) {
                await saveReadings();
                importSummary.readings.imported = true;
                importSummary.readings.count = readingAdded;
                const recordsPage = document.getElementById("recordsPage");
                if (recordsPage && recordsPage.classList.contains("active")) {
                    await renderRecordsPage();
                }
            }
        }
        //4.0 情绪字卡：按 kind + group + text 去重合并，分组名取并集（未分类恒第一）
        if (data.emotionCards !== undefined) {
            const emotionAdded = mergeEmotionCards(data.emotionCards);
            if (emotionAdded > 0) {
                await saveEmotionCollection();
                importSummary.emotionCards.imported = true;
                importSummary.emotionCards.count = emotionAdded;
            }
        }
        //4.2 提醒：提醒事项按 id 去重合并，系统通知开关只覆盖文件里出现的键
        if (data.reminders !== undefined) {
            await loadRemindersOnce();//启动时已读过，这里只兜底
            const reminderMerged = await mergeReminderBackup(data.reminders);
            if (reminderMerged.items > 0 || reminderMerged.switches > 0 || reminderMerged.copies > 0) {
                importSummary.reminders.imported = true;
                importSummary.reminders.items = reminderMerged.items;
                importSummary.reminders.switches = reminderMerged.switches;
                importSummary.reminders.copies = reminderMerged.copies;
                const reminderPage = document.getElementById("reminderPage");
                if (reminderPage && reminderPage.classList.contains("active")) {
                    renderReminderItems();
                    renderReminderSystem();
                }
            }
        }
        //3.35 查岗字卡：地点卡按地点名合并行为，文本卡按「分组 + 文案」去重；与情绪字卡互不影响
        if (data.inspectionCards !== undefined) {
            await loadInspectionCardsOnce();//启动时已读过，这里只兜底
            const inspectionAdded = mergeInspectionCards(data.inspectionCards);
            if (inspectionAdded > 0) {
                await saveInspectionCards();
                importSummary.inspectionCards.imported = true;
                importSummary.inspectionCards.count = inspectionAdded;
            }
        }
        //3.4 待办：清单与条目都按 id 判断——同 id 整条覆盖、没见过的追加；导入后重绘小组件与待办页
        if (data.todos !== undefined) {
            await loadTodosOnce();//启动时已读过，这里只兜底
            const todoMerged = mergeTodoBackup(data.todos);
            if (todoMerged.lists > 0 || todoMerged.items > 0) {
                await saveTodos();
                importSummary.todos.imported = true;
                importSummary.todos.lists = todoMerged.lists;
                importSummary.todos.items = todoMerged.items;
                renderHomeTodo();//主页第三行小组件按导入后的清单重画
                const todoPage = document.getElementById("todoPage");
                if (todoPage && todoPage.classList.contains("active")) {
                    enterTodoPage();//正在待办页就回到清单列表重新读一遍
                }
            }
        }
        //2.574 导入后同样走一次头像迁移：旧备份里头像只在 images 里，复制进 media 才能按 id 取
        //迁移只复制不删原数据，不导备份；这些文件里没有 media 时头像会回退 images
        await migrateAvatars();
        await loadAvatarUrls();//按 media id 重新取头像，media 里没有会退回 images 老键
        await loadBackgroundUrls();//2.63 导入后重新取背景图；文件里没有 media（轻量）时回落为空
        renderBackgrounds();//2.63 立刻刷新两层背景，缺图就还原默认底色
        renderHomeWidget();//2.8 小组件按导入后的设置（纪念日）重绘；3.39 起不再有图片可读
        renderHomeNote();//3.395 备忘组件按导入后的文本与更改日期重绘

        renderMessages();                            // 统一重绘
        renderChatDetailForm();//详情页头像 / 称呼一起刷新
        renderWordsEditor();//导入后重绘分栏
        renderImportAllStat(importSummary);//最后弹统计窗
    };
});

//读一个文件并解析成对象，交给onDone继续处理
function readJsonFile(file, onDone) {
    const reader = new FileReader();
    reader.readAsText(file);
    reader.onload = function (event) {
        let data;
        try {
            data = JSON.parse(event.target.result);                 // 解析 JSON，格式不对就报错
        } catch (e) {
            alert("文件不是合法 JSON");
            return;
        }
        onDone(data);
    };
}

//把各种来源的分组数据统一成 [{name, words:[...]}]
//认识的来源：wordGroups（本站）、customReplyGroups（外部回复软件）、groups、根就是数组
//组内卡片键：words / items / replies / list，都当字卡；非字符串就尝试取 text/content/value
function normalizeGroupList(data) {
    if (data === null || data === undefined) {
        return [];
    }
    let source;
    if (data.wordGroups !== undefined) {
        source = data.wordGroups;
    } else if (Array.isArray(data.customReplyGroups)) {
        source = data.customReplyGroups;
    } else if (Array.isArray(data.groups)) {
        source = data.groups;
    } else if (Array.isArray(data)) {
        source = data;
    }
    if (source === undefined) {
        return [];
    }
    if (!Array.isArray(source)) {
        source = Object.entries(source).map(function (pair) {
            return { name: pair[0], words: pair[1] };
        });
    }
    return source.map(function (imcoming) {
        const rawWords = imcoming.words || imcoming.items || imcoming.replies || imcoming.list || [];
        return {
            name: String(imcoming.name || imcoming.groupName || "").trim(),
            type: imcoming.type || "wordCard",
            words: (Array.isArray(rawWords) ? rawWords : []).map(function (w) {
                if (typeof w === "string") {
                    return w.trim();
                }
                if (w && typeof w === "object") {
                    return String(w.text || w.content || w.value || "").trim();
                }
                return "";
            }).filter(function (w) {
                return w !== "";
            })
        };
    }).filter(function (g) {
        return g.name !== "";
    });
}

//点“导入字卡”，打开文件选择框
document.getElementById("importWordsBtn").addEventListener("click", function () {
    document.getElementById("importWordsFile").click();
});

//选完文件立刻导入，只导入字卡和字卡分组，不动聊天记录
document.getElementById("importWordsFile").addEventListener("change", function () {
    const fileInput = this;
    const file = fileInput.files[0];
    if (!file) {
        return;
    }
    readJsonFile(file, async function (data) {
        //2.9 在拍一拍页导入：只认 pats 与 tapGroups，按 id 去重合并
        if (currentCollectionType === PAT_TYPE) {
            const patsAdded = mergePatRecords(data.pats || (Array.isArray(data) ? data : []));
            const groupsAdded = mergeTapGroups(data.tapGroups);
            if (patsAdded === 0 && groupsAdded === 0) {
                alert("文件里没有拍一拍数据");
                fileInput.value = "";
                return;
            }
            await savePatRecords();
            renderWordsEditor();
            document.getElementById("importStatWords").textContent =
                "拍一拍：新增 " + patsAdded + " 个";
            document.getElementById("importStatGroups").textContent =
                "分组：新增 " + groupsAdded + " 个";
            document.getElementById("importStatModal").classList.add("show");
            fileInput.value = "";
            return;
        }
        const incomingGroups = normalizeGroupList(data);
        if (incomingGroups.length === 0) {
            alert("文件里没有字卡数据");
            fileInput.value = "";
            return;
        }

        let wordTotal = 0;
        let wordSkipped = 0;
        let groupTotal = 0;
        let groupSkipped = 0;

        incomingGroups.forEach(function (incoming) {
            const groupName = String(incoming.name || "").trim();
            if (groupName === "") {
                return;
            }
            const groupType = incoming.type || "wordCard";
            groupTotal++;
            //同类型、同名的分组才算同一个
            let target = wordGroups.find(function (g) {
                return g.name === groupName && (g.type || "wordCard") === groupType;
            });
            if (target) {
                groupSkipped++;
            } else {
                target = { name: groupName, words: [], type: groupType };
                wordGroups.push(target);
            }
            (incoming.words || []).forEach(function (raw) {
                const word = String(raw).trim();
                if (word === "") {
                    return;
                }
                wordTotal++;
                if (isWordExistInType(word, groupType)) {
                    wordSkipped++;
                    return;
                }
                target.words.push(word);
            });
        });

        //去重 + 保证每个类型都有自己的“未分组”
        wordGroups = normalizeUngroupedGroups(dedupeWordGroups(wordGroups));

        await saveData("collections", "all", wordGroups);
        renderWordsEditor();

        //统计弹窗：名字取当前类型
        const statTypeName = currentTypeName();
        document.getElementById("importStatWords").textContent =
            statTypeName + "：新增 " + (wordTotal - wordSkipped) + " 个，跳过重复 " + wordSkipped + " 个（共 " + wordTotal + " 个）";
        document.getElementById("importStatGroups").textContent =
            "分组：新增 " + (groupTotal - groupSkipped) + " 个，已存在 " + groupSkipped + " 个（共 " + groupTotal + " 个）";
        document.getElementById("importStatModal").classList.add("show");

        fileInput.value = "";
    });
});
document.getElementById("importStatCloseBtn").addEventListener("click", function () {
    document.getElementById("importStatModal").classList.remove("show");
});

//把“导入全部数据”的统计画进弹窗
//summary 结构：{collections:{类型key:{name,groupsAdded,groupsSkipped,cardsAdded,cardsSkipped}}, chat:{imported,days,count}, settings:true/false}
//以后新增的数据种类（日记、图片等），照着下面的写法继续 append 一段就行
function renderImportAllStat(summary) {
    const box = document.getElementById("importAllStatText");
    box.innerHTML = "";

    const head = document.createElement("p");
    head.textContent = "导入成功，本次共导入：";
    box.appendChild(head);

    //collections：每个这次有数据的类型一行
    Object.keys(summary.collections).forEach(function (typeKey) {
        const stat = summary.collections[typeKey];
        if (stat.groupsAdded + stat.groupsSkipped + stat.cardsAdded + stat.cardsSkipped === 0) {
            return;//这次没导入这个类型就跳过
        }
        const line = document.createElement("p");
        const unit = typeKey === "wordCard" ? "张" : "个";//字卡保留“张”，其他类型用“个”
        line.textContent = stat.name + "：分组新增 " + stat.groupsAdded +
            " 个（已存在 " + stat.groupsSkipped + " 个），" + stat.name + "新增 " +
            stat.cardsAdded + " " + unit + "（跳过重复 " + stat.cardsSkipped + " " + unit + "）";
        box.appendChild(line);
    });

    if (summary.chat.imported) {
        const line = document.createElement("p");
        line.textContent = "聊天记录：共 " + summary.chat.days + " 天，导入 " + summary.chat.count + " 条";
        box.appendChild(line);
    }

    if (summary.letters && summary.letters.imported) {//2.576 信件：不要再静默跳过
        const line = document.createElement("p");
        line.textContent = "信件：导入 " + summary.letters.count + " 封";
        box.appendChild(line);
    }

    if (summary.fragments && summary.fragments.imported) {//2.576 时光碎片：和落库一起补上统计行
        const line = document.createElement("p");
        line.textContent = "时光碎片：导入 " + summary.fragments.count + " 条";
        box.appendChild(line);
    }

    if (summary.pats && summary.pats.imported) {//2.9 拍一拍
        const line = document.createElement("p");
        line.textContent = "拍一拍：导入 " + summary.pats.count + " 条，分组 " + summary.pats.groups + " 个";
        box.appendChild(line);
    }

    if (summary.readings && summary.readings.imported) {//3.1 交流记录
        const line = document.createElement("p");
        line.textContent = "交流记录：导入 " + summary.readings.count + " 条";
        box.appendChild(line);
    }

    if (summary.emotionCards && summary.emotionCards.imported) {//4.0 情绪字卡
        const line = document.createElement("p");
        line.textContent = "情绪字卡：导入 " + summary.emotionCards.count + " 张";
        box.appendChild(line);
    }

    if (summary.reminders && summary.reminders.imported) {//4.2 提醒事项与系统通知开关 / 文案
        const line = document.createElement("p");
        line.textContent = "提醒事项：导入 " + summary.reminders.items + " 条，系统通知开关更新 "
            + summary.reminders.switches + " 项，文案新增 " + summary.reminders.copies + " 条";
        box.appendChild(line);
    }

    if (summary.inspectionCards && summary.inspectionCards.imported) {//3.35 查岗字卡
        const line = document.createElement("p");
        line.textContent = "查岗字卡：导入 " + summary.inspectionCards.count + " 条";
        box.appendChild(line);
    }

    if (summary.todos && summary.todos.imported) {//3.4 待办：清单与条目
        const line = document.createElement("p");
        line.textContent = "待办：清单 " + summary.todos.lists + " 个，条目 " + summary.todos.items + " 条";
        box.appendChild(line);
    }

    if (summary.settings) {
        const line = document.createElement("p");
        line.textContent = "设置：已应用";
        box.appendChild(line);
    }

    //以后新增：日记、图片等，在这里继续 box.appendChild 一行
    document.getElementById("importAllStatModal").classList.add("show");
}
document.getElementById("importAllStatCloseBtn").addEventListener("click", function () {
    document.getElementById("importAllStatModal").classList.remove("show");
});
