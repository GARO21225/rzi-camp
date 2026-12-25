import axios from 'axios'
import { useStore } from '../store'
import { toast } from '../toast'
import { enteteEspace } from '../utils/espace'
// URL auto-détectée: VITE_API_URL → hostname replace → localhost
const BASE = (() => {
  if (import.meta.env.VITE_API_URL) return import.meta.env.VITE_API_URL.replace(/\/+$/, '')
  const h = window.location.hostname
  if (h.includes('onrender.com') && h.includes('frontend'))
    return 'https://' + h.replace('frontend','backend')
  if (h !== 'localhost' && h !== '127.0.0.1')
    return window.location.origin
  return 'http://localhost:8000'
})()
/** Adresse du serveur API, la même partout (pages qui appellent fetch() directement comprises). */
export const API_BASE = BASE

const api = axios.create({
  baseURL: BASE,
  timeout: 30000,
  withCredentials: false,   // Évite les preflight complexes
  headers: {
    'Content-Type': 'application/json',
    'Accept': 'application/json',
  }
})

// Construit une URL de téléchargement de fichier en y ajoutant le token JWT courant,
// nécessaire car <a href> et window.open() ne peuvent pas attacher de header HTTP.
const withToken = (url) => {
  const t = localStorage.getItem('access_token')
  return t ? `${url}${url.includes('?') ? '&' : '?'}token=${encodeURIComponent(t)}` : url
}
// Fichiers : sans ceci, l'en-tête JSON par défaut fait convertir le formulaire en texte et le fichier est perdu
// (imports Excel / CSV et modèles 3D impossibles jusqu'au 23/12/2026). Le navigateur pose lui-même le bon en-tête.
api.interceptors.request.use(c => { if (c.data instanceof FormData) c.headers.delete('Content-Type'); return c })

api.interceptors.request.use(cfg => {
  const token = localStorage.getItem('access_token')
  if (token) cfg.headers.Authorization = `Bearer ${token}`
  Object.assign(cfg.headers, enteteEspace())   // Super Admin : Camp ou Guest House
  return cfg
})
// Garde partagee : evite que PLUSIEURS requetes paralleles en echec 401
// (une page comme Demandes charge 4 sources a la fois) ne declenchent
// chacune leur propre tentative de rafraichissement.
let _refreshPromise = null
/** Le serveur a répondu et refuse la session ; un serveur muet (502, délai, réseau) ne dit rien sur elle. */
export const sessionRefusee = e => { const s = e?.response?.status; return s >= 400 && s < 500 && ![408, 429].includes(s) }
/** Renouvelle la session (jeton de 24 h) et renvoie le nouveau jeton. Un seul appel à la fois, partagé par axios et par fetch(). */
export function renouvelerSession() {
  const refresh = localStorage.getItem('refresh_token')
  if (!refresh) return Promise.reject(new Error('session'))
  if (!_refreshPromise) {
    _refreshPromise = axios.post(`${BASE}/api/auth/refresh/`, { refresh }, { timeout: 30000 })
      .then(({ data }) => { localStorage.setItem('access_token', data.access); return data.access })
      .finally(() => { _refreshPromise = null })
  }
  return _refreshPromise
}

api.interceptors.response.use(r => r, async err => {
  const url = err.config?.url || ''
  // Ne pas intercepter les appels d'auth eux-mêmes
  const isAuthCall = url.includes('/auth/login/') || url.includes('/auth/refresh/')
  if (err.response?.status === 401 && !isAuthCall) {
    const refresh = localStorage.getItem('refresh_token')
    if (refresh && !err.config._retry) {
      err.config._retry = true
      try {
        // Un seul rafraichissement en vol a la fois : les requetes
        // paralleles qui arrivent ici pendant qu'un rafraichissement est
        // deja en cours attendent CE MEME appel au lieu d'en relancer un.
        err.config.headers.Authorization = `Bearer ${await renouvelerSession()}`
      } catch (e) {
        // Serveur qui redémarre ou réseau coupé pendant le renouvellement : la session reste bonne, on ne déconnecte personne
        if (!sessionRefusee(e) && e.message !== 'session') return Promise.reject(err)
        // Session definitivement invalide. IMPORTANT : on ne fait PAS de
        // window.location.href ici (rechargement complet du navigateur) -
        // ca avait cree un risque reel de boucle de rechargement quand
        // plusieurs requetes paralleles echouaient en meme temps, chacune
        // relancant sa propre navigation en pleine page.
        //
        // A la place, on utilise le mecanisme REACTIF deja en place :
        // logout() vide le store Zustand + localStorage, et PrivateRoute
        // (dans App.jsx) reagit instantanement au token devenu null en
        // affichant /login via react-router - une simple transition
        // d'etat React, jamais un rechargement navigateur, donc jamais de
        // boucle possible meme si plusieurs requetes echouent ensemble.
        useStore.getState().logout()
        toast.error('Votre session a expiré — merci de vous reconnecter.')
        return Promise.reject(err)
      }
      return api(err.config)
    } else if (localStorage.getItem('access_token') || localStorage.getItem('refresh_token')) {
      // Pas de refresh_token disponible (deja consomme, jamais eu, ou deja
      // retente et toujours 401) : la session est definitivement invalide.
      // Meme logique reactive que ci-dessus, pas de rechargement force.
      useStore.getState().logout()
      toast.error('Votre session a expiré — merci de vous reconnecter.')
    }
  }
  return Promise.reject(err)
})
export default api
export const auth = {
  login: (u,p) => api.post('/api/auth/login/', {username:u,password:p}),
  me: () => api.get('/api/auth/me/'),
  demanderOtp: (telephone) => api.post('/api/auth/otp/demander/', {telephone}),
  verifierOtp: (telephone, code) => api.post('/api/auth/otp/verifier/', {telephone, code}),
}
export const batiments = {
  list: (p) => api.get('/api/batiments/', {params:p}),
  geojson: (p) => api.get('/api/batiments/geojson/', {params:p}),
  stats: () => api.get('/api/batiments/stats/'),
  update: (id,d,confirm=false) => api.patch(`/api/batiments/${id}/`, {...d, confirm}),
  updateDraft: (id,d) => api.patch(`/api/batiments/${id}/`, {...d, confirm:false}),
  delete: (id) => api.delete(`/api/batiments/${id}/`),
  exportCsv: (p) => withToken(`${BASE}/api/batiments/export_csv/?${new URLSearchParams(p)}`),
  exportBlocs: () => withToken(`${BASE}/api/batiments/export_par_bloc/`),
  history: (residence) => api.get('/api/occupation-history/', {params:{batiment:residence}}),
  chambresDisponibles: (date_debut, date_fin) => api.get('/api/batiments/chambres_disponibles/', {params:{date_debut, date_fin}}),
  monDepart: () => api.get('/api/batiments/mon_depart/'),
  confirmerDepart: (id, d) => api.post(`/api/batiments/${id}/confirmer_depart/`, d),
  renommerBloc: (ancien, nouveau) => api.post('/api/batiments/renommer-bloc/', {ancien, nouveau}),
  actionMasse: (d) => api.post('/api/batiments/action-masse/', d),
  renommer: (id, d) => api.post(`/api/batiments/${id}/renommer/`, d),
  importerKml: (fichier, bloc, nom) => {
    const fd = new FormData(); fd.append('fichier', fichier); if (bloc) fd.append('bloc', bloc); if (nom) fd.append('nom', nom)
    return api.post('/api/batiments/importer-kml/', fd, { headers: { 'Content-Type': 'multipart/form-data' } })
  },
}

