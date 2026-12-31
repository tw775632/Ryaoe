let lettersData = [];//信件：{ id, direction, body, toName, fromName, date, status, reply, replyCards, createdAt }
let lettersLoaded = false;//是否已经从 IndexedDB 读过
let mailboxSide = "sent";//当前页签：sent 寄出的信 / received 收到的信
//3.396 自动弹写信窗的「当天」标记：记的是弹过的本地日期键 YYYY-MM-DD，不是布尔
//2.61 原本用布尔（本次打开网站只弹一次），但主屏 PWA 可以被推送唤醒复用几天不重载，
//布尔一旦置 true 就再也没人复位，跨天后这条永久失效；换成日期键后跨天自然失效，同一天不重复弹
let letterAutoWriteShownDate = "";
const mailboxExpanded = {};//月分组展开状态："sent|2026-12" → true/false

//本地日期键：YYYY-MM-DD，判断“当天是否已写信”都按本地日期走
function mailboxDateKey(date){
    return date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0") + "-" + String(date.getDate()).padStart(2, "0");
}
function mailboxTodayKey(){
    return mailboxDateKey(new Date());
}
//YYYY-MM-DD → YYYY-MM：按月分组用
function mailboxMonthOf(dateKey){
    return String(dateKey || "").slice(0, 7);
}
//YYYY-MM → 「2026年12月」
function mailboxMonthLabel(monthKey){
    const parts = monthKey.split("-");
    return parts[0] + "年" + Number(parts[1]) + "月";
}
//YYYY-MM-DD → 「12月11日」：卡片角标用
function mailboxDateLabel(dateKey){
    const parts = String(dateKey || "").split("-");
    if(parts.length !== 3) return "";
    return Number(parts[1]) + "月" + Number(parts[2]) + "日";
}
//YYYY-MM-DD → 「2026年12月11日」：落款日期用
function mailboxDateFull(dateKey){
    const parts = String(dateKey || "").split("-");
    if(parts.length !== 3) return "";
    return parts[0] + "年" + Number(parts[1]) + "月" + Number(parts[2]) + "日";
}

async function loadLettersOnce(){
    if(lettersLoaded) return;
    const saved = await loadData("letters","all");
    lettersData = Array.isArray(saved) ? saved : [];
    lettersLoaded = true;
    armLetterDueTimer();//库读完先挂上到点定时器：只停在首页也要能准时收到今天这封
}
async function saveLetters(){
    await saveData("letters","all",lettersData);
}
//当天是否已经寄过信
function hasSentLetterToday(){
    const today = mailboxTodayKey();
    return lettersData.some(function(letter){
        return letter.direction === "sent" && letter.date === today;
    });
}
//某个页签下的信件：由新到旧
function lettersOfSide(side){
    return lettersData.filter(function(letter){
        return letter.direction === side;
    }).sort(function(a,b){
        return (b.createdAt || 0) - (a.createdAt || 0);
    });
}
//月分组是否展开：没手动切过就默认当月展开、其余折叠
function isMonthExpanded(side, monthKey){
    const key = side + "|" + monthKey;
    if(Object.prototype.hasOwnProperty.call(mailboxExpanded, key)){
        return mailboxExpanded[key];
    }
    return monthKey === mailboxMonthOf(mailboxTodayKey());
}

// ===== 2.57.2 peer 回信 + 2.57.3 每日来信 / 回信 / 留言 =====
//数量与分隔符集中在这里，以后增删只动这几个常量
const LETTER_REPLY_MIN_HOURS = 18;//回信最快：寄出后 18 小时
const LETTER_REPLY_MAX_HOURS = 24;//回信最慢：寄出后 24 小时
const LETTER_CARD_COUNT = { min: 8, max: 12 };//收信/回信的字卡张数
const LETTER_TAROT_COUNT = { min: 0, max: 3 };//收信/回信夹的牌数：塔罗 + 雷诺曼同一个池，合计 0–3 张，配比任意
const LETTER_FOLLOWUP_CARD_COUNT = { min: 6, max: 10 };//留言比信短一些
const LETTER_FOLLOWUP_MIN_HOURS = 8;//留言最快：回信后 8 小时
const LETTER_FOLLOWUP_MAX_HOURS = 12;//留言最慢：回信后 12 小时
const LETTER_BACKFILL_MAX_DAYS = 90;//补每日来信的上限，避免异常数据一次补太多
const LETTER_SLOT_RANGES = [[10, 12], [14, 16]];//每日来信的两个区间：先等概率选一个，再在里面取时刻
const LETTER_SLOT_MINUTES = 120;//每个区间的分钟数：偏移取 0–119，落在 [10:00,12:00) / [14:00,16:00)
const LETTER_SEPARATORS = ["。", "，", "？", "！", "……", " "];//元素之间的分隔符
const LETTER_ENDINGS = ["。", "！", "……"];//收尾符
const LETTER_BREAK_EVERY = { min: 2, max: 4 };//每 2–4 张字卡换一行（塔罗不计数）
const LETTER_EMPTY_REPLY = "这次没攒下什么新话，但我一直在想你。";//字卡库为空时的兜底句

