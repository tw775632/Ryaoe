/* Ryaoe 后台推送（Cloudflare Worker，无框架、无构建）
   路由：
     GET  /vapid-public-key  -> { publicKey }
     POST /subscribe        -> 写入 KV（key = sha256(endpoint)）
     POST /unsubscribe      -> 删除同一 key
     POST /test             -> 给所有订阅发一条测试推送（需 x-test-key 共享密钥）
     POST   /schedule       -> 登记 / 更新一条云端调度（key = job:<id>）
     DELETE /schedule?id=   -> 删除一条调度
     GET    /schedule       -> 读回登记（?id= 单条，不带就列全部）；地址栏可直接打开，默认只给元信息
     GET    /schedule?log=1 -> 读推送日志（最近 30 条推送 + 最近 12 次 cron 心跳），排错用
   所有响应带 CORS，来源限定 ALLOWED_ORIGINS（默认用户的 GitHub Pages 域名）；
   写操作校验来源：Origin 在白名单里，或带对 x-test-key；读回要完整内容（含标题正文）同样要带 key。 */

const CORS_DEFAULT = "https://tw775632.github.io";
const SUB_PREFIX = "sub:";//KV key 前缀：sub:<sha256(endpoint) 的 hex>
const JOB_PREFIX = "job:";//KV key 前缀：job:<调度 id>，与订阅分开存

// ---------- 小工具 ----------
function jsonResponse(data, status, cors) {
    return new Response(JSON.stringify(data), {
        status: status || 200,
        headers: Object.assign({ "Content-Type": "application/json; charset=utf-8" }, cors),
    });
}

// 允许来源：env.ALLOWED_ORIGINS 逗号分隔；没配就只认 GitHub Pages
function allowedOrigins(env) {
    return String(env.ALLOWED_ORIGINS || CORS_DEFAULT)
        .split(",").map((s) => s.trim()).filter(Boolean);
}

function corsHeaders(request, env) {
    const origin = request.headers.get("Origin") || "";
    const headers = {
        "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, x-test-key",
        "Access-Control-Max-Age": "86400",
        Vary: "Origin",
    };
    if (allowedOrigins(env).indexOf(origin) !== -1) {
        headers["Access-Control-Allow-Origin"] = origin;
    }
    return headers;
}

// 写操作鉴权：来源在白名单里，或带对 x-test-key（本机脚本 / 排错时用）
function writeGuard(request, env) {
    const origin = request.headers.get("Origin") || "";
    if (allowedOrigins(env).indexOf(origin) !== -1) {
        return "";
    }
    const key = request.headers.get("x-test-key") || "";
    if (env.TEST_PUSH_KEY && key === env.TEST_PUSH_KEY) {
        return "";
    }
    return "写入来源未授权";
}

function b64urlEncode(bytes) {
    let bin = "";
    const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    for (let i = 0; i < view.length; i++) {
        bin += String.fromCharCode(view[i]);
    }
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// base64url -> Uint8Array（浏览器订阅里给的 p256dh / auth 就是这个格式）
function b64urlDecode(text) {
    const padded = String(text).replace(/-/g, "+").replace(/_/g, "/");
    const bin = atob(padded + "=".repeat((4 - (padded.length % 4)) % 4));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
        out[i] = bin.charCodeAt(i);
    }
    return out;
}

function concatBytes(...parts) {
    const total = parts.reduce((sum, p) => sum + p.length, 0);
    const out = new Uint8Array(total);
    let offset = 0;
    for (const part of parts) {
        out.set(part, offset);
        offset += part.length;
    }
    return out;
}

function utf8(text) {
    return new TextEncoder().encode(text);
}

