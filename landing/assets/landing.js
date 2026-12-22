// The Song Editor's download page: shows one system at a time, the visitor's own first (as louditude.com/download).
// Without it the tabs are links to the three panels, all on the page. No dependencies.
(function () {
  'use strict';
  var tabs = Array.prototype.slice.call(document.querySelectorAll('[data-ospick]'));
  var ua = navigator.userAgent;
  var platform = ((navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '') + ' ' + ua;
  var mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
  var mine = mobile ? null : /Win/i.test(platform) ? 'windows' : /Mac/i.test(platform) ? 'mac' : /Linux|X11/i.test(platform) ? 'linux' : null;
  if (mobile) document.documentElement.classList.add('is-mobile');

  function pick(os) {
    tabs.forEach(function (tab) {
      var on = tab.getAttribute('data-ospick') === os;
      if (on) tab.setAttribute('aria-current', 'true'); else tab.removeAttribute('aria-current');
      document.getElementById(tab.getAttribute('data-ospick')).hidden = !on;
    });
  }
  function fromAddress() {
    var os = location.hash.slice(1);
    return tabs.some(function (tab) { return tab.getAttribute('data-ospick') === os; }) ? os : null;
  }

  tabs.forEach(function (tab) {
    var os = tab.getAttribute('data-ospick');
    if (os === mine) {
      var note = document.createElement('span');
      note.className = 'mine';
      note.textContent = tab.parentNode.getAttribute('data-mine');
      tab.appendChild(note);
    }
    tab.addEventListener('click', function (event) {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.button) return;
      event.preventDefault();
      history.replaceState(null, '', '#' + os);
      pick(os);
    });
  });
  addEventListener('hashchange', function () { if (fromAddress()) pick(fromAddress()); });

  // The language list: Escape or a click elsewhere closes it; another language keeps the system
  var languages = document.querySelector('.langsel');
  document.addEventListener('click', function (event) {
    if (languages.open && !languages.contains(event.target)) languages.open = false;
    var link = event.target.closest('.lang-menu a');
    if (link && fromAddress()) link.hash = fromAddress();
  });
  document.addEventListener('keydown', function (event) {
    if (event.key !== 'Escape' || !languages.open) return;
    languages.open = false;
    languages.querySelector('summary').focus();
  });

  pick(fromAddress() || mine || 'windows');
})();