//数组原地洗牌：抽字卡、打乱混排都用它
function shuffleInPlace(list){
    for(let i = list.length - 1; i > 0; i--){
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = list[i];
        list[i] = list[j];
        list[j] = tmp;
    }
    return list;
}
function pickRandomItem(list){
    return list[Math.floor(Math.random() * list.length)];
}
//回信时间：寄出后 18–24 小时之间的随机点，毫秒
function letterReplyDelayMs(){
    const hours = LETTER_REPLY_MIN_HOURS + Math.random() * (LETTER_REPLY_MAX_HOURS - LETTER_REPLY_MIN_HOURS);
    return Math.round(hours * 3600 * 1000);
}
//留言时间：回信后 8–12 小时之间的随机点，毫秒
function letterFollowUpDelayMs(){
    const hours = LETTER_FOLLOWUP_MIN_HOURS + Math.random() * (LETTER_FOLLOWUP_MAX_HOURS - LETTER_FOLLOWUP_MIN_HOURS);
    return Math.round(hours * 3600 * 1000);
}
//字卡池：整个字卡库（所有类型、所有分组），同一个词只算一张
function letterCardPool(){
    const seen = {};
    const pool = [];
    wordGroups.forEach(function(group){
        (group.words || []).forEach(function(word){
            if(typeof word !== "string") return;
            const text = word.trim();
            if(text === "" || seen[text]) return;
            seen[text] = true;
            pool.push(text);
        });
    });
    return pool;
}
//抽字卡：只存正面文字，背面先留空字段，以后有背面内容直接填
function pickLetterCards(count){
    const pool = shuffleInPlace(letterCardPool());
    return pool.slice(0, Math.min(count, pool.length)).map(function(text){
        return { front: text, back: "" };
    });
}
//抽牌：塔罗与雷诺曼进同一个池，洗匀后按张数截断，配比天然随机（可能全是塔罗，也可能全是雷诺曼）
//牌库都没加载时返回空数组；正文分别用「牌名 · 正/逆位」与「序号.牌名」快照，结构里也留一份
function pickLetterDeckCards(count){
    const pool = [];
    if(typeof tarotDeck !== "undefined" && Array.isArray(tarotDeck)){
        tarotDeck.forEach(function(card){ pool.push({ deck: "tarot", card: card }); });
    }
    if(typeof lenormandDeck !== "undefined" && Array.isArray(lenormandDeck)){
        lenormandDeck.forEach(function(card){ pool.push({ deck: "lenormand", card: card }); });
    }
    if(pool.length === 0){
        return [];
    }
    shuffleInPlace(pool);
    return pool.slice(0, Math.min(count, pool.length)).map(function(entry){
        const card = entry.card;
        const name = (card && card.name) ? card.name : String(card);
        if(entry.deck === "lenormand"){
            const number = card && card.number ? card.number : 0;//雷诺曼固定正位，只带序号与内嵌扑克
            return {
                deck: "lenormand",
                number: number,
                name: name,
                playingCard: card && card.playingCard,
                text: (number ? number + "." : "") + name,
            };
        }
        const position = Math.random() < 0.5 ? "正位" : "逆位";
        return { deck: "tarot", name: name, position: position, text: name + " · " + position };
    });
}
//把元素用随机分隔符串起来：每个间隔单独抽一个，读起来更有语气变化；
//每攒够 2–4 张字卡就换成真实换行，塔罗只跟着混排、不参与计数
function joinWithSeparators(items){
    if(items.length === 0) return "";
    let text = items[0].text;
    let cardsSinceBreak = items[0].kind === "card" ? 1 : 0;
    let nextBreak = randomInt(LETTER_BREAK_EVERY.min, LETTER_BREAK_EVERY.max);
    for(let i = 1; i < items.length; i++){
        let sep;
        if(cardsSinceBreak >= nextBreak){
            sep = "\n";//真实换行符，渲染时按段落保留
            cardsSinceBreak = 0;
            nextBreak = randomInt(LETTER_BREAK_EVERY.min, LETTER_BREAK_EVERY.max);
        }else{
            sep = pickRandomItem(LETTER_SEPARATORS);
        }
        text += sep + items[i].text;
        if(items[i].kind === "card") cardsSinceBreak++;
    }
    return text;
}
//回信拼装：挑字卡 / 挑牌（塔罗 + 雷诺曼同池）/ 随机混排 / 插分隔符与换行；张数区间可传参（收信 8–12、留言 6–10）
function buildLetterBody(options){
    const opt = options || {};
    const cardMin = typeof opt.cardMin === "number" ? opt.cardMin : LETTER_CARD_COUNT.min;
    const cardMax = typeof opt.cardMax === "number" ? opt.cardMax : LETTER_CARD_COUNT.max;
    const tarotMin = typeof opt.tarotMin === "number" ? opt.tarotMin : LETTER_TAROT_COUNT.min;
    const tarotMax = typeof opt.tarotMax === "number" ? opt.tarotMax : LETTER_TAROT_COUNT.max;

    const cards = pickLetterCards(randomInt(cardMin, cardMax));
    //3.32 牌数沿用原有的 0–3 随机分布，只是池子改成塔罗 + 雷诺曼混抽
    const tarots = pickLetterDeckCards(randomInt(tarotMin, tarotMax));

    //带上 kind：拼装时才知道哪几项是字卡，用来决定换行
    const items = cards.map(function(card){ return { kind: "card", text: card.front }; })
        .concat(tarots.map(function(tarot){ return { kind: "tarot", text: tarot.text }; }));
    shuffleInPlace(items);

    let text;
    if(cards.length === 0){
        //字卡库为空：至少给一句完整的话；有塔罗就接在后面，不出现空信
        text = LETTER_EMPTY_REPLY;
        if(items.length > 0){
            text += pickRandomItem(LETTER_SEPARATORS) + joinWithSeparators(items) + pickRandomItem(LETTER_ENDINGS);
        }
    }else{
        text = joinWithSeparators(items) + pickRandomItem(LETTER_ENDINGS);
    }
    return { text: text, cards: cards, tarots: tarots };
}
//到点结算回信：只处理「已寄出未回信」且 replyAt 已过的信；结算后 status 变 replied，刷新不会重复生成
async function settleLetters(){
    if(!(await waitLetterDataReady())) return false;//3.32 昵称 / 字卡库还没读出来：这一轮不生成，等下次进来再结算
    const now = Date.now();
    let changed = false;
    lettersData.forEach(function(letter){
        if(letter.direction !== "sent") return;
        if(letter.status === "replied") return;//已经回过：幂等，永不再生成
        if(!letter.replyAt || letter.replyAt > now) return;//还没到点
        const built = buildLetterBody();
        letter.reply = built.text;
        letter.replyCards = built.cards;
        letter.replyTarots = built.tarots;
        letter.status = "replied";
        letter.repliedAt = now;
        changed = true;
    });
    if(changed){
        await saveLetters();//多条一起结算也只落一次库
    }
    return changed;
}
//YYYY-MM-DD → Date（本地零点），补每日来信时逐日推进用
function mailboxParseKey(key){
    const parts = String(key || "").split("-");
    if(parts.length !== 3) return null;
    return new Date(+parts[0], (+parts[1]) - 1, +parts[2]);
}
//日期键 → 32 位无符号种子（FNV-1a）：纯算术，同一天在任何时刻、任何一次打开都算出同一个值
function letterDaySeed(text){
    let hash = 2166136261;
    for(let i = 0; i < text.length; i++){
        hash ^= text.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
}
//某天来信的到点时刻（毫秒）：区间用种子奇偶选（等概率），区间内偏移用另一份种子取分钟
//当天这封信的时刻不再单独落库，换台设备、清空缓存后重算还是同一个时刻
function letterScheduledAt(dateKey){
    const day = mailboxParseKey(dateKey);
    if(!day){
        return 0;
    }
    const range = LETTER_SLOT_RANGES[letterDaySeed(dateKey + "|slot") % LETTER_SLOT_RANGES.length];
    const offsetMin = letterDaySeed(dateKey + "|min") % LETTER_SLOT_MINUTES;
    return day.getTime() + (range[0] * 60 + offsetMin) * 60 * 1000;
}
//某天是否已经有「收到的信」：补发与到点定时器都用它判重
function hasReceivedLetter(dateKey){
    return lettersData.some(function(letter){
        return letter.direction === "received" && letter.date === dateKey;
    });
}
//2.57.3 每日来信：从已有记录里最早的一天补到今天，缺哪天补哪天；一封都没有就只补今天
//时刻由当天种子推出：还没到点的这一天先不算缺，等定时器 / 回前台补算再来
async function ensureDailyLetters(){
    //3.32 生成前必须等「设置 + 字卡库」读完：否则昵称拿到默认值、字卡池为空，信会被写成兜底句并永久落库
    if(!(await waitLetterDataReady())) return false;
    const now = Date.now();
    const todayKey = mailboxTodayKey();
    let earliest = todayKey;
    const have = {};
    lettersData.forEach(function(letter){
        if(typeof letter.date !== "string" || letter.date.length !== 10) return;
        if(letter.date < earliest) earliest = letter.date;//字符序即日期序
        if(letter.direction === "received"){
            have[letter.date] = true;//这天已经有来信
        }
    });
    const end = mailboxParseKey(todayKey);
    let cursor = mailboxParseKey(earliest);
    if(!end || !cursor) return false;

    const missing = [];
    while(cursor.getTime() <= end.getTime()){
        const key = mailboxDateKey(cursor);
        if(!have[key]) missing.push(key);
        cursor = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() + 1);
    }
    //到点才发：今天掷出的时刻还没到，就什么都不做，页面刷新也不会提前出现
    const ready = missing.filter(function(key){
        return letterScheduledAt(key) <= now;
    });
    if(ready.length === 0) return false;

    //异常数据兜底：一次最多补 LETTER_BACKFILL_MAX_DAYS 天，取最近的那些天
    const list = ready.slice(Math.max(0, ready.length - LETTER_BACKFILL_MAX_DAYS));
    list.forEach(function(key){
        const built = buildLetterBody();//收信：8–12 张字卡 + 0–3 张牌（塔罗 / 雷诺曼混抽）
        lettersData.push({
            id: "R" + key,                       //每天一封：id 直接用日期键，天然去重
            direction: "received",
            body: built.text,                    //peer 这封来信的展示文本
            bodyCards: built.cards,              //来信字卡结构化数据：[{ front, back }]
            bodyTarots: built.tarots,            //来信牌面结构化数据（塔罗带 position，雷诺曼带 number）
            toName: displayNameOf("user"),       //抬头：致 user
            fromName: displayNameOf("peer"),     //落款：peer
            date: key,
            status: "received",                  //received 收到未回 / replied 已回信
            userReply: "",                       //user 的回信文本
            replySentAt: 0,                      //回信时间
            followUpAt: 0,                       //留言到点时间（回信后才定）
            followUp: "",                        //peer 的留言文本
            followUpCards: [],                   //留言字卡结构化数据
            followUpTarots: [],                  //留言塔罗结构化数据
            followUpSentAt: 0,                   //留言真正落地的时刻（落款时间行用）
            createdAt: letterScheduledAt(key),    //信上写的时刻：当天种子推出的到点时刻，排序用
        });
    });
    await saveLetters();
    return true;
}
//3.32 存量修复：旧版本的信件可能是在「设置 + 字卡库还没读出来」那一刻生成的——
//落款名被写成字面量 user / peer，正文退化成「没攒下什么新话」的兜底句、一张字卡都没有。
//这里按当前昵称和现有字卡库就地纠正一次；纠正后不再命中，天然幂等。
async function repairLetters(){
    const poolReady = letterCardPool().length > 0;//字卡库真的是空的就保留兜底句，不去伪造内容
    let changed = false;
    //字面量 user / peer 是没读设置时写下的占位，按当前昵称换掉
    const fixName = function(name){
        if(name !== "user" && name !== "peer"){
            return name;
        }
        const fixed = displayNameOf(name);
        if(fixed !== name){
            changed = true;
        }
        return fixed;
    };
    //兜底句开头且一张字卡都没有：判定为当时字卡池为空的产物
    const isFiller = function(text, cards){
        return typeof text === "string" && text.indexOf(LETTER_EMPTY_REPLY) === 0 && !(cards && cards.length);
    };
    lettersData.forEach(function(letter){
        letter.fromName = fixName(letter.fromName);
        letter.toName = fixName(letter.toName);
        if(!poolReady) return;
        if(isFiller(letter.body, letter.bodyCards)){
            const built = buildLetterBody();//来信：8–12 张字卡 + 0–3 张牌
            letter.body = built.text;
            letter.bodyCards = built.cards;
            letter.bodyTarots = built.tarots;
            changed = true;
        }
        if(letter.direction === "sent" && isFiller(letter.reply, letter.replyCards)){
            const built = buildLetterBody();
            letter.reply = built.text;
            letter.replyCards = built.cards;
            letter.replyTarots = built.tarots;
            changed = true;
        }
        if(letter.direction === "received" && isFiller(letter.followUp, letter.followUpCards)){
            const built = buildLetterBody({
                cardMin: LETTER_FOLLOWUP_CARD_COUNT.min,
                cardMax: LETTER_FOLLOWUP_CARD_COUNT.max,
            });
            letter.followUp = built.text;
            letter.followUpCards = built.cards;
            letter.followUpTarots = built.tarots;
            changed = true;
        }
    });
    if(changed){
        await saveLetters();
    }
    return changed;
}
//下一次需要等到的时刻：今天起四天内，最早一封「还没到点、也还没有信」的来信
let letterDueTimer = null;//每日来信的到点定时器：只挂一个，指向最近那封的时刻
function nextLetterDueAt(){
    const now = Date.now();
    const base = new Date();
    for(let i = 0; i < 4; i++){
        const day = new Date(base.getFullYear(), base.getMonth(), base.getDate() + i);
        const key = mailboxDateKey(day);
        const at = letterScheduledAt(key);
        if(at <= now) continue;//今天的时刻已过：要么已经补出来了，要么这次刷新就补，不再等
        if(hasReceivedLetter(key)) continue;
        return at;
    }
    return 0;
}
//只挂一个定时器，指向最近那封的年月日时刻；页面开着也能准点到
function armLetterDueTimer(){
    clearTimeout(letterDueTimer);
    letterDueTimer = null;
    const at = nextLetterDueAt();
    if(!at) return;
    letterDueTimer = setTimeout(function(){
        letterDueTimer = null;
        deliverDueLetters();//到点自动出现，不用手动刷新
    }, Math.max(0, at - Date.now()));
}
//补算 + 重挂定时器：到点、切回前台、从后台恢复都走这里
async function deliverDueLetters(){
    if(!lettersLoaded) return;//启动读库还没完成：别抢在 boot 前面把空数组当成结果
    if(!(await waitLetterDataReady())) return;//3.32 昵称 / 字卡库还没读出来：这一轮不生成、不落库
    const added = await ensureDailyLetters();
    const repaired = await repairLetters();//存量坏信在这里顺手修好
    if((added || repaired) && document.getElementById("mailboxPage").classList.contains("active")){
        renderMailboxTabs();
        renderMailboxStatus();
        renderMailboxList();//到点时页面正停在信箱上，就地补上这封信
    }
    armLetterDueTimer();
}
//到点结算留言：只处理「已回信」「还没留言」且 followUpAt 已过的信；生成后 followUp 有值，刷新不会重复
async function settleFollowUps(){
    if(!(await waitLetterDataReady())) return false;//3.32 同 settleLetters：昵称 / 字卡库没读全就不生成
    const now = Date.now();
    let changed = false;
    lettersData.forEach(function(letter){
        if(letter.direction !== "received") return;
        if(letter.status !== "replied") return;//没回信就没有留言
        if(letter.followUp) return;//已经生成过：幂等
        if(!letter.followUpAt || letter.followUpAt > now) return;//还没到点
        const built = buildLetterBody({
            cardMin: LETTER_FOLLOWUP_CARD_COUNT.min,
            cardMax: LETTER_FOLLOWUP_CARD_COUNT.max,
        });
        letter.followUp = built.text;
        letter.followUpCards = built.cards;
        letter.followUpTarots = built.tarots;
        letter.followUpSentAt = now;//落款时间行：留言真正落地的时刻
        changed = true;
    });
    if(changed){
        await saveLetters();//多条一起结算也只落一次库
    }
    return changed;
}
//今天收到的信（没有就返回 null）
function todayReceivedLetter(){
    const today = mailboxTodayKey();
    return lettersData.find(function(letter){
        return letter.direction === "received" && letter.date === today;
    }) || null;
}
//今天寄出的那封信（没有就返回 null）
function todaySentLetter(){
    const today = mailboxTodayKey();
    return lettersData.find(function(letter){
        return letter.direction === "sent" && letter.date === today;
    }) || null;
}
//两位补零：落款时刻统一写成 20:15:03
function letterPad2(value){
    return String(value).padStart(2, "0");
}
//落款名：早期信件把字面量 user / peer 写进了 fromName / toName，读的时候按当前昵称兜底
function letterName(name, who){
    if(typeof name === "string" && name !== "" && name !== "user" && name !== "peer"){
        return name;
    }
    return displayNameOf(who);
}
//落款三行：来信人 / 日期 / 信息发送时间（时:分:秒）；没有可用时刻就只出前两行
function letterSignatureText(name, dateKey, atMs){
    const at = typeof atMs === "number" && atMs > 0 ? new Date(atMs) : null;
    const dayKey = (typeof dateKey === "string" && dateKey.length === 10) ? dateKey : (at ? mailboxDateKey(at) : "");
    const lines = [name || ""];
    if(dayKey){
        lines.push(mailboxDateFull(dayKey));
    }
    if(at){
        lines.push(letterPad2(at.getHours()) + ":" + letterPad2(at.getMinutes()) + ":" + letterPad2(at.getSeconds()));
    }
    return lines.filter(function(line){ return line !== ""; }).join("\n");
}
//信件正文按换行拆成段落：每段一个块，text-indent 才会对每段生效
function renderLetterParagraphs(container, text){
    String(text || "").split("\n").forEach(function(line){
        const p = document.createElement("div");
        p.className = "letterText";
        p.textContent = line === "" ? "\u00A0" : line;//空行也占一行高度
        container.appendChild(p);
    });
}
//读信弹窗里的一块：标题 + 正文（不列字卡/塔罗，不加统计行）+ 可选落款（名字 / 日期 / 时刻）
function appendLetterBlock(container, title, text, signature){
    const block = document.createElement("div");
    block.className = "letterReplyBlock";

    const titleEl = document.createElement("div");
    titleEl.className = "letterReplyTitle";
    titleEl.textContent = title;
    block.appendChild(titleEl);

    renderLetterParagraphs(block, text);
    if(signature){
        const signEl = document.createElement("div");
        signEl.className = "letterSignature letterBlockSign";
        signEl.textContent = signature;
        block.appendChild(signEl);
    }
    container.appendChild(block);
}

