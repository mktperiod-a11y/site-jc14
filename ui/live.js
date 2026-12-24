// Progressive extra: a late notice when the last update is too old.
(function () {
  var doc = document;
  var checked = doc.querySelector('[data-live="checked"]');
  if (!checked) return;
  var hours = Math.floor((Date.now() - Date.parse(checked.getAttribute('datetime'))) / 3600000);
  var late = doc.querySelector('[data-live="late"]');
  if (late && hours > 40) {
    late.hidden = false;
    doc.querySelector('.wb-dot').classList.add('wb-dot--wait');
  }
})();