// ── Points d'intérêt carte (restaurant, sport, rampe, etc.) ──────────
export const pointsInteret = {
  list:   ()      => api.get('/api/points-interet/'),
  create: (d)     => api.post('/api/points-interet/', d),
  importMasse: (geojsonOrList) => api.post('/api/points-interet/import_masse/', geojsonOrList),
  update: (id, d) => api.patch(`/api/points-interet/${id}/`, d),
  delete: (id)    => api.delete(`/api/points-interet/${id}/`),
}

// ── Réseau de circulation piéton (rampes, galeries, dallettes) ──────
export const cheminsCirculation = {
  list:   ()      => api.get('/api/chemins-circulation/'),
  couverture: (seuil = 30) => api.get('/api/chemins-circulation/couverture/', { params: { seuil } }),   // admins
  create: (d)     => api.post('/api/chemins-circulation/', d),
  delete: (id)    => api.delete(`/api/chemins-circulation/${id}/`),
  itineraire: (depart, arrivee) => api.post('/api/chemins-circulation/itineraire/', {depart, arrivee}),
}
// ── Contenu éditable Induction Camp ──────────────────────────────────
export const inductionConfig = {
  actuelle: () => api.get('/api/induction-config/actuelle/'),
  list:     () => api.get('/api/induction-config/'),
  create:   (d) => api.post('/api/induction-config/', d),
  update:   (id, d) => api.patch(`/api/induction-config/${id}/`, d),
  importerDonneesOriginales: () => api.post('/api/induction-config/importer_donnees_originales/'),
}
export const inductionInfras = {
  list:   (p) => api.get('/api/induction-infras/', { params: p }),
  create: (d) => api.post('/api/induction-infras/', d),
  update: (id, d) => api.patch(`/api/induction-infras/${id}/`, d),
  delete: (id) => api.delete(`/api/induction-infras/${id}/`),
  // Upload de fichier video : necessite multipart/form-data, contrairement
  // aux autres champs (texte/JSON) geres par update() ci-dessus.
  uploadVideo: (id, file) => {
    const fd = new FormData()
    fd.append('video', file)
    return api.patch(`/api/induction-infras/${id}/`, fd, { headers: { 'Content-Type': 'multipart/form-data' } })
  },
}
export const inductionRegles = {
  list:   (p) => api.get('/api/induction-regles/', { params: p }),
  create: (d) => api.post('/api/induction-regles/', d),
  update: (id, d) => api.patch(`/api/induction-regles/${id}/`, d),
  delete: (id) => api.delete(`/api/induction-regles/${id}/`),
}
export const inductionQuiz = {
  list:     (p) => api.get('/api/induction-quiz/', { params: p }),
  create:   (d) => api.post('/api/induction-quiz/', d),
  update:   (id, d) => api.patch(`/api/induction-quiz/${id}/`, d),
  delete:   (id) => api.delete(`/api/induction-quiz/${id}/`),
  verifier: (reponses) => api.post('/api/induction-quiz/verifier/', { reponses }),
}
export const residentsPrincipaux = {
  list: (params) => api.get('/api/residents-principaux/', {params}),
  declarer: (personnel, batiment) => api.post('/api/residents-principaux/declarer/', {personnel, batiment}),
  changerChambre: (id, batiment) => api.post(`/api/residents-principaux/${id}/changer_chambre/`, {batiment}),
  mettreFin: (id, motif) => api.post(`/api/residents-principaux/${id}/mettre_fin/`, {motif}),
  supprimer: (id) => api.delete(`/api/residents-principaux/${id}/`),
  importerMasse: (lignes) => api.post('/api/residents-principaux/importer_masse/', {lignes}),
}
export const personnel = {
  declarerMasse: (d) => api.post('/api/declarer-soustraitants/', d),
  list: (p) => api.get('/api/personnel/', {params:p}),
  get: (id) => api.get(`/api/personnel/${id}/`),
  exportCsv: (p) => withToken(`${BASE}/api/personnel/export_csv/?${new URLSearchParams(p||{})}`),
  importCsvData: (rows) => api.post('/api/personnel/import_csv_data/', { rows }),
  monProfil: () => api.get('/api/personnel/mon_profil/'),
  create: (d) => api.post('/api/personnel/', d),
  update: (id,d) => api.patch(`/api/personnel/${id}/`, d),
  delete: (id) => api.delete(`/api/personnel/${id}/`),
  regenererQr: (id) => api.post(`/api/personnel/${id}/regenerer_qr/`),
  regenererCompte: (id) => api.post(`/api/personnel/${id}/regenerer_compte/`),
  historiqueVoyages: (id) => api.get(`/api/personnel/${id}/historique_voyages/`),
  historiqueChambre: (id, p) => api.get(`/api/personnel/${id}/historique_chambres/`, {params:p}),
  assigRole: (id, role) => api.patch(`/api/personnel/${id}/assigner_role/`, {role}),
  toggleActive: (id) => api.post(`/api/personnel/${id}/toggle_active/`),
}
// ── Induction Records ───────────────────────────────────
export const inductionAPI = {
  list:         (p)    => api.get('/api/induction-records/', {params:p}),
  getByPersonnel:(id)  => api.get('/api/induction-records/', {params:{personnel:id}}),
  updateEtape:  (d)    => api.post('/api/induction-records/update_etape/', d),
  brouillon:    (d)    => api.post('/api/induction-records/brouillon/', d),
  intervenants: ()     => api.get('/api/induction-records/intervenants/'),
  valider:      (id)   => api.post(`/api/induction-records/${id}/valider/`),
  refuser:      (id,motif) => api.post(`/api/induction-records/${id}/refuser/`, {motif}),
}

// ── Équipements EPI ──
export const epiAPI = {
  list:    (p) => api.get('/api/epi/', {params:p}),
  create:  (d) => api.post('/api/epi/', d),
  update:  (id,d) => api.patch(`/api/epi/${id}/`, d),
  delete:  (id) => api.delete(`/api/epi/${id}/`),
  alertes: ()  => api.get('/api/epi/alertes/'),
}

// ── Menu Restaurant  ─────────────────────────────────────
export const menu = {
  list:   (p) => api.get('/api/menu/', {params:p}),
  create: (d) => api.post('/api/menu/', d),
  update: (id,d) => api.patch(`/api/menu/${id}/`, d),
  delete: (id) => api.delete(`/api/menu/${id}/`),
  today:  () => api.get('/api/menu/today/'),
  bulk:   (d) => api.post('/api/menu/bulk/', d),
  importerSemaine: (fichier, opts = {}) => {
    const fd = new FormData()
    fd.append('fichier', fichier)
    if (opts.apercu) fd.append('apercu', '1')
    if (opts.date_debut) fd.append('date_debut', opts.date_debut)
    return api.post('/api/menu/importer_semaine/', fd, { headers: { 'Content-Type': 'multipart/form-data' } })
  },
}