async function sha256Hex(text) {
    const digest = await crypto.subtle.digest("SHA-256", utf8(text));
    return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function hmacSha256(keyBytes, dataBytes) {
    const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    return new Uint8Array(await crypto.subtle.sign("HMAC", key, dataBytes));
}

/* ---------- Web Push 加密（RFC 8291 aes128gcm） ----------
   1) ECDH 临时密钥 + 订阅里的 p256dh 算出共享密钥
   2) auth 作盐做一次 HMAC 得到 PRK_key，再用「WebPush: info」扩展出 IKM
   3) 随机 salt 从 IKM 派生 CEK(16B) 与 nonce(12B)，AES-GCM 加密正文
   4) 按 RFC 8188 拼头：salt(16) | rs(4) | idlen(1)=65 | 临时公钥(65) */
async function encryptPayload(payloadText, p256dhB64, authB64) {
    const uaPublic = b64urlDecode(p256dhB64);
    const authSecret = b64urlDecode(authB64);

    const asKeys = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
    const asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", asKeys.publicKey));
    const uaKey = await crypto.subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
    const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, asKeys.privateKey, 256));

    // PRK_key = HMAC-SHA-256(auth_secret, ECDH 共享密钥)
    const prkKey = await hmacSha256(authSecret, shared);
    // IKM = HKDF-Expand(PRK_key, key_info, 32)，key_info = "WebPush: info\0" || ua_public || as_public
    // RFC 8291 §3.4：HKDF-Expand 的 T(1) = HMAC(PRK, info || 0x01)，末尾 0x01 是计数器，漏了浏览器就解不开
    const ikm = await hmacSha256(prkKey, concatBytes(utf8("WebPush: info\0"), uaPublic, asPublic, new Uint8Array([0x01])));

    const salt = crypto.getRandomValues(new Uint8Array(16));
    // RFC 8188/8291：PRK = HMAC(salt, IKM)，再 HKDF-Expand(PRK, info, N)
    // 两处末尾的 0x01 同样是 HKDF-Expand 计数器（RFC 8291 §3.4），CEK 取 16 字节、NONCE 取 12 字节
    const prk = await hmacSha256(salt, ikm);
    const cekFull = await hmacSha256(prk, concatBytes(utf8("Content-Encoding: aes128gcm\0"), new Uint8Array([0x01])));
    const nonceFull = await hmacSha256(prk, concatBytes(utf8("Content-Encoding: nonce\0"), new Uint8Array([0x01])));
    const cek = cekFull.slice(0, 16);
    const nonce = nonceFull.slice(0, 12);

    const cekKey = await crypto.subtle.importKey("raw", cek, { name: "AES-GCM" }, false, ["encrypt"]);
    // 0x02 是最后一条记录的定界符
    const plaintext = concatBytes(utf8(payloadText), new Uint8Array([0x02]));
    const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, cekKey, plaintext));

    const recordSize = new Uint8Array([0x00, 0x00, 0x10, 0x00]);//4096
    const header = concatBytes(salt, recordSize, new Uint8Array([asPublic.length]), asPublic);
    return concatBytes(header, ciphertext);
}

// VAPID 签名：ES256，私钥是 JWK（Worker secret），公钥走 vars
async function vapidAuthorization(endpoint, env) {
    const aud = new URL(endpoint).origin;
    const header = b64urlEncode(utf8(JSON.stringify({ typ: "JWT", alg: "ES256" })));
    const payload = b64urlEncode(utf8(JSON.stringify({
        aud: aud,
        exp: Math.floor(Date.now() / 1000) + 6 * 3600,
        sub: env.VAPID_SUBJECT || "mailto:tw775632@users.noreply.github.com",
    })));
    const signingInput = header + "." + payload;
    const key = await crypto.subtle.importKey(
        "jwk", JSON.parse(env.VAPID_PRIVATE_JWK), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]
    );
    // WebCrypto 的 ECDSA 输出就是 r||s（P1363），JWT 要的正是这个格式
    const signature = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, utf8(signingInput)));
    return "vapid t=" + signingInput + "." + b64urlEncode(signature) + ", k=" + env.VAPID_PUBLIC_KEY;
}