function renderMailboxTabs(){
    document.querySelectorAll(".mailboxTab").forEach(function(tab){
        tab.classList.toggle("active", tab.dataset.side === mailboxSide);
    });
}
//状态行文案：寄出侧今天已寄出才显示；收到侧只看「今天这封」，四态互斥
function mailboxStatusText(){
    const peerName = displayNameOf("peer");
    if(mailboxSide === "sent"){
        const today = todaySentLetter();
        if(!today){
            return "今天还没有寄出信，想对 " + peerName + " 说的话，都写进信里吧";//2.61 还没寄也给一句提示，不再空着
        }
        if(today.status === "replied"){
            return peerName + " 已经回信了，去读读看";
        }
        return "今天已经寄出信了，等待 " + peerName + " 回信";
    }
    //收到侧判定顺序：有没有今天来信 → 有没有回过 → 留言到没到，三者互斥
    const todayLetter = todayReceivedLetter();
    if(!todayLetter){
        return peerName + " 的信件还在路上";//① 今天还没有来信
    }
    if(todayLetter.status !== "replied"){
        return peerName + " 的信已经寄到，等待你回信";//② 来信已到、尚未回信
    }
    if(!todayLetter.followUp){
        return peerName + " 已收到你的回信，正在给你留言";//③ 已回信、留言还没到
    }
    return peerName + " 已留言，期待明天给你的信件";//④ 留言已到
}
function renderMailboxStatus(){
    const bar = document.getElementById("mailboxStatus");
    const text = mailboxStatusText();
    bar.textContent = text;
    bar.style.display = text ? "block" : "none";//没文案就整行不占位
}
//2.61 卡片右下角的预计时间文案：只有「还没回信」或「还没留言」才显示，两位补零、24 小时制
function letterDueText(letter){
    let at = 0;
    let verb = "";
    if(letter.direction === "sent"){
        if(letter.status === "replied") return "";//已回信：交给右上角爱心变红提示
        at = letter.replyAt;//预计回信时间：寄出时写好的 18–24 小时
        verb = "回信";
    }else{
        if(letter.status !== "replied") return "";//peer 刚寄到、还没回信：不显示
        if(letter.followUp) return "";//peer 已留言：不显示
        at = letter.followUpAt;//预计留言时间：回信时写好的 8–12 小时
        verb = "留言";
    }
    if(!at) return "";//老数据没有预计时间就整条不显示
    const d = new Date(at);
    const pad = function(n){ return String(n).padStart(2, "0"); };
    return "最迟 " + pad(d.getMonth() + 1) + "月" + pad(d.getDate()) + "日" + pad(d.getHours()) + "时" + pad(d.getMinutes()) + "分" + verb;
}
//信封卡片：三角形封盖 + 右上角心形 + 左下角日期 + 右下角预计时间
function buildLetterCard(letter){
    const card = document.createElement("button");
    card.type = "button";
    card.dataset.letterId = letter.id;
    card.className = "letterCard"
        + (letter.direction === "received" ? " received" : "")
        + (letter.status === "replied" ? " replied" : "");

    const flapEdge = document.createElement("span");
    flapEdge.className = "letterFlapEdge";//封盖描边：垫在下面的同形三角，只露出斜边
    card.appendChild(flapEdge);

    const flap = document.createElement("span");
    flap.className = "letterFlap";//封盖：顶点在高 1/3、宽 1/2 处
    card.appendChild(flap);

    const heart = document.createElement("span");
    heart.className = "letterHeart";
    heart.dataset.icon = "heart";//颜色由 CSS 变量给，pointer-events:none 不挡点击
    card.appendChild(heart);

    const date = document.createElement("span");
    date.className = "letterDate";
    date.textContent = mailboxDateLabel(letter.date);
    card.appendChild(date);

    const dueText = letterDueText(letter);//2.61 右下角预计时间：样式复用 .letterDate
    if(dueText){
        const due = document.createElement("span");
        due.className = "letterDate letterDue";
        due.textContent = dueText;
        card.appendChild(due);
    }

    card.addEventListener("click",function(){
        openLetterRead(letter);
    });
    return card;
}
function renderMailboxList(){
    const list = document.getElementById("mailboxList");
    list.innerHTML = "";
    const sideLetters = lettersOfSide(mailboxSide);
    if(sideLetters.length === 0){
        const empty = document.createElement("p");
        empty.className = "mailboxEmpty";
        empty.textContent = mailboxSide === "sent" ? "还没有寄出的信" : "还没有收到信";
        list.appendChild(empty);
        return;
    }
    //先按月收集，再按月份新→旧排；组内保持由新到旧
    const months = [];
    sideLetters.forEach(function(letter){
        const monthKey = mailboxMonthOf(letter.date);
        if(months.indexOf(monthKey) === -1) months.push(monthKey);
    });
    months.sort().reverse();

    months.forEach(function(monthKey){
        const expanded = isMonthExpanded(mailboxSide, monthKey);
        const group = document.createElement("div");
        group.className = "mailMonth" + (expanded ? "" : " collapsed");

        const head = document.createElement("button");
        head.className = "mailMonthHead";
        head.type = "button";
        head.setAttribute("aria-expanded", expanded ? "true" : "false");
        const title = document.createElement("span");
        title.textContent = mailboxMonthLabel(monthKey);
        const arrow = document.createElement("span");
        arrow.className = "mailMonthArrow";
        arrow.dataset.icon = "chevron-down";//折叠时由 CSS 转 -90 度
        head.appendChild(title);
        head.appendChild(arrow);
        head.addEventListener("click",function(){
            mailboxExpanded[mailboxSide + "|" + monthKey] = !expanded;
            renderMailboxList();//只重画列表，不动页签与状态行
        });

        const body = document.createElement("div");
        body.className = "mailMonthBody";
        sideLetters.forEach(function(letter){
            if(mailboxMonthOf(letter.date) === monthKey){
                body.appendChild(buildLetterCard(letter));
            }
        });

        group.appendChild(head);
        group.appendChild(body);
        list.appendChild(group);
    });

    hydrateIcons(list);//新生成的心形与折叠箭头补填
    checkIcons();//列表重绘后自检一次
}
async function renderMailbox(){
    await loadLettersOnce();
    await ensureDailyLetters();//1. 先补上缺的每日来信
    await settleLetters();      //2. 再结算到点的 peer 回信
    await settleFollowUps();    //3. 最后结算到点的 peer 留言
    await repairLetters();      //4. 3.32 把旧版本写坏的落款名 / 空字卡正文就地修好
    armLetterDueTimer();        //5. 今天还没到点的那封：挂个定时器，到点自动出现
    renderMailboxTabs();
    renderMailboxStatus();
    renderMailboxList();
    //寄出侧：今天还没寄 + 已过「提醒寄信」的整点 + 今天还没自动弹过，才拉起写信弹窗
    const autoWriteDate = mailboxTodayKey();
    if(mailboxSide === "sent" && !hasSentLetterToday() && letterAutoWriteShownDate !== autoWriteDate && new Date().getHours() >= appSettings.letterReminderHour){
        openLetterWrite();
        letterAutoWriteShownDate = autoWriteDate;//3.396 开窗成功才记日期：万一开窗抛错，当天还能再试
    }
    //4.3 信件三条系统通知：每次进信箱把未来该发的补登记一次（没变的 job 会被 peer-push 自己跳过）
    if(typeof syncLetterNoticePush === "function"){
        syncLetterNoticePush().catch(function(error){
            console.warn("[信件通知] 补齐失败", error);
        });
    }
}
//写信弹窗：抬头与落款每次按当前称呼和本地日期重填
let letterWriteMode = "send";//send 寄信 / reply 回信
let letterReplyTargetId = "";//回信的目标（收到的信 id）
//3.32 信纸落款：名字 / 日期 / 此刻的时:分:秒（真正寄出后以 createdAt 为准，读信弹窗显示寄出时刻）
function renderLetterWriteSignature(){
    document.getElementById("letterWriteSignature").textContent =
        letterSignatureText(displayNameOf("user"), mailboxTodayKey(), Date.now());
}
function openLetterWrite(){
    letterWriteMode = "send";
    letterReplyTargetId = "";
    document.getElementById("letterWriteHead").textContent = "致 " + displayNameOf("peer") + "：";
    renderLetterWriteSignature();
    document.getElementById("letterWriteBody").value = "";
    document.getElementById("letterWriteBody").placeholder = "写点什么……";
    document.getElementById("letterWriteQuoteTitle").textContent = "";
    document.getElementById("letterWriteQuoteBody").textContent = "";
    document.getElementById("letterWriteModal").classList.remove("replyMode");//寄信模式：不显示来信区，致 peer：在最上方
    document.getElementById("letterWriteModal").classList.add("show");
    applyLetterWritePadding();//2.61 开窗就按当前可视高度算好底部留白
}
//回信：复用同一张信纸，上半部分显示 peer 这封来信，下半部分是回信输入
function openLetterReply(letterId){
    const target = lettersData.find(function(letter){ return letter.id === letterId; });
    if(!target || target.direction !== "received" || target.status === "replied"){
        return;//只能回「收到且还没回」的信
    }
    letterWriteMode = "reply";
    letterReplyTargetId = letterId;
    document.getElementById("letterWriteHead").textContent = "致 " + displayNameOf("peer") + "：";
    renderLetterWriteSignature();
    document.getElementById("letterWriteBody").value = "";
    document.getElementById("letterWriteBody").placeholder = "写回信……";
    //上半部分：标题「peer 的来信」+ 来信正文；「致 peer：」由 CSS 排到下半部分开头
    document.getElementById("letterWriteQuoteTitle").textContent = displayNameOf("peer") + " 的来信";
    document.getElementById("letterWriteQuoteBody").textContent = target.body || "";
    document.getElementById("letterWriteModal").classList.add("replyMode");
    document.getElementById("letterWriteModal").classList.add("show");
    applyLetterWritePadding();//2.61 回信弹窗同样按当前可视高度算留白（上半来信占位后再量）
}
function closeLetterWrite(){
    document.getElementById("letterWriteModal").classList.remove("show");
}
//2.61 写信 / 回信：给输入区垫一半高度的底部留白，正在写的那一行落在可视区中间
//道理：textarea 文字溢出时浏览器只保证光标「刚好可见」，不垫空白光标就贴底、贴着键盘；
//垫上约半个可视高度后，光标被顶到中线附近，上面的旧内容也还留在屏幕里，可以持续往上滚。
function applyLetterWritePadding(){
    const modal = document.getElementById("letterWriteModal");
    if(!modal || !modal.classList.contains("show")) return;//弹窗没开就不动
    const bodyInput = document.getElementById("letterWriteBody");
    bodyInput.style.paddingBottom = "0px";        //先归零：上一次的留白不能被算进这次的可见高度
    const visibleH = bodyInput.clientHeight;      //输入区此刻真正能显示文字的高度（已含键盘缩高后的结果）
    bodyInput.style.paddingBottom = Math.round(visibleH / 2) + "px";//留白 = 输入区高度的一半
}
async function sendLetter(){
    const bodyInput = document.getElementById("letterWriteBody");
    const body = bodyInput.value.trim();
    if(body === ""){
        alert("还没写内容");
        return;
    }
    if(hasSentLetterToday()){
        alert("今天已经寄出信了");
        closeLetterWrite();
        renderMailbox();
        return;
    }
    const todayKey = mailboxTodayKey();
    const now = Date.now();
    lettersData.push({
        id: "L" + Date.now(),          //够用的唯一键：本地单机，不会有并发
        direction: "sent",
        body: body,
        toName: displayNameOf("peer"),  //抬头名：写下去就不再随改名变
        fromName: displayNameOf("user"),//落款名
        date: todayKey,                 //本地日期键，判断当天是否已写靠它
        status: "sent",                 //sent 已寄出未回信 / replied 已收到回信
        replyAt: now + letterReplyDelayMs(),//回信时间：寄出后 18–24 小时，进信箱时对比当前时间结算
        repliedAt: 0,                   //实际结算时间
        reply: "",                      //回信展示文本
        replyCards: [],                 //回信字卡结构化数据：[{ front, back }]
        replyTarots: [],                //回信塔罗结构化数据：[{ name, position, text }]
        createdAt: now,
    });
    await saveLetters();
    mailboxExpanded["sent|" + mailboxMonthOf(todayKey)] = true;//刚寄出的月份展开
    //4.3 今天已经寄出：寄信提醒改登记到明天，今天 22:45 这一次不再响
    if(typeof noticePushSyncKind === "function"){
        noticePushSyncKind("letterSent").catch(function(error){
            console.warn("[信件通知] 寄信提醒同步失败", error);
        });
    }
    bodyInput.value = "";
    closeLetterWrite();
    mailboxSide = "sent";
    renderMailbox();//状态行更新、列表顶部出现这封新信
}
//回信提交：写 userReply / replySentAt，状态转 replied，并定好 8–12 小时后的留言
async function sendLetterReply(){
    const target = lettersData.find(function(letter){ return letter.id === letterReplyTargetId; });
    if(!target || target.direction !== "received" || target.status === "replied"){
        closeLetterWrite();
        return;
    }
    const bodyInput = document.getElementById("letterWriteBody");
    const body = bodyInput.value.trim();
    if(body === ""){
        alert("还没写内容");
        return;
    }
    const now = Date.now();
    target.userReply = body;
    target.replySentAt = now;
    target.status = "replied";//心形由绿转红：回信已发出（留言还没到也红）
    target.followUpAt = now + letterFollowUpDelayMs();//留言到点时间：回信后 8–12 小时
    target.followUp = "";
    target.followUpCards = [];
    target.followUpTarots = [];
    target.followUpSentAt = 0;//还没留言：落款时刻等 settleFollowUps 真正生成时再写
    await saveLetters();
    //4.3 回信已定下 followUpAt：把留言提醒登记到那一刻（开关关着就顺手注销）
    if(typeof noticePushSyncKind === "function"){
        noticePushSyncKind("message").catch(function(error){
            console.warn("[信件通知] 留言提醒同步失败", error);
        });
    }
    bodyInput.value = "";
    closeLetterWrite();
    mailboxSide = "received";
    renderMailbox();
}
//寄出按钮：按当前模式分发到寄信或回信
async function submitLetter(){
    if(letterWriteMode === "reply"){
        await sendLetterReply();
    }else{
        await sendLetter();
    }
}
//读信弹窗：抬头 / 引用（有就显示）/ 正文 / 「我的回信」/「peer 的留言」/ 落款与日期
let letterReadId = "";//当前打开的这封信，供「回信」按钮用
function openLetterRead(letter){
    letterReadId = letter.id;
    //写这封信的人：寄出侧是 user，收到侧是 peer；落款名与标题都从这里取
    const authorWho = letter.direction === "sent" ? "user" : "peer";
    const authorName = letterName(letter.fromName, authorWho);
    const head = document.getElementById("letterReadHead");
    head.textContent = "致 " + letterName(letter.toName, authorWho === "user" ? "peer" : "user") + "：";

    const body = document.getElementById("letterReadBody");
    body.innerHTML = "";
    if(letter.quote && letter.quote.text){//引用数据：本版不生成，来了就显示
        const quote = document.createElement("div");
        quote.className = "letterQuote";
        quote.textContent = (letter.quote.name ? letter.quote.name + "：" : "") + letter.quote.text;
        body.appendChild(quote);
    }
    renderLetterParagraphs(body, letter.body);//信件正文：按段缩进

    if(letter.direction === "sent"){
        if(letter.reply){//2.57.2 peer 的回信：块尾补落款（名字 / 日期 / 时刻）
            appendLetterBlock(
                body,
                letterName(letter.toName, "peer") + " 的回信",
                letter.reply,
                letterSignatureText(letterName(letter.toName, "peer"), "", letter.repliedAt || letter.replyAt)
            );
        }
    }else{
        if(letter.userReply){//2.57.3 我的回信
            appendLetterBlock(body, "我的回信", letter.userReply);
        }
        if(letter.followUp){//2.57.3 peer 的留言：块尾补落款（名字 / 日期 / 时刻）
            appendLetterBlock(
                body,
                letterName(letter.fromName, "peer") + " 的留言",
                letter.followUp,
                letterSignatureText(letterName(letter.fromName, "peer"), "", letter.followUpSentAt || letter.followUpAt)
            );
        }
    }

    //回信入口：只在「收到的信」且还没回过时出现
    const replyBtn = document.getElementById("letterReplyBtn");
    const canReply = letter.direction === "received" && letter.status !== "replied";
    replyBtn.style.display = canReply ? "inline-flex" : "none";

    //落款三行：来信人 / 日期 / 信息发送时刻（peer 主动来信用信件到点时刻，user 寄信用寄出时刻）
    document.getElementById("letterReadSignature").textContent = letterSignatureText(
        authorName,
        letter.date,
        letter.createdAt || letterScheduledAt(letter.date)
    );
    document.getElementById("letterReadModal").classList.add("show");
}
function closeLetterRead(){
    document.getElementById("letterReadModal").classList.remove("show");
}