export const incidents = {
  list:         (p) => api.get('/api/incidents/liste/', {params:p}),
  create:       (d) => api.post('/api/incidents/', d),
  declarer:     (d) => api.post('/api/incidents/declarer/', d),
  detail:       (id) => api.get(`/api/incidents/${id}/detail/`),
  modifier:     (id,d) => api.patch(`/api/incidents/${id}/`, d),
  supprimer:    (id) => api.delete(`/api/incidents/${id}/`),
  update:       (id,d) => api.patch(`/api/incidents/${id}/`, d),
  delete:       (id) => api.delete(`/api/incidents/${id}/`),
  stats:        () => api.get('/api/incidents/stats-sql/'),
  techniciens:  () => api.get('/api/incidents/techniciens/'),
  rapport:      (p) => api.get('/api/incidents/rapport/', {params:p}),
  verifierSLA:  () => api.post('/api/incidents/verifier_sla/'),
  // Workflow
  assigner:     (id,d) => api.post(`/api/incidents/${id}/assigner/`, d),
  retirer:      (id) => api.post(`/api/incidents/${id}/retirer/`, {}),
  commencer:    (id,d) => api.post(`/api/incidents/${id}/commencer/`, d),
  resoudre:     (id,d) => api.post(`/api/incidents/${id}/resoudre/`, d),
  cloturer:     (id,d) => api.post(`/api/incidents/${id}/cloturer/`, d),
  escalader:    (id,d) => api.post(`/api/incidents/${id}/escalader/`, d),
  commenter:    (id,d) => api.post(`/api/incidents/${id}/commenter/`, d),
  addComment:   (id,d) => api.post(`/api/incidents/${id}/commenter/`, d),
  annuler:      (id,d) => api.post(`/api/incidents/${id}/annuler/`, d),
  actionsMasse: (d) => api.post('/api/incidents/actions_masse/', d),
}
export const restaurants = {
  list:      () => api.get('/api/restaurants/'),
  mes:       () => api.get('/api/restaurants/mes/'),
  create:    (d) => api.post('/api/restaurants/', d),
  update:    (id, d) => api.patch(`/api/restaurants/${id}/`, d),
  supprimer: (id) => api.delete(`/api/restaurants/${id}/`),
  affecter:  (id, user_ids) => api.post(`/api/restaurants/${id}/affecter/`, { user_ids }),
  candidats: (q) => api.get('/api/restaurants/candidats/', { params: { q } }),
  reglages:  () => api.get('/api/restaurants/reglages/'),
  setReglages: (d) => api.post('/api/restaurants/reglages/', d),
  rapport:   (p) => api.get('/api/restaurants/rapport/', { params: p }),
  envoyerRapport: (d) => api.post('/api/restaurants/envoyer_rapport/', d),
}

export const qr = {
  scan: (d) => api.post('/api/qr/scan/', d),
  scannerPersonnel: (d) => api.post('/api/qr/scan/', d),
  validerParPersonnel: (d) => api.post('/api/qr/valider_par_personnel/', d),
  repas:            (p) => api.get('/api/repas/', { params: p }),
  historiqueScans:  (p) => api.get('/api/repas/', { params: p }),
  viderHistorique: (type_repas) => api.delete(`/api/qr/vider_historique/?type_repas=${type_repas}`),
  supprimerRepas: (id) => api.delete(`/api/repas/${id}/`),
  regenererTousQr: () => api.post('/api/personnel/regenerer_tous_qr/', {}),
}

// ── Avis restauration — amélioration continue ──
export const avisRestauration = {
  create: (d) => api.post('/api/avis/', d),
  list:   (p) => api.get('/api/avis/', {params:p}),
  stats:  (periode) => api.get('/api/avis/stats/', {params:{periode}}),
  evolution: (periode) => api.get('/api/avis/evolution/', {params:{periode}}),
  exportCsv: (periode) => withToken(`${BASE}/api/avis/export_csv/?periode=${periode||'30j'}`),
}
export const questionsAvis = {
  list:        (actifSeulement) => api.get('/api/questions-avis/', {params: actifSeulement ? {actif_seulement:'1'} : {}}),
  create:      (d)     => api.post('/api/questions-avis/', d),
  update:      (id, d) => api.patch(`/api/questions-avis/${id}/`, d),
  delete:      (id)    => api.delete(`/api/questions-avis/${id}/`),
}
export const occupationHistoryAdmin = {
  delete: (id) => api.delete(`/api/occupation-history-admin/${id}/`),
  update: (id,d) => api.patch(`/api/occupation-history-admin/${id}/`, d),
}
export const occupationHistory = {
  recherche: (p) => api.get('/api/occupation-history/recherche/', {params:p}),
  list: (p) => api.get('/api/occupation-history/', {params:p}),
  exportCsv: (p) => withToken(`${BASE}/api/occupation-history/export_csv/?${new URLSearchParams(p||{})}`),
}
export const voyages = {
  list: (p) => api.get('/api/voyages/', {params:p}),
  create: (d) => api.post('/api/voyages/', d),
  update: (id, d) => api.patch(`/api/voyages/${id}/`, d),
  partir: (id) => api.post(`/api/voyages/${id}/partir/`),
  revenir: (id,d) => api.post(`/api/voyages/${id}/revenir/`, d),
  stats: () => api.get('/api/voyages/stats/'),
  rappelsRotation: () => api.get('/api/voyages/rappels_rotation/'),
  vueEnsemble: (p) => api.get('/api/voyages/vue_ensemble/', {params:p}),
  exportCsv: (p) => withToken(`${BASE}/api/voyages/export_csv/?${new URLSearchParams(p||{})}`),
  annuler: (id) => api.post(`/api/voyages/${id}/annuler/`),
  supprimer: (id) => api.delete(`/api/voyages/${id}/supprimer_planifie/`),
  valider: (id) => api.post(`/api/voyages/${id}/valider/`),
  refuser: (id, motif) => api.post(`/api/voyages/${id}/refuser/`, {motif}),
  billetUrl: (id) => withToken(`${BASE}/api/voyages/${id}/billet/`),
  rotationsDisponibles: () => api.get('/api/voyages/rotations/'),
  rejoindreRotation: (rotation_id, personnel_id, extra = {}) => api.post('/api/voyages/rejoindre_rotation/', {rotation_id, personnel_id, ...extra}),
  retoursAnticipes: () => api.get('/api/voyages/retours_anticipes/'),
}
// Suivi en direct des convois (conducteur -> Centre de Mobilité)
export const suiviConvois = {
  mesConvois: ()            => api.get('/api/suivi-convois/mes_convois/'),
  actifs:     ()            => api.get('/api/suivi-convois/actifs/'),
  get:        (rid)         => api.get(`/api/suivi-convois/${encodeURIComponent(rid)}/`),
  partir:     (rid, d)      => api.post(`/api/suivi-convois/${encodeURIComponent(rid)}/partir/`, d),
  position:   (rid, d)      => api.post(`/api/suivi-convois/${encodeURIComponent(rid)}/position/`, d),
  arret:      (rid, d)      => api.post(`/api/suivi-convois/${encodeURIComponent(rid)}/arret/`, d),
  reprendre:  (rid)         => api.post(`/api/suivi-convois/${encodeURIComponent(rid)}/reprendre/`),
  arriver:    (rid, d)      => api.post(`/api/suivi-convois/${encodeURIComponent(rid)}/arriver/`, d),
  historique: (params)      => api.get('/api/suivi-convois/historique/', { params }),
  rapport:    (rid)         => api.get(`/api/suivi-convois/${encodeURIComponent(rid)}/rapport/`),
  // Exports : fichiers générés par le serveur (mêmes droits que l'historique), récupérés avec le jeton.
  exportCsv:  (rid)         => api.get(`/api/suivi-convois/${encodeURIComponent(rid)}/export_csv/`, { responseType: 'blob' }),
  exportPdf:  (rid)         => api.get(`/api/suivi-convois/${encodeURIComponent(rid)}/export_pdf/`, { responseType: 'blob' }),
}
export const etapesVoyage = {
  list: (voyageId) => api.get('/api/etapes-voyage/', {params:{voyage:voyageId}}),
  create: (d) => api.post('/api/etapes-voyage/', d),
  update: (id, d) => api.patch(`/api/etapes-voyage/${id}/`, d),
  delete: (id) => api.delete(`/api/etapes-voyage/${id}/`),
}
export const vehiculesFlotte = {
  list:   ()      => api.get('/api/vehicules-flotte/'),
  create: (d)     => api.post('/api/vehicules-flotte/', d),
  update: (id, d) => api.patch(`/api/vehicules-flotte/${id}/`, d),
}
export const typesVehicule = {
  list:   ()      => api.get('/api/types-vehicule/'),
  create: (d)     => api.post('/api/types-vehicule/', d),
  delete: (id)    => api.delete(`/api/types-vehicule/${id}/`),
}
export const itinerairesModeles = {
  list:   ()     => api.get('/api/itineraires-modeles/'),
  create: (d)    => api.post('/api/itineraires-modeles/', d),
  update: (id,d) => api.patch(`/api/itineraires-modeles/${id}/`, d),
  delete: (id)   => api.delete(`/api/itineraires-modeles/${id}/`),
}
export const etapesItineraireModele = {
  list:   (itineraireId) => api.get('/api/etapes-itineraires-modeles/', {params:{itineraire:itineraireId}}),
  create: (d)            => api.post('/api/etapes-itineraires-modeles/', d),
  update: (id,d)         => api.patch(`/api/etapes-itineraires-modeles/${id}/`, d),
  delete: (id)           => api.delete(`/api/etapes-itineraires-modeles/${id}/`),
}
export const audit = {
  list: (p) => api.get('/api/audit/', {params:p}),
}