// 给一条订阅发推送；返回 { ok, status, error }
async function sendPush(record, payloadText, env) {
    const subscription = record && record.subscription;
    if (!subscription || !subscription.endpoint || !subscription.keys) {
        return { ok: false, status: 0, error: "订阅结构不完整" };
    }
    let body;
    try {
        body = await encryptPayload(payloadText, subscription.keys.p256dh, subscription.keys.auth);
    } catch (error) {
        return { ok: false, status: 0, error: "加密失败：" + String(error && error.message || error) };
    }
    let authorization;
    try {
        authorization = await vapidAuthorization(subscription.endpoint, env);
    } catch (error) {
        return { ok: false, status: 0, error: "VAPID 签名失败：" + String(error && error.message || error) };
    }
    let response;
    try {
        response = await fetch(subscription.endpoint, {
            method: "POST",
            headers: {
                Authorization: authorization,
                "Content-Encoding": "aes128gcm",
                "Content-Type": "application/octet-stream",
                TTL: "86400",
                Urgency: "normal",
            },
            body: body,
        });
    } catch (error) {
        return { ok: false, status: 0, error: "推送服务不可达：" + String(error && error.message || error) };
    }
    if (response.status >= 200 && response.status < 300) {
        return { ok: true, status: response.status, error: "" };
    }
    let text = "";
    try {
        text = (await response.text()).slice(0, 300);
    } catch (error) {
        text = "";
    }
    return { ok: false, status: response.status, error: text };
}

// 订阅记录：endpoint 哈希做 key，值里存原始订阅 + 创建时间 + 设备标签
async function readJsonBody(request) {
    try {
        return await request.json();
    } catch (error) {
        return null;
    }
}

async function handleSubscribe(request, env, cors) {
    const body = await readJsonBody(request);
    const subscription = body && (body.subscription || body);
    if (!subscription || !subscription.endpoint || !subscription.keys || !subscription.keys.p256dh || !subscription.keys.auth) {
        return jsonResponse({ ok: false, error: "缺少 subscription.endpoint / keys.p256dh / keys.auth" }, 400, cors);
    }
    if (!/^https:\/\//.test(subscription.endpoint)) {
        return jsonResponse({ ok: false, error: "endpoint 必须是 https" }, 400, cors);
    }
    const hash = await sha256Hex(subscription.endpoint);
    const record = {
        subscription: {
            endpoint: subscription.endpoint,
            keys: { p256dh: subscription.keys.p256dh, auth: subscription.keys.auth },
        },
        label: typeof body.label === "string" ? body.label.slice(0, 40) : "",
        createdAt: new Date().toISOString(),
    };
    await env.PUSH_KV.put(SUB_PREFIX + hash, JSON.stringify(record));
    return jsonResponse({ ok: true, hash: hash, key: SUB_PREFIX + hash }, 200, cors);
}

async function handleUnsubscribe(request, env, cors) {
    const body = await readJsonBody(request);
    const subscription = body && (body.subscription || body);
    const endpoint = (subscription && subscription.endpoint) || (body && body.endpoint) || "";
    let hash = (body && body.hash) || "";
    if (!hash && endpoint) {
        hash = await sha256Hex(endpoint);
    }
    if (!hash) {
        return jsonResponse({ ok: false, error: "需要 endpoint 或 hash" }, 400, cors);
    }
    hash = String(hash).replace(/^sub:/, "");
    await env.PUSH_KV.delete(SUB_PREFIX + hash);
    return jsonResponse({ ok: true, hash: hash }, 200, cors);
}

// 列出某个前缀下的全部 key（分页拉完）；单页上限 1000，20 页足够本项目的量级
async function listKeys(env, prefix) {
    const names = [];
    let cursor = null;
    for (let page = 0; page < 20; page++) {
        const listed = await env.PUSH_KV.list({ prefix: prefix, cursor: cursor });
        for (const item of listed.keys) {
            names.push(item.name);
        }
        if (listed.list_complete) {
            break;
        }
        cursor = listed.cursor;
    }
    return names;
}

