// ===== IndexedDB =====
let dbInstance = null;

//2.574 修复：版本升到 6，让「已经是 5 但没有 media 仓库」的老库在升级时补建
//（老库若在缓存到旧 db.js 时升到了 5，之后一直按 5 打开就不会再走升级，media 永远缺失，
// 媒体写入静默失败，迁移每次启动重跑并反复导备份）
//2.59 版本升到 7：补建 audios 仓库（后台静音保活的静音音频）
//8：添加了fragments仓库
//9：添加了pats仓库（拍一拍文案）
//10：修复「版本号已经是 9 但 pats 仓库缺失」的库：写入被静默跳过，拍一拍刷新后消失
//11：新增 emojis 仓库（自定义 emoji 库），只补建仓库，不动既有数据
//12：新增 readings 仓库（3.1 交流记录：刀装问答 / 卡牌传讯），同样只补建、不动既有数据
//13：新增 emotionCards 仓库（4.0 情绪字卡：情绪 / 心意 / 交流意图 三类卡库），只补建、不动既有数据
//14：新增 reminders 仓库（4.2 提醒：提醒事项 + 系统通知开关），只补建、不动既有数据
//15：新增 inspectionCards 仓库（3.35 查岗：地点 / 情话 / 互动 / 未分组 四栏卡库），只补建、不动既有数据
//16：新增 todos 仓库（3.4 待办：清单 + 条目），只补建、不动既有数据
const DB_VERSION = 16;
//所有必须存在的仓库：升级时只补缺的，不动已有数据
const DB_STORES = ["messages","collections","diaries","images","settings","letters","media","audios","fragments","pats","emojis","readings","emotionCards","reminders","inspectionCards","todos"];

function createMissingStores(db){
    DB_STORES.forEach(function(name){
        if(!db.objectStoreNames.contains(name)){
            db.createObjectStore(name);
        }
    });
}

//open the database
//version 可选：发现仓库缺失时用 db.version + 1 再开一次，确保补建
let dbOpenPromise = null;//3.1 最近一次 openDB 的 promise：写库前用它等库就绪
function openDB(version) {
    const targetVersion = typeof version === "number" ? version : DB_VERSION;
    const promise = new Promise(function(resolve,reject){
        let settled = false;
        let timer = null;
        function fail(error){
            if(settled){
                return;
            }
            settled = true;
            if(timer){
                clearTimeout(timer);
            }
            reject(error);
        }
        const request = indexedDB.open("chatAppDB",targetVersion);

        request.onupgradeneeded = function(event){
            createMissingStores(event.target.result);//create missing object stores,plus version number+1
        };
        request.onsuccess = function(event){
            const db = event.target.result;
            //已经按阻塞/超时失败过：这次成功也不要留下悬空连接，交给用户刷新后重来
            if(settled){
                db.close();
                return;
            }
            //别的页面要升级时主动让路：否则旧连接会把新版本的升级永远堵在 onblocked 上
            db.onversionchange = function(){
                db.close();
                if(dbInstance === db){
                    dbInstance = null;
                }
            };
            //2.9.1 自检：版本号够了但仓库缺失时，升一版补建，别让写入静默失败
            const missing = DB_STORES.some(function(name){
                return !db.objectStoreNames.contains(name);
            });
            if(missing){
                const nextVersion = db.version + 1;
                db.close();
                resolve(openDB(nextVersion));
                return;
            }
            settled = true;
            if(timer){
                clearTimeout(timer);
            }
            dbInstance = db;//get the database object,save all the object store
            resolve(dbInstance);//tell the promise that the database is opened
        };
        request.onerror = function(event){
            fail(event.target.error || new Error("数据库打开失败"));//tell the promise that the database open failed
        };
        //升级被别的标签页挡住时一定要 reject：之前的版本只弹 alert，promise 永远 pending，
        //boot 会停在 await openDB()，发消息也会停在 await saveData()，控制台却没有任何红字
        request.onblocked = function(){
            fail(new Error("数据库被其他页面占用，升级无法开始"));
        };
        //兜底超时：个别浏览器不一定及时触发 onblocked，不能让它无限等下去
        timer = setTimeout(function(){
            fail(new Error("数据库打开超时"));
        }, 8000);
    });
    dbOpenPromise = promise;
    return promise;
}