export const evenements = {
  list: (p) => api.get('/api/evenements/', {params:p}),
  create: (d) => api.post('/api/evenements/', d),
  update: (id,d) => api.patch(`/api/evenements/${id}/`, d),
  delete: (id) => api.delete(`/api/evenements/${id}/`),
  notifier: (id) => api.post(`/api/evenements/${id}/notifier/`),
  agenda: () => api.get('/api/evenements/agenda/'),
  changerStatut: (id,statut) => api.patch(`/api/evenements/${id}/changer_statut/`, {statut}),
  genererQr: (id, preference_boisson, personnel_id) => api.post(`/api/evenements/${id}/generer_qr/`, {preference_boisson, personnel_id}),
  scanneurs: (id) => api.get(`/api/evenements/${id}/scanneurs/`),
  definirScanneurs: (id, user_ids) => api.post(`/api/evenements/${id}/scanneurs/`, { user_ids }),
  scannerQr: (id, token) => api.post(`/api/evenements/${id}/scanner_qr/`, {token}),
  personnesScannees: (id) => api.get(`/api/evenements/${id}/personnes_scannees/`),
  tombola: (id, p) => api.get(`/api/evenements/${id}/tombola/`, { params: p }),
  tirerTombola: (id, d) => api.post(`/api/evenements/${id}/tombola/`, d),
  annulerTirage: (id, tid) => api.post(`/api/evenements/${id}/tombola/${tid}/annuler/`),
  statsBoissons: (id) => api.get(`/api/evenements/${id}/stats-boissons/`),
  image: (url) => api.get(url, { responseType: 'blob' }),   // affiche de l'évènement (image_url)
  rapport: (id) => api.get(`/api/evenements/${id}/rapport/`),
  analyse: (params) => api.get('/api/evenements/analyse/', { params }),
  // Tickets papier : nombre par catégorie de boisson, impression en planche A4 (QR à usage unique)
  ticketsPapier: (id, p) => api.get(`/api/evenements/${id}/tickets-papier/`, { params: p }),
  creerTicketsPapier: (id, d) => api.post(`/api/evenements/${id}/tickets-papier/`, d),
  // withToken() : un <a href=...> ne peut pas envoyer le header
  // Authorization (contrairement a Axios) - le token doit voyager dans
  // l'URL (?token=), meme motif que les autres exports CSV de l'app.
  // Avant ce correctif, le lien pointait sans token -> 401 systematique,
  // "le telechargement ne passe pas".
  exportScannesCsvUrl: (id) => withToken(`${BASE}/api/evenements/${id}/export_scannes_csv/`),
}
export const groupesDiffusion = {
  list: () => api.get('/api/groupes-diffusion/'),
  create: (d) => api.post('/api/groupes-diffusion/', d),
  update: (id,d) => api.patch(`/api/groupes-diffusion/${id}/`, d),
  delete: (id) => api.delete(`/api/groupes-diffusion/${id}/`),
  categories: () => api.get('/api/groupes-diffusion/categories/'),
}
export const notifications = {
  list: (p) => api.get('/api/notifications/', {params:p}),
  compteur: () => api.get('/api/notifications/compteur/'),
  marquerLu: (id) => api.post(`/api/notifications/${id}/marquer_lu/`),
  centre: (p) => api.get('/api/notifications/centre/', { params: p }),
  toutLire: (filtres) => api.post('/api/notifications/tout_lire/', filtres || {}),
  lire: (id, lu = true) => api.post('/api/notifications/lire/', { id, lu }),
}
export const alertes = {
  list: () => api.get('/api/alertes/'),
  create: (d) => api.post('/api/alertes/', d),
  desactiver: (id) => api.post(`/api/alertes/${id}/desactiver/`),
}

export const demandes = {
  list: (p) => api.get('/api/demandes/', {params:p}),
  get: (id) => api.get(`/api/demandes/${id}/`),
  historique: (id) => api.get(`/api/demandes/${id}/historique/`),
  create: (d) => api.post('/api/demandes/', d),
  delete: (id) => api.delete(`/api/demandes/${id}/`),
  stats: () => api.get('/api/demandes/stats/'),
  valider: (id, d) => api.post(`/api/demandes/${id}/valider/`, d),
  rejeter: (id, d) => api.post(`/api/demandes/${id}/rejeter/`, d),
  proposer: (id, d) => api.post(`/api/demandes/${id}/proposer/`, d),
  accepterProposition: (id) => api.post(`/api/demandes/${id}/accepter_proposition/`),
  refuserProposition: (id) => api.post(`/api/demandes/${id}/refuser_proposition/`),
  annuler: (id) => api.post(`/api/demandes/${id}/annuler/`),
  // Modification par le demandeur tant que la demande n'est pas traitée (15/12/2026)
  update: (id, d) => api.patch(`/api/demandes/${id}/`, d),
}