// 读一份日志：坏了 / 没写过都当空数组，读日志不能反过来把主流程搞挂
async function readLogList(env, key) {
    const raw = await env.PUSH_KV.get(key);
    if (!raw) {
        return [];
    }
    try {
        const list = JSON.parse(raw);
        return Array.isArray(list) ? list : [];
    } catch (error) {
        return [];
    }
}

// 追加一条日志：新的排前面，超过上限丢最旧的；写失败只打 console，不影响推送结果
async function appendLog(env, key, entry, max) {
    try {
        const list = await readLogList(env, key);
        list.unshift(entry);
        await env.PUSH_KV.put(key, JSON.stringify(list.slice(0, max)));
    } catch (error) {
        console.error("[log] 写日志失败 " + String(error && error.message || error));
    }
}

// 状态码摘要：按出现顺序去重拼成 "201" / "410" / "201,404"（0 表示连加密 / 签名 / 网络都没过）
function statusTextOf(statuses) {
    const seen = [];
    for (const status of statuses) {
        const text = String(status);
        if (seen.indexOf(text) === -1) {
            seen.push(text);
        }
    }
    return seen.join(",");
}

async function handleTest(request, env, cors) {
    const key = request.headers.get("x-test-key") || "";
    if (!env.TEST_PUSH_KEY || key !== env.TEST_PUSH_KEY) {
        return jsonResponse({ ok: false, error: "测试密钥不正确" }, 401, cors);
    }
    const text = JSON.stringify({
        title: "Ryaoe 后台推送",
        body: "测试推送：如果你在锁屏看到这条，说明底座通了",
        url: "./",
    });
    const names = await listKeys(env, SUB_PREFIX);
    const hashes = names.map((name) => name.slice(SUB_PREFIX.length));
    const results = [];
    const statuses = [];
    const errors = [];
    let sent = 0;
    let failed = 0;
    for (const hash of hashes) {
        const raw = await env.PUSH_KV.get(SUB_PREFIX + hash);
        if (!raw) {
            continue;//列出来到这之间被删了，跳过
        }
        const record = JSON.parse(raw);
        const outcome = await sendPush(record, text, env);
        statuses.push(outcome.status);
        if (outcome.ok) {
            sent++;
        } else {
            failed++;
            if (outcome.error) {
                errors.push(String(outcome.error).slice(0, 160));
            }
            //404 / 410 表示订阅已失效，直接清掉，别让 KV 里一直堆死订阅
            if (outcome.status === 404 || outcome.status === 410) {
                await env.PUSH_KV.delete(SUB_PREFIX + hash);
            }
        }
        results.push({ hash: hash, ok: outcome.ok, status: outcome.status, error: outcome.error });
    }
    //测试推送也记一笔：手动测「底座通不通」时，日志里能看到条数与状态码
    await appendLog(env, LOG_KEY, {
        at: new Date().toISOString(),
        kind: "test",
        id: "",
        type: "test",
        ok: sent > 0,
        status: statusTextOf(statuses),
        subs: hashes.length,
        reason: hashes.length === 0 ? "no-subscriber" : (sent > 0 ? "" : "all-failed"),
        error: errors.join(" | ").slice(0, 300),
    }, LOG_MAX);
    return jsonResponse({ ok: true, total: hashes.length, sent: sent, failed: failed, results: results }, 200, cors);
}

/* ---------- 云端调度登记（通用件，不认类型） ----------
   一条登记 = KV 里 job:<id> 的一个 JSON 对象：
     { id, type, dueAt, repeatMs, title, body, extra, attempts, createdAt, updatedAt }
   dueAt 是绝对的 UTC 毫秒；repeatMs = 0 表示一次性，> 0 表示重复间隔。
   类型语义（提醒的每天 / 每周、以后「查岗」的规则）放在 extra 里，cron 一律不读：
   到点只做「发推 + 收尾」——一次性删掉，重复的把 dueAt 按 repeatMs 往前推。 */
