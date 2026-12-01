// Shared header: theme toggle, mobile menu and "you are here" highlighting.
(function () {
  var root = document.documentElement;
  var header = document.querySelector('header.sh');
  if (!header) return;

  // theme
  var toggles = header.querySelectorAll('.toggle button');
  function paint() { toggles.forEach(function (b) { b.setAttribute('aria-checked', String(b.dataset.t === root.dataset.theme)); }); }
  toggles.forEach(function (b) {
    b.addEventListener('click', function () {
      root.dataset.theme = b.dataset.t;
      try { localStorage.setItem('bd-site-theme', b.dataset.t); } catch (e) {}
      paint();
    });
  });
  if (!root.dataset.theme) root.dataset.theme = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  paint();

  // mobile menu
  var btn = header.querySelector('.sh-menu');
  function setOpen(v) { header.classList.toggle('open', v); btn.setAttribute('aria-expanded', String(v)); }
  btn.addEventListener('click', function () { setOpen(!header.classList.contains('open')); });
  header.querySelectorAll('.sh-links a').forEach(function (a) { a.addEventListener('click', function () { setOpen(false); }); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') setOpen(false); });
  document.addEventListener('click', function (e) { if (!header.contains(e.target)) setOpen(false); });

  // current page / section
  var links = Array.prototype.slice.call(header.querySelectorAll('.sh-links a'));
  var path = location.pathname.replace(/index\.html$/, '');
  function mark(a) { links.forEach(function (l) { if (l === a) l.setAttribute('aria-current', 'page'); else l.removeAttribute('aria-current'); }); }
  var pageLink = links.filter(function (l) { return l.getAttribute('href') === path; })[0];
  if (pageLink) { mark(pageLink); return; }
  if (path !== '/') return;
  var sections = links.map(function (l) { var h = l.getAttribute('href'); return h.indexOf('/#') === 0 ? document.getElementById(h.slice(2)) : h === '/claude-mcp/' ? document.getElementById('claude') : null; });
  var ticking = false;
  function spy() {
    ticking = false;
    var best = null;
    sections.forEach(function (s, i) { if (s && s.getBoundingClientRect().top < innerHeight * 0.4) best = i; });
    // Past the FAQ (e.g. the download section) nothing is highlighted.
    var last = sections[sections.length - 1];
    if (best === sections.length - 1 && last && last.getBoundingClientRect().bottom < innerHeight * 0.3) best = null;
    mark(best == null ? null : links[best]);
  }
  addEventListener('scroll', function () { if (!ticking) { ticking = true; setTimeout(spy, 50); } }, { passive: true });
  spy();
})();