// Guest House — jumeau numérique + supervision (15/12/2026, backend/guesthouse/)
const ghCrud = (res) => ({
  list: (p) => api.get(`/api/guesthouse/${res}/`, { params: p }),
  create: (d) => api.post(`/api/guesthouse/${res}/`, d),
  update: (id, d) => api.patch(`/api/guesthouse/${res}/${id}/`, d),
  delete: (id) => api.delete(`/api/guesthouse/${res}/${id}/`),
})
export const guesthouseAPI = {
  reglages: { get: () => api.get('/api/guesthouse/reglages/'), poser: (d) => api.post('/api/guesthouse/reglages/', d) },
  tableau: (p) => api.get('/api/guesthouse/tableau/', { params: p }),
  mobilite: (passes) => api.get('/api/guesthouse/mobilite/', { params: passes ? { passes: 1 } : {} }),
  personnes: (q, expatries) => api.get('/api/guesthouse/personnes/', { params: { q, expatries: expatries ? 1 : undefined } }),
  toutesPersonnes: () => api.get('/api/guesthouse/personnes/', { params: { tout: 1 } }),
  demandes: (demande) => api.get('/api/guesthouse/demandes/', { params: { demande } }),
  sites: ghCrud('sites-origine'),
  attribuer: (demandeId, d) => api.post(`/api/guesthouse/demandes/${demandeId}/attribuer/`, d),
  refuser: (demandeId, commentaire) => api.post(`/api/guesthouse/demandes/${demandeId}/refuser/`, { commentaire }),
  horsGuestHouse: (demandeId, d) => api.post(`/api/guesthouse/demandes/${demandeId}/hors-guest-house/`, d),
  suivreDemande: (sejour, d) => api.post(`/api/guesthouse/sejours/${sejour}/suivre-demande/`, d),
  planning: (p) => api.get('/api/guesthouse/planning/', { params: p }),
  fiches: { liste: () => api.get('/api/guesthouse/fiches/'), lire: (id) => api.get(`/api/guesthouse/fiches/${id}/`) },
  chambresLibres: (du, au) => api.get('/api/guesthouse/chambres-libres/', { params: { du, au } }),
  monDepart: (d) => api.post('/api/guesthouse/mon-depart/', d),
  hotels: { sejours: () => api.get('/api/guesthouse/hotels/sejours/'), proposes: () => api.get('/api/guesthouse/hotels/'), loger: (d) => api.post('/api/guesthouse/hotels/', d), lire: (id) => api.get(`/api/guesthouse/hotels/${id}/`),
    modifier: (id, d) => api.patch(`/api/guesthouse/hotels/${id}/`, d), annuler: (id) => api.delete(`/api/guesthouse/hotels/${id}/`), liste: ghCrud('liste-hotels') },
  monBillet: (d) => api.post('/api/guesthouse/mon-billet/', d),
  parcours: () => api.get('/api/guesthouse/parcours/'),
  transferts: {
    liste: () => api.get('/api/guesthouse/transferts/'),
    organiser: (d) => api.post('/api/guesthouse/transferts/organiser/', d),
    etape: (id, etape) => api.post(`/api/guesthouse/transferts/${id}/etape/`, { etape }),
  },
  monLogement: () => api.get('/api/guesthouse/mon-logement/'),       // ma chambre au camp et à la Guest House
  residentPermanent: (id, d) => api.post(`/api/guesthouse/residents-permanents/${id}/`, d),
  residences: () => api.get('/api/guesthouse/residences/'),          // chambres du BIM + état réel (16/12/2026)
  rapport: (p) => api.get('/api/guesthouse/rapport/', { params: p }),  // rapport Guest House à la demande
  historique: (p) => api.get('/api/guesthouse/historique/', { params: p }),   // historique Guest House
  residents: (p) => api.get('/api/guesthouse/residents/', { params: p }),     // tous les résidents + date de départ (17/12/2026)
  batiments: { ...ghCrud('batiments'),
    ajouterEtages: (id, d) => api.post(`/api/guesthouse/batiments/${id}/ajouter-etages/`, d),
    maquette: (id) => api.get(`/api/guesthouse/batiments/${id}/maquette/`),
    geometrie: (id, d) => api.patch(`/api/guesthouse/batiments/${id}/geometrie/`, d),
    envoyerModele: (id, fichier) => { const f = new FormData(); f.append('fichier', fichier); return api.post(`/api/guesthouse/batiments/${id}/modele/`, f) },
    retirerModele: (id) => api.delete(`/api/guesthouse/batiments/${id}/modele/`),
    // Liste des chambres fournie par la Guest House (CSV / Excel) : confirmer=false → aperçu
    importChambres: (id, fichier, confirmer) => { const f = new FormData(); f.append('fichier', fichier); f.append('confirmer', confirmer ? '1' : '0'); return api.post(`/api/guesthouse/batiments/${id}/import-chambres/`, f) },
    modeleUrl: (id) => `/api/guesthouse/batiments/${id}/modele/`,
  },
  niveaux: { ...ghCrud('niveaux'), ajouterAppartements: (id, d) => api.post(`/api/guesthouse/niveaux/${id}/ajouter-appartements/`, d) },
  appartements: { ...ghCrud('appartements'),
    ajouterPieces: (id, d) => api.post(`/api/guesthouse/appartements/${id}/ajouter-pieces/`, d),
    fiche: (id) => api.get(`/api/guesthouse/appartements/${id}/fiche/`),
    geometrie: (id, d) => api.patch(`/api/guesthouse/appartements/${id}/geometrie/`, d),
    reactiver: (id) => api.post(`/api/guesthouse/appartements/${id}/reactiver/`),
  },
  pieces: { ...ghCrud('pieces'),
    fiche: (id) => api.get(`/api/guesthouse/pieces/${id}/fiche/`),
    geometrie: (id, d) => api.patch(`/api/guesthouse/pieces/${id}/geometrie/`, d),
    reactiver: (id) => api.post(`/api/guesthouse/pieces/${id}/reactiver/`),
  },
  typesPieces: ghCrud('types-pieces'),
  // Warehouse de la Guest House (entrepôt séparé du bar du camp, 18/12/2026)
  warehouse: {
    articles: { ...ghCrud('warehouse/articles'),
      mouvement: (id, d) => api.post(`/api/guesthouse/warehouse/articles/${id}/mouvement/`, d),
      transfert: (id, d) => api.post(`/api/guesthouse/warehouse/articles/${id}/transfert/`, d),
      unites: () => api.get('/api/guesthouse/warehouse/articles/unites/'),
      categories: () => api.get('/api/guesthouse/warehouse/articles/categories/'),
      importAchats: (fichier, confirmer) => { const f = new FormData(); f.append('fichier', fichier); f.append('confirmer', confirmer ? '1' : '0'); return api.post('/api/guesthouse/warehouse/articles/import-achats/', f) },
    },
    mouvements: (p) => api.get('/api/guesthouse/warehouse/mouvements/', { params: p }),
    annuler: (id, justification) => api.post(`/api/guesthouse/warehouse/mouvements/${id}/annuler/`, { justification }),
    emplacements: ghCrud('warehouse/emplacements'),   // lot 1c
    // Lot 5 : inventaires, tableau de bord, exports, étiquettes des articles
    inventaires: {
      list: () => api.get('/api/guesthouse/warehouse/inventaires/'),
      get: (id) => api.get(`/api/guesthouse/warehouse/inventaires/${id}/`),
      candidats: () => api.get('/api/guesthouse/warehouse/inventaires/candidats/'),
      creer: (d) => api.post('/api/guesthouse/warehouse/inventaires/', d),
      agir: (id, action, d) => api.post(`/api/guesthouse/warehouse/inventaires/${id}/${action}/`, d || {}),
    },
    synthese: (p) => api.get('/api/guesthouse/warehouse/synthese/', { params: p }),
    exporter: (nom, p) => api.get(`/api/guesthouse/warehouse/exports/${nom}/`, { params: p, responseType: 'blob' }),
    etiquettesArticles: (articles) => api.post('/api/guesthouse/warehouse/articles/etiquettes/', { articles }),
    // Lot 4 : préparation des chambres, contrôle au départ
    modeles: { list: () => api.get('/api/guesthouse/warehouse/modeles/'), creer: (d) => api.post('/api/guesthouse/warehouse/modeles/', d), modifier: (id, d) => api.patch(`/api/guesthouse/warehouse/modeles/${id}/`, d), supprimer: (id) => api.delete(`/api/guesthouse/warehouse/modeles/${id}/`) },
    preparations: {
      list: () => api.get('/api/guesthouse/warehouse/preparations/'),
      get: (id) => api.get(`/api/guesthouse/warehouse/preparations/${id}/`),
      proposer: (p) => api.get('/api/guesthouse/warehouse/preparations/proposer/', { params: p }),
      consommations: (p) => api.get('/api/guesthouse/warehouse/preparations/consommations/', { params: p }),
      creer: (d) => api.post('/api/guesthouse/warehouse/preparations/', d),
      agir: (id, action, d) => api.post(`/api/guesthouse/warehouse/preparations/${id}/${action}/`, d || {}),
    },
    // Lot 3b : lots et péremptions
    lots: {
      list: () => api.get('/api/guesthouse/warehouse/lots/'),
      get: (id) => api.get(`/api/guesthouse/warehouse/lots/${id}/`),
      modifier: (id, d) => api.patch(`/api/guesthouse/warehouse/lots/${id}/`, d),
      dater: (d) => api.post('/api/guesthouse/warehouse/lots/dater/', d),
      suivre: (articles) => api.post('/api/guesthouse/warehouse/lots/suivre/', { articles }),
    },
    // Lot 3a : linge, équipements et mobilier suivis à l'unité
    biens: {
      list: (p) => api.get('/api/guesthouse/warehouse/biens/', { params: p }),
      get: (id) => api.get(`/api/guesthouse/warehouse/biens/${id}/`),
      creer: (d) => api.post('/api/guesthouse/warehouse/biens/', d),
      identifier: (d) => api.post('/api/guesthouse/warehouse/biens/identifier/', d),
      modifier: (id, d) => api.patch(`/api/guesthouse/warehouse/biens/${id}/`, d),
      agir: (d) => api.post('/api/guesthouse/warehouse/biens/agir/', d),
      lieux: () => api.get('/api/guesthouse/warehouse/biens/lieux/'),
      etiquettes: (biens) => api.post('/api/guesthouse/warehouse/biens/etiquettes/', { biens }),
    },
    reformes: {
      list: (p) => api.get('/api/guesthouse/warehouse/reformes/', { params: p }),
      demander: (d) => api.post('/api/guesthouse/warehouse/reformes/', d),
      decider: (id, action, d) => api.post(`/api/guesthouse/warehouse/reformes/${id}/${action}/`, d || {}),
    },
    // Lot 2a : achats
    destinations: () => api.get('/api/guesthouse/warehouse/destinations/'),
    categories: ghCrud('warehouse/categories'), familles: ghCrud('warehouse/familles'),
    fournisseurs: { ...ghCrud('warehouse/fournisseurs'), historique: (id) => api.get(`/api/guesthouse/warehouse/fournisseurs/${id}/historique/`) },
    achats: {
      list: (p) => api.get('/api/guesthouse/warehouse/achats/', { params: p }),
      get: (id) => api.get(`/api/guesthouse/warehouse/achats/${id}/`),
      create: (d) => api.post('/api/guesthouse/warehouse/achats/', d),
      agir: (id, action, d) => api.post(`/api/guesthouse/warehouse/achats/${id}/${action}/`, d || {}),
      joindre: (id, fichier) => { const f = new FormData(); f.append('fichier', fichier); return api.post(`/api/guesthouse/warehouse/achats/${id}/joindre/`, f) },
      piece: (id, piece) => api.get(`/api/guesthouse/warehouse/achats/${id}/pieces/${piece}/`, { responseType: 'blob' }),
      retirerPiece: (id, piece) => api.delete(`/api/guesthouse/warehouse/achats/${id}/pieces/${piece}/`),
    },
    commandes: {
      list: (p) => api.get('/api/guesthouse/warehouse/commandes/', { params: p }),
      get: (id) => api.get(`/api/guesthouse/warehouse/commandes/${id}/`),
      create: (d) => api.post('/api/guesthouse/warehouse/commandes/', d),
      agir: (id, action, d) => api.post(`/api/guesthouse/warehouse/commandes/${id}/${action}/`, d || {}),
      joindre: (id, fichier) => { const f = new FormData(); f.append('fichier', fichier); return api.post(`/api/guesthouse/warehouse/commandes/${id}/joindre/`, f) },
      piece: (id, piece) => api.get(`/api/guesthouse/warehouse/commandes/${id}/pieces/${piece}/`, { responseType: 'blob' }),
    },
    // Lot 1b : demandes de sortie et de correction, fonctions de chacun
    demandes: {
      list: (p) => api.get('/api/guesthouse/warehouse/demandes/', { params: p }),
      get: (id) => api.get(`/api/guesthouse/warehouse/demandes/${id}/`),
      create: (d) => api.post('/api/guesthouse/warehouse/demandes/', d),
      agir: (id, action, d) => api.post(`/api/guesthouse/warehouse/demandes/${id}/${action}/`, d || {}),
    },
    fonctions: {
      get: (q) => api.get('/api/guesthouse/warehouse/fonctions/', { params: { q } }),
      tous: () => api.get('/api/guesthouse/warehouse/fonctions/', { params: { tous: 1 } }),
      poser: (user, fonctions) => api.post('/api/guesthouse/warehouse/fonctions/', { user, fonctions }),
      personnes: (n) => api.post('/api/guesthouse/warehouse/fonctions/', { personnes_sortie: n }),
      demarrage: (termine) => api.post('/api/guesthouse/warehouse/fonctions/', { demarrage_termine: termine }),
    },
  },
  sorties: { ...ghCrud('sorties'),
    itineraire: (de, vers) => api.get('/api/guesthouse/sorties/itineraire/', { params: { de: de.join(','), vers: vers.join(',') } }),
    autour: (de) => api.post('/api/guesthouse/sorties/autour/', { de: de.join(',') }, { timeout: 70000 }),
    chercher: (q, de) => api.post('/api/guesthouse/sorties/chercher/', { q, ...(de ? { de: de.join(',') } : {}) }),
    actualiser: () => api.post('/api/guesthouse/sorties/actualiser/', {}, { timeout: 120000 }),
    recevoir: (d) => api.post('/api/guesthouse/sorties/recevoir/', d, { timeout: 120000 }),
  },
  occupations: { ...ghCrud('occupations'),
    preparee: (id, fait) => api.post(`/api/guesthouse/occupations/${id}/preparee/`, { preparee: fait }),
    arriver: (id, date, reaffectation) => api.post(`/api/guesthouse/occupations/${id}/arriver/`, { date, reaffectation }),
    partir: (id, d) => api.post(`/api/guesthouse/occupations/${id}/partir/`, d),      // { date, vers, destination, vol }
    suite: id => api.get(`/api/guesthouse/occupations/${id}/destination/`),
    preciser: (id, d) => api.post(`/api/guesthouse/occupations/${id}/destination/`, d),
  },
}

