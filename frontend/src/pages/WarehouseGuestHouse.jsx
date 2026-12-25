// Entrepôt de la Guest House (refait le 23/12/2026, Edgar : « le warehouse ne ressemble pas à quelque chose de
// professionnel »). Stock SÉPARÉ du bar du camp : catalogue avec niveau et seuil, liste à commander imprimable, fiche
// article avec courbe de stock, journal, import des achats. Le stock ne change que par un mouvement
// (serveur : guesthouse/warehouse.py) ; une sortie ou une correction passe par une DEMANDE validée par quelqu'un d'autre
// (lot 1b, components/guesthouse/DemandesStock.jsx). Boutons selon profile.droits_warehouse. Valeurs au coût moyen pondéré (serveur : guesthouse/valorisation.py), jamais estimées.
import React, { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { useStore } from '../store'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { groupeDe, groupesWarehouse } from '../utils/ongletsWarehouse'
import { droitsWarehouse } from '../constants/roleNav'
import { guesthouseAPI } from '../api'
import { toast, confirmDialog } from '../toast'
import ImportTableau from '../components/ImportTableau'
import { Badge, Btn, C, Champ, Fenetre, Ico, messageErreur, STYLE_GH, telechargerCsv, useEtroit, useTranche } from '../components/guesthouse/ui'
import { ChampsLot } from '../components/guesthouse/Lots'
import { aFaire, Demandes, FicheDemande, FormDemande } from '../components/guesthouse/DemandesStock'
import { imprimerHtml } from '../utils/impression'
import { feuilleEtiquettes } from '../utils/etiquettes'
import { aCommander, autonomie, convertir, courbeStock, dans, disponible, enConditionnement, enNombre, etatArticle, nouvelleCle, pourCible, quantiteValable, stockApres, unite, valeurStock } from '../utils/entrepot'

const W = guesthouseAPI.warehouse
const nombre = n => Number(n || 0).toLocaleString('fr-FR')
const fcfa = n => `${nombre(Math.round(n || 0))} FCFA`
const nb = (n, mot) => `${nombre(n)} ${mot}${n > 1 ? 's' : ''}`
const jour = d => new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
const quand = d => new Date(d).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const date = d => (d ? new Date(d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }) : '—')
const html = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
const MOTIFS_ENTREE = [['don', 'Don ou dotation'], ['retour', 'Retour en stock'], ['autre', 'Autre']]
const TYPES = [['entree', 'Entrée', 'entree'], ['sortie', 'Sortie', 'sortie'], ['correction', 'Inventaire', 'compter'], ['transfert', 'Transfert', 'depart']]
const ETAT = { epuise: ['rouge', 'Épuisé'], bas: ['ambre', 'Stock bas'], ok: ['vert', 'En stock'], retire: ['gris', 'Retiré'] }
// Achats (lot 2a) : chargés seulement quand on les ouvre
const Rangement = lazy(() => import('../components/guesthouse/ParametrageWarehouse').then(m => ({ default: m.Rangement })))
const morceau = nom => lazy(() => import('../components/guesthouse/Achats').then(m => ({ default: m[nom] })))
const Inventaires = lazy(() => import('../components/guesthouse/Inventaires')), Synthese = lazy(() => import('../components/guesthouse/SyntheseWarehouse')), LecteurQR = lazy(() => import('../components/guesthouse/LecteurQR'))
const Chambres = lazy(() => import('../components/guesthouse/Chambres')), Lots = lazy(() => import('../components/guesthouse/Lots')), Biens = lazy(() => import('../components/guesthouse/Biens'))
const Achats = morceau('default'), FormAchat = morceau('FormAchat'), FicheAchat = morceau('FicheAchat'), FicheCommande = morceau('FicheCommande')
const NOUVEAU = { nom: '', categorie: '', unite: 'unité', fractionnable: false, reference: '', seuil_alerte: '', stock_initial: '', description: '', actif: true, conditionnements: [], emplacement: '', stock_cible: '', delai_appro: '', fournisseur_habituel: '', par_lot: false, alerte_peremption: '', conservation: '' }

const STYLE = `
.wh-chiffres { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); padding: 0; margin-bottom: 16px; }
.wh-chiffres > div { padding: 15px 18px; border-left: 1px solid ${C.filet}; min-width: 0; }
.wh-chiffres > div:first-child { border-left: 0; }
@media (max-width: 899px) { .wh-chiffres { grid-template-columns: repeat(2, minmax(0, 1fr)); } .wh-chiffres > div:nth-child(odd) { border-left: 0; } .wh-chiffres > div:nth-child(n+3) { border-top: 1px solid ${C.filet}; } }
.wh-onglets { display: flex; gap: 22px; border-bottom: 1px solid ${C.filet}; margin-bottom: 16px; overflow-x: auto; scrollbar-width: none; }
.wh-onglets button { flex-shrink: 0; display: inline-flex; align-items: center; gap: 7px; min-height: 44px; padding: 0 2px; border: 0; border-bottom: 2px solid transparent; margin-bottom: -1px; background: none; color: ${C.doux};
  font: inherit; font-weight: 600; cursor: pointer; white-space: nowrap; transition: color .15s ease-out, border-color .15s ease-out; }
.wh-onglets button[aria-selected=true] { color: ${C.marque}; border-color: ${C.marque}; }
.wh-filtres { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; padding: 14px 16px; border-bottom: 1px solid ${C.filet}; }
.wh-actions { display: grid; grid-template-columns: repeat(2, minmax(104px, 1fr)); gap: 6px; justify-content: end; }
.wh-nom { border: 0; background: none; padding: 0; font: inherit; font-weight: 600; color: ${C.encre}; cursor: pointer; text-align: left; overflow-wrap: anywhere; }
@media (hover: hover) and (pointer: fine) { .wh-nom:hover { color: ${C.marque}; text-decoration: underline; } }
`

/** Étiquettes QR à coller sur les étagères : 200 au plus par feuille d'impression. */
const etiqueter = articles => W.etiquettesArticles(articles.slice(0, 200).map(a => a.id)).then(r => feuilleEtiquettes(r.data)).catch(e => toast.error(messageErreur(e)))

