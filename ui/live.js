// Progressive extras: relative update time and a one-time highlight of moved rows.
(function () {
  var doc = document;
  var checked = doc.querySelector('[data-live="checked"]');
  var changed = doc.querySelector('[data-live="changed"]');
  if (checked && changed) {
    var hours = Math.floor((Date.now() - Date.parse(checked.getAttribute('datetime'))) / 3600000);
    if (hours >= 0 && hours < 48) {
      var ago = doc.createElement('span');
      ago.className = 'wb-ago';
      ago.textContent = hours < 1 ? ' (방금 전)' : ' (' + hours + '시간 전)';
      checked.parentNode.appendChild(ago);
    }
    var late = doc.querySelector('[data-live="late"]');
    if (late && hours > 40) {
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