export const adminApi = {
  users: () => api.get('/api/admin/users/'),
  toggleActive: (id) => api.post(`/api/admin/users/${id}/toggle-active/`),
  deleteUser: (id) => api.delete(`/api/admin/users/${id}/delete/`),
  assignRole: (id, role) => api.post(`/api/admin/users/${id}/role/`, {role}),
}

// ── Paramétrage ──
// Paramètres (≈ 26 Ko) : demandés par 7 composants à l'ouverture (nom de l'appli, motifs, bar…) →
// 2 à 3 fois le même téléchargement par page (04/12/2026). Une seule requête partagée pendant 60 s,
// oubliée dès qu'on enregistre. Chaque appelant reçoit sa propre copie (aucun effet de bord).
let _paramsPromesse = null, _paramsDate = 0
// « 🗣️ Donner mon avis » (phase pilote) : tout connecté envoie, les admins lisent dans Diagnostic
export const avisPilote = {
  envoyer: (d) => api.post('/api/avis-pilote/', d),
  liste: () => api.get('/api/avis-pilote/'),
  traiter: (id, traite = true) => api.post(`/api/avis-pilote/${id}/traiter/`, { traite }),
}

export const parametres = {
  list: () => {
    if (!_paramsPromesse || Date.now() - _paramsDate > 60000) {
      _paramsDate = Date.now()
      _paramsPromesse = api.get('/api/parametres/').catch(e => { _paramsPromesse = null; throw e })
    }
    return _paramsPromesse.then(r => ({ ...r, data: JSON.parse(JSON.stringify(r.data)) }))
  },
  save: (parametres) => { _paramsPromesse = null; return api.post('/api/parametres/sauver/', { parametres }).finally(() => { _paramsPromesse = null }) },
}