/** Niveau : quantité, barre et repère du seuil. L'échelle va jusqu'à trois fois le seuil (ou au stock s'il est plus haut). */
function Niveau({ a, large }) {
  const e = etatArticle(a), couleur = e === 'epuise' ? C.rouge : e === 'bas' ? '#c67a00' : C.vert
  const dispo = disponible(a), max = Math.max(dispo, a.seuil_alerte * 3, 1)
  return (
    <div style={{ minWidth: large ? 0 : 130 }}>
      <div className="ghx-num"><b style={{ fontSize: large ? 28 : 15, color: e === 'epuise' ? C.rouge : C.encre }}>{nombre(a.stock)}</b> <span className="ghx-doux">{unite(a.stock, a.unite)}{a.reserve > 0 ? `, dont ${nombre(a.reserve)} réservé${a.reserve >= 2 ? 's' : ''}` : ''}</span></div>
      {a.suivis && <div className="ghx-doux ghx-num">Suivis à l'unité : {nombre(a.suivis.disponibles)} en magasin sur {nombre(a.suivis.total)}</div>}
      {a.inutilisable > 0 && <div className="ghx-num" style={{ color: C.rouge, fontSize: 13 }}>dont {nombre(a.inutilisable)} périmé ou isolé</div>}
      {a.seuil_alerte > 0 && (
        <div role="img" aria-label={`Disponible ${dispo}, seuil d'alerte ${a.seuil_alerte}`} style={{ position: 'relative', height: large ? 8 : 5, borderRadius: 99, background: '#e8efec', marginTop: 5 }}>
          <div style={{ position: 'absolute', inset: 0, borderRadius: 99, background: couleur, clipPath: `inset(0 ${100 - Math.max(0, Math.min(100, (dispo / max) * 100))}% 0 0 round 99px)` }} />
          <div style={{ position: 'absolute', top: -3, bottom: -3, left: `${(a.seuil_alerte / max) * 100}%`, width: 2, background: C.encre, borderRadius: 2 }} />
        </div>)}
    </div>
  )
}
const Etat = ({ a }) => { const [ton, l] = ETAT[etatArticle(a)]; return <Badge ton={ton}>{l}</Badge> }

// Dernière liste reçue : affichée tout de suite au retour sur la page, puis mise à jour
let memoire = {}

// Vues que l'adresse peut ouvrir (?vue=…) ; une vue que le compte n'a pas retombe sur la première section
const VUES = ['stock', 'commander', 'mouvements', 'rangement', 'demandes', 'achats', 'chambres', 'objets', 'lots', 'inventaires', 'synthese']

export default function WarehouseGuestHouse() {
  const { user } = useStore(), demarre = !!user?.profile?.warehouse_demarrage_termine      // démarrage terminé : plus d'import ni de stock initial
  const mobile = useEtroit(999), naviguer = useNavigate()
  const [params, setParams] = useSearchParams(), [commandes, setCommandes] = useState([])
  const [vueChoisie, setVue] = useState(() => (params.get('demande') ? 'demandes' : params.get('achat') || params.get('commande') ? 'achats' : params.get('reforme') || params.get('objet') ? 'objets' : params.get('preparation') ? 'chambres' : params.get('inventaire') ? 'inventaires' : VUES.includes(params.get('vue')) ? params.get('vue') : 'stock'))
  const [scan, setScan] = useState(false)
  const [demandes, setDemandes] = useState(null)  // demandes en cours
  const [demande, setDemande] = useState(null)    // demande en cours de saisie
  const [achats, setAchats] = useState(null), [achat, setAchat] = useState(null)   // demandes d'achat en cours ; celle en cours de saisie
  const [articles, setArticles] = useState(() => (memoire.compte === user?.id ? memoire.articles : null))
  const [categories, setCategories] = useState([])
  const [filtre, setFiltre] = useState({ q: '', cat: '', etat: '' })
  const [form, setForm] = useState(null)
  const [mvt, setMvt] = useState(null)
  const [lieux, setLieux] = useState([])          // emplacements en service
  const [transfert, setTransfert] = useState(null)
  const [annule, setAnnule] = useState(null)      // mouvement à annuler
  const [fiche, setFiche] = useState(null)        // id de l'article ouvert
  const [version, setVersion] = useState(0)

  const charger = useCallback(() => {
    W.articles.list().then(r => { memoire = { compte: user?.id, articles: r.data }; setArticles(r.data) }).catch(e => { setArticles(a => a || []); toast.error(messageErreur(e)) })
    W.articles.categories().then(r => setCategories(r.data)).catch(() => {})
    W.emplacements.list().then(r => setLieux(r.data.filter(l => l.actif))).catch(() => {})
    W.demandes.list({ ouvertes: 1 }).then(r => setDemandes(r.data)).catch(() => setDemandes(d => d || []))
    W.achats.list({ ouvertes: 1 }).then(r => setAchats(r.data)).catch(() => setAchats(d => d || []))
    if ([...droitsWarehouse(user)].some(d => d !== 'demander')) W.commandes.list({ ouvertes: 1 }).then(r => setCommandes(r.data)).catch(() => {})
    setVersion(v => v + 1)
  }, [user?.id])
  const droits = droitsWarehouse(user), autorise = droits.size > 0, voitTout = [...droits].some(d => d !== 'demander')
  // Demande ouverte par l'adresse (?demande=12, lien des notifications)
  const ouverte = Number(params.get('demande')) || null, ouvrirDemande = id => setParams(id ? { demande: id } : {}, { replace: true })
  const achatOuvert = Number(params.get('achat')) || null, commandeOuverte = Number(params.get('commande')) || null, ouvrir = (k, id) => setParams(id ? { [k]: id } : {}, { replace: true })
  useEffect(() => { if (achatOuvert || commandeOuverte) setVue('achats') }, [achatOuvert, commandeOuverte])
  const suivi = params.get('reforme') || params.get('objet')
  useEffect(() => { if (suivi) setVue('objets') }, [suivi])
  const inventaire = Number(params.get('inventaire')) || null
  useEffect(() => { if (inventaire) setVue('inventaires') }, [inventaire])
  useEffect(() => { if (autorise) charger() }, [autorise, charger])
  useEffect(() => { if (ouverte) setVue('demandes') }, [ouverte])
  if (!autorise) return <div style={{ padding: 24 }}>Votre compte n'a pas de fonction dans le warehouse de la Guest House.</div>

  const tous = articles || [], actifs = tous.filter(a => a.actif), manque = aCommander(actifs), valeur = valeurStock(tous)
  const ouvert = tous.find(a => a.id === fiche)
  const groupes = groupesWarehouse(droits, { commander: manque.length, demandes: (demandes || []).filter(aFaire).length,
    achats: (achats || []).filter(d => d.actions.includes('valider') || d.actions.includes('commander')).length + commandes.filter(c => c.actions.length).length }, demarre)
  const vue = groupes.some(g => g.vues.some(v => v[0] === vueChoisie)) ? vueChoisie : 'stock', groupe = groupeDe(groupes, vue)
  const demander = droits.has('demander') ? (genre, article) => setDemande({ genre, lignes: article ? [{ article }] : [] }) : null
  const acheter = droits.has('demander') ? lignes => setAchat({ lignes }) : null
  const entrer = droits.has('gerer') ? article => setMvt({ article }) : null, nouveau = droits.has('gerer') ? () => setForm(NOUVEAU) : null
  const modifier = droits.has('gerer') ? a => setForm({ ...a }) : null
  const supprimer = droits.has('gerer') ? async a => { if (await supprimerArticle(a)) { setFiche(null); charger() } } : null
  const remettre = droits.has('gerer') ? async a => { try { await W.articles.update(a.id, { actif: true }); toast.success(`${a.nom} est de nouveau au catalogue.`); charger() } catch (e) { toast.error(messageErreur(e)) } } : null
  const deplacer = (droits.has('gerer') || droits.has('delivrer')) && lieux.length > 1 ? setTransfert : null
  // Étiquette lue : un article ouvre sa fiche, un objet suivi à l'unité ouvre la sienne
  const lu = async code => {
    const c = code.toUpperCase(), a = tous.find(x => x.code?.toUpperCase() === c)
    if (a) { setScan(false); setFiche(a.id); return null }
    if (voitTout && /^(LG|EQ|MB)-\d+$/.test(c)) try { const b = (await W.biens.list()).data.biens.find(x => x.code === c); if (b) { setScan(false); ouvrir('objet', b.id); return null } } catch (e) { return { ok: false, message: messageErreur(e) } }
    return { ok: false, message: `Code « ${code.slice(0, 40)} » inconnu dans le warehouse.` }
  }
  const annulable = droits.has('valider') ? setAnnule : null
  const cases = [
    ['Articles au catalogue', nombre(actifs.length), nb(new Set(actifs.map(a => a.categorie).filter(Boolean)).size, 'catégorie')],
    ['À commander', nombre(manque.length), manque.length ? `dont ${nb(manque.filter(a => a.stock <= 0).length, 'épuisé')}` : 'aucun article sous son seuil', manque.length ? C.rouge : null],
    ['Valeur du stock', fcfa(valeur.total), valeur.sansPrix ? `${nb(valeur.sansPrix, 'article')} sans prix, non compté${valeur.sansPrix > 1 ? 's' : ''}` : 'au coût moyen'],
    ['Articles sortis sur 30 jours', nombre(actifs.filter(a => a.sorties_30j > 0).length), `sur ${nombre(actifs.length)}`],
  ]
  return (
    <div data-trad="stock" className="ghx">
      <style>{STYLE_GH + STYLE}</style>
      <header className="ghx-tete" style={{ marginBottom: 18 }}>
        <div style={{ flex: '1 1 220px' }}><h1>Warehouse</h1><div className="ghx-doux" style={{ marginTop: 3 }}>Entrepôt de la Guest House, séparé du bar du camp</div></div>
        <div className="ghx-actions"><Btn ico="chercher" onClick={() => setScan(true)} disabled={!articles}>Scanner</Btn><Btn ico="coche" onClick={() => setVue('inventaires')}>Inventaire</Btn>{nouveau && <Btn ico="plus" onClick={nouveau}>Ajouter un article</Btn>}{entrer && <Btn ico="entree" onClick={() => entrer('')} disabled={!actifs.length}>Entrée</Btn>}
        {demander && <Btn genre="plein" ico="sortie" onClick={() => demander('sortie')} disabled={!actifs.length}>Demander une sortie</Btn>}</div>
      </header>

      {voitTout && <section className="ghx-carte wh-chiffres" aria-label="Résumé du stock">
        {cases.map(([l, v, s, c]) => (
          <div key={l}><div style={{ fontSize: 13, color: C.doux, fontWeight: 600 }}>{l}</div>
            <div className="ghx-num" style={{ fontSize: mobile ? 19 : 24, fontWeight: 700, lineHeight: 1.35, letterSpacing: '-.01em', color: c || C.encre, overflowWrap: 'anywhere' }}>{articles ? v : '…'}</div>
            <div className="ghx-doux" style={{ fontSize: 12.5 }}>{articles ? s : ''}</div></div>))}
      </section>}

      <div role="tablist" aria-label="Sections du warehouse" className="wh-onglets" onKeyDown={e => {
        const pas = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (!pas) return
        const i = (groupes.indexOf(groupe) + pas + groupes.length) % groupes.length
        setVue(groupes[i].vues[0][0]); e.currentTarget.children[i].focus()
      }}>
        {groupes.map(g => { const n = g.vues.reduce((t, v) => t + (v[2] || 0), 0); return <button key={g.code} type="button" role="tab" aria-selected={g === groupe} tabIndex={g === groupe ? 0 : -1} onClick={() => g !== groupe && setVue(g.vues[0][0])}>{g.libelle}{n > 0 && <Badge ton={g.code === 'stock' ? 'rouge' : 'marque'}>{n}</Badge>}</button> })}
      </div>
      {groupe.vues.length > 1 && <div role="group" aria-label={groupe.libelle} style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 14 }}>{groupe.vues.map(([k, l, n]) => <Btn key={k} petit aria-pressed={vue === k} onClick={() => setVue(k)}>{l}{n > 0 && <span className="ghx-num" style={{ color: C.rouge }}>{n}</span>}</Btn>)}</div>}

      {vue === 'stock' && <Stock {...{ articles, categories, lieux, filtre, setFiltre, mobile, manque, onFiche: setFiche, entrer, demander, modifier, supprimer, remettre, onNouveau: nouveau, onImporter: demarre ? null : () => setVue('import') }} />}
      {vue === 'demandes' && <Demandes ouvertes={demandes} version={version} onOuvrir={ouvrirDemande} onNouvelle={demander && actifs.length ? () => demander('sortie') : null} />}
      {vue === 'achats' && <Suspense fallback={<div role="status" className="ghx-doux">Chargement…</div>}><Achats commandesAFaire={commandes.some(c => c.actions.length)} droits={droits} articles={actifs} demandes={achats} version={version} onChange={charger} onNouvelle={acheter && actifs.length ? () => acheter([]) : null} onAchat={id => ouvrir('achat', id)} onCommande={id => ouvrir('commande', id)} /></Suspense>}
      {vue === 'objets' && <Suspense fallback={<div role="status" className="ghx-doux">Chargement…</div>}><Biens droits={droits} articles={actifs} lieux={lieux} reforme={Number(params.get('reforme')) || null} objet={Number(params.get('objet')) || null} onOuvrir={id => ouvrir('objet', id)} onChange={charger} /></Suspense>}
      {vue === 'synthese' && voitTout && <Suspense fallback={<div role="status" className="ghx-doux">Chargement…</div>}><Synthese version={version} onVue={setVue} onInventaire={id => ouvrir('inventaire', id)} /></Suspense>}
      {vue === 'inventaires' && <Suspense fallback={<div role="status" className="ghx-doux">Chargement…</div>}><Inventaires droits={droits} articles={actifs} lieux={lieux} version={version} inventaire={inventaire} onOuvrir={id => ouvrir('inventaire', id)} onChange={charger} /></Suspense>}
      {scan && <Suspense fallback={null}><LecteurQR sous="Article ou objet du warehouse" onCode={lu} onClose={() => setScan(false)} /></Suspense>}
      {vue === 'chambres' && <Suspense fallback={<div role="status" className="ghx-doux">Chargement…</div>}><Chambres droits={droits} articles={actifs} version={version} preparation={Number(params.get('preparation')) || null} onOuvrir={id => ouvrir('preparation', id)} onDemande={ouvrirDemande} onChange={charger} /></Suspense>}
      {vue === 'lots' && <Suspense fallback={<div role="status" className="ghx-doux">Chargement…</div>}><Lots droits={droits} articles={actifs} onChange={charger} onParametrer={() => naviguer('/parametrage?onglet=gh-warehouse')} onDetruire={demander ? l => setDemande({ genre: 'sortie', motif: 'perte', destination: 'Destruction', justification: `Lot ${l.code}, ${l.etat === 'perime' ? 'périmé' : l.raison || 'à détruire'}`, lignes: [{ article: l.article, lot: l.id, lot_code: l.code, quantite: l.quantite }] }) : null} /></Suspense>}
      {vue === 'commander' && <Commander onAcheter={acheter} articles={manque} pret={!!articles} mobile={mobile} onFiche={setFiche} />}
      {vue === 'mouvements' && <Journal lieux={lieux} articles={tous} mobile={mobile} version={version} onAnnuler={annulable} />}
      {vue === 'rangement' && droits.has('gerer') && <Suspense fallback={<div role="status" className="ghx-doux">Chargement…</div>}><Rangement onChange={charger} /></Suspense>}
      {vue === 'import' && !demarre && (
        <ImportTableau titre="Importer la liste des achats"
          aide={<>Une ligne par achat : <b>Article</b> et <b>Quantité</b>, et si vous les avez : Prix d'achat, Fournisseur, Date, Référence, Catégorie, Unité, Emplacement.
            Une quantité en cartons est convertie si le conditionnement est dans la fiche de l'article. Chaque ligne devient une entrée en stock, à sa date d'achat. Un article inconnu est ajouté au catalogue. Un achat déjà enregistré n'est pas compté une seconde fois.</>}
          modele={{ nom: 'modele_achats_entrepot_guest_house.csv', lignes: [['Article', 'Quantité', "Prix d'achat", 'Fournisseur', 'Date', 'Référence', 'Catégorie', 'Unité'], ['Savon liquide 1 L', '10', '1500', '', '', '', 'Hygiène', 'bouteille']] }}
          colonnes={[{ cle: 'article', label: 'Article', rendu: l => <>{l.article}{l.deja ? <b style={{ color: C.doux }}> · déjà enregistré, laissé de côté</b> : l.nouveau ? <b style={{ color: l.proche ? C.ambre : C.vert }}> · nouvel article{l.proche ? `, ressemble à « ${l.proche} »` : ''}</b> : null}</> },
            { cle: 'quantite', label: 'Quantité', rendu: l => <>{nombre(l.quantite)}{l.conversion && <span style={{ color: C.doux }}> ({l.conversion})</span>}</> }, ...(lieux.length > 1 ? [{ cle: 'emplacement', label: 'Emplacement' }] : []), { cle: 'prix_achat', label: "Prix à l'unité", rendu: l => (l.prix_achat != null ? fcfa(l.prix_achat) : '—') },
            { cle: 'fournisseur', label: 'Fournisseur' }, { cle: 'date', label: 'Date' }, { cle: 'reference', label: 'Référence' }]}
          envoyer={(f, confirmer) => W.articles.importAchats(f, confirmer)}
          resume={r => `${r.resume.deja ? `${r.resume.deja} ligne(s) déjà enregistrée(s), laissée(s) de côté · ` : ''}${r.resume.achats} achat(s), ${r.resume.unites} unité(s)${r.resume.articles_crees ? `, ${r.resume.articles_crees} article(s) ${r.importe ? 'créé(s)' : 'à créer'}` : ''}${r.resume.valeur ? ` · ${fcfa(r.resume.valeur)}` : ''}`}
          onImporte={charger} />
      )}

      {ouvert && <FicheArticle a={ouvert} version={version} lieux={lieux} deplacer={deplacer} journal={voitTout} onClose={() => setFiche(null)} entrer={entrer} demander={demander} {...{ modifier, supprimer, remettre }} onAnnuler={annulable} />}
      {ouverte && <FicheDemande key={ouverte} id={ouverte} onClose={() => ouvrirDemande(null)} onChange={charger} onModifier={d => { ouvrirDemande(null); setDemande(d) }} />}
      {demande && <FormDemande lieux={lieux} initial={demande} articles={actifs} onClose={() => setDemande(null)} onFait={d => { setDemande(null); setFiche(null); charger(); ouvrirDemande(d.id) }} />}
      <Suspense fallback={null}>
        {achatOuvert && <FicheAchat key={achatOuvert} id={achatOuvert} articles={actifs} onClose={() => ouvrir()} onChange={charger} onModifier={d => { ouvrir(); setAchat(d) }} onCommande={id => ouvrir('commande', id)} />}
        {commandeOuverte && <FicheCommande key={commandeOuverte} id={commandeOuverte} articles={actifs} onClose={() => ouvrir()} onChange={charger} onAchat={id => ouvrir('achat', id)} lieux={lieux} />}
        {achat && <FormAchat initial={achat} articles={actifs} onClose={() => setAchat(null)} onFait={d => { setAchat(null); charger(); ouvrir('achat', d.id) }} />}
      </Suspense>
      {transfert && <FormTransfert a={transfert} lieux={lieux} onClose={() => setTransfert(null)} onFait={() => { setTransfert(null); charger() }} />}
      {form && <FormArticle sansStock={demarre} lieux={lieux} initial={form} categories={categories} onClose={() => setForm(null)} onFait={retire => { setForm(null); if (retire) setFiche(null); charger() }} />}
      {annule && <FormAnnulation m={annule} onClose={() => setAnnule(null)} onFait={() => { setAnnule(null); charger() }} />}
      {mvt && <FormEntree onAcheter={acheter ? id => { setMvt(null); acheter(id ? [{ article: Number(id) }] : []) } : null} lieux={lieux} initial={mvt} articles={actifs} onClose={() => setMvt(null)} onFait={() => { setMvt(null); charger() }} />}
    </div>
  )
}

