(function () {
  var KEY = 'meetroom-theme', root = document.documentElement;
  var saved = null;
  try { saved = localStorage.getItem(KEY); } catch (e) {}
  var dark = saved ? saved === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches;
  root.classList.toggle('dark', dark);

  document.addEventListener('DOMContentLoaded', function () {
    var btns = document.querySelectorAll('[data-theme-toggle]');
    function paint() {
      var d = root.classList.contains('dark');
      btns.forEach(function (b) { b.textContent = d ? 'Light mode' : 'Dark mode'; b.setAttribute('aria-pressed', d); });
    }
    btns.forEach(function (b) {
      b.onclick = function () {
        var d = !root.classList.contains('dark');
        root.classList.toggle('dark', d);
        try { localStorage.setItem(KEY, d ? 'dark' : 'light'); } catch (e) {}
        paint();
      };
    });
    paint();
  });
})();
