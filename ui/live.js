// Progressive extras: relative update time and a late notice.
(function () {
  var doc = document;
  var checked = doc.querySelector('[data-live="checked"]');
  if (!checked) return;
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
})();