// Cache court : Layout ET useReadOnly (à chaque changement de page)
// interrogeaient /api/roles/ - une seule requête partagée pendant 5 min.
let _rolesCache = null
export const rolesAPI = {
  listCached: () => {
    if (!_rolesCache || Date.now() - _rolesCache.t > 5 * 60000) {
      _rolesCache = { t: Date.now(), p: api.get('/api/roles/').catch(e => { _rolesCache = null; throw e }) }
    }
    return _rolesCache.p
  },
  list:   ()      => api.get('/api/roles/'),
  create: (d)     => api.post('/api/roles/', d),
  update: (id, d) => api.patch(`/api/roles/${id}/`, d),
  delete: (id)    => api.delete(`/api/roles/${id}/`),
}

export const pushAPI = {
  cle: () => api.get('/api/push/cle/'),
  abonner: (subscription) => api.post('/api/push/abonner/', { subscription }),
  desabonner: (endpoint) => api.post('/api/push/desabonner/', { endpoint }),
  test: () => api.post('/api/push/test/'),
  // Push natif (app Capacitor Android/iOS, jeton FCM) — distinct du Web Push ci-dessus.
  enregistrerTokenNatif: (token, plateforme) => api.post('/api/push/token-natif/', { token, plateforme }),
  retirerTokenNatif: (token) => api.post('/api/push/token-natif/retirer/', { token }),
}

export const analyticsAPI = { get: (jours = 30) => api.get('/api/analytics/', { params: { jours } }) }

export const rapportsPlanifiesAPI = {
  list:   ()      => api.get('/api/rapports-planifies/'),
  create: (d)     => api.post('/api/rapports-planifies/', d),
  update: (id, d) => api.patch(`/api/rapports-planifies/${id}/`, d),
  delete: (id)    => api.delete(`/api/rapports-planifies/${id}/`),
  types:  ()      => api.get('/api/rapports-planifies/types/'),
  envoyer:(id)    => api.post(`/api/rapports-planifies/${id}/envoyer/`),
  apercu: (id)    => api.get(`/api/rapports-planifies/${id}/apercu/`),
  instantane: (params) => api.get('/api/rapports-planifies/instantane/', { params }),
  envoyerInstantane: (d) => api.post('/api/rapports-planifies/envoyer_instantane/', d),
}

// ── Mot de passe ──
export const password = {
  // Le serveur déconnecte les AUTRES appareils et renvoie de nouveaux jetons pour celui-ci :
  // les enregistrer, sinon cet appareil serait déconnecté à son tour à la requête suivante.
  change: (d) => api.post('/api/change-password/', d).then(r => {
    try {
      if (r.data?.access) localStorage.setItem('access_token', r.data.access)
      if (r.data?.refresh) localStorage.setItem('refresh_token', r.data.refresh)
    } catch { /* ignore */ }
    return r
  }),
  resetUser: (id, pwd) => api.post(`/api/reset-password/${id}/`, { mot_de_passe: pwd }),
}

