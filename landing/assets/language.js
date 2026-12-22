// On the English page only: a visitor whose browser speaks another of the page's languages goes to that page.
// "?lang=en" (English picked in the menu) stays, so nothing has to be remembered in the browser.
(function () {
  'use strict';
  if (/[?&]lang=/.test(location.search)) return;
  var codes = document.currentScript.getAttribute('data-languages').split(' ');
  var wanted = navigator.languages || [navigator.language || 'en'];
  for (var i = 0; i < wanted.length; i++) {
    var tag = wanted[i].toLowerCase();
    var code = /^zh/.test(tag) ? (/hant|tw|hk|mo/.test(tag) ? 'zh-hant' : 'zh-hans') : tag.split('-')[0];
    if (code === 'en') return;
    if (codes.indexOf(code) >= 0) {
      location.replace(new URL(code + '/' + location.hash, new URL('./', location.href)).href);
      return;
    }
  }
})();
