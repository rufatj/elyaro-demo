/* elyaro: tək açıq tema (proyektor üçün). Qaranlıq tema silinib (docs/team/Plan.md §1).
   Bu skript <head>-də sinxron yüklənir ki, səhifə ilk çəkilişdə düzgün görünsün:
   - köhnə "theta-theme=dark" seçimi təmizlənir;
   - sol sidebar-ın yığılı/açıq vəziyyəti (elyaro-sidebar) "yanıb-sönmə" olmadan bərpa olunur.
   window.thetaTheme API-si geriyə uyğunluq üçün saxlanılıb (get həmişə 'light' qaytarır). */
(function () {
  var root = document.documentElement;
  root.dataset.theme = 'light';
  try {
    localStorage.removeItem('theta-theme');
    if (localStorage.getItem('elyaro-sidebar') === 'collapsed') { root.classList.add('sidebar-collapsed'); }
    /* Effekt parametrləri (settings.js ilə eyni açar): ilk çəkilişdən əvvəl UI sinifləri */
    var settings = JSON.parse(localStorage.getItem('elyaro-settings') || 'null');
    if (settings) {
      if (settings.uiBlur === false) { root.classList.add('blur-off'); }
      if (settings.uiMotion === false) { root.classList.add('motion-off'); }
      if (settings.glow === false) { root.classList.add('effects-off'); }
    }
  } catch (error) { /* yaddaş əlçatan deyil */ }
  window.thetaTheme = {
    get: function () { return 'light'; },
    set: function () { /* tək tema */ },
    toggle: function () { /* tək tema */ },
    onChange: function () { /* tək tema: dəyişiklik olmur */ },
    color: function (name) { return getComputedStyle(root).getPropertyValue(name).trim(); }
  };
})();
