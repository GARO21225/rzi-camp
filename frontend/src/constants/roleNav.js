// Source unique des menus par rôle — partagée par Layout (tiroir latéral),
// BottomTabBar (barre mobile) et la garde de routes (RoleGuard dans Layout).
// Avant, ROLE_NAV vivait dans Layout et la barre mobile avait sa propre
// liste "agent" codée en dur, servie à TOUS les non-admins : un rôle
// restauration/HSE/boutique y voyait des onglets vers des pages absentes
// de son propre menu.

export const ROLE_NAV = {
  admin: [
    // ── Vue principale
    { to:'/', label:'📊 Dashboard', exact:true },
    { to:'/carte', label:'🗺️ Carte GIS' },
    // ── Personnel & Conformité
    { group:'Personnel & Conformité' },
    { to:'/personnel', label:'👤 Personnel' },
    { to:'/presences', label:'🟢 Présences' },
    { to:'/induction', label:'🎓 Induction QHSE' },
    { to:'/induction-camp', label:'🏕️ Induction Camp' },
    { to:'/epi', label:'🦺 Équipements EPI' },
    { to:'/annuaire', label:'📋 Annuaire' },
    // ── Hébergement & Mobilité
    { group:'Hébergement & Mobilité' },
    { to:'/residences', label:'🏠 Résidences' },
    { to:'/rotations', label:'🧭 Centre de Mobilité' },
    { to:'/conduite', label:'🚐 Ma conduite' },
    { to:'/hotels', label:"🛎️ Séjours à l'hôtel" },
    { to:'/parcours', label:'✈️ Parcours et transferts' },
    { to:'/planning', label:'🗓️ Planning des chambres' },
    { to:'/expatries', label:'🌍 Expatriés et résidents' },
    { to:'/guesthouse', label:'🏨 Guest House' },
    { to:'/warehouse', label:'🏬 Warehouse Guest House' },
    // ── Services
    { group:'Services aux Résidents' },
    { to:'/restauration', label:'🍽️ Restauration' },
    { to:'/boutique', label:'🛒 Bar & Boutique' },
    { to:'/reservations', label:'📅 Réservations' },
    // ── Exploitation
    { group:'Exploitation' },
    { to:'/maintenance', label:'🛠️ Maintenance' },
    { to:'/plaintes', label:'🧹 Plaintes' },
    { to:'/sos', label:'🆘 SOS' },
    { to:'/evenements', label:'📡 Événements' },
    { to:'/demandes', label:'📝 Demandes' },
    // ── Pilotage
    { group:'Pilotage & Analyse' },
    { to:'/analytics', label:'📈 Analytics' },
    { to:'/rapports', label:'📄 Rapports' },
    { to:'/historique', label:'📋 Historique' },
    { to:'/audit', label:'🔍 Audit' },
    { to:'/assistant', label:'🤖 Assistant IA' },
    { to:'/status', label:'🔧 Diagnostic' },
    // ── Système
    { group:'Système' },
    { to:'/parametrage', label:'⚙️ Paramétrage' },
    { to:'/guides', label:'📘 Guides' },
  ],
  agent: [
    { to:'/mon-compte', label:'👤 Mon compte' },
    { to:'/guides', label:'📘 Aide & tutos' },
    { to:'/carte', label:'🗺️ Carte GIS' },
    { to:'/demandes', label:'📝 Mes demandes' },
    { to:'/evenements', label:'📅 Événements' },
    { to:'/voyages', label:'🧳 Voyages' },
    { to:'/restauration', label:'🍽️ Restauration' },
    { to:'/boutique', label:'🍹 Mon bar' },
    { to:'/induction-camp', label:'🏕️ Induction Camp' },
    { to:'/induction', label:'🎓 Mon induction QHSE' },
    { to:'/maintenance', label:'🛠️ Signaler Incident' },
    { to:'/plaintes', label:'🧹 Ma chambre / Plaintes' },
  ],
  restauration: [
    { to:'/carte', label:'🗺️ Carte GIS' },
    { to:'/evenements', label:'📅 Événements' },
    { to:'/restauration', label:'🍽️ Restauration' },
    { to:'/restaurants', label:'👨‍🍳 Restaurants & superviseurs' },
  ],
  camp_boss: [
    { to:'/carte', label:'🗺️ Carte GIS' },
    { to:'/evenements', label:'📅 Événements' },
    { to:'/restauration', label:'🍽️ Restauration' },
    { to:'/restaurants', label:'👨‍🍳 Restaurants & superviseurs' },
    { to:'/historique', label:'📋 Historique' },
    { to:'/analytics', label:'📈 Analytics' },
  ],
  technicien: [
    { to:'/carte', label:'🗺️ Carte GIS' },
    { to:'/evenements', label:'📅 Événements' },
    { to:'/maintenance', label:'🛠️ Maintenance' },
    { to:'/induction', label:'🎓 Induction QHSE' },
  ],
  menage: [
    { to:'/carte', label:'🗺️ Carte GIS' },
    { to:'/evenements', label:'📅 Événements' },
    { to:'/maintenance', label:'🛠️ Signaler' },
  ],
  boutique: [
    { to:'/carte', label:'🗺️ Carte GIS' },
    { to:'/evenements', label:'📅 Événements' },
    { to:'/boutique', label:'🛒 Bar & Boutique' },
  ],
  securite: [
    { to:'/carte', label:'🗺️ Carte GIS' },
    { to:'/evenements', label:'📅 Événements' },
    { to:'/annuaire', label:'📋 Annuaire' },
  ],
  medical: [
    { to:'/carte', label:'🗺️ Carte GIS' },
    { to:'/evenements', label:'📅 Événements' },
    { to:'/annuaire', label:'📋 Annuaire' },
  ],
  hse: [
    { to:'/carte', label:'🗺️ Carte GIS' },
    { to:'/evenements', label:'📅 Événements' },
    { to:'/induction', label:'🎓 Induction QHSE' },
    { to:'/maintenance', label:'🛠️ Maintenance' },
    { to:'/epi', label:'🦺 Équipements EPI' },
  ],
  accueil: [
    { to:'/carte', label:'🗺️ Carte GIS' },
    { to:'/evenements', label:'📅 Événements' },
    { to:'/annuaire', label:'📋 Annuaire' },
    { to:'/residences', label:'🏠 Résidences' },
  ],
  // Admin Guest House (15/12/2026) : module Guest House + voyages / hébergements de tous les expatriés.
  // admin_guesthouse : construit plus bas à partir du menu admin du camp (même arborescence)
  manager: [
    { to:'/carte', label:'🗺️ Carte GIS' },
    { to:'/evenements', label:'📅 Événements' },
    { to:'/demandes', label:'📝 Demandes' },
    { to:'/rapports', label:'📄 Rapports' },
    { to:'/analytics', label:'📈 Analytics' },
    { to:'/historique', label:'📋 Historique' },
  ],
}

