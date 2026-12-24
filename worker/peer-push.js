/* Ryaoe 后台推送 V1 底座（Cloudflare Worker，无框架、无构建）
   路由：
     GET  /vapid-public-key  -> { publicKey }
     POST /subscribe        -> 写入 KV（key = sha256(endpoint)）
     POST /unsubscribe      -> 删除同一 key
     POST /test             -> 给所有订阅发一条测试推送（需 x-test-key 共享密钥）
     POST /cron-log         -> 无（定时触发只打日志，见 scheduled）
   所有响应带 CORS，来源限定 ALLOWED_ORIGINS（默认用户的 GitHub Pages 域名）。 */

const CORS_DEFAULT = "https://tw775632.github.io";
const SUB_PREFIX = "sub:";//KV key 前缀：sub:<sha256(endpoint) 的 hex>

// ---------- 小工具 ----------
function jsonResponse(data, status, cors) {
    return new Response(JSON.stringify(data), {
        status: status || 200,
        headers: Object.assign({ "Content-Type": "application/json; charset=utf-8" }, cors),
    });
}

// 允许来源：env.ALLOWED_ORIGINS 逗号分隔；没配就只认 GitHub Pages
function corsHeaders(request, env) {
    const origin = request.headers.get("Origin") || "";
    const allowed = String(env.ALLOWED_ORIGINS || CORS_DEFAULT)
        .split(",").map((s) => s.trim()).filter(Boolean);
    const headers = {
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, x-test-key",
        "Access-Control-Max-Age": "86400",
        Vary: "Origin",
    };
    if (allowed.indexOf(origin) !== -1) {
        headers["Access-Control-Allow-Origin"] = origin;
    }
    return headers;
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
    const hashes = [];
    let cursor = null;
    for (let page = 0; page < 10; page++) {
        const listed = await env.PUSH_KV.list({ prefix: SUB_PREFIX, cursor: cursor });
        for (const item of listed.keys) {
            hashes.push(item.name.slice(SUB_PREFIX.length));
        }
        if (listed.list_complete) {
            break;
        }
        cursor = listed.cursor;
    }
    const results = [];
    let sent = 0;
    let failed = 0;
    for (const hash of hashes) {
        const raw = await env.PUSH_KV.get(SUB_PREFIX + hash);
        if (!raw) {
            continue;//列出来到这之间被删了，跳过
        }
        const record = JSON.parse(raw);
        const outcome = await sendPush(record, text, env);
        if (outcome.ok) {
            sent++;
        } else {
            failed++;
            //404 / 410 表示订阅已失效，直接清掉，别让 KV 里一直堆死订阅
            if (outcome.status === 404 || outcome.status === 410) {
                await env.PUSH_KV.delete(SUB_PREFIX + hash);
            }
        }
        results.push({ hash: hash, ok: outcome.ok, status: outcome.status, error: outcome.error });
    }
    return jsonResponse({ ok: true, total: hashes.length, sent: sent, failed: failed, results: results }, 200, cors);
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
        if (url.pathname === "/") {
            return jsonResponse({ ok: true, service: "ryaoe-peer", routes: ["/vapid-public-key", "/subscribe", "/unsubscribe", "/test"] }, 200, cors);
        }
        return jsonResponse({ ok: false, error: "not found" }, 404, cors);
    },

    // 定时触发器：V1 只证明 cron 能跑，不做任何轮询业务
    async scheduled(event, env, ctx) {
        console.log("[cron] ryaoe-peer scheduled at " + new Date().toISOString() + " cron=" + event.cron);
    },
};
