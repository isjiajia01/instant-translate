// PopClip action: translate popclip.input.text with the chosen service and show the result in PopClip.
// Runs as the body of an async function (PopClip wraps it), so the top-level `return` at the end is legal.
const axios = require("axios");
const opt = popclip.options;

// ── languages ───────────────────────────────────────────────────────────────
// Canonical codes are the option values; each service maps them to its own codes (missing = same code).
const CODES = {
  google: { "zh-Hans": "zh-CN", "zh-Hant": "zh-TW", nb: "no" },
  mymemory: { "zh-Hans": "zh-CN", "zh-Hant": "zh-TW", nb: "no" },
  googlecloud: { "zh-Hans": "zh-CN", "zh-Hant": "zh-TW", nb: "no" },
  azure: {},
  baidu: { "zh-Hans": "zh", "zh-Hant": "cht", da: "dan", fr: "fra", es: "spa", sv: "swe", nb: "nor", fi: "fin", uk: "ukr", ja: "jp", ko: "kor", ar: "ara" },
  youdao: { "zh-Hans": "zh-CHS", "zh-Hant": "zh-CHT", nb: "no" },
  tencent: { "zh-Hans": "zh", "zh-Hant": "zh-TW" },
  niutrans: { "zh-Hans": "zh", "zh-Hant": "cht", nb: "no" },
  libre: { "zh-Hans": "zh", "zh-Hant": "zt" },
  caiyun: { "zh-Hans": "zh" },
};
const NAMES = {
  "zh-Hans": "Simplified Chinese", "zh-Hant": "Traditional Chinese", en: "English", da: "Danish", de: "German", fr: "French",
  es: "Spanish", it: "Italian", pt: "Portuguese", nl: "Dutch", sv: "Swedish", nb: "Norwegian (Bokmål)", fi: "Finnish",
  pl: "Polish", ru: "Russian", uk: "Ukrainian", ja: "Japanese", ko: "Korean", ar: "Arabic", tr: "Turkish",
};
const TENCENT_LANGS = ["zh", "zh-TW", "en", "ja", "ko", "fr", "es", "it", "de", "tr", "ru", "pt", "ar"];
const code = (service, lang) => (CODES[service] && CODES[service][lang]) || lang;
function deeplCode(lang, asTarget) {
  if (lang === "zh-Hans") return asTarget ? "ZH-HANS" : "ZH";
  if (lang === "zh-Hant") return asTarget ? "ZH-HANT" : "ZH";
  if (lang === "en") return asTarget ? "EN-US" : "EN";
  if (lang === "pt") return asTarget ? "PT-BR" : "PT";
  return lang.toUpperCase();
}

// ── helpers ─────────────────────────────────────────────────────────────────
const bytes = (s) => Buffer.from(s, "utf8");
const hex = (b) => Buffer.from(b).toString("hex");
const sha256 = (s) => hex(util.hash(bytes(s), "sha256"));
const md5 = (s) => hex(util.hash(bytes(s), "md5"));
const hmac = (key, s) => util.hmac(bytes(s), typeof key === "string" ? bytes(key) : key, "sha256");
const salt = () => String(Date.now()) + String(util.randomUniform(10000));
function need(value, what) {
  if (!value || !String(value).trim()) throw new Error(`Settings error: 请先填写${what}`);
  return String(value).trim();
}
const isSettings = (e) => /^settings error/i.test(String(e && e.message));
function apiError(e) {
  let d = e && e.response && e.response.data;
  if (Array.isArray(d)) d = d[0];
  const msg = d && (d.message || (d.error && (d.error.message || d.error)) || d.error_msg || d.errorMessage ||
    (d.Response && d.Response.Error && d.Response.Error.Message) || d.errorCode);
  return new Error(msg ? `${e.response.status}: ${typeof msg === "string" ? msg : JSON.stringify(msg)}` : (e && e.message) || String(e));
}

