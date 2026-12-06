// Runs translate.js outside PopClip: fakes the popclip/util globals and a fetch-based axios.
// node test/run.mjs            unit checks (signatures, language routing, settings errors; no network)
// node test/run.mjs --live     also hits the keyless services and checks keyed ones answer a fake key with an API error
import { readFileSync } from "node:fs";
import { createHash, createHmac, randomInt } from "node:crypto";
import assert from "node:assert/strict";

const SOURCE = readFileSync(new URL("../InstantTranslate.popclipext/translate.js", import.meta.url), "utf8");
const live = process.argv.includes("--live");

function makeAxios(log, mock) {
  const request = async (method, url, data, config = {}) => {
    const u = new URL(url);
    for (const [k, v] of Object.entries(config.params || {})) u.searchParams.set(k, v);
    const headers = { ...(config.headers || {}) };
    let body;
    if (data !== undefined) {
      if (typeof data === "string") body = data;
      else { body = JSON.stringify(data); headers["Content-Type"] ??= "application/json"; }
    }
    log.push({ method, url: u.toString(), headers, body });
    if (mock) return { status: 200, data: mock(u, body) };
    const res = await fetch(u, { method, headers, body });
    const text = await res.text();
    let json; try { json = JSON.parse(text); } catch { json = text; }
    if (!res.ok) { const e = new Error(`Request failed with status code ${res.status}`); e.response = { status: res.status, data: json }; throw e; }
    return { status: res.status, data: json };
  };
  return { get: (url, config) => request("GET", url, undefined, config), post: (url, data, config) => request("POST", url, data, config) };
}

const util = {
  hash: (data, alg) => new Uint8Array(createHash(alg).update(data).digest()),
  hmac: (data, key, alg) => new Uint8Array(createHmac(alg, key).update(data).digest()),
  randomUniform: (max) => randomInt(max),
  buildQuery: (p) => new URLSearchParams(p).toString(),
};

async function run(text, options, mock) {
  const shown = [], log = [];
  const popclip = { input: { text }, options: { fallback: true, ...options }, showText: (t, o) => shown.push([t, o]), copyText: () => {} };
  const axios = makeAxios(log, mock);
  const fn = new (Object.getPrototypeOf(async function () {}).constructor)("popclip", "util", "require", "Buffer", SOURCE);
  let error;
  try { await fn(popclip, util, (m) => (m === "axios" ? axios : undefined), Buffer); } catch (e) { error = e; }
  return { shown: shown[0]?.[0], style: shown[0]?.[1], log, error };
}

let pass = 0;
const ok = (name, f) => f().then(() => { pass++; console.log("PASS", name); }, (e) => { console.log("FAIL", name, "—", e.message); process.exitCode = 1; });

// Baidu's documented example: appid 2015063000000001, q apple, salt 1435660288, key 12345678 → f89f9594663708c1605f3d736d01d2d4
await ok("baidu sign matches the documented example", async () => {
  const md5 = createHash("md5").update("2015063000000001apple143566028812345678").digest("hex");
  assert.equal(md5, "f89f9594663708c1605f3d736d01d2d4");
  const r = await run("apple", { provider: "baidu", baidu_appid: "2015063000000001", baidu_key: "12345678", target: "zh-Hans" },
    () => ({ trans_result: [{ dst: "苹果" }] }));
  const q = new URLSearchParams(r.log[0].body);
  assert.equal(q.get("sign"), createHash("md5").update(`2015063000000001apple${q.get("salt")}12345678`).digest("hex"));
  assert.equal(q.get("to"), "zh");
  assert.equal(r.shown, "苹果");
});

await ok("youdao v3 sign truncates long input", async () => {
  const text = "abcdefghijklmnopqrstuvwxyz";
  const r = await run(text, { provider: "youdao", youdao_appkey: "app", youdao_secret: "sec", source: "da" }, () => ({ errorCode: "0", translation: ["x"] }));
  const q = new URLSearchParams(r.log[0].body);
  const input = "abcdefghij26qrstuvwxyz";
  assert.equal(q.get("sign"), createHash("sha256").update(`app${input}${q.get("salt")}${q.get("curtime")}sec`).digest("hex"));
  assert.equal(q.get("from"), "da");
  assert.equal(q.get("to"), "zh-CHS");
});

