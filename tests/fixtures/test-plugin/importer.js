/* global louditude, TEXTS */
louditude.onImport(async function (context) {
  var lang = context.language;
  var texts = TEXTS[lang] || TEXTS.en;
  return { title: texts.title || "Test", artist: "", bars: [], parts: [] };
});