// ── services: (text, from, to) → translation; `from` is a canonical code or "auto" ───
const services = {
  async google(text, from, to) {
    const r = await axios.get("https://translate.googleapis.com/translate_a/single", {
      params: { client: "gtx", sl: from === "auto" ? "auto" : code("google", from), tl: code("google", to), dt: "t", q: text },
    });
    return r.data[0].map((part) => part[0]).join("");
  },

  async mymemory(text, from, to) {
    const params = { q: text, langpair: `${from === "auto" ? "autodetect" : code("mymemory", from)}|${code("mymemory", to)}` };
    if (opt.mymemory_email) params.de = opt.mymemory_email.trim();
    const r = await axios.get("https://api.mymemory.translated.net/get", { params });
    if (r.data.responseStatus !== 200 && r.data.responseStatus !== "200") throw new Error(r.data.responseDetails || "MyMemory error");
    return r.data.responseData.translatedText;
  },

  async deepl(text, from, to) {
    const key = need(opt.deepl_key, " DeepL API key");
    const host = key.endsWith(":fx") ? "api-free.deepl.com" : "api.deepl.com";
    const body = { text: [text], target_lang: deeplCode(to, true) };
    if (from !== "auto") body.source_lang = deeplCode(from, false);
    const r = await axios.post(`https://${host}/v2/translate`, body, { headers: { Authorization: `DeepL-Auth-Key ${key}` } });
    return r.data.translations[0].text;
  },

  async azure(text, from, to) {
    const headers = { "Ocp-Apim-Subscription-Key": need(opt.azure_key, " Azure key"), "Content-Type": "application/json" };
    if (opt.azure_region && opt.azure_region.trim()) headers["Ocp-Apim-Subscription-Region"] = opt.azure_region.trim();
    const params = { "api-version": "3.0", to: code("azure", to) };
    if (from !== "auto") params.from = code("azure", from);
    const r = await axios.post("https://api.cognitive.microsofttranslator.com/translate", [{ Text: text }], { params, headers });
    return r.data[0].translations[0].text;
  },

  async googlecloud(text, from, to) {
    const body = { q: text, target: code("googlecloud", to), format: "text" };
    if (from !== "auto") body.source = code("googlecloud", from);
    const r = await axios.post("https://translation.googleapis.com/language/translate/v2", body, {
      params: { key: need(opt.gcloud_key, " Google Cloud API key") },
    });
    return r.data.data.translations[0].translatedText;
  },

  async baidu(text, from, to) {
    const appid = need(opt.baidu_appid, "百度 APP ID"), key = need(opt.baidu_key, "百度密钥"), s = salt();
    const r = await axios.post("https://fanyi-api.baidu.com/api/trans/vip/translate", util.buildQuery({
      q: text, from: from === "auto" ? "auto" : code("baidu", from), to: code("baidu", to), appid, salt: s, sign: md5(appid + text + s + key),
    }), { headers: { "Content-Type": "application/x-www-form-urlencoded" } });
    if (r.data.error_code && r.data.error_code !== "52000") throw new Error(`百度 ${r.data.error_code}: ${r.data.error_msg}`);
    return r.data.trans_result.map((x) => x.dst).join("\n");
  },

  async youdao(text, from, to) {
    const appKey = need(opt.youdao_appkey, "有道应用 ID"), secret = need(opt.youdao_secret, "有道应用密钥");
    const s = salt(), curtime = String(Math.floor(Date.now() / 1000));
    const chars = Array.from(text);
    const input = chars.length <= 20 ? text : chars.slice(0, 10).join("") + chars.length + chars.slice(-10).join("");
    const r = await axios.post("https://openapi.youdao.com/api", util.buildQuery({
      q: text, from: from === "auto" ? "auto" : code("youdao", from), to: code("youdao", to), appKey, salt: s,
      sign: sha256(appKey + input + s + curtime + secret), signType: "v3", curtime,
    }), { headers: { "Content-Type": "application/x-www-form-urlencoded" } });
    if (r.data.errorCode !== "0") throw new Error(`有道错误码 ${r.data.errorCode}`);
    return r.data.translation.join("\n");
  },

  async tencent(text, from, to) {
    const id = need(opt.tencent_id, "腾讯云 SecretId"), key = need(opt.tencent_key, "腾讯云 SecretKey");
    const region = (opt.tencent_region || "ap-guangzhou").trim();
    const target = code("tencent", to), source = from === "auto" ? "auto" : code("tencent", from);
    for (const l of [target, source]) if (l !== "auto" && !TENCENT_LANGS.includes(l)) throw new Error(`腾讯云不支持语言 ${l}`);
    const payload = JSON.stringify({ SourceText: text, Source: source, Target: target, ProjectId: 0 });
    const host = "tmt.tencentcloudapi.com", ts = Math.floor(Date.now() / 1000);
    const date = new Date(ts * 1000).toISOString().slice(0, 10), scope = `${date}/tmt/tc3_request`;
    const canonical = `POST\n/\n\ncontent-type:application/json; charset=utf-8\nhost:${host}\n\ncontent-type;host\n${sha256(payload)}`;
    const toSign = `TC3-HMAC-SHA256\n${ts}\n${scope}\n${sha256(canonical)}`;
    const signingKey = hmac(hmac(hmac(`TC3${key}`, date), "tmt"), "tc3_request");
    const r = await axios.post(`https://${host}`, payload, {
      headers: {
        Authorization: `TC3-HMAC-SHA256 Credential=${id}/${scope}, SignedHeaders=content-type;host, Signature=${hex(hmac(signingKey, toSign))}`,
        "Content-Type": "application/json; charset=utf-8",
        "X-TC-Action": "TextTranslate", "X-TC-Version": "2018-03-21", "X-TC-Timestamp": String(ts), "X-TC-Region": region,
      },
      transformRequest: [(d) => d],
    });
    if (r.data.Response.Error) throw new Error(`腾讯云: ${r.data.Response.Error.Message}`);
    return r.data.Response.TargetText;
  },

  async caiyun(text, from, to) {
    const t = code("caiyun", to), f = from === "auto" ? "auto" : code("caiyun", from);
    for (const l of [t, f]) if (l !== "auto" && !["zh", "en", "ja"].includes(l)) throw new Error("彩云小译只支持中、英、日");
    const r = await axios.post("https://api.interpreter.caiyunai.com/v1/translator",
      { source: [text], trans_type: `${f}2${t}`, request_id: "popclip", detect: true },
      { headers: { "x-authorization": `token ${need(opt.caiyun_token, "彩云小译 Token")}` } });
    return r.data.target[0];
  },

  async niutrans(text, from, to) {
    const r = await axios.post("https://api.niutrans.com/NiuTransServer/translation", {
      from: from === "auto" ? "auto" : code("niutrans", from), to: code("niutrans", to), apikey: need(opt.niutrans_key, "小牛翻译 API key"), src_text: text,
    });
    if (r.data.error_code) throw new Error(`小牛 ${r.data.error_code}: ${r.data.error_msg}`);
    return r.data.tgt_text;
  },

  async libre(text, from, to) {
    const base = need(opt.libre_url, " LibreTranslate 服务地址").replace(/\/+$/, "");
    const body = { q: text, source: from === "auto" ? "auto" : code("libre", from), target: code("libre", to), format: "text" };
    if (opt.libre_key) body.api_key = opt.libre_key.trim();
    const r = await axios.post(`${base}/translate`, body);
    return r.data.translatedText;
  },

  openai: (text, from, to) => chat(need(opt.openai_url, " OpenAI 兼容接口地址"), need(opt.openai_key, " OpenAI 兼容接口 key"), "gpt-4.1-mini", text, from, to),
  deepseek: (text, from, to) => chat("https://api.deepseek.com/v1", need(opt.deepseek_key, " DeepSeek key"), "deepseek-chat", text, from, to),
  gemini: (text, from, to) => chat("https://generativelanguage.googleapis.com/v1beta/openai", need(opt.gemini_key, " Gemini key"), "gemini-2.5-flash", text, from, to),

  async claude(text, from, to) {
    const r = await axios.post("https://api.anthropic.com/v1/messages", {
      model: model("claude-haiku-5-5"), max_tokens: 2048, system: prompt(from, to), messages: [{ role: "user", content: text }],
    }, { headers: { "x-api-key": need(opt.claude_key, " Claude key"), "anthropic-version": "2023-06-01" } });
    return r.data.content.filter((c) => c.type === "text").map((c) => c.text).join("").trim();
  },
};

