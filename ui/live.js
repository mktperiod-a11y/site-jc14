// Progressive extras: view chips, relative update time, one-time highlight of moved rows.
(function () {
  var doc = document;
  var tools = doc.querySelector('[data-tools]');
  var list = doc.querySelector('[data-rows]');
  var empty = doc.querySelector('[data-empty]');
  if (tools && list) {
    tools.hidden = false;
    var items = Array.prototype.slice.call(list.children);
    var tops = Array.prototype.slice.call(doc.querySelectorAll('.wb-top'));
    var show = function (view) {
      var shown = 0;
      var keep = function (el) {
        var ok = view === 'all' || view === 'buzz' || el.getAttribute('data-' + view) === '1';
        el.hidden = !ok;
        if (ok) shown += 1;
      };
      items.forEach(keep);
      tops.forEach(keep);
      var key = view === 'buzz' ? 'buzz' : 'rank';
      items.slice().sort(function (a, b) {
        var x = Number(a.getAttribute('data-' + key));
        var y = Number(b.getAttribute('data-' + key));
        return key === 'buzz' ? y - x || Number(a.getAttribute('data-rank')) - Number(b.getAttribute('data-rank')) : x - y;
      }).forEach(function (el) { list.appendChild(el); });
      empty.hidden = shown > 0;
      Array.prototype.forEach.call(doc.querySelectorAll('.wb-chip'), function (chip) {
        chip.setAttribute('aria-pressed', String(chip.getAttribute('data-view') === view));
      });
    };
    doc.addEventListener('click', function (ev) {
      var btn = ev.target.closest('[data-view]');
      if (btn) show(btn.getAttribute('data-view'));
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
          var row = el.closest('.wb-row, .wb-top');
          if (row) row.classList.add('wb-flash');
        });
      }
      localStorage.setItem(key, stamp);
    } catch (e) {
      return;
    }
  }
})();