const JOB_REPEAT_STEPS = { none: 0, daily: 86400000, weekly: 604800000 };
const JOB_MAX_ATTEMPTS = 5;//连续推不出去最多试这么多次，避免死条目每 5 分钟白跑
const JOB_ID_PATTERN = /^[A-Za-z0-9_.:-]{1,100}$/;
const JOB_TYPE_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,39}$/;

/* ---------- 推送日志（可回看） ----------
   固定键两个，与 sub: / job: 分开存，不参与 list：
     log:recent  最近 30 条「一次推送」记录（含 /test），新记录在前
     log:cron    最近 12 次 cron 心跳（每次定时触发写一条）
   目的：一次性条目推完就删，「到底推没推」事后不能靠 /schedule 判断，只能靠这份日志。 */
const LOG_KEY = "log:recent";
const LOG_MAX = 30;
const CRON_LOG_KEY = "log:cron";
const CRON_LOG_MAX = 12;

// 登记入参校验与规整：不合格返回 { error }，合格返回 { job }
function normalizeJobInput(raw) {
    if (!raw || typeof raw !== "object") {
        return { error: "需要 JSON 对象" };
    }
    const id = String(raw.id || "").trim();
    if (!JOB_ID_PATTERN.test(id)) {
        return { error: "id 必须是 1-100 位字母数字（可含 _ . : -）" };
    }
    const type = String(raw.type || "").trim();
    if (!JOB_TYPE_PATTERN.test(type)) {
        return { error: "type 必须是字母开头的类型名" };
    }
    const dueAt = Number(raw.dueAt);
    if (!Number.isFinite(dueAt) || dueAt <= 0) {
        return { error: "dueAt 必须是 UTC 毫秒时间戳" };
    }
    let repeatMs = 0;
    if (typeof raw.repeat === "string" && raw.repeat !== "") {
        if (!(raw.repeat in JOB_REPEAT_STEPS)) {
            return { error: "repeat 只认 none / daily / weekly" };
        }
        repeatMs = JOB_REPEAT_STEPS[raw.repeat];
    } else if (raw.repeatMs !== undefined && raw.repeatMs !== null) {
        repeatMs = Number(raw.repeatMs);
        if (!Number.isFinite(repeatMs) || repeatMs < 0) {
            return { error: "repeatMs 必须是非负毫秒数" };
        }
    }
    const extra = raw.extra && typeof raw.extra === "object" ? raw.extra : {};
    if (JSON.stringify(extra).length > 2000) {
        return { error: "extra 太大（上限 2000 字符）" };
    }
    return {
        job: {
            id: id,
            type: type,
            dueAt: Math.floor(dueAt),
            repeatMs: Math.floor(repeatMs),
            title: String(raw.title || "").slice(0, 120),
            body: String(raw.body || "").slice(0, 500),
            extra: extra,
        },
    };
}

// 登记 / 更新一条：同 id 覆盖，保留原 createdAt
async function handleScheduleSave(request, env, cors) {
    const denied = writeGuard(request, env);
    if (denied) {
        return jsonResponse({ ok: false, error: denied }, 403, cors);
    }
    const input = normalizeJobInput(await readJsonBody(request));
    if (input.error) {
        return jsonResponse({ ok: false, error: input.error }, 400, cors);
    }
    const job = input.job;
    const key = JOB_PREFIX + job.id;
    const nowIso = new Date().toISOString();
    let createdAt = nowIso;
    const old = await env.PUSH_KV.get(key);
    if (old) {
        try {
            const parsed = JSON.parse(old);
            if (parsed && typeof parsed.createdAt === "string") {
                createdAt = parsed.createdAt;
            }
        } catch (error) {
            //老值坏了就按新建处理
        }
    }
    const record = Object.assign({}, job, {
        attempts: 0,
        createdAt: createdAt,
        updatedAt: nowIso,
    });
    await env.PUSH_KV.put(key, JSON.stringify(record));
    return jsonResponse({ ok: true, key: key, job: record }, 200, cors);
}