const model = (fallback) => (opt.llm_model && opt.llm_model.trim()) || fallback;
function prompt(from, to) {
  const src = from === "auto" ? "" : ` from ${NAMES[from]}`;
  const extra = opt.llm_prompt && opt.llm_prompt.trim() ? `\n${opt.llm_prompt.trim()}` : "";
  return `You are a translation engine. Translate the user's text${src} into ${NAMES[to]}. Output only the translation, with no quotes or notes.${extra}`;
}
async function chat(base, key, defaultModel, text, from, to) {
  const r = await axios.post(`${base.replace(/\/+$/, "")}/chat/completions`, {
    model: model(defaultModel), temperature: 0.2,
    messages: [{ role: "system", content: prompt(from, to) }, { role: "user", content: text }],
  }, { headers: { Authorization: `Bearer ${key}` } });
  return String(r.data.choices[0].message.content).trim();
}

// ── main ────────────────────────────────────────────────────────────────────
// Text already in the target language goes to the alternate language instead (Chinese/Japanese/Korean by script).
function pickTarget(text) {
  const t = opt.target || "zh-Hans", alt = opt.alternate;
  if (!alt || alt === t) return t;
  const letters = text.replace(/[\s\p{P}\p{S}\d]/gu, "");
  if (!letters) return t;
  const share = (re) => (letters.match(re) || []).length / Array.from(letters).length;
  if (t.startsWith("zh") && share(/\p{Script=Han}/gu) > 0.6 && share(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu) === 0) return alt;
  if (t === "ja" && share(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu) > 0.2) return alt;
  if (t === "ko" && share(/\p{Script=Hangul}/gu) > 0.6) return alt;
  return t;
}

async function translate() {
  const text = popclip.input.text.trim();
  if (!text) return "";
  const from = opt.source || "auto", to = pickTarget(text);
  const provider = services[opt.provider] ? opt.provider : "google";
  try {
    return await services[provider](text, from, to);
  } catch (e) {
    if (isSettings(e)) throw e;
    const err = apiError(e);
    if (opt.fallback === false) throw err;
    for (const free of ["google", "mymemory"]) {
      if (free === provider) continue;
      try { return `${await services[free](text, from, to)}  （${provider} 出错，改用 ${free}）`; } catch { /* next */ }
    }
    throw err;
  }
}

const result = await translate();
if (result) {
  if (opt.copy) popclip.copyText(result);
  popclip.showText(result, Array.from(result).length > 160 && opt.long !== "compact" ? { style: "large" } : { preview: true });
}
return undefined;