document.getElementById("mailboxBackBtn").addEventListener("click",function(){
    showPage("homePage");//返回主页面
});
document.querySelectorAll(".mailboxTab").forEach(function(tab){
    tab.addEventListener("click",function(){
        mailboxSide = tab.dataset.side === "received" ? "received" : "sent";
        renderMailbox();
    });
});
document.getElementById("letterWriteCloseBtn").addEventListener("click", closeLetterWrite);
document.getElementById("letterSendBtn").addEventListener("click", submitLetter);
document.getElementById("letterReadCloseBtn").addEventListener("click", closeLetterRead);
document.getElementById("letterReadModal").addEventListener("click",function(event){
    if(event.target === this) closeLetterRead();//点遮罩关闭读信弹窗
});
//回信入口：先收起读信弹窗，再拉起信纸，避免两个弹窗叠着
document.getElementById("letterReplyBtn").addEventListener("click",function(){
    const id = letterReadId;
    closeLetterRead();
    openLetterReply(id);
});
//每日来信的生命周期：切回前台 / 从后台恢复都补算一次（错过的按原定时刻补，今天没到点的继续等）
document.addEventListener("visibilitychange", function(){
    if(document.visibilityState === "visible"){
        deliverDueLetters();
    }
});
window.addEventListener("pageshow", function(){
    deliverDueLetters();//iOS 主屏应用从后台回来经常只触发 pageshow
});
//页面卸载：清掉定时器，不留悬空 timer
window.addEventListener("pagehide", function(){
    clearTimeout(letterDueTimer);
    letterDueTimer = null;
});
//启动补算：pageshow 常常早于读库完成，这里等库读完之后再补一次，昨天没上线的那封不用进信箱页也能补上
waitMessagesReady().then(function(){
    deliverDueLetters();
});