// 删除一条：?id= 或 body.id
async function handleScheduleDelete(request, env, cors, url) {
    const denied = writeGuard(request, env);
    if (denied) {
        return jsonResponse({ ok: false, error: denied }, 403, cors);
    }
    const body = await readJsonBody(request);
    const id = String(url.searchParams.get("id") || (body && body.id) || "").trim();
    if (!JOB_ID_PATTERN.test(id)) {
        return jsonResponse({ ok: false, error: "需要合法 id" }, 400, cors);
    }
    await env.PUSH_KV.delete(JOB_PREFIX + id);
    return jsonResponse({ ok: true, id: id }, 200, cors);
}

// 读回用：带对 key（?key= 或 x-test-key）才能看标题正文
function readKeyAllowed(request, env, url) {
    const key = url.searchParams.get("key") || request.headers.get("x-test-key") || "";
    return !!(env.TEST_PUSH_KEY && key === env.TEST_PUSH_KEY);
}

// 公开视图：只给核对到点时间要用的字段，不含标题 / 正文 / extra（提醒文字不外泄）
function publicJobView(job) {
    return {
        id: job.id,
        type: job.type,
        dueAt: job.dueAt,
        dueAtText: Number.isFinite(Number(job.dueAt)) ? new Date(Number(job.dueAt)).toISOString() : "",
        repeatMs: job.repeatMs,
        attempts: job.attempts,
        updatedAt: job.updatedAt,
    };
}

/* 读回登记：手机地址栏直接打开就能看（公开视图）；要完整记录得带 x-test-key 或 ?key=
   —— 也认白名单来源，页面里的 fetch 仍能拿到完整内容。?id= 单条，不带 id 列全部。 */
async function handleScheduleRead(request, env, cors, url) {
    const full = allowedOrigins(env).indexOf(request.headers.get("Origin") || "") !== -1
        || readKeyAllowed(request, env, url);
    const shape = function (job) {
        return full ? job : publicJobView(job);
    };
    //?log=1：读推送日志。两档鉴权同这里 —— 地址栏直开只给「时间 / id / 状态码 / 成败 / 订阅数」，
    //带 key 或白名单来源才多给 error（推送服务返回的自由文本）
    if (url.searchParams.get("log") === "1") {
        const shapeLog = function (entry) {
            if (full) {
                return entry;
            }
            const copy = Object.assign({}, entry);
            delete copy.error;
            return copy;
        };
        const pushes = await readLogList(env, LOG_KEY);
        const beats = await readLogList(env, CRON_LOG_KEY);
        return jsonResponse({
            ok: true,
            full: full,
            pushTotal: pushes.length,
            push: pushes.map(shapeLog),
            cron: beats.map(shapeLog),
        }, 200, cors);
    }
    const id = String(url.searchParams.get("id") || "").trim();
    if (id) {
        const raw = await env.PUSH_KV.get(JOB_PREFIX + id);
        let job = null;
        if (raw) {
            try {
                job = JSON.parse(raw);
            } catch (error) {
                job = { id: id, broken: true };
            }
        }
        return jsonResponse({ ok: true, id: id, full: full, job: job ? shape(job) : null }, 200, cors);
    }
    const names = await listKeys(env, JOB_PREFIX);
    const jobs = [];
    for (const name of names) {
        const raw = await env.PUSH_KV.get(name);
        if (!raw) {
            continue;
        }
        try {
            jobs.push(JSON.parse(raw));
        } catch (error) {
            jobs.push({ id: name.slice(JOB_PREFIX.length), broken: true });
        }
    }
    return jsonResponse({ ok: true, full: full, total: jobs.length, jobs: jobs.map(shape) }, 200, cors);
}