await ok("tencent TC3 signature recomputes", async () => {
  const r = await run("hello", { provider: "tencent", tencent_id: "AKID", tencent_key: "KEY", tencent_region: "ap-guangzhou" },
    () => ({ Response: { TargetText: "你好" } }));
  const { headers, body } = r.log[0];
  const ts = headers["X-TC-Timestamp"], date = new Date(ts * 1000).toISOString().slice(0, 10);
  const h = (s) => createHash("sha256").update(s).digest("hex");
  const mac = (k, s) => createHmac("sha256", k).update(s).digest();
  const canonical = `POST\n/\n\ncontent-type:application/json; charset=utf-8\nhost:tmt.tencentcloudapi.com\n\ncontent-type;host\n${h(body)}`;
  const sig = mac(mac(mac(mac("TC3KEY", date), "tmt"), "tc3_request"), `TC3-HMAC-SHA256\n${ts}\n${date}/tmt/tc3_request\n${h(canonical)}`).toString("hex");
  assert.ok(headers.Authorization.endsWith(`Signature=${sig}`));
  assert.equal(JSON.parse(body).Target, "zh");
  assert.equal(r.shown, "你好");
});

await ok("deepl picks the free host for :fx keys and maps zh-Hans", async () => {
  const r = await run("hej", { provider: "deepl", deepl_key: "abc:fx", target: "zh-Hans", source: "da" }, () => ({ translations: [{ text: "嗨" }] }));
  assert.match(r.log[0].url, /^https:\/\/api-free\.deepl\.com\/v2\/translate/);
  assert.deepEqual(JSON.parse(r.log[0].body), { text: ["hej"], target_lang: "ZH-HANS", source_lang: "DA" });
});

await ok("missing key is a settings error, no fallback", async () => {
  const r = await run("hej", { provider: "azure" }, () => ({}));
  assert.match(String(r.error?.message), /^Settings error/);
  assert.equal(r.log.length, 0);
});

await ok("Chinese selection goes to the alternate language", async () => {
  const r = await run("城市生活", { provider: "google", target: "zh-Hans", alternate: "en" }, () => [[["city life"]]]);
  assert.equal(new URL(r.log[0].url).searchParams.get("tl"), "en");
  const r2 = await run("bylivsgader", { provider: "google", target: "zh-Hans", alternate: "en" }, () => [[["城市生活街道"]]]);
  assert.equal(new URL(r2.log[0].url).searchParams.get("tl"), "zh-CN");
});

await ok("long result uses large type", async () => {
  const r = await run("x", { provider: "google" }, () => [[["字".repeat(200)]]]);
  assert.deepEqual(r.style, { style: "large" });
});

if (live) {
  for (const provider of ["google", "mymemory"]) {
    await ok(`live ${provider}: bylivsgader → zh`, async () => {
      const r = await run("bylivsgader", { provider, target: "zh-Hans", fallback: false });
      if (r.error) throw r.error;
      console.log("   ", r.shown);
      assert.match(r.shown, /\p{Script=Han}/u);
    });
  }
  const fake = {
    deepl: { deepl_key: "00000000-0000-0000-0000-000000000000:fx" }, azure: { azure_key: "fake" }, googlecloud: { gcloud_key: "fake" },
    baidu: { baidu_appid: "1", baidu_key: "fake" }, youdao: { youdao_appkey: "fake", youdao_secret: "fake" },
    tencent: { tencent_id: "AKIDfake", tencent_key: "fake" }, caiyun: { caiyun_token: "fake" }, niutrans: { niutrans_key: "fake" },
    deepseek: { deepseek_key: "fake" }, gemini: { gemini_key: "fake" }, claude: { claude_key: "fake" }, openai: { openai_url: "https://api.openai.com/v1", openai_key: "fake" }, libre: { libre_url: "https://libretranslate.com", libre_key: "fake" },
  };
  for (const [provider, keys] of Object.entries(fake)) {
    await ok(`live ${provider}: a fake key gets an API error, then the fallback answers`, async () => {
      const strict = await run("hej", { provider, ...keys, target: "zh-Hans", fallback: false });
      assert.ok(strict.error, "expected an error");
      console.log("    error:", String(strict.error.message).slice(0, 110));
      const loose = await run("hej", { provider, ...keys, target: "zh-Hans" });
      if (loose.error) throw loose.error;
      assert.match(loose.shown, /改用 google/);
    });
  }
}
console.log(`${pass} passed`);