// ── Import CSV Personnel ──
export const importCSV = (file) => {
  const fd = new FormData()
  fd.append('file', file)
  return api.post('/api/personnel/import_csv/', fd, {
    headers: { 'Content-Type': 'multipart/form-data' }
  })
}
export const boutique = {
  articles:        (p)        => api.get('/api/boutique/articles/', {params:p}),
  createArticle:   (d)        => api.post('/api/boutique/articles/', d),
  updateArticle:   (id,d)     => api.patch(`/api/boutique/articles/${id}/`, d),
  deleteArticle:   (id)       => api.delete(`/api/boutique/articles/${id}/`),
  consommations:   (p)        => api.get('/api/boutique/consommations/', {params:p}),
  addConso:        (d)        => api.post('/api/boutique/consommations/', d),
  statsJour:       ()         => api.get('/api/boutique/consommations/stats_jour/'),
  // Bons de caisse
  bons:            (p)        => api.get('/api/boutique/bons/', {params:p}),
  soldePersonnel:  (pid)      => api.get('/api/boutique/bons/solde_personnel/', {params:{personnel_id:pid}}),
  crediterPersonnel:(d)       => api.post('/api/boutique/bons/crediter/', d),
  crediterTous:    (d)        => api.post('/api/boutique/bons/crediter_tous/', d),
  rembourserBon:   (id, d)    => api.post(`/api/boutique/bons/${id}/rembourser/`, d),
  historiqueRemboursements: (id) => api.get(`/api/boutique/bons/${id}/remboursements/`),
  // Stock management
  updateStock:     (id,d)     => api.post(`/api/boutique/articles/${id}/ajuster_stock/`, d),
  alertesStock:    (p)        => api.get('/api/boutique/articles/alertes_stock/', {params:p}),
  mouvements:      (p)        => api.get('/api/boutique/articles/mouvements/', {params:p}),   // suivi du Warehouse
  // Liste des achats (CSV / Excel) → entrées de stock ; confirmer=false → aperçu (17/12/2026)
  importAchats:    (fichier, confirmer) => { const f = new FormData(); f.append('fichier', fichier); f.append('confirmer', confirmer ? '1' : '0'); return api.post('/api/boutique/articles/import-achats/', f) },
  // Analyses
  analyses:        (p)        => api.get('/api/boutique/consommations/analyses/', {params:p}),
}

export const plaintes = {
  list: (params) => api.get('/api/plaintes/', {params}),
  get: (id) => api.get(`/api/plaintes/${id}/`),
  creer: (d) => api.post('/api/plaintes/', d),
  creerPourOccupant: (d) => api.post('/api/plaintes/creer_pour_occupant/', d),
  // Modification/suppression : le ModelViewSet DRF expose deja PATCH/DELETE
  // sur /api/plaintes/<id>/ (get_queryset scope deja l'acces : admin = tout,
  // occupant = ses propres plaintes uniquement) - pas de route a inventer.
  modifier: (id, d) => api.patch(`/api/plaintes/${id}/`, d),
  supprimer: (id) => api.delete(`/api/plaintes/${id}/`),
  qualifier: (id, d) => api.post(`/api/plaintes/${id}/qualifier/`, d),
  affecter: (id, d) => api.post(`/api/plaintes/${id}/affecter/`, d),
  retirer: (id) => api.post(`/api/plaintes/${id}/retirer/`, {}),
  agents: (params) => api.get('/api/plaintes/agents/', {params}),
  chronologie: (id) => api.get(`/api/plaintes/${id}/chronologie/`),
  demarrer: (id) => api.post(`/api/plaintes/${id}/demarrer/`, {}),
  prendreEnCharge: (id) => api.post(`/api/plaintes/${id}/prendre_en_charge/`, {}),
  mettreEnAttente: (id, motif_attente) => api.post(`/api/plaintes/${id}/mettre_en_attente/`, {motif_attente}),
  resoudre: (id, d) => api.post(`/api/plaintes/${id}/resoudre/`, d),
  confirmer: (id, resolu, motif) => api.post(`/api/plaintes/${id}/confirmer/`, {resolu, motif}),
  rejeter: (id, motif) => api.post(`/api/plaintes/${id}/rejeter/`, {motif}),
  cloturer: (id, motif) => api.post(`/api/plaintes/${id}/cloturer/`, {motif}),
  dashboard: (params) => api.get('/api/plaintes/dashboard/', {params}),
  exportCsv: (params) => `${BASE}/api/plaintes/export_csv/?${new URLSearchParams(params).toString()}`,
}
export const plaintesCategories = {
  list: (params) => api.get('/api/plaintes-categories/', {params}),
  create: (d) => api.post('/api/plaintes-categories/', d),
  update: (id, d) => api.patch(`/api/plaintes-categories/${id}/`, d),
  delete: (id) => api.delete(`/api/plaintes-categories/${id}/`),
}
export const controlesChambre = {
  list: (params) => api.get('/api/controles-chambre/', {params}),
  creer: (d) => api.post('/api/controles-chambre/', d),
}

export const departementsAPI = {
  list:   ()      => api.get('/api/departements/'),
  create: (d)     => api.post('/api/departements/', d),
  update: (id, d) => api.patch(`/api/departements/${id}/`, d),
  delete: (id)    => api.delete(`/api/departements/${id}/`),
}
export const entreprisesAPI = {
  list:   ()      => api.get('/api/entreprises/'),
  create: (d)     => api.post('/api/entreprises/', d),
  update: (id, d) => api.patch(`/api/entreprises/${id}/`, d),
  delete: (id)    => api.delete(`/api/entreprises/${id}/`),
}

export const technicien = {
  tableau: (technicienId) => api.get('/api/technicien/tableau/', {params: technicienId ? {technicien_id: technicienId} : {}}),
  assignations: () => api.get('/api/technicien/assignations/'),
}

export const inductionCamp = {
  statut: () => api.get('/api/induction-camp/statut/'),
  resume: () => api.get('/api/induction-camp/resume/'),
  exempter: (personnel_ids, motif) => api.post('/api/induction-camp/exempter/', { personnel_ids, motif }),
  retirerExemption: (personnel_ids) => api.post('/api/induction-camp/retirer_exemption/', { personnel_ids }),
  export: (params) => api.get('/api/induction-camp/export/', { params, responseType: 'blob' }),
}

// SOS : appel à l'aide depuis le téléphone (evenements/sos_views.py)
export const sos = {
  liste: () => api.get('/api/sos/'),
  envoyer: (donnees) => api.post('/api/sos/', donnees),
  priseEnCharge: (id, action = 'prendre') => api.post(`/api/sos/${id}/prise-en-charge/`, { action }),
  position: (id, donnees) => api.post(`/api/sos/${id}/position/`, donnees),   // suivi en direct
  positionSecours: (id, donnees) => api.post(`/api/sos/${id}/position-secours/`, donnees),   // secouriste guidé dans l'appli
}

// Sauvegardes automatiques (accounts/sauvegardes_views.py) — admin
export const sauvegardes = {
  etat: () => api.get('/api/sauvegardes/'),
  maintenant: () => api.post('/api/sauvegardes/'),
  urlTelechargement: (fichier) => withToken(`${BASE}/api/sauvegardes/${encodeURIComponent(fichier)}/telecharger/`),
}

// Passage en production : effacer plaintes, maintenance, événements passés — ADMIN seulement
export const passageProduction = {
  etat: () => api.get('/api/admin/vider-avant-production/'),
  effacer: (confirmation) => api.post('/api/admin/vider-avant-production/', { confirmation }),
}

// Ressources du serveur (disque / RAM / prévision) — admin, écran Diagnostic
export const ressourcesServeur = { etat: () => api.get('/api/serveur/ressources/') }

// Tutos vidéo (page Guides) : officiels (HyperFrames) + vidéos déposées par les admins
export const tutos = {
  officiels: () => api.get('/api/tutos-officiels/'),
  liste: () => api.get('/api/tutos/'),
  deposer: (formData, onUploadProgress) => api.post('/api/tutos/', formData, { headers: { 'Content-Type': 'multipart/form-data' }, timeout: 0, onUploadProgress }),
  supprimer: (id) => api.delete(`/api/tutos/${id}/`),
}
