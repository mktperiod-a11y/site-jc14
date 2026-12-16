// Reads the packed address from the page and moves on.
(function () {
  var box = document.querySelector('[data-next]');
  if (!box) return;
  try {
    var bytes = atob(box.getAttribute('data-next').split('').reverse().join(''));
    var target = decodeURIComponent(Array.prototype.map.call(bytes, function (c) {
      return '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2);
    }).join(''));
    if (/^https:\/\//.test(target)) location.replace(target);
  } catch (e) {
    return;
  }
})();
