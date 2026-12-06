# Instant Translate

A PopClip extension that translates the selection and shows the result inside PopClip (long results in Large Type),
with one setting to switch services.

Services: Google (free, no key), MyMemory (free, no key), DeepL, Microsoft Azure Translator, Google Cloud Translation,
Baidu, Youdao, Tencent Cloud TMT, Caiyun, NiuTrans, LibreTranslate, any OpenAI-compatible endpoint, DeepSeek,
Gemini and Claude. When the chosen service fails (not when a key is missing), it falls back to Google, then MyMemory.

- Install: double-click `InstantTranslate.popclipext` in Finder, then set the service, languages and keys under its gear in
  PopClip's settings. Keys are `secret` options, so PopClip keeps them in the Keychain.
- Code: `InstantTranslate.popclipext/translate.js` (PopClip runs it as an async function body); settings:
  `InstantTranslate.popclipext/Config.yaml`.
- Tests: `node test/run.mjs` (signatures, language routing, settings errors; no network) and
  `node test/run.mjs --live` (the keyless services for real; keyed services must reject a fake key with an API error).