/** Demande confirmation, puis supprime. Le serveur efface un article jamais utilisé et retire les autres du catalogue (historique gardé). */
async function supprimerArticle(a) {
  const reste = a.stock > 0 ? ` Il en reste ${nombre(a.stock)} ${unite(a.stock, a.unite)} en stock.` : ''
  if (!(await confirmDialog(`Supprimer « ${a.nom} » ?${reste} S'il a déjà servi, il est retiré du catalogue, son historique est conservé et vous pourrez le remettre.`))) return false
  try { const r = await W.articles.delete(a.id); toast.success(r.data?.message || 'Article supprimé.'); return true } catch (e) { toast.error(messageErreur(e)); return false }
}

function Stock({ articles, categories, lieux, filtre, setFiltre, mobile, manque, onFiche, entrer, demander, modifier, supprimer, remettre, onNouveau, onImporter }) {
  const { q, cat, etat, lieu } = filtre
  const serre = useEtroit(1320)
  const visibles = useMemo(() => (articles || []).filter(a => (etat === 'retire' ? !a.actif : a.actif) && (!cat || a.categorie === cat) && (!lieu || dans(a, lieu) > 0)
    && (etat !== 'manque' || ['epuise', 'bas'].includes(etatArticle(a))) && (!q || `${a.nom} ${a.reference}`.toLowerCase().includes(q.toLowerCase().trim()))), [articles, q, cat, etat, lieu])
  const [vus, suite] = useTranche(visibles, `${q}|${cat}|${etat}|${lieu}`)
  const maj = (k, v) => setFiltre(f => ({ ...f, [k]: v }))
  const rangement = a => lieux.length > 1 && a.emplacements.length > 0 && <div className="ghx-doux ghx-num" style={{ fontSize: 12.5 }}>{a.emplacements.length === 1 ? a.emplacements[0].nom : a.emplacements.map(l => `${l.nom} : ${nombre(l.quantite)}`).join(' · ')}</div>
  const boutons = a => (
    !a.actif ? remettre && <div style={{ textAlign: 'right' }}><Btn petit onClick={() => remettre(a)} aria-label={`Remettre ${a.nom} au catalogue`}>Remettre au catalogue</Btn></div> : <div className="wh-actions">
      {entrer && <Btn petit ico="entree" disabled={!a.actif} onClick={() => entrer(a.id)} aria-label={`Entrée en stock de ${a.nom}`}>Entrée</Btn>}
      {demander && <Btn petit ico="sortie" disabled={!a.actif || a.stock <= 0} onClick={() => demander('sortie', a.id)} aria-label={`Demander une sortie de ${a.nom}`}>Demander</Btn>}
      {modifier && <Btn petit ico="crayon" onClick={() => modifier(a)} aria-label={`Modifier ${a.nom}`}>Modifier</Btn>}
      {supprimer && <Btn petit genre="danger" ico="corbeille" onClick={() => supprimer(a)} aria-label={`Supprimer ${a.nom}`}>Supprimer</Btn>}
    </div>)
  if (articles && !articles.length) {
    return (
      <section className="ghx-carte" style={{ padding: '44px 20px', textAlign: 'center' }}>
        <h2 style={{ fontSize: 17 }}>Le warehouse est vide</h2>
        {onNouveau && <p style={{ color: C.texte, margin: '6px auto 16px', maxWidth: 440 }}>{onImporter ? "Importez votre liste d'achats (Excel ou CSV) pour créer tous les articles d'un coup, ou ajoutez-les un par un." : 'Ajoutez vos articles un par un. Leur stock arrive avec la réception des commandes.'}</p>}
        {onNouveau && <div style={{ display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>{onImporter && <Btn genre="plein" ico="importer" onClick={onImporter}>Importer des achats</Btn>}<Btn ico="plus" onClick={onNouveau}>Ajouter un article</Btn></div>}
      </section>)
  }
  return (
    <section className="ghx-carte" style={{ padding: 0 }} aria-label="Stock">
      <div className="wh-filtres">
        <input type="search" className="ghx-in" style={{ flex: '1 1 220px', width: 'auto' }} value={q} onChange={e => maj('q', e.target.value)} placeholder="Chercher un article ou une référence" aria-label="Chercher" />
        <select className="ghx-in" style={{ flex: mobile ? '1 1 140px' : '0 0 190px', width: 'auto' }} value={cat} onChange={e => maj('cat', e.target.value)} aria-label="Catégorie">
          <option value="">Toutes les catégories</option>{categories.map(c => <option key={c} value={c}>{c}</option>)}</select>
        {lieux.length > 1 && <select className="ghx-in" style={{ flex: mobile ? '1 1 140px' : '0 0 190px', width: 'auto' }} value={lieu || ''} onChange={e => maj('lieu', e.target.value)} aria-label="Emplacement">
          <option value="">Tous les emplacements</option>{lieux.map(l => <option key={l.id} value={l.id}>{l.nom}</option>)}</select>}
        <select className="ghx-in" style={{ flex: mobile ? '1 1 140px' : '0 0 190px', width: 'auto' }} value={etat} onChange={e => maj('etat', e.target.value)} aria-label="État du stock">
          <option value="">Tous les niveaux</option><option value="manque">À commander ({manque.length})</option><option value="retire">Articles retirés</option></select>
        <Btn ico="imprimer" disabled={!visibles.length} title="Étiquettes QR des articles affichés" onClick={() => etiqueter(visibles)}>Étiquettes{visibles.length > 200 ? ' (200 premières)' : ''}</Btn>
      </div>
      {!articles ? <div role="status" className="ghx-doux" style={{ padding: 20 }}>Chargement…</div>
        : !visibles.length ? <div style={{ padding: 24, textAlign: 'center', color: C.doux }}>Aucun article ne correspond.</div>
          : mobile ? (
            <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>{vus.map(a => (
              <li key={a.id} style={{ padding: 14, borderTop: '1px solid #eceff6', display: 'grid', gap: 10 }}>
                <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}><div style={{ flex: 1, minWidth: 0 }}><button type="button" className="wh-nom" onClick={() => onFiche(a.id)} style={{ minHeight: 28 }}>{a.nom}</button>
                  <div className="ghx-doux">{[a.categorie, a.reference].filter(Boolean).join(' · ') || 'Sans catégorie'}</div>{rangement(a)}</div><Etat a={a} /></div>
                <Niveau a={a} />{boutons(a)}
              </li>))}</ul>
          ) : (
            <div style={{ overflowX: 'auto' }}><table className="ghx-table">
              <thead><tr><th scope="col">Article</th>{!serre && <th scope="col">Catégorie</th>}<th scope="col">Niveau</th><th scope="col">État</th>{!serre && <th scope="col" className="d">Sorties 30 j</th>}<th scope="col" className="d">Valeur</th>{!serre && <th scope="col">Dernier mouvement</th>}<th scope="col" aria-label="Actions" /></tr></thead>
              <tbody>{vus.map(a => (
                <tr key={a.id} className="ghx-ligne">
                  <td><button type="button" className="wh-nom" onClick={() => onFiche(a.id)}>{a.nom}</button><div className="ghx-doux">{[serre && a.categorie, a.reference].filter(Boolean).join(' · ')}</div>{rangement(a)}</td>
                  {!serre && <td style={{ color: C.texte }}>{a.categorie || '—'}</td>}<td><Niveau a={a} /></td><td><Etat a={a} /></td>
                  {!serre && <td className="d ghx-num">{a.sorties_30j ? nombre(a.sorties_30j) : '—'}</td>}
                  <td className="d ghx-num" style={{ whiteSpace: 'nowrap' }}>{a.valeur != null ? fcfa(a.valeur) : '—'}</td>
                  {!serre && <td className="ghx-doux" style={{ whiteSpace: 'nowrap' }}>{date(a.dernier_mouvement)}</td>}<td>{boutons(a)}</td>
                </tr>))}</tbody>
            </table></div>
          )}
      {articles && suite}
      {articles && visibles.length > 0 && <div className="ghx-doux" style={{ padding: '10px 16px', borderTop: `1px solid ${C.filet}` }}>{visibles.length} article{visibles.length > 1 ? 's' : ''}{visibles.some(a => a.seuil_alerte > 0) ? '. Le trait noir marque le seuil d\'alerte.' : ''}</div>}
    </section>
  )
}

// Liste d'achats : les quantités sont SAISIES (rien n'est proposé d'office), puis imprimées ou exportées.
function Commander({ articles, pret, mobile, onFiche, onAcheter }) {
  const [saisies, setQ] = useState({})
  const q = useMemo(() => ({ ...Object.fromEntries(articles.map(a => [a.id, pourCible(a) ?? ''])), ...saisies }), [articles, saisies])
  const l = useMemo(() => [...articles].sort((a, b) => (a.dernier_fournisseur || '~').localeCompare(b.dernier_fournisseur || '~') || a.nom.localeCompare(b.nom)), [articles])
  const [vus, suite] = useTranche(l)
  const total = l.reduce((n, a) => n + (Number(q[a.id]) || 0) * (a.dernier_prix || 0), 0)
  const choisis = l.filter(a => Number(q[a.id]) > 0), liste = choisis.length ? choisis : l
  const imprimer = () => imprimerHtml(`<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Liste d'achats</title><style>body{font:13px Arial,sans-serif;color:#111;margin:24px}h1{font-size:19px;margin:0 0 4px}table{width:100%;border-collapse:collapse;margin-top:14px}th,td{border:1px solid #bbb;padding:7px 9px;text-align:left}th{background:#eee}.d{text-align:right}</style></head><body>
    <h1>Liste d'achats, Guest House</h1><div>${html(new Date().toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }))}</div>
    <table><thead><tr><th>Article</th><th>Référence</th><th>Dernier fournisseur</th><th class="d">En stock</th><th class="d">Quantité à commander</th><th class="d">Dernier prix</th></tr></thead><tbody>
    ${liste.map(a => `<tr><td>${html(a.nom)}</td><td>${html(a.reference)}</td><td>${html(a.dernier_fournisseur)}</td><td class="d">${a.stock} ${html(unite(a.stock, a.unite))}</td><td class="d">${html(q[a.id] || '')}</td><td class="d">${a.dernier_prix != null ? fcfa(a.dernier_prix) : ''}</td></tr>`).join('')}
    </tbody></table>${total ? `<p><b>Total estimé au dernier prix : ${fcfa(total)}</b></p>` : ''}</body></html>`)
  const exporter = () => telechargerCsv(`liste_achats_guest_house_${jour(new Date())}.csv`, [['Article', 'Référence', 'Dernier fournisseur', 'En stock', 'Unité', "Seuil d'alerte", 'Quantité à commander', 'Dernier prix'],
    ...liste.map(a => [a.nom, a.reference, a.dernier_fournisseur, a.stock, a.unite, a.seuil_alerte, q[a.id] || '', a.dernier_prix ?? ''])])
  if (!pret) return <div role="status" className="ghx-doux">Chargement…</div>
  if (!l.length) return <section className="ghx-carte" style={{ textAlign: 'center', padding: '40px 20px' }}><h2>Rien à commander</h2><p style={{ color: C.texte, margin: '6px 0 0' }}>Tous les articles sont au-dessus de leur seuil d'alerte.</p></section>
  const saisie = a => <input type="number" inputMode="numeric" min="0" className="ghx-in ghx-num" style={{ width: mobile ? '100%' : 110, textAlign: 'right' }} value={q[a.id] || ''} onChange={e => setQ({ ...saisies, [a.id]: e.target.value })} aria-label={`Quantité à commander de ${a.nom}`} />
  const reste = a => { const j = autonomie(a); return a.stock <= 0 ? 'épuisé' : j == null ? '—' : `environ ${j} j` }
  return (
    <section className="ghx-carte" style={{ padding: 0 }} aria-label="Articles à commander">
      <div className="wh-filtres"><div style={{ flex: '1 1 240px', color: C.texte }}>Vérifiez les quantités, puis demandez l'achat. Elles sont proposées quand l'article a un stock cible.</div>
        <Btn ico="export" onClick={exporter}>Exporter</Btn><Btn ico="imprimer" onClick={imprimer}>Imprimer la liste</Btn>{onAcheter && <Btn genre="plein" disabled={!choisis.length} onClick={() => onAcheter(choisis.slice(0, 100).map(a => ({ article: a.id, quantite: q[a.id] })))}>Demander l'achat ({choisis.length})</Btn>}</div>
      {mobile ? <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>{vus.map(a => (
        <li key={a.id} style={{ padding: 14, borderTop: '1px solid #eceff6', display: 'grid', gap: 8 }}>
          <div style={{ display: 'flex', gap: 10 }}><button type="button" className="wh-nom" style={{ flex: 1 }} onClick={() => onFiche(a.id)}>{a.nom}</button><Etat a={a} /></div>
          <Niveau a={a} /><div className="ghx-doux">{a.fournisseur_habituel_nom || a.dernier_fournisseur || 'Fournisseur non renseigné'} · {a.dernier_prix != null ? fcfa(a.dernier_prix) : 'sans prix'} · reste {reste(a)}</div>
          <Champ label="Quantité à commander">{saisie(a)}</Champ></li>))}</ul>
        : <div style={{ overflowX: 'auto' }}><table className="ghx-table"><thead><tr><th scope="col">Article</th><th scope="col">Niveau</th><th scope="col">Reste</th><th scope="col">Dernier fournisseur</th><th scope="col" className="d">Dernier prix</th><th scope="col" className="d">Quantité à commander</th></tr></thead>
          <tbody>{vus.map(a => (<tr key={a.id} className="ghx-ligne"><td><button type="button" className="wh-nom" onClick={() => onFiche(a.id)}>{a.nom}</button><div className="ghx-doux">{a.categorie}</div></td><td><Niveau a={a} /></td>
            <td style={{ color: a.stock <= 0 ? C.rouge : C.texte, whiteSpace: 'nowrap' }}>{reste(a)}</td><td>{a.fournisseur_habituel_nom || a.dernier_fournisseur || '—'}</td><td className="d ghx-num" style={{ whiteSpace: 'nowrap' }}>{a.dernier_prix != null ? fcfa(a.dernier_prix) : '—'}</td><td className="d">{saisie(a)}</td></tr>))}</tbody></table></div>}
      {suite}
      <div className="ghx-doux" style={{ padding: '10px 16px', borderTop: `1px solid ${C.filet}`, display: 'flex', gap: 12, flexWrap: 'wrap' }}><span style={{ flex: 1, minWidth: 200 }}>« Reste » : au rythme des sorties des 30 derniers jours.</span>{total > 0 && <b style={{ color: C.encre }}>Total au dernier prix : {fcfa(total)}</b>}</div>
    </section>
  )
}

function FicheArticle({ a, version, lieux, deplacer, journal, onClose, entrer, demander, modifier, supprimer, remettre, onAnnuler }) {
  const [m, setM] = useState(null)
  useEffect(() => {
    let vivant = true
    if (!journal) return
    W.mouvements({ article: a.id, debut: jour(new Date(Date.now() - 90 * 86400000)), fin: jour(new Date()) }).then(r => vivant && setM(r.data.lignes)).catch(() => vivant && setM(false))
    return () => { vivant = false }
  }, [a.id, version, journal])
  const reste = autonomie(a)
  const faits = [["Seuil d'alerte", a.seuil_alerte ? `${a.seuil_alerte} ${unite(a.seuil_alerte, a.unite)}` : 'non défini'], ['Sorties sur 30 jours', `${nombre(a.sorties_30j)} ${unite(a.sorties_30j, a.unite)}`], ...(reste != null ? [['Stock restant', `environ ${reste} jour${reste > 1 ? 's' : ''} à ce rythme`]] : []),
    ['Coût moyen', a.cmp != null ? `${a.cmp.toLocaleString('fr-FR', { maximumFractionDigits: 2 })} FCFA` : 'non valorisé'], ...(a.valeur != null ? [['Valeur du stock', fcfa(a.valeur)]] : []), ["Dernier prix d'achat", a.dernier_prix != null ? fcfa(a.dernier_prix) : 'non renseigné'], ['Dernier fournisseur', a.dernier_fournisseur || 'non renseigné'], ...(a.famille ? [['Famille', a.famille]] : []), ...(a.stock_cible ? [['Stock cible', `${nombre(a.stock_cible)} ${unite(a.stock_cible, a.unite)}`]] : []), ...(a.en_commande ? [['En commande', `${nombre(a.en_commande)} ${unite(a.en_commande, a.unite)}`]] : []), ...(a.fournisseur_habituel_nom ? [['Fournisseur habituel', a.fournisseur_habituel_nom]] : []), ...(a.delai_appro ? [['Délai habituel', `${a.delai_appro} jour${a.delai_appro > 1 ? 's' : ''}`]] : []), ...(a.conditionnements.length ? [['Conditionnement', a.conditionnements.map(c => `1 ${c.nom} = ${nombre(c.quantite)} ${unite(c.quantite, a.unite)}`).join(', ')]] : []), ...(a.description ? [['Description', a.description]] : [])]
  return (
    <Fenetre panneau titre={a.nom} sous={[a.code, a.categorie, a.reference].filter(Boolean).join(' · ')} onClose={onClose} largeur={480}
      pied={<>{demander && <Btn ico="sortie" genre="plein" disabled={!a.actif || a.stock <= 0} onClick={() => demander('sortie', a.id)} style={{ flex: '1 1 150px' }}>Demander une sortie</Btn>}
        {entrer && <Btn ico="entree" disabled={!a.actif} onClick={() => entrer(a.id)}>Entrée</Btn>}{demander && <Btn ico="compter" disabled={!a.actif} onClick={() => demander('correction', a.id)}>Écart</Btn>}
        <Btn ico="imprimer" onClick={() => etiqueter([a])}>Étiquette</Btn>{a.actif ? <>{modifier && <Btn ico="crayon" onClick={() => modifier(a)}>Modifier</Btn>}{supprimer && <Btn genre="danger" ico="corbeille" onClick={() => supprimer(a)}>Supprimer</Btn>}</> : remettre && <Btn genre="plein" onClick={() => remettre(a)}>Remettre au catalogue</Btn>}</>}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}><div style={{ flex: 1 }}><Niveau a={a} large />{enConditionnement(a.stock, a) && <div className="ghx-doux ghx-num" style={{ marginTop: 6 }}>soit {enConditionnement(a.stock, a)}</div>}</div><Etat a={a} /></div>
      {lieux.length > 1 && a.emplacements.length > 0 && <><div className="ghx-tete" style={{ margin: '20px 0 4px' }}><h2 style={{ fontSize: 14, flex: 1 }}>Où il est rangé</h2>{deplacer && a.actif && <Btn petit onClick={() => deplacer(a)}>Transférer</Btn>}</div>
        {a.emplacements.map(l => <div key={l.id} className="ghx-num" style={{ display: 'flex', gap: 12, padding: '8px 0', borderTop: '1px solid #eceff6' }}><span style={{ flex: 1, overflowWrap: 'anywhere' }}>{l.nom}</span><b>{nombre(l.quantite)} {unite(l.quantite, a.unite)}</b></div>)}</>}
      {journal && <h2 style={{ fontSize: 14, margin: '22px 0 8px' }}>Stock sur 90 jours</h2>}
      {!journal ? null : m === null ? <div role="status" className="ghx-doux">Chargement…</div> : m === false ? <div className="ghx-doux">Historique indisponible.</div> : <Courbe mouvements={m} seuil={a.seuil_alerte} mesure={a.unite} />}
      <dl style={{ margin: '18px 0 0' }}>{faits.map(([k, v]) => <div key={k} style={{ display: 'flex', gap: 12, padding: '8px 0', borderTop: '1px solid #eceff6' }}><dt className="ghx-doux" style={{ flex: '0 0 150px' }}>{k}</dt><dd style={{ margin: 0, flex: 1, fontWeight: 600, overflowWrap: 'anywhere' }}>{v}</dd></div>)}</dl>
      {journal && <h2 style={{ fontSize: 14, margin: '20px 0 4px' }}>Derniers mouvements</h2>}
      {m && (m.length ? m.slice(0, 12).map(x => <LigneMouvement key={x.id} m={x} onAnnuler={onAnnuler} />) : <div className="ghx-doux">Aucun mouvement sur 90 jours.</div>)}
    </Fenetre>
  )
}

/** Courbe en escalier (le stock ne change qu'à un mouvement), avec la valeur du point survolé. */
function Courbe({ mouvements, seuil, mesure }) {
  const p = useMemo(() => courbeStock(mouvements), [mouvements])
  const [i, setI] = useState(null)
  if (p.length < 3) return <div className="ghx-doux">Pas assez de mouvements pour tracer une courbe.</div>
  const L = 440, H = 120, [t0, t1] = [p[0][0], p[p.length - 1][0]], max = Math.max(...p.map(x => x[1]), seuil || 0, 1) * 1.08
  const X = t => ((t - t0) / Math.max(1, t1 - t0)) * L, Y = v => H - (v / max) * H
  const trace = p.map(([t, v], k) => (k ? `H${X(t).toFixed(1)}V${Y(v).toFixed(1)}` : `M${X(t).toFixed(1)} ${Y(v).toFixed(1)}`)).join('')
  const sel = i == null ? null : p[i]
  const viser = e => { const r = e.currentTarget.getBoundingClientRect(), t = t0 + ((e.clientX - r.left) / r.width) * (t1 - t0); setI(Math.max(0, p.findLastIndex ? p.findLastIndex(x => x[0] <= t) : p.length - 1)) }
  return (
    <figure style={{ margin: 0 }}>
      <svg viewBox={`0 -4 ${L} ${H + 8}`} style={{ width: '100%', height: 'auto', display: 'block', touchAction: 'pan-y' }} role="img" aria-label={`Stock de ${p[0][1]} à ${p[p.length - 1][1]} ${mesure}`} onPointerMove={viser} onPointerDown={viser} onPointerLeave={() => setI(null)}>
        <path d={`${trace}V${H}H0Z`} fill={C.marqueClair} /><line x1="0" x2={L} y1={H} y2={H} stroke={C.filet} />
        {seuil > 0 && <line x1="0" x2={L} y1={Y(seuil)} y2={Y(seuil)} stroke="#c67a00" strokeDasharray="5 4" strokeWidth="1.5" />}
        <path d={trace} fill="none" stroke={C.marque} strokeWidth="2" strokeLinejoin="round" />
        {sel && <><line x1={X(sel[0])} x2={X(sel[0])} y1="0" y2={H} stroke={C.doux} strokeWidth="1" /><circle cx={X(sel[0])} cy={Y(sel[1])} r="5" fill={C.marque} stroke="#fff" strokeWidth="2" /></>}
      </svg>
      <figcaption className="ghx-doux ghx-num" style={{ display: 'flex', gap: 10, marginTop: 5, fontSize: 12.5 }}><span style={{ flex: 1 }}>{sel ? `${quand(sel[0])} : ${nombre(sel[1])} ${unite(sel[1], mesure)}` : `${date(t0)} à aujourd'hui`}</span>{seuil > 0 && <span style={{ color: C.ambre }}>- - seuil {seuil}</span>}</figcaption>
    </figure>
  )
}

function FormArticle({ sansStock, initial, lieux, categories, onClose, onFait }) {
  const [f, setF] = useState(() => ({ ...initial, conditionnements: (initial.conditionnements || []).map(c => ({ ...c, quantite: String(c.quantite).replace('.', ',') })) }))
  const [connus, setConnus] = useState({ unites: [], conditionnements: [] }), [fournisseurs, setFournisseurs] = useState([])
  useEffect(() => { W.fournisseurs.list().then(r => setFournisseurs(r.data)).catch(() => {}) }, [])
  useEffect(() => { W.articles.unites().then(r => setConnus(r.data)).catch(() => {}) }, [])
  const cond = f.conditionnements, majCond = (i, p) => setF({ ...f, conditionnements: cond.map((c, k) => (k === i ? { ...c, ...p } : c)) })
  const condOk = cond.every(c => c.nom.trim() && enNombre(c.quantite) > 0)
  const [occupe, setOccupe] = useState(false)
  const maj = k => e => setF({ ...f, [k]: e.target.value })
  const enregistrer = async (_, confirmer_doublon) => {
    setOccupe(true)
    const d = { confirmer_doublon: confirmer_doublon === true, fractionnable: !!f.fractionnable, nom: f.nom.trim(), categorie: f.categorie || '', unite: f.unite || 'unité', reference: f.reference || '', seuil_alerte: enNombre(f.seuil_alerte) || 0, description: f.description || '', actif: f.actif !== false, emplacement: f.emplacement || null, conditionnements: cond.map(c => ({ ...(c.id ? { id: c.id } : {}), nom: c.nom.trim(), quantite: enNombre(c.quantite), achat: !!c.achat })), stock_cible: enNombre(f.stock_cible) || 0, delai_appro: Number(f.delai_appro) || null, fournisseur_habituel: f.fournisseur_habituel || null, par_lot: !!f.par_lot, alerte_peremption: String(f.alerte_peremption ?? '') === '' ? null : Number(f.alerte_peremption), conservation: f.conservation || '' }
    try {
      if (f.id) await W.articles.update(f.id, d); else await W.articles.create({ ...d, stock_initial: enNombre(f.stock_initial) || 0 })
      toast.success(f.id ? 'Article modifié.' : 'Article ajouté au catalogue.'); onFait()
    } catch (e) {
      const proches = e?.response?.data?.doublons
      setOccupe(false)
      if (!proches) toast.error(messageErreur(e))
      else if (await confirmDialog(`Un article au nom proche existe déjà : ${proches.join(', ')}. Enregistrer quand même « ${d.nom} » ?`)) enregistrer(null, true)
    }
  }
  const retirer = async () => {
    if (await supprimerArticle(initial)) onFait(true)
  }
  const deux = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12 }
  return (
    <Fenetre titre={f.id ? "Modifier l'article" : 'Nouvel article'} onClose={onClose}
      pied={<><Btn genre="plein" disabled={occupe || !f.nom.trim() || !condOk} onClick={enregistrer} style={{ flex: 1 }}>{f.id ? 'Enregistrer' : "Ajouter l'article"}</Btn>
        {f.id && (initial.actif ? <Btn genre="danger" ico="corbeille" onClick={retirer}>Supprimer</Btn> : <Btn aria-pressed={!!f.actif} onClick={() => setF({ ...f, actif: !f.actif })}>Remettre au catalogue</Btn>)}</>}>
      <div style={{ display: 'grid', gap: 12 }}>
        <Champ label="Nom"><input data-focus className="ghx-in" value={f.nom} onChange={maj('nom')} /></Champ>
        <div style={deux}>
          <Champ label="Catégorie"><input className="ghx-in" list="wh-cat" value={f.categorie} onChange={maj('categorie')} /><datalist id="wh-cat">{categories.map(c => <option key={c} value={c} />)}</datalist></Champ>
          <Champ label="Référence (facultatif)"><input className="ghx-in" value={f.reference} onChange={maj('reference')} /></Champ>
          <Champ label="Unité"><input className="ghx-in" list="wh-unite" value={f.unite} onChange={maj('unite')} placeholder="pièce, bouteille, litre" disabled={!!f.id && f.nb_mouvements > 0} title={f.nb_mouvements > 0 ? "L'unité ne change plus : cet article a déjà des mouvements." : undefined} /></Champ>
          <Champ label="Seuil d'alerte"><input inputMode="decimal" className="ghx-in" value={f.seuil_alerte} onChange={maj('seuil_alerte')} placeholder="0 = aucune alerte" /></Champ>
          <Champ label="Stock cible"><input inputMode="decimal" className="ghx-in" value={f.stock_cible || ''} onChange={maj('stock_cible')} placeholder="niveau à atteindre" /></Champ>
          <Champ label="Fournisseur habituel"><select className="ghx-in" value={f.fournisseur_habituel || ''} onChange={maj('fournisseur_habituel')}><option value="">Aucun</option>{fournisseurs.filter(x => x.actif || x.id === f.fournisseur_habituel).map(x => <option key={x.id} value={x.id}>{x.nom}</option>)}</select></Champ>
          <Champ label="Délai d'approvisionnement (jours)"><input inputMode="numeric" className="ghx-in" value={f.delai_appro || ''} onChange={e => setF({ ...f, delai_appro: e.target.value.replace(/\D/g, '').slice(0, 3) })} /></Champ>
          {lieux.length > 1 && <Champ label="Emplacement habituel"><select className="ghx-in" value={f.emplacement || lieux.find(l => l.principal)?.id || ''} onChange={maj('emplacement')}>{lieux.map(l => <option key={l.id} value={l.id}>{l.nom}</option>)}</select></Champ>}
          {!f.id && !sansStock && <Champ label="Quantité déjà en stock"><input inputMode="decimal" className="ghx-in" value={f.stock_initial} onChange={maj('stock_initial')} /></Champ>}
        </div>
        <datalist id="wh-unite">{connus.unites.map(u => <option key={u} value={u} />)}</datalist><datalist id="wh-cond">{connus.conditionnements.map(u => <option key={u} value={u} />)}</datalist>
        <fieldset style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}><legend style={{ padding: 0, fontSize: 13, fontWeight: 600, color: C.texte }}>Acheté par carton, pack… (facultatif)</legend>
          {cond.map((c, i) => <div key={c.id || `n${i}`} style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8, flexWrap: 'wrap' }}><span>1</span><input className="ghx-in" list="wh-cond" style={{ flex: '1 1 150px', width: 'auto' }} aria-label={`Conditionnement ${i + 1}`} placeholder="carton" value={c.nom} onChange={e => majCond(i, { nom: e.target.value })} /><span style={{ display: 'flex', gap: 8, alignItems: 'center', flex: '1 1 210px' }}><span>=</span>
            <input className="ghx-in ghx-num" style={{ flex: '0 0 74px', width: 74 }} inputMode="decimal" aria-label={`Contenu du conditionnement ${i + 1}`} placeholder="24" value={c.quantite} onChange={e => majCond(i, { quantite: e.target.value })} /><span className="ghx-doux" style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{unite(2, f.unite)}</span>
            <Btn ico="fermer" aria-label={`Retirer le conditionnement ${i + 1}`} onClick={() => setF({ ...f, conditionnements: cond.filter((_, k) => k !== i) })} style={{ width: 40, padding: 0 }} /></span></div>)}
          {cond.length > 0 && <Champ label="Unité d'achat habituelle" style={{ marginTop: 10, maxWidth: 260 }}><select className="ghx-in" value={cond.findIndex(c => c.achat)} onChange={e => setF({ ...f, conditionnements: cond.map((c, k) => ({ ...c, achat: k === Number(e.target.value) })) })}><option value={-1}>{f.unite || 'unité'}</option>{cond.map((c, i) => <option key={i} value={i}>{c.nom || 'conditionnement'}</option>)}</select></Champ>}
          <Btn genre="lien" petit ico="plus" onClick={() => setF({ ...f, conditionnements: [...cond, { nom: '', quantite: '' }] })} style={{ marginTop: 4 }}>Ajouter un conditionnement</Btn></fieldset>
        <label style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 44, fontSize: 14 }}><input type="checkbox" checked={!!f.fractionnable} onChange={e => setF({ ...f, fractionnable: e.target.checked })} style={{ width: 18, height: 18, accentColor: C.marque }} />Se pèse ou se mesure (2,5 kg, 0,5 litre)</label>
        <div><label style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 44, fontSize: 14 }}><input type="checkbox" checked={!!f.par_lot} onChange={e => setF({ ...f, par_lot: e.target.checked })} style={{ width: 18, height: 18, accentColor: C.marque }} />A une date de péremption (suivi par lot)</label>
          {f.par_lot && <div style={{ ...deux, marginTop: 6 }}><Champ label="Alerter avant (jours)"><input inputMode="numeric" className="ghx-in" placeholder="délai de la catégorie" value={f.alerte_peremption ?? ''} onChange={e => setF({ ...f, alerte_peremption: e.target.value.replace(/\D/g, '').slice(0, 3) })} /></Champ><Champ label="Conservation (facultatif)"><input className="ghx-in" maxLength={120} placeholder="au frais, au sec" value={f.conservation} onChange={maj('conservation')} /></Champ></div>}</div>
        <Champ label="Description (facultatif)"><textarea className="ghx-in" rows={2} value={f.description} onChange={maj('description')} /></Champ>
      </div>
    </Fenetre>
  )
}

