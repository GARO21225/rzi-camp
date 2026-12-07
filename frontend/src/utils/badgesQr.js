// Badges QR imprimables (carte 85 × 54 mm environ, 2 par ligne) — partagés par Paramétrage → Badges
// et Personnel → « 🎫 Badges QR en masse » (07/12/2026). Le QR est celui de la fiche (pointage restaurant…).
const esc = v => (v ?? '').toString().replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const TYPES = { roxgold: 'Agent Roxgold', sous_traitant: 'Sous-traitant', visiteur: 'Visiteur' }

/** Couleurs et logo depuis les paramètres (objet clé → valeur). */
export function optionsBadges(valeurs = {}) {
  return {
    primaire: valeurs.theme_primaire || '#0F2A5C',
    accent: valeurs.theme_accent || '#C9972B',
    logoSrc: valeurs.logo_base64 ? `data:${valeurs.logo_mime || 'image/png'};base64,${valeurs.logo_base64}` : '/roxgold-logo.png',
  }
}

const badgeHtml = (p, { primaire, accent, logoSrc }) => `
      <div class="badge">
        <div class="head" style="background:${esc(primaire)}">
          <img src="${esc(logoSrc)}" class="logo"/>
          <div class="camp">ROXGOLD SANGO</div>
        </div>
        <div class="corps">
          <div class="qr"><img src="data:image/png;base64,${esc(p.qr_code_data || '')}"/></div>
          <div class="infos">
            <div class="nom">${esc(p.prenom).toUpperCase()}</div>
            <div class="prenom">${esc(p.nom).toUpperCase()}</div>
            <div class="societe" style="color:${esc(accent)}">${esc(p.societe) || '—'}</div>
            <div class="type">${esc(p.type_label || TYPES[p.type_personnel] || p.type_personnel)}${p.departement ? ` · ${esc(p.departement)}` : ''}</div>
            <div class="matricule">${p.login ? `Login ${esc(p.login)}` : `N° ${esc(p.numero || p.matricule) || '—'}`}</div>
          </div>
        </div>
      </div>`

/** Document HTML complet (à passer à ouvrirApercu / imprimerHtml). */
export function htmlBadges(personnes, options = optionsBadges()) {
  return `
      <!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><title>Badges Personnel — Roxgold SiteLife</title>
      <style>
        * { box-sizing:border-box; }
        body { font-family:Arial,sans-serif; margin:0; padding:20px; background:#f1f5f9; }
        .grid { display:grid; grid-template-columns:repeat(2,1fr); gap:14px; }
        .badge { width:340px; height:214px; border-radius:14px; overflow:hidden; border:1px solid #cbd5e1; background:#fff; page-break-inside:avoid; }
        .head { padding:10px 14px; display:flex; align-items:center; gap:10px; }
        .head .logo { height:24px; background:#fff; border-radius:4px; padding:2px 6px; object-fit:contain; }
        .head .camp { color:#fff; font-size:11px; font-weight:700; letter-spacing:.5px; }
        .corps { display:flex; padding:14px; gap:14px; align-items:center; }
        .qr img { width:100px; height:100px; }
        .infos { flex:1; }
        .nom { font-size:16px; font-weight:800; color:#1e293b; line-height:1.1; }
        .prenom { font-size:13px; font-weight:600; color:#475569; margin-bottom:6px; }
        .societe { font-size:12px; font-weight:700; margin-bottom:2px; }
        .type { font-size:11px; color:#64748b; margin-bottom:6px; }
        .matricule { font-size:11px; font-family:monospace; color:#94a3b8; }
        @media print { body{background:#fff;padding:0} .grid{gap:8px} }
      </style></head>
      <body>
        <div class="grid">${(personnes || []).map(p => badgeHtml(p, options)).join('')}</div>
      </body></html>
    `
}