/** Libellé du profil. Un agent expatrié, ou de passage à la Guest House, le voit écrit (accès automatique, serveur : guesthouse/sorties.py). */
export const libelleProfil = (user, role) => (role === 'agent' && user?.profile?.est_expatrie ? 'Expatrié' : role === 'agent' && user?.profile?.acces_sorties ? 'De passage, Guest House' : ROLE_LABELS[role] || role)

export const ROLE_LABELS = {
  admin: 'Super Admin',
  admin_camp: 'Admin Camp',
  admin_guesthouse: 'Admin Guest House',
  agent: 'Agent',
  restauration: 'Restauration',
  technicien: 'Technicien',
  menage: 'Ménage',
  boutique: 'Bar & Boutique',
  securite: 'Sécurité',
  medical: 'Médical',
  hse: 'HSE / QHSE',
  accueil: "Agent d'accueil",
  manager: 'Manager',
  camp_boss: 'Camp Boss',
}

// Pages personnelles accessibles à TOUT utilisateur connecté, même si son
// menu configuré ne les liste pas (profil, mot de passe).
// '/conduite' : la page n'affiche que les convois dont l'utilisateur est
// lui-même le conducteur (contrôlé côté API), donc sans risque. Idem
// '/boutique' pour un résident : vue « Mon bar » (sa carte, SON bon, SES
// consommations - filtré côté API, cf. restauration/views.py _profil_bar).
// '/induction' et '/induction-camp' : un agent n'y voit que SA propre induction.
export const PAGES_TOUJOURS_AUTORISEES = ['/accueil', '/notifications', '/mon-compte', '/sos', '/sorties', '/guides', '/conduite', '/boutique', '/induction', '/induction-camp']

// is_staff/is_superuser (vérité Django) prime toujours sur profile.role.
export function getRole(user) {
  return (user?.is_staff || user?.is_superuser) ? 'admin' : (user?.profile?.role || 'agent')
}

export function isAdminUser(user) {
  return !!(user?.is_staff || user?.is_superuser || getRole(user) === 'admin')
}

