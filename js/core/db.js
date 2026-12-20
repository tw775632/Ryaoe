// ===== IndexedDB =====
let dbInstance = null;

//open the database
function openDB() {
    return new Promise(function(resolve,reject){
        //2.574 修复：版本升到 6，让「已经是 5 但没有 media 仓库」的老库在升级时补建
        //（老库若在缓存到旧 db.js 时升到了 5，之后一直按 5 打开就不会再走升级，media 永远缺失，
        // 媒体写入静默失败，迁移每次启动重跑并反复导备份）
        //2.59 版本升到 7：补建 audios 仓库（后台静音保活的静音音频）
        //8：添加了fragments仓库
        //9：添加了pats仓库（拍一拍文案）
        const request = indexedDB.open("chatAppDB",9);

        request.onupgradeneeded = function(event){
            const db = event.target.result;
            //create the object store,add a new type,plus version number+1
            if(!db.objectStoreNames.contains("messages")){
                db.createObjectStore("messages");//object store:messages
            }
            if(!db.objectStoreNames.contains("collections")){
                db.createObjectStore("collections");//object store:collections
            }
            if(!db.objectStoreNames.contains("diaries")){
                db.createObjectStore("diaries");//object store:diaries
            }
            if(!db.objectStoreNames.contains("images")){
                db.createObjectStore("images");//object store:images
            }
            if(!db.objectStoreNames.contains("settings")){
                db.createObjectStore("settings");//object store:settings
            }
            //2.57.1 信箱：只补建缺失的仓库，老库升级不动原有数据
            if(!db.objectStoreNames.contains("letters")){
                db.createObjectStore("letters");//object store:letters
            }
            //2.58 媒体仓库：图片/表情包单独存，消息里只留 mediaId
            if(!db.objectStoreNames.contains("media")){
                db.createObjectStore("media");//object store:media
            }
            //2.59 音频仓库：后台静音保活的静音音频（可再生，不进备份）
            if(!db.objectStoreNames.contains("audios")){
                db.createObjectStore("audios");//object store:audios
            }
            //8：添加了fragments仓库
            if(!db.objectStoreNames.contains("fragments")){
                db.createObjectStore("fragments");//object store:fragments
            }
            //9：拍一拍仓库，只新增，不动既有仓库与数据
            if(!db.objectStoreNames.contains("pats")){
                db.createObjectStore("pats");//object store:pats
            }
        };
        request.onsuccess = function(event){
            dbInstance = event.target.result;//get the database object,save all the object store
            resolve(dbInstance);//tell the promise that the database is opened
        };
        request.onerror = function(event){
            reject(event.target.error);//tell the promise that the database open failed
        };
        request.onblocked = function(){
            alert("请关闭其他标签页后刷新本页面");//tell the promise that the database open failed
        };
    });
}
//仓库是否存在：迁移前先问一句，不存在的仓库写不进去，别动数据也别删旧字段
function hasStore(storeName){
    return !!dbInstance && dbInstance.objectStoreNames.contains(storeName);
}
//save :object store\key\value
function saveData(storeName,key,value){
    return new Promise(function(resolve,reject){
        if(!hasStore(storeName)){
            console.warn("仓库不存在，写入已跳过：" + storeName);//别静默吞掉，否则迁移会反复重跑
            resolve();
            return;
        }
        try{
            const tx = dbInstance.transaction(storeName,"readwrite");//start a transaction,readwrite mode
            const store = tx.objectStore(storeName);//get the object store
            const req = store.put(value,key);
            req.onsuccess = function(){resolve();};
            req.onerror = function(){reject(req.error);};
        }catch(error){
            resolve();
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