//3.1 写库前先确认库就绪：启动窗口 / 补建仓库的重开窗口里 dbInstance 还是 null，
//早先 saveData 会「仓库不存在，写入已跳过」直接 resolve，提问卡片就这样只留在内存里，刷新即丢
async function ensureDatabaseReady(){
    if(dbInstance){
        return true;
    }
    if(dbOpenPromise){
        try{
            await dbOpenPromise;
        }catch(error){
            console.warn("数据库打开失败，本次写入无法落库", error);
            dbOpenPromise = null;//别把一次失败缓存成永久状态，下次写库还能再试
        }
    }
    return !!dbInstance;
}
//仓库是否存在：迁移前先问一句，不存在的仓库写不进去，别动数据也别删旧字段
function hasStore(storeName){
    return !!dbInstance && dbInstance.objectStoreNames.contains(storeName);
}
//save :object store\key\value
//3.1 改成 async：先等库就绪再写，避免启动窗口里静默丢写
async function saveData(storeName,key,value){
    await ensureDatabaseReady();
    if(!hasStore(storeName)){
        console.warn("仓库不存在，写入已跳过：" + storeName);//别静默吞掉，否则迁移会反复重跑
        return false;
    }
    return new Promise(function(resolve,reject){
        try{
            const tx = dbInstance.transaction(storeName,"readwrite");//start a transaction,readwrite mode
            const store = tx.objectStore(storeName);//get the object store
            const req = store.put(value,key);
            req.onsuccess = function(){resolve(true);};
            req.onerror = function(){
                console.error("写库失败：" + storeName, req.error);
                resolve(false);//保持既有契约：不抛给调用方
            };
        }catch(error){
            console.error("写库异常：" + storeName, error);
            resolve(false);
        }
    });
}
//2.68 删一条记录：images 这种一次性内容用；仓库不存在或出错都静默完成，风格与 saveData 一致
function deleteData(storeName,key){
    return new Promise(function(resolve){
        if(!hasStore(storeName)){
            resolve();
            return;
        }
        try{
            const tx = dbInstance.transaction(storeName,"readwrite");
            const req = tx.objectStore(storeName).delete(key);
            req.onsuccess = function(){ resolve(); };
            req.onerror = function(){ resolve(); };
        }catch(error){
            resolve();
        }
    });
}

//2.64 读出一个仓库里的全部记录，返回「键 → 值」对象
//给 images 这种一条一个键的仓库用（media 存的是 all 下的数组，不需要这个）
function loadAllRecords(storeName){
    return new Promise(function(resolve){
        const result = {};
        if(!dbInstance || !dbInstance.objectStoreNames.contains(storeName)){
            resolve(result);
            return;
        }
        try{
            const tx = dbInstance.transaction(storeName,"readonly");
            const req = tx.objectStore(storeName).openCursor();
            req.onsuccess = function(event){
                const cursor = event.target.result;
                if(cursor){
                    result[String(cursor.key)] = cursor.value;//images 里存的就是 dataURL 字符串
                    cursor.continue();
                    return;
                }
                resolve(result);
            };
            req.onerror = function(){ resolve(result); };//读失败当空，不让首屏卡住
        }catch(error){
            resolve(result);
        }
    });
}
//read :object store\key\return Promise
function loadData(storeName,key){
    return new Promise(function(resolve,reject){
        if(!dbInstance || !dbInstance.objectStoreNames.contains(storeName)){
            resolve(null);
            return;
        }
        try{
        const tx = dbInstance.transaction(storeName,"readonly");//start a transaction,readonly mode
        const store = tx.objectStore(storeName);//get the object store
        const req = store.get(key);//read
        req.onsuccess = function(){resolve(req.result);};
        req.onerror = function(){reject(req.error);};
    }catch(error){
            resolve(null);
        }
    });
}