// 收尾：一次性删掉；重复的把 dueAt 推到下一次（关闭很久也只推一次，与前端补算一致）
async function finalizeJob(job, env, now) {
    const step = Number(job.repeatMs) || 0;
    if (step <= 0) {
        await env.PUSH_KV.delete(JOB_PREFIX + job.id);
        return "removed";
    }
    let next = Number(job.dueAt) || now;
    let guard = 0;
    while (next <= now && guard < 1000) {
        next += step;
        guard++;
    }
    job.dueAt = next;
    job.attempts = 0;
    job.updatedAt = new Date(now).toISOString();
    await env.PUSH_KV.put(JOB_PREFIX + job.id, JSON.stringify(job));
    return "advanced";
}

// 到点待推的推送体：标题正文原样取自登记，Worker 不拼业务文案
// tag 每次触发都唯一（job:<id>:<该次到点毫秒>）：iOS 对同 tag 的通知是静默替换、renotify 不生效，
// 固定 tag 会让同一条重复提醒（或反复测同一条）第二次起不再响铃
// 4.4 url 允许登记方在 extra.url 里自带（来电通知用它带 ?incomingCall=1），Worker 只透传不解析
function jobPushPayload(job) {
    const extra = job.extra && typeof job.extra === "object" ? job.extra : {};
    const url = typeof extra.url === "string" && extra.url !== "" ? extra.url.slice(0, 300) : "./";
    return JSON.stringify({
        title: job.title || "Ryaoe",
        body: job.body || "",
        tag: JOB_PREFIX + job.id + ":" + job.dueAt,
        url: url,
        type: job.type || "",
    });
}

/* 定时业务：列登记 -> 挑到期的 -> 逐条发给所有订阅 -> 发出去才收尾
   订阅失效（404 / 410）按 V1 的做法就地清掉；单条失败不影响整批。 */
async function runDueJobs(env, nowTs) {
    const now = typeof nowTs === "number" ? nowTs : Date.now();
    const summary = { checked: 0, due: 0, sent: 0, failed: 0, advanced: 0, removed: 0, noSubscriber: 0 };
    const jobKeys = await listKeys(env, JOB_PREFIX);
    summary.checked = jobKeys.length;
    if (jobKeys.length === 0) {
        return summary;
    }
    //订阅先读一遍，整批共用，不必每条登记都重新列
    const subKeys = await listKeys(env, SUB_PREFIX);
    const subscriptions = [];
    for (const key of subKeys) {
        const raw = await env.PUSH_KV.get(key);
        if (!raw) {
            continue;
        }
        try {
            subscriptions.push({ key: key, record: JSON.parse(raw) });
        } catch (error) {
            //坏订阅记录跳过，不拖累整批
        }
    }
    for (const key of jobKeys) {
        const raw = await env.PUSH_KV.get(key);
        if (!raw) {
            continue;//列出来到这之间被删了
        }
        let job;
        try {
            job = JSON.parse(raw);
        } catch (error) {
            console.error("[cron] 登记解析失败，跳过 " + key);
            continue;
        }
        if (!job || !Number.isFinite(Number(job.dueAt)) || Number(job.dueAt) > now) {
            continue;//未到点
        }
        job.id = String(job.id || key.slice(JOB_PREFIX.length));
        summary.due++;
        const payload = jobPushPayload(job);
        const statuses = [];
        const errors = [];
        let sent = 0;
        let failed = 0;
        for (const sub of subscriptions) {
            const outcome = await sendPush(sub.record, payload, env);
            statuses.push(outcome.status);
            if (outcome.ok) {
                sent++;
                continue;
            }
            failed++;
            if (outcome.error) {
                errors.push(String(outcome.error).slice(0, 160));
            }
            if (outcome.status === 404 || outcome.status === 410) {
                await env.PUSH_KV.delete(sub.key);//订阅已失效，清掉
            } else {
                console.error("[cron] 推送失败 " + JOB_PREFIX + job.id + " status=" + outcome.status + " " + outcome.error);
            }
        }
        summary.sent += sent;
        summary.failed += failed;
        //先记账再收尾：一次性条目收尾后 job: 键就没了，这份日志是事后唯一能回看的证据
        await appendLog(env, LOG_KEY, {
            at: new Date(now).toISOString(),
            kind: "push",
            id: job.id,
            type: job.type || "",
            ok: sent > 0,
            status: statusTextOf(statuses),
            subs: subscriptions.length,
            reason: subscriptions.length === 0 ? "no-subscriber" : (sent > 0 ? "" : "all-failed"),
            error: errors.join(" | ").slice(0, 300),
        }, LOG_MAX);
        if (subscriptions.length === 0) {
            //一条订阅都没有：留着也永远不会有人收到，按已到点收尾（前端打开时会自己算下一次）
            summary.noSubscriber++;
            const outcome = await finalizeJob(job, env, now);
            summary[outcome]++;
            continue;
        }
        if (sent === 0) {
            //整批都失败：保留条目下次再试，但要有上限，别让死条目一直占着每次 cron
            job.attempts = (Number(job.attempts) || 0) + 1;
            if (job.attempts >= JOB_MAX_ATTEMPTS) {
                console.error("[cron] 连续 " + job.attempts + " 次推不出去，按已收尾处理 " + JOB_PREFIX + job.id);
                const outcome = await finalizeJob(job, env, now);
                summary[outcome]++;
            } else {
                await env.PUSH_KV.put(key, JSON.stringify(job));
            }
            continue;
        }
        const outcome = await finalizeJob(job, env, now);
        summary[outcome]++;
    }
    return summary;
}