/** Dons et retours seulement : un achat passe par une demande, une commande et sa réception (Edgar, 23/12/2026). */
function FormEntree({ initial, articles, lieux, onClose, onFait, onAcheter }) {
  const parDefaut = id => { const x = articles.find(y => y.id === Number(id)); return x?.emplacement || lieux.find(l => l.principal)?.id || '' }
  const [f, setF] = useState(() => ({ quantite: '', date_reelle: jour(new Date()), reference: '', commentaire: '', article: '', motif: 'don', conditionnement: '', emplacement: parDefaut(initial.article), ...initial }))
  const [occupe, setOccupe] = useState(false), [cle, setCle] = useState(nouvelleCle)
  const change = d => { setF({ ...f, ...d }); setCle(nouvelleCle()) }   // autre saisie = autre clé
  const maj = k => e => change({ [k]: e.target.value })
  const a = articles.find(x => x.id === Number(f.article)), c = a?.conditionnements.find(x => x.id === Number(f.conditionnement))
  const q = c ? convertir(a, c, f.quantite) : f.quantite, apres = q === null ? null : stockApres(a, 'entree', q)
  const enregistrer = async () => {
    setOccupe(true)
    const { article, conditionnement: _c, ...d } = f
    try { await W.articles.mouvement(article, { ...d, ...(c ? { conditionnement: c.id, coefficient: c.quantite } : {}), type: 'entree', cle }); toast.success(`${a.nom} : ${nombre(apres)} ${unite(apres, a.unite)} en stock.`); onFait() } catch (e) { toast.error(messageErreur(e)); setOccupe(false) }
  }
  const deux = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12 }
  return (
    <Fenetre titre="Entrée sans achat" sous="Don, dotation ou retour en stock" onClose={onClose} pied={<Btn genre="plein" disabled={occupe || apres === null || !f.commentaire.trim() || (a?.par_lot && !f.peremption)} onClick={enregistrer} style={{ flex: 1 }}>Enregistrer l'entrée</Btn>}>
      <div style={{ display: 'grid', gap: 12 }}>
        <div style={{ display: 'flex', gap: '6px 12px', alignItems: 'center', flexWrap: 'wrap', padding: '10px 12px', borderRadius: 9, background: C.fond, color: C.texte }}><span style={{ flex: '1 1 220px' }}>Un achat entre en stock à la réception de sa commande.</span>{onAcheter && <Btn petit onClick={() => onAcheter(f.article)}>Demander l'achat</Btn>}</div>
        <Champ label="Article"><select className="ghx-in" data-focus={!initial.article || undefined} value={f.article} onChange={e => change({ article: e.target.value, conditionnement: '', emplacement: parDefaut(e.target.value) })}><option value="">Choisir…</option>
          {articles.map(x => <option key={x.id} value={x.id}>{x.nom} ({nombre(x.stock)} {unite(x.stock, x.unite)})</option>)}</select></Champ>
        <div style={deux}>
          <Champ label={`Quantité${a && !a.conditionnements.length ? ` (${a.unite})` : ''}`}><input inputMode={a?.fractionnable || c ? 'decimal' : 'numeric'} className="ghx-in" data-focus={initial.article ? true : undefined} value={f.quantite} onChange={maj('quantite')} /></Champ>
          {a?.conditionnements.length > 0 && <Champ label="Compté en"><select className="ghx-in" value={f.conditionnement} onChange={maj('conditionnement')}><option value="">{a.unite}</option>
            {a.conditionnements.map(x => <option key={x.id} value={x.id}>{x.nom} de {nombre(x.quantite)} {unite(x.quantite, a.unite)}</option>)}</select></Champ>}
          {lieux.length > 1 && <Champ label="Rangé dans"><select className="ghx-in" value={f.emplacement} onChange={maj('emplacement')}>{lieux.map(x => <option key={x.id} value={x.id}>{x.nom}</option>)}</select></Champ>}
          <Champ label="Motif"><select className="ghx-in" value={f.motif} onChange={maj('motif')}>{MOTIFS_ENTREE.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Champ>
          {a?.par_lot && <ChampsLot valeur={f} onChange={change} />}
          <Champ label="Date"><input type="date" className="ghx-in" value={f.date_reelle} max={jour(new Date())} onChange={maj('date_reelle')} /></Champ>
        </div>
        {a && <div aria-live="polite" className="ghx-num" style={{ padding: '10px 12px', borderRadius: 9, background: C.fond, color: C.texte }}>
          {c && apres !== null && <div>{f.quantite} {unite(enNombre(f.quantite), c.nom)} de {nombre(c.quantite)} = <b style={{ color: C.encre }}>{nombre(q)} {unite(q, a.unite)}</b></div>}
          {c && apres === null && enNombre(f.quantite) > 0 && <div style={{ color: C.rouge }}>Cette quantité ne donne pas un nombre entier de {unite(2, a.unite)}.</div>}
          En stock : <b>{nombre(a.stock)}</b>{apres !== null && <> → <b style={{ color: C.encre }}>{nombre(apres)}</b></>} {unite(apres ?? a.stock, a.unite)}</div>}
        <Champ label="D'où viennent ces articles ?"><input className="ghx-in" maxLength={250} placeholder={f.motif === 'don' ? 'Dotation du camp, don de…' : 'Rendu par…'} value={f.commentaire} onChange={maj('commentaire')} /></Champ>
        <Champ label="Référence du bon (facultatif)"><input className="ghx-in" maxLength={80} value={f.reference} onChange={maj('reference')} /></Champ>
      </div>
    </Fenetre>
  )
}

/** Déplacer du stock d'un emplacement à l'autre : le total ne change pas. */
function FormTransfert({ a, lieux, onClose, onFait }) {
  const [f, setF] = useState(() => { const de = a.emplacements[0]?.id; return { de, vers: lieux.find(l => l.id !== de)?.id || '', quantite: '', commentaire: '' } })
  const [occupe, setOccupe] = useState(false), [cle, setCle] = useState(nouvelleCle)
  const change = d => { setF({ ...f, ...d }); setCle(nouvelleCle()) }
  const [lots, setLots] = useState(null)
  useEffect(() => { if (a.par_lot) W.lots.list().then(r => setLots(r.data)).catch(() => {}) }, [a.id, a.par_lot])
  const ici = (lots?.lots || []).filter(l => l.article === a.id).flatMap(l => l.emplacements.filter(e => e.id === Number(f.de)).map(e => ({ ...l, la: e.quantite }))), sansDate = lots?.a_dater.find(x => x.article === a.id && x.emplacement === Number(f.de))?.quantite || 0
  const q = enNombre(f.quantite), la = !a.par_lot ? dans(a, f.de) : f.lot ? ici.find(l => l.id === Number(f.lot))?.la || 0 : ici.length === 1 && !sansDate ? ici[0].la : sansDate, trop = q > la
  const pret = quantiteValable(a, 'sortie', f.quantite) && !trop && f.vers && Number(f.vers) !== Number(f.de)
  const nom = id => [...a.emplacements, ...lieux].find(l => l.id === Number(id))?.nom
  const deplacer = async () => {
    setOccupe(true)
    try { await W.articles.transfert(a.id, { ...f, cle }); toast.success(`${nombre(q)} ${unite(q, a.unite)} : ${nom(f.de)} → ${nom(f.vers)}.`); onFait() } catch (e) { toast.error(messageErreur(e)); setOccupe(false) }
  }
  return (
    <Fenetre titre="Transférer" sous={`${a.nom}. Le stock total ne change pas.`} onClose={onClose} pied={<Btn genre="plein" disabled={occupe || !pret} onClick={deplacer} style={{ flex: 1 }}>Transférer</Btn>}>
      <div style={{ display: 'grid', gap: 12 }}>
        <Champ label="De"><select className="ghx-in" value={f.de} onChange={e => change({ lot: '', de: Number(e.target.value), ...(Number(e.target.value) === Number(f.vers) ? { vers: '' } : {}) })}>{a.emplacements.map(l => <option key={l.id} value={l.id}>{l.nom} ({nombre(l.quantite)})</option>)}</select></Champ>
        {a.par_lot && <Champ label="Lot"><select className="ghx-in" value={f.lot || ''} onChange={e => change({ lot: e.target.value })}>{(sansDate > 0 || ici.length !== 1) && <option value="">{sansDate > 0 ? `Sans date (${nombre(sansDate)})` : 'Choisir…'}</option>}{ici.map(l => <option key={l.id} value={ici.length === 1 && !sansDate ? '' : l.id}>Lot {l.code}, {date(l.peremption)} ({nombre(l.la)})</option>)}</select></Champ>}
        <Champ label="Vers"><select className="ghx-in" value={f.vers} onChange={e => change({ vers: e.target.value })}><option value="">Choisir…</option>{lieux.filter(l => l.id !== Number(f.de)).map(l => <option key={l.id} value={l.id}>{l.nom} ({nombre(dans(a, l.id))})</option>)}</select></Champ>
        <Champ label={`Quantité (${a.unite})`}><input data-focus inputMode={a.fractionnable ? 'decimal' : 'numeric'} className="ghx-in" value={f.quantite} aria-invalid={trop || undefined} onChange={e => change({ quantite: e.target.value })} /></Champ>
        {trop && <div role="alert" style={{ color: C.rouge }}>Il n'y a que {nombre(la)} {unite(la, a.unite)} dans « {nom(f.de)} ».</div>}
        <Champ label="Commentaire (facultatif)"><input className="ghx-in" value={f.commentaire} onChange={e => change({ commentaire: e.target.value })} /></Champ>
      </div>
    </Fenetre>
  )
}

function FormAnnulation({ m, onClose, onFait }) {
  const [t, setT] = useState(''), [occupe, setOccupe] = useState(false)
  const annuler = async () => {
    setOccupe(true)
    try { await W.annuler(m.id, t); toast.success('Mouvement annulé. Le stock est rétabli.'); onFait() } catch (e) { toast.error(messageErreur(e)); setOccupe(false) }
  }
  return (
    <Fenetre titre={`Annuler ${m.numero}`} sous={`${m.type_label}, ${m.article_nom}`} onClose={onClose} pied={<Btn genre="plein" disabled={occupe || !t.trim()} onClick={annuler} style={{ flex: 1 }}>Annuler ce mouvement</Btn>}>
      <p style={{ margin: '0 0 12px', color: C.texte }}>Un mouvement inverse de <b className="ghx-num">{m.quantite > 0 ? '−' : '+'}{nombre(Math.abs(m.quantite))} {unite(m.quantite, m.article_unite)}</b> sera enregistré. Les deux lignes restent dans le journal.</p>
      <Champ label="Raison (obligatoire)"><input data-focus className="ghx-in" value={t} onChange={e => setT(e.target.value)} /></Champ>
    </Fenetre>
  )
}

function LigneMouvement({ m, article, onAnnuler }) {
  const jourReel = m.date_reelle && m.date_reelle !== jour(new Date(m.date)) ? `opération du ${new Date(`${m.date_reelle}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' })}, saisie le ` : ''
  const transfert = m.type_mouvement === 'transfert'
  const details = [transfert && m.vers && m.motif !== 'mise_en_lot' ? (m.quantite < 0 ? `de ${m.emplacement_nom} vers ${m.vers}` : `arrivé de ${m.vers}`) : '', m.conditionnement ? `${nombre(m.conditionnement_nb)} ${unite(m.conditionnement_nb, m.conditionnement)} de ${nombre(m.conditionnement_quantite)}` : '', m.lot_code ? `lot ${m.lot_code}, péremption ${new Date(`${m.peremption}T12:00:00`).toLocaleDateString('fr-FR')}` : '', m.annule_de ? `annule ${m.annule_de}` : '', m.fournisseur, m.annule_de ? '' : m.reference, m.destination, m.annule_de ? '' : m.prix_unitaire ? `${nombre(m.prix_unitaire)} FCFA l'unité` : m.type_mouvement === 'sortie' && m.cout_unitaire != null ? `${fcfa(-m.quantite * m.cout_unitaire)} au coût ${m.motif === 'retour_fourn' ? "d'achat" : 'moyen'}` : '', m.commentaire].filter(Boolean).join(' · ')
  return (
    <div className="ghx-ligne-l" style={{ display: 'flex', gap: 12, padding: '10px 0', borderTop: '1px solid #eceff6' }}>
      <span aria-hidden="true" style={{ color: m.type_mouvement === 'entree' ? C.vert : m.type_mouvement === 'sortie' ? C.ambre : C.bleu, paddingTop: 2 }}><Ico n={{ entree: 'entree', sortie: 'sortie', transfert: 'depart' }[m.type_mouvement] || 'compter'} /></span>
      <div style={{ flex: 1, minWidth: 0 }}><div style={{ overflowWrap: 'anywhere' }}><b style={{ fontWeight: 600, textDecoration: m.annule ? 'line-through' : 'none' }}>{article ? m.article_nom : m.motif_label}</b>{article && <span className="ghx-doux"> {m.motif_label}</span>}{m.annule && <> <Badge>Annulé</Badge></>}</div>
        {details && <div style={{ fontSize: 13, color: C.texte, overflowWrap: 'anywhere' }}>{details}</div>}<div className="ghx-doux" style={{ fontSize: 12.5 }}>{m.numero} · {jourReel}{quand(m.date)}{m.par_nom ? `, ${m.par_nom}` : ''}
          {onAnnuler && !m.annule && m.type_mouvement !== 'annulation' && <> · <button type="button" className="wh-nom" style={{ fontSize: 12.5, color: C.marque }} onClick={() => onAnnuler(m)} aria-label={`Annuler le mouvement ${m.numero}`}>Annuler</button></>}</div></div>
      <div className="ghx-num" style={{ textAlign: 'right', whiteSpace: 'nowrap' }}><b>{m.quantite > 0 ? '+' : m.quantite < 0 ? '−' : ''}{nombre(Math.abs(m.quantite))}</b><div className="ghx-doux" style={{ fontSize: 12.5 }}>{transfert ? `${m.emplacement_nom} : ${nombre(m.emplacement_apres)}` : `${nombre(m.stock_avant)} → ${nombre(m.stock_apres)}`}</div></div>
    </div>
  )
}

function Journal({ lieux, articles, mobile, version, onAnnuler }) {
  const [f, setF] = useState(() => ({ debut: jour(new Date(Date.now() - 30 * 86400000)), fin: jour(new Date()), type: '', article: '', emplacement: '' }))
  const [data, setData] = useState(null)
  useEffect(() => {
    let vivant = true
    setData(null)
    W.mouvements({ debut: f.debut, fin: f.fin, type: f.type || undefined, article: f.article || undefined, emplacement: f.emplacement || undefined }).then(r => vivant && setData(r.data))
      .catch(e => { if (vivant) { toast.error(messageErreur(e)); setData({ lignes: [], totaux: {}, valeur_achats: 0 }) } })
    return () => { vivant = false }
  }, [f, version])
  const maj = k => e => setF({ ...f, [k]: e.target.value })
  const l = data?.lignes || []
  const exporter = () => telechargerCsv(`entrepot_guest_house_${f.debut}_au_${f.fin}.csv`, [['Numéro', 'Date', 'Saisi le', 'Article', 'Type', 'Motif', 'Quantité', 'Unité', 'Emplacement', 'Conditionnement', 'Stock avant', 'Stock après', "Prix d'achat", 'Coût unitaire', 'Coût moyen après', 'Lot', 'Péremption', 'Fournisseur', 'Référence', 'Destination', 'Commentaire', 'Par', 'Annulé'],
    ...l.map(m => [m.numero, m.date_reelle, new Date(m.date).toLocaleString('fr-FR'), m.article_nom, m.type_label, m.motif_label, m.quantite, m.article_unite, m.emplacement_nom, m.conditionnement ? `${m.conditionnement_nb} ${m.conditionnement} de ${m.conditionnement_quantite}` : '', m.stock_avant, m.stock_apres, m.prix_unitaire ?? '', m.cout_unitaire ?? '', m.cmp_apres ?? '', m.lot_code, m.peremption || '', m.fournisseur, m.reference, m.destination, m.commentaire, m.par_nom, m.annule ? 'oui' : ''])])
  const [vus, suite] = useTranche(l, `${JSON.stringify(f)}`, 60)
  const jours = useMemo(() => { const g = new Map(); vus.forEach(m => { const k = m.date_reelle || jour(new Date(m.date)); if (!g.has(k)) g.set(k, []); g.get(k).push(m) }); return [...g] }, [vus])
  const t = data?.totaux || {}
  return (
    <section className="ghx-carte" style={{ padding: 0 }} aria-label="Journal des mouvements">
      <div className="wh-filtres" style={{ alignItems: 'flex-end' }}>
        <Champ label="Du" style={{ flex: '1 1 140px' }}><input type="date" className="ghx-in" value={f.debut} max={f.fin} onChange={maj('debut')} /></Champ>
        <Champ label="Au" style={{ flex: '1 1 140px' }}><input type="date" className="ghx-in" value={f.fin} min={f.debut} onChange={maj('fin')} /></Champ>
        <Champ label="Type" style={{ flex: '1 1 130px' }}><select className="ghx-in" value={f.type} onChange={maj('type')}><option value="">Tous</option>{TYPES.map(([k, x]) => <option key={k} value={k}>{x}</option>)}</select></Champ>
        <Champ label="Article" style={{ flex: '2 1 180px' }}><select className="ghx-in" value={f.article} onChange={maj('article')}><option value="">Tous</option>{articles.map(a => <option key={a.id} value={a.id}>{a.nom}</option>)}</select></Champ>
        {lieux.length > 1 && <Champ label="Emplacement" style={{ flex: '1 1 150px' }}><select className="ghx-in" value={f.emplacement} onChange={maj('emplacement')}><option value="">Tous</option>{lieux.map(x => <option key={x.id} value={x.id}>{x.nom}</option>)}</select></Champ>}
        <Btn ico="export" onClick={exporter} disabled={!l.length} style={mobile ? { flex: '1 1 100%' } : undefined}>Exporter</Btn>
      </div>
      {!data ? <div role="status" className="ghx-doux" style={{ padding: 20 }}>Chargement…</div> : !l.length ? <div style={{ padding: 26, textAlign: 'center', color: C.doux }}>Aucun mouvement sur cette période.</div> : <>
        <div style={{ padding: '12px 16px', borderBottom: `1px solid ${C.filet}`, color: C.texte, display: 'flex', gap: '4px 20px', flexWrap: 'wrap' }} className="ghx-num">
          {TYPES.map(([k, x]) => <span key={k}>{x}s : <b>{(t[k]?.lignes ?? 0) / (k === 'transfert' && !f.emplacement ? 2 : 1)}</b></span>)}<span>Achats : <b>{fcfa(data.valeur_achats)}</b></span><span>Consommé, au coût moyen : <b>{fcfa(data.valeur_sorties)}</b>{data.sorties_sans_cout > 0 && <span className="ghx-doux"> ({nb(data.sorties_sans_cout, 'sortie')} sans coût connu)</span>}</span></div>
        <div style={{ padding: '0 16px 10px' }}>{jours.map(([j, ms]) => (
          <div key={j}><h2 style={{ fontSize: 13.5, padding: '16px 0 8px' }}>{new Date(`${j}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }).replace(/^./, c => c.toUpperCase())}</h2>{ms.map(m => <LigneMouvement key={m.id} m={m} article onAnnuler={onAnnuler} />)}</div>))}{suite}</div></>}
    </section>
  )
}
