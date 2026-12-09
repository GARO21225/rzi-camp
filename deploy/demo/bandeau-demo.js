// DÉMO PUBLIQUE : mention « données fictives » + comptes de démonstration sur l'écran de connexion.
// Injecté par nginx (sub_filter) dans index.html, uniquement dans le conteneur de démo.
(function () {
  var COMPTES = [['admin', 'admin123', 'Administrateur'], ['agent', 'agent123', 'Agent'],
                 ['technicien', 'tech123', 'Technicien']];
  var mobile = function () { return window.matchMedia('(max-width: 768px)').matches; };

  // Pas de fenêtre « Installer l'application » dans la démo : elle cache l'écran au visiteur
  try { sessionStorage.setItem('pwa-dismissed', '1'); localStorage.setItem('rzi_push_masque', String(Date.now() + 365 * 864e5)); } catch (e) {}

  function pastille() {
    var d = document.getElementById('demo-pastille');
    if (mobile()) { if (d) d.remove(); return; }   // sur téléphone, la carte de connexion suffit
    if (d) return;
    d = document.createElement('div');
    d.id = 'demo-pastille';
    d.textContent = 'DÉMO · données fictives';
    d.style.cssText = 'position:fixed;left:12px;bottom:12px;z-index:2147483000;background:#C9972B;color:#0F2A5C;' +
      'font:700 11px/1 system-ui,sans-serif;letter-spacing:.04em;padding:6px 10px;border-radius:999px;' +
      'box-shadow:0 2px 8px rgba(0,0,0,.25);pointer-events:none;white-space:nowrap';
    document.body.appendChild(d);
  }

  function seConnecter(u, p) {
    var champU = document.getElementById('username');
    var champP = document.getElementById('password');
    [[champU, u], [champP, p]].forEach(function (x) {
      if (!x[0]) return;   // React n'écoute que la valeur posée par son propre « setter »
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(x[0], x[1]);
      x[0].dispatchEvent(new Event('input', { bubbles: true }));
    });
    setTimeout(function () { if (champU && champU.form && champU.form.requestSubmit) champU.form.requestSubmit(); }, 150);
  }

  function comptes() {
    var el = document.getElementById('demo-comptes');
    if (location.pathname.indexOf('/login') !== 0) { if (el) el.remove(); return; }
    if (el) return;
    var m = mobile();
    el = document.createElement('div');
    el.id = 'demo-comptes';
    el.style.cssText = 'position:fixed;z-index:2147483000;background:#fff;color:#0F172A;font:13px/1.35 system-ui,sans-serif;' +
      'box-shadow:0 8px 24px rgba(0,0,0,.3);border-left:4px solid #C9972B;' +
      (m ? 'left:8px;right:8px;bottom:calc(var(--zone-bas, 0px) + 8px);padding:8px 10px;border-radius:12px'
         : 'right:16px;bottom:16px;padding:12px 14px;border-radius:12px;max-width:270px');
    var h = '<div style="font-weight:700;margin-bottom:' + (m ? '4px' : '6px') + '">' +
      (m ? 'Démo · données fictives · un compte :' : 'Démo · comptes de démonstration') + '</div>' +
      '<div style="display:' + (m ? 'flex;gap:6px' : 'block') + '">';
    COMPTES.forEach(function (c) {
      h += '<button type="button" data-u="' + c[0] + '" data-p="' + c[1] + '" style="' +
        (m ? 'flex:1;text-align:center;' : 'display:block;width:100%;text-align:left;margin:4px 0;') +
        'padding:8px;min-height:40px;border:1px solid #e2e8f0;border-radius:8px;background:#f8fafc;cursor:pointer;font:inherit;color:inherit">' +
        '<b>' + c[2] + '</b>' + (m ? '' : ' · ' + c[0] + ' / ' + c[1]) + '</button>';
    });
    h += '</div>';
    if (!m) h += '<div style="color:#64748b;font-size:11px;margin-top:4px">Un clic suffit pour se connecter. Données remises à zéro automatiquement.</div>';
    el.innerHTML = h;
    el.addEventListener('click', function (e) {
      var b = e.target.closest('button');
      if (b) seConnecter(b.dataset.u, b.dataset.p);
    });
    document.body.appendChild(el);
  }

  function tout() { pastille(); comptes(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', tout); else tout();
  setInterval(tout, 1000);   // l'appli change de page sans recharger
})();