// Accès au module Guest House : Super Admin ou Admin Guest House — jamais l'Admin Camp seul
// (accounts/perimetres.py ; le serveur renvoie profile.acces_guesthouse).
export function accesGuestHouse(user) {
  if (typeof user?.profile?.acces_guesthouse === 'boolean') return user.profile.acces_guesthouse
  if (user?.profile?.role === 'admin_guesthouse') return true
  return isAdminUser(user) && user?.profile?.role !== 'admin_camp'
}

// Fonctions de ce compte dans le warehouse de la Guest House (guesthouse/droits_warehouse.py) : consulter, demander,
// valider, delivrer, gerer. Un assistant sans accès à la Guest House voit quand même la page Warehouse.
export function droitsWarehouse(user) {
  const d = user?.profile?.droits_warehouse
  return new Set(Array.isArray(d) ? d : accesGuestHouse(user) ? ['consulter', 'demander', 'valider', 'delivrer', 'approvisionner', 'gerer'] : [])
}

// Menu configuré dans Paramétrage (menu_pages) -> entrées canoniques.
function depuisMenuPages(menuPages) {
  if (!menuPages?.length) return null
  const canon = {}
  ;[...ROLE_NAV.admin, ...ROLE_NAV.agent].forEach(item => { if (item.to && item.to !== '/' && !canon[item.to]) canon[item.to] = item })
  // '/' (Dashboard) exclu même si un ancien menu_pages le contient encore :
  // vue camp-wide réservée à l'admin.
  const filtered = menuPages.map(to => canon[to]).filter(Boolean)
  return filtered.length ? filtered : null
}

// Admin Guest House (16/12/2026, Edgar : « garde la même arborescence que le menu du camp ») : le MENU ADMIN
// DU CAMP, mêmes groupes, mêmes libellés, même ordre, réduit aux pages de son périmètre. À la place de « Carte GIS »
// (16/12/2026, Edgar : « trouve un autre nom ») : « Jumeau numérique » = la page Guest House (3D + plan de
// situation sur la même page) ; l'entrée « Guest House » d'Hébergement serait un doublon, elle disparaît. Un menu enregistré en base (Paramétrage → Rôles & Accès) filtre les pages ;
// tableau de bord, SOS et Guides restent toujours.
const PAGES_ADMIN_GH = {
  '/': '/', '/carte': '/guesthouse', '/personnel': '/personnel', '/residences': '/residences',
  // Son « Warehouse » = l'entrepôt de la Guest House, SÉPARÉ du bar du camp (18/12/2026) ; clé '/boutique' gardée
  // pour les menus déjà enregistrés en base (accounts 0023…0027)
  '/boutique': '/warehouse',
  '/rapports': '/rapports', '/historique': '/historique', '/annuaire': '/annuaire',
  // Centre de Mobilité (voyages des expatriés) et Plaintes (expatriés / logés GH) — 16/12/2026
  '/hotels': '/hotels', '/parcours': '/parcours', '/planning': '/planning', '/expatries': '/expatries',   // boucle pays → aéroport → Guest House → camp et transferts aéroport (23/12/2026)
  '/rotations': '/rotations', '/plaintes': '/plaintes',
  '/maintenance': '/maintenance', '/sos': '/sos', '/evenements': '/evenements', '/demandes': '/demandes',
  '/parametrage': '/parametrage', '/guides': '/guides',
}
const TOUJOURS_ADMIN_GH = ['/', '/sos', '/guides', '/parcours', '/hotels', '/planning', '/expatries']
export function menuAdminGuestHouse(menuPages) {
  const choisies = menuPages?.length ? new Set([...menuPages, ...TOUJOURS_ADMIN_GH]) : null
  const items = ROLE_NAV.admin
    .filter(i => i.group || (PAGES_ADMIN_GH[i.to] && (!choisies || choisies.has(i.to))))
    .map(i => (i.group ? i : { ...i, to: PAGES_ADMIN_GH[i.to],
      // Le bar est son entrepôt (Edgar, 16/12/2026)
      ...(i.to === '/boutique' ? { label: '🏬 Warehouse' } : {}),
      ...(i.to === '/carte' ? { label: '🏙️ Jumeau numérique' } : {}) }))
  // retirer les groupes vides
  return items.filter((i, n) => !i.group || (items[n + 1] && !items[n + 1].group))
}