export default {
    async fetch(request, env, ctx) {
        const url = new URL(request.url);
        const cors = corsHeaders(request, env);
        if (request.method === "OPTIONS") {
            return new Response(null, { status: 204, headers: cors });
        }
        if (url.pathname === "/vapid-public-key" && request.method === "GET") {
            if (!env.VAPID_PUBLIC_KEY) {
                return jsonResponse({ ok: false, error: "VAPID_PUBLIC_KEY 未配置" }, 500, cors);
            }
            return jsonResponse({ publicKey: env.VAPID_PUBLIC_KEY }, 200, cors);
        }
        if (url.pathname === "/subscribe" && request.method === "POST") {
            return handleSubscribe(request, env, cors);
        }
        if (url.pathname === "/unsubscribe" && request.method === "POST") {
            return handleUnsubscribe(request, env, cors);
        }
        if (url.pathname === "/test" && request.method === "POST") {
            return handleTest(request, env, cors);
        }
        if (url.pathname === "/schedule") {
            if (request.method === "POST") {
                return handleScheduleSave(request, env, cors);
            }
            if (request.method === "DELETE") {
                return handleScheduleDelete(request, env, cors, url);
            }
            if (request.method === "GET") {
                return handleScheduleRead(request, env, cors, url);
            }
        }
        if (url.pathname === "/") {
            return jsonResponse({ ok: true, service: "ryaoe-peer", routes: ["/vapid-public-key", "/subscribe", "/unsubscribe", "/test", "/schedule"] }, 200, cors);
        }
        return jsonResponse({ ok: false, error: "not found" }, 404, cors);
    },

    // 定时触发器：每 5 分钟一次，跑登记里的到期条目（发推 + 收尾）
    // 每次触发都写一条心跳到 log:cron：这是「cron 到底有没有在跑」唯一能自证的地方
    async scheduled(event, env, ctx) {
        const beatAt = new Date().toISOString();
        const task = runDueJobs(env).then(function (summary) {
            console.log("[cron] " + new Date().toISOString() + " cron=" + (event && event.cron) + " " + JSON.stringify(summary));
            return appendLog(env, CRON_LOG_KEY, Object.assign({
                at: beatAt,
                kind: "cron",
                cron: (event && event.cron) || "",
            }, summary || {}), CRON_LOG_MAX).then(function () {
                return summary;
            });
        }).catch(function (error) {
            console.error("[cron] 定时任务失败：" + String(error && error.stack || error));
            return null;
        });
        if (ctx && typeof ctx.waitUntil === "function") {
            ctx.waitUntil(task);
        }
        return task;
    },
};
