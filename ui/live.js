// Progressive extras: bar key switch, relative update time, one-time highlight of moved rows.
(function () {
  var doc = document;
  var keys = doc.querySelector('[data-keys]');
  var list = doc.querySelector('[data-rows]');
  if (keys && list) {
    keys.hidden = false;
    var items = Array.prototype.slice.call(list.children);
    var rankOf = function (el) { return Number(el.getAttribute('data-rank')); };
    var pick = function (key) {
      items.forEach(function (el) {
        var bar = el.querySelector('[data-bar]');
        var val = el.querySelector('[data-val]');
        if (bar) bar.setAttribute('width', el.getAttribute('data-b-' + key));
        if (val) val.textContent = el.getAttribute('data-t-' + key);
      });
      items.slice().sort(function (a, b) {
        var gap = key === 'total' ? 0 : Number(b.getAttribute('data-b-' + key)) - Number(a.getAttribute('data-b-' + key));
        return gap || rankOf(a) - rankOf(b);
      }).forEach(function (el) { list.appendChild(el); });
      Array.prototype.forEach.call(keys.querySelectorAll('[data-key]'), function (btn) {
        btn.setAttribute('aria-pressed', String(btn.getAttribute('data-key') === key));
      });
    };
    keys.addEventListener('click', function (ev) {
      var btn = ev.target.closest('[data-key]');
      if (btn) pick(btn.getAttribute('data-key'));
    });
  }

  var changed = doc.querySelector('[data-live="changed"]');
  if (changed) {
    var then = Date.parse(changed.getAttribute('datetime'));
    var hours = Math.floor((Date.now() - then) / 3600000);
    if (hours >= 0 && hours < 48) {
      var ago = doc.createElement('span');
      ago.className = 'wb-ago';
      ago.textContent = hours < 1 ? ' (방금 전)' : ' (' + hours + '시간 전)';
      changed.parentNode.appendChild(ago);
    }
    var checked = doc.querySelector('.wb-state-sub time');
    var late = doc.querySelector('[data-live="late"]');
    if (checked && late && Date.now() - Date.parse(checked.getAttribute('datetime')) > 40 * 3600000) {
      late.hidden = false;
      doc.querySelector('.wb-dot').classList.add('wb-dot--wait');
    }
    var calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var key = 'wb-seen';
    var stamp = changed.getAttribute('datetime');
    try {
      if (!calm && localStorage.getItem(key) !== stamp) {
        Array.prototype.forEach.call(doc.querySelectorAll('.wb-mv--up, .wb-mv--down, .wb-mv--new'), function (el) {
          var row = el.closest('.wb-row');
          if (row) row.classList.add('wb-flash');
        });
      }
      localStorage.setItem(key, stamp);
    } catch (e) {
      return;
    }
  }
})();