// Menu effectif d'un non-admin = pages de SON MÉTIER (gérant du bar,
// technicien, HSE...) + pages de RÉSIDENT (demandes, voyages, repas...).
// Jusqu'ici /api/auth/me/ renvoyait « agent » pour tout le monde (bug
// corrigé côté serveur) : chacun avait donc le menu résident. Maintenant
// que le vrai rôle arrive, un technicien ne doit pas PERDRE ses pages de
// résident pour autant.
export function buildNav(role, isAdmin, roleMenuOverride, agentMenuOverride, espace = 'camp') {
  // Super Admin : chaque espace a SON menu (23/12/2026) ; les pages Guest House ne sont plus mêlées à celles du camp
  if (isAdmin) return espace === 'guesthouse' ? menuAdminGuestHouse(null) : ROLE_NAV.admin.filter(i => !['/guesthouse', '/warehouse', '/parcours', '/planning', '/expatries'].includes(i.to))
  // Admin Guest House = un ADMINISTRATEUR (16/12/2026) : son menu d'admin + ses pages personnelles,
  // pas le menu résident (Mes demandes, Repas, Mon bar…) qui lui donnait un accueil d'agent.
  if (role === 'admin_guesthouse') return menuAdminGuestHouse(roleMenuOverride)
  const resident = depuisMenuPages(agentMenuOverride) || ROLE_NAV.agent
  // Induction QHSE : HSE et service médical gèrent tous les dossiers ; les autres ne voient QUE la leur.
  const gere = role === 'hse' || role === 'medical'
  const induction = list => {
    const sans = list.filter(i => i.to !== '/induction')
    const e = list.find(i => i.to === '/induction')
    if (!e && !gere) return list
    const entree = { to: '/induction', label: gere ? '🎓 Induction QHSE' : '🎓 Mon induction QHSE' }
    return e ? list.map(i => i.to === '/induction' ? entree : i) : [...sans, entree]
  }
  if (role === 'agent') return induction(depuisMenuPages(roleMenuOverride) || resident)
  const metier = depuisMenuPages(roleMenuOverride) || ROLE_NAV[role] || []
  const vus = new Set()
  return induction([...metier, ...resident].filter(i => i.to && !vus.has(i.to) && vus.add(i.to)))
}

// Une page est autorisée si elle (ou une de ses sous-routes) figure dans le
// menu effectif, ou fait partie des pages personnelles.
export function isPathAllowed(pathname, nav) {
  const allowed = [...PAGES_TOUJOURS_AUTORISEES, ...nav.filter(i => i.to).map(i => i.to)]
  return allowed.some(to => to === '/'
    ? pathname === '/'
    : pathname === to || pathname.startsWith(to + '/'))
}

// Page d'accueil d'un non-admin : son espace personnel (/accueil) -
// chambre, prochain trajet, raccourcis vers les pages de SON menu.
export function homePathFor(nav = []) {
  // Menu d'administrateur (Admin Guest House) : son accueil est le tableau de bord « / »
  if (nav.some(i => i.to === '/' && i.exact)) return '/'
  return '/accueil'
}

// Libellés courts (barre du bas, tuiles de l'accueil) — le libellé du menu
// est trop long sous une icône.
// '/induction' (dossier QHSE formel) et '/induction-camp' (parcours immersif
// bienvenue/règles/quiz) coexistent dans le menu d'un même résident/agent
// (cf. lignes 17-18, 57-58 ci-dessus) : avant, les deux tombaient sur le
// même libellé court "Induction" — deux tuiles identiques à l'écran,
// distinguables seulement par l'icône (🎓 vs 🏕️). D'où la remontée
// "tuiles Induction en double" sur l'accueil.
const LIBELLES_COURTS = {
  '/carte':'Carte', '/evenements':'Événements', '/restauration':'Repas',
  '/maintenance':'Maintenance', '/induction':'QHSE', '/epi':'EPI',
  '/annuaire':'Annuaire', '/residences':'Résidences', '/boutique':'Bar',
  '/demandes':'Demandes', '/rapports':'Rapports', '/analytics':'Analytics',
  '/historique':'Historique', '/voyages':'Voyages', '/plaintes':'Plaintes',
  '/personnel':'Personnel', '/presences':'Présences', '/rotations':'Mobilité',
  '/reservations':'Réservations', '/operations':'Centre Op.', '/workflows':'Workflows', '/boutique-pos':'POS', '/induction-admin':'QHSE', '/induction-camp':'Induction', '/conduite':'Conduite',
  '/mon-compte':'Mon compte', '/notifications':'Notifications', '/sos':'SOS', '/sorties':'Sorties', '/guides':'Guides', '/guesthouse':'Guest House', '/parcours':'Parcours', '/planning':'Planning', '/expatries':'Expatriés', '/hotels':'Hôtels', '/warehouse':'Warehouse',
}

export function iconeEtLibelle(item) {
  const [icon, ...reste] = item.label.split(' ')
  return { icon, label: LIBELLES_COURTS[item.to] || reste.join(' ') }
}
