// 🏬 Warehouse de la Guest House (18/12/2026, Edgar : « le warehouse n'a pas la même configuration que le bar du
// camp ») — entrepôt de stock SÉPARÉ : son catalogue (catégories, unités, seuils d'alerte), entrées (achats),
// sorties (consommation, perte…), inventaire, journal, import de la liste des achats. Ni caisse, ni bons de caisse.
// Le stock ne change que par un mouvement (serveur : guesthouse/warehouse.py).
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { useStore } from '../store'
import { accesGuestHouse } from '../constants/roleNav'
import { guesthouseAPI } from '../api'
import { toast, confirmDialog } from '../toast'
import { useIsMobile } from '../hooks/useIsMobile'
import ImportTableau from '../components/ImportTableau'

const W = guesthouseAPI.warehouse
const carte = { background: '#fff', border: '1px solid #e2e8f0', borderRadius: 14, padding: 16 }
const inp = { minHeight: 44, padding: '0 12px', border: '1px solid #cbd5e1', borderRadius: 10, fontSize: 15, width: '100%', boxSizing: 'border-box', background: '#fff', color: '#0f172a' }
const btn = (fond = '#1e3a8a', texte = '#fff') => ({ minHeight: 44, padding: '0 14px', borderRadius: 10, border: fond === '#fff' ? '1px solid #cbd5e1' : 'none', background: fond,
  color: texte, fontWeight: 700, fontSize: 13.5, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6,
  transition: 'background-color .15s ease-out, opacity .15s ease-out' })
const fcfa = n => `${Number(n || 0).toLocaleString('fr-FR')} FCFA`
const jour = d => d.toISOString().slice(0, 10)
const erreur = e => e?.response?.data?.error || e?.response?.data?.detail || Object.values(e?.response?.data || {}).flat()[0] || 'Action impossible.'
const MOTIFS = {
  entree: [['achat', 'Achat'], ['retour', 'Retour en stock'], ['transfert', 'Transfert'], ['autre', 'Autre']],
  sortie: [['consommation', 'Consommation / utilisation'], ['perte', 'Perte / casse / péremption'], ['transfert', 'Transfert'], ['autre', 'Autre']],
  correction: [['inventaire', 'Inventaire']],
}
const TITRES_MVT = { entree: '➕ Entrée en stock', sortie: '➖ Sortie de stock', correction: '🧮 Inventaire (stock compté)' }

function Fenetre({ titre, onClose, children }) {
  useEffect(() => {
    const k = e => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k)
  }, [onClose])
  return (
    <div onClick={e => e.target === e.currentTarget && onClose()} style={{ position: 'fixed', inset: 0, zIndex: 3000, background: 'rgba(15,23,42,.6)', backdropFilter: 'blur(4px)',
      display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div role="dialog" aria-modal="true" aria-label={titre} style={{ background: '#fff', borderRadius: 16, width: '100%', maxWidth: 460, maxHeight: '90vh', overflowY: 'auto', padding: 18, boxSizing: 'border-box' }}>
        <div style={{ display: 'flex', alignItems: 'center', marginBottom: 12 }}>
          <h2 style={{ margin: 0, flex: 1, fontSize: 16, fontWeight: 800, color: '#0f172a' }}>{titre}</h2>
          <button type="button" onClick={onClose} aria-label="Fermer" style={{ ...btn('#fff', '#0f172a'), width: 44, padding: 0 }}>✕</button>
        </div>
        {children}
      </div>
    </div>
  )
}

const Champ = ({ label, children }) => <label style={{ display: 'grid', gap: 4, fontSize: 12.5, fontWeight: 600, color: '#334155' }}>{label}{children}</label>

export default function WarehouseGuestHouse() {
  const { user } = useStore()
  const mobile = useIsMobile()
  const [vue, setVue] = useState('stock')
  const [articles, setArticles] = useState(null)
  const [categories, setCategories] = useState([])
  const [q, setQ] = useState('')
  const [cat, setCat] = useState('')
  const [basSeul, setBasSeul] = useState(false)
  const [voirRetires, setVoirRetires] = useState(false)
  const [formArt, setFormArt] = useState(null)
  const [mvt, setMvt] = useState(null)
  const [occupe, setOccupe] = useState(false)

  const charger = useCallback(() => {
    W.articles.list().then(r => setArticles(r.data)).catch(e => { setArticles([]); toast.error(erreur(e)) })
    W.articles.categories().then(r => setCategories(r.data)).catch(() => {})
  }, [])
  useEffect(() => { charger() }, [charger])

  const visibles = useMemo(() => (articles || []).filter(a => (voirRetires || a.actif)
    && (!cat || a.categorie === cat) && (!basSeul || a.stock_bas || a.stock <= 0)
    && (!q || `${a.nom} ${a.reference}`.toLowerCase().includes(q.toLowerCase()))), [articles, q, cat, basSeul, voirRetires])
  const actifs = (articles || []).filter(a => a.actif)
  const nbBas = actifs.filter(a => a.stock_bas && a.stock > 0).length
  const nbEpuises = actifs.filter(a => a.stock <= 0).length

  if (!accesGuestHouse(user)) return <div style={{ padding: 24 }}><div style={carte}>🔒 Réservé au Super Admin et à l'Admin Guest House.</div></div>

  const enregistrerArticle = async () => {
    if (!formArt.nom?.trim()) { toast.error("Nom de l'article obligatoire."); return }
    setOccupe(true)
    try {
      const d = { nom: formArt.nom, categorie: formArt.categorie || '', unite: formArt.unite || 'unité', reference: formArt.reference || '',
        seuil_alerte: Number(formArt.seuil_alerte) || 0, description: formArt.description || '', actif: formArt.actif !== false }
      if (formArt.id) await W.articles.update(formArt.id, d)
      else await W.articles.create({ ...d, stock_initial: Number(formArt.stock_initial) || 0 })
      toast.success(formArt.id ? 'Article modifié.' : 'Article ajouté au warehouse.')
      setFormArt(null); charger()
    } catch (e) { toast.error(erreur(e)) } finally { setOccupe(false) }
  }
  const retirer = async a => {
    if (!(await confirmDialog(`Retirer « ${a.nom} » du catalogue ?`))) return
    try { const r = await W.articles.delete(a.id); toast.success(r.data?.message || 'Article supprimé.'); setFormArt(null); charger() } catch (e) { toast.error(erreur(e)) }
  }
  const enregistrerMvt = async () => {
    setOccupe(true)
    try {
      await W.articles.mouvement(mvt.article.id, { type: mvt.type, quantite: mvt.quantite, motif: mvt.motif, prix_unitaire: mvt.prix_unitaire,
        fournisseur: mvt.fournisseur, reference: mvt.reference, destination: mvt.destination, commentaire: mvt.commentaire })
      toast.success('Mouvement enregistré.'); setMvt(null); charger()
    } catch (e) { toast.error(erreur(e)) } finally { setOccupe(false) }
  }
  const ouvrirMvt = (a, type) => setMvt({ article: a, type, quantite: type === 'correction' ? String(a.stock) : '', motif: MOTIFS[type][0][0],
    prix_unitaire: '', fournisseur: '', reference: '', destination: '', commentaire: '' })

  const etatStock = a => (a.stock <= 0 ? ['Épuisé', '#b91c1c', '#fef2f2'] : a.stock_bas ? ['Stock bas', '#b45309', '#fffbeb'] : null)
  const actionsArticle = a => (
    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
      <button type="button" disabled={!a.actif} onClick={() => ouvrirMvt(a, 'entree')} style={btn('#ecfdf5', '#047857')} aria-label={`Entrée en stock : ${a.nom}`}>➕ Entrée</button>
      <button type="button" disabled={!a.actif || a.stock <= 0} onClick={() => ouvrirMvt(a, 'sortie')} style={{ ...btn('#fff7ed', '#b45309'), opacity: a.actif && a.stock > 0 ? 1 : 0.45 }} aria-label={`Sortie de stock : ${a.nom}`}>➖ Sortie</button>
      <button type="button" disabled={!a.actif} onClick={() => ouvrirMvt(a, 'correction')} style={btn('#fff', '#334155')} aria-label={`Inventaire : ${a.nom}`}>🧮</button>
      <button type="button" onClick={() => setFormArt({ ...a })} style={btn('#fff', '#1e3a8a')} aria-label={`Modifier : ${a.nom}`}>✏️</button>
    </div>
  )

  return (
    <div style={{ padding: '16px 16px 40px', maxWidth: 1300, margin: '0 auto' }}>
      <header style={{ background: 'linear-gradient(135deg,#0f172a,#1e3a8a)', color: '#fff', borderRadius: 16, padding: '16px 18px', marginBottom: 14 }}>
        <div style={{ fontSize: 11.5, letterSpacing: '.08em', textTransform: 'uppercase', color: '#cbd5e1', fontWeight: 700 }}>Guest House · Entrepôt</div>
        <h1 style={{ margin: '2px 0 10px', fontSize: 21, fontWeight: 800, color: '#fff' }}>🏬 Warehouse</h1>
        <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap' }}>
          {[['Articles', actifs.length, '#fff'], ['Stock bas', nbBas, nbBas ? '#fcd34d' : '#fff'], ['Épuisés', nbEpuises, nbEpuises ? '#fca5a5' : '#fff']].map(([l, n, c]) => (
            <div key={l}><div style={{ fontSize: 24, fontWeight: 800, color: c, fontVariantNumeric: 'tabular-nums', lineHeight: 1.1 }}>{articles ? n : '…'}</div>
              <div style={{ fontSize: 12, color: '#cbd5e1', fontWeight: 600 }}>{l}</div></div>
          ))}
        </div>
      </header>

      <div role="tablist" aria-label="Sections du warehouse" style={{ display: 'flex', gap: 4, padding: 4, marginBottom: 14, background: '#f1f5f9', border: '1px solid #e2e8f0', borderRadius: 12, overflowX: 'auto' }}>
        {[['stock', '📦 Stock'], ['mouvements', '🔁 Mouvements'], ['import', '📥 Importer des achats']].map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={vue === k} onClick={() => setVue(k)}
            style={{ flex: '1 0 auto', minHeight: 44, padding: '0 14px', border: 'none', borderRadius: 9, fontWeight: 700, fontSize: 13.5, cursor: 'pointer', whiteSpace: 'nowrap',
              background: vue === k ? '#fff' : 'transparent', color: vue === k ? '#1e3a8a' : '#475569', boxShadow: vue === k ? '0 1px 3px rgba(15,23,42,.12)' : 'none',
              transition: 'background-color .15s ease-out, color .15s ease-out' }}>{l}</button>
        ))}
      </div>

      {vue === 'stock' && (
        <section style={carte} aria-label="Stock du warehouse">
          <div style={{ display: 'grid', gridTemplateColumns: mobile ? '1fr' : 'minmax(200px,2fr) minmax(160px,1fr) auto auto', gap: 8, marginBottom: 12, alignItems: 'center' }}>
            <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Rechercher un article ou une référence" aria-label="Rechercher" style={inp} />
            <select value={cat} onChange={e => setCat(e.target.value)} aria-label="Catégorie" style={inp}>
              <option value="">Toutes les catégories</option>
              {categories.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
            <button type="button" aria-pressed={basSeul} onClick={() => setBasSeul(v => !v)} style={btn(basSeul ? '#b45309' : '#fff', basSeul ? '#fff' : '#b45309')}>⚠️ Stock bas{nbBas + nbEpuises ? ` (${nbBas + nbEpuises})` : ''}</button>
            <button type="button" onClick={() => setFormArt({ nom: '', categorie: '', unite: 'unité', reference: '', seuil_alerte: 0, stock_initial: 0, actif: true })} style={btn()}>＋ Article</button>
          </div>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13, color: '#475569', marginBottom: 10, minHeight: 32 }}>
            <input type="checkbox" checked={voirRetires} onChange={e => setVoirRetires(e.target.checked)} /> Afficher les articles retirés
          </label>
          {articles === null ? <div role="status" style={{ padding: 20, color: '#475569' }}>⏳ Chargement…</div>
            : !visibles.length ? (
              <div style={{ padding: '20px 4px', color: '#475569', fontSize: 14 }}>
                {articles.length ? 'Aucun article ne correspond.' : <>Le warehouse est vide. Ajoutez les articles un par un (« ＋ Article ») ou importez la liste des achats (onglet « 📥 Importer des achats »).</>}
              </div>
            ) : mobile ? (
              <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 8 }}>
                {visibles.map(a => { const e = etatStock(a); return (
                  <li key={a.id} style={{ border: '1px solid #e2e8f0', borderRadius: 12, padding: 12, opacity: a.actif ? 1 : 0.6 }}>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'baseline' }}>
                      <b style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{a.nom}</b>
                      <span style={{ fontSize: 18, fontWeight: 800, fontVariantNumeric: 'tabular-nums', color: e ? e[1] : '#0f172a' }}>{a.stock}</span>
                      <span style={{ fontSize: 12, color: '#475569' }}>{a.unite}</span>
                    </div>
                    <div style={{ fontSize: 12.5, color: '#475569', margin: '2px 0 8px' }}>{a.categorie || 'Sans catégorie'}{a.reference ? ` · ${a.reference}` : ''}{a.seuil_alerte ? ` · alerte ≤ ${a.seuil_alerte}` : ''}
                      {e ? <b style={{ color: e[1] }}> · {e[0]}</b> : null}{!a.actif ? ' · retiré' : ''}</div>
                    {actionsArticle(a)}
                  </li>) })}
              </ul>
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13.5 }}>
                  <thead><tr>{['Article', 'Catégorie', 'Stock', 'Seuil', 'État', ''].map(h => <th key={h} scope="col" style={{ textAlign: h === 'Stock' || h === 'Seuil' ? 'right' : 'left', padding: '8px 10px', color: '#334155', borderBottom: '1px solid #e2e8f0', whiteSpace: 'nowrap' }}>{h}</th>)}</tr></thead>
                  <tbody>
                    {visibles.map(a => { const e = etatStock(a); return (
                      <tr key={a.id} style={{ opacity: a.actif ? 1 : 0.6 }}>
                        <td style={{ padding: '8px 10px', borderBottom: '1px solid #f1f5f9' }}><b>{a.nom}</b>{a.reference ? <div style={{ fontSize: 12, color: '#475569' }}>{a.reference}</div> : null}</td>
                        <td style={{ padding: '8px 10px', borderBottom: '1px solid #f1f5f9', color: '#334155' }}>{a.categorie || '—'}</td>
                        <td style={{ padding: '8px 10px', borderBottom: '1px solid #f1f5f9', textAlign: 'right', fontWeight: 800, fontVariantNumeric: 'tabular-nums', color: e ? e[1] : '#0f172a', whiteSpace: 'nowrap' }}>{a.stock} <span style={{ fontWeight: 500, color: '#475569', fontSize: 12 }}>{a.unite}</span></td>
                        <td style={{ padding: '8px 10px', borderBottom: '1px solid #f1f5f9', textAlign: 'right', color: '#475569', fontVariantNumeric: 'tabular-nums' }}>{a.seuil_alerte || '—'}</td>
                        <td style={{ padding: '8px 10px', borderBottom: '1px solid #f1f5f9' }}>{!a.actif ? <span style={{ color: '#475569' }}>Retiré</span> : e ? <span style={{ background: e[2], color: e[1], fontWeight: 700, fontSize: 12, padding: '3px 8px', borderRadius: 999 }}>{e[0]}</span> : <span style={{ color: '#047857', fontWeight: 600 }}>OK</span>}</td>
                        <td style={{ padding: '6px 10px', borderBottom: '1px solid #f1f5f9' }}>{actionsArticle(a)}</td>
                      </tr>) })}
                  </tbody>
                </table>
              </div>
            )}
        </section>
      )}

      {vue === 'mouvements' && <Journal articles={articles || []} mobile={mobile} />}

      {vue === 'import' && (
        <ImportTableau titre="📥 Importer la liste des achats"
          aide={<>Une ligne par achat : <b>Article</b> et <b>Quantité</b>, et si vous les avez : Prix d'achat, Fournisseur, Date, Référence,
            Catégorie, Unité. Chaque ligne devient une <b>entrée « achat »</b> du warehouse de la Guest House (le bar du camp n'est pas touché).
            Un article qui n'existe pas encore est créé avec la catégorie et l'unité du fichier.</>}
          modele={{ nom: 'modele_achats_warehouse_guest_house.csv', lignes: [['Article', 'Quantité', "Prix d'achat", 'Fournisseur', 'Date', 'Référence', 'Catégorie', 'Unité'],
            ['Savon liquide 1 L', '10', '1500', '', '', '', 'Hygiène', 'bouteille']] }}
          colonnes={[{ cle: 'article', label: 'Article', rendu: l => <>{l.article}{l.nouveau ? <b style={{ color: '#1d4ed8' }}> · nouvel article</b> : null}</> },
            { cle: 'quantite', label: 'Quantité' }, { cle: 'prix_achat', label: "Prix d'achat", rendu: l => (l.prix_achat != null ? fcfa(l.prix_achat) : '—') },
            { cle: 'fournisseur', label: 'Fournisseur' }, { cle: 'date', label: 'Date' }, { cle: 'reference', label: 'Référence' }]}
          envoyer={(f, confirmer) => W.articles.importAchats(f, confirmer)}
          resume={r => `${r.resume.achats} achat(s), ${r.resume.unites} unité(s)${r.resume.articles_crees ? `, ${r.resume.articles_crees} article(s) ${r.importe ? 'créé(s)' : 'à créer'}` : ''}${r.resume.valeur ? ` · ${fcfa(r.resume.valeur)}` : ''}`}
          onImporte={charger} />
      )}

      {formArt && (
        <Fenetre titre={formArt.id ? `Modifier « ${formArt.nom} »` : 'Nouvel article'} onClose={() => setFormArt(null)}>
          <div style={{ display: 'grid', gap: 10 }}>
            <Champ label="Nom *"><input value={formArt.nom} onChange={e => setFormArt({ ...formArt, nom: e.target.value })} style={inp} autoFocus /></Champ>
            <Champ label="Catégorie">
              <input list="wh-categories" value={formArt.categorie} onChange={e => setFormArt({ ...formArt, categorie: e.target.value })} style={inp} placeholder="Choisir ou saisir" />
              <datalist id="wh-categories">{categories.map(c => <option key={c} value={c} />)}</datalist>
            </Champ>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px,1fr))', gap: 10 }}>
              <Champ label="Unité"><input value={formArt.unite} onChange={e => setFormArt({ ...formArt, unite: e.target.value })} style={inp} placeholder="pièce, carton, litre…" /></Champ>
              <Champ label="Alerte si stock ≤"><input type="number" inputMode="numeric" min="0" value={formArt.seuil_alerte} onChange={e => setFormArt({ ...formArt, seuil_alerte: e.target.value })} style={inp} /></Champ>
              {!formArt.id && <Champ label="Stock actuel"><input type="number" inputMode="numeric" min="0" value={formArt.stock_initial} onChange={e => setFormArt({ ...formArt, stock_initial: e.target.value })} style={inp} /></Champ>}
              <Champ label="Référence"><input value={formArt.reference} onChange={e => setFormArt({ ...formArt, reference: e.target.value })} style={inp} /></Champ>
            </div>
            {formArt.id && <div style={{ fontSize: 12.5, color: '#475569' }}>Stock actuel : <b>{formArt.stock} {formArt.unite}</b> — il change par les boutons Entrée / Sortie / Inventaire.</div>}
            {formArt.id && !formArt.actif && <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 }}><input type="checkbox" checked={!!formArt.actif} onChange={e => setFormArt({ ...formArt, actif: e.target.checked })} /> Remettre au catalogue</label>}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
              <button type="button" disabled={occupe} onClick={enregistrerArticle} style={{ ...btn(), flex: 1, opacity: occupe ? 0.6 : 1 }}>💾 Enregistrer</button>
              {formArt.id && formArt.actif && <button type="button" onClick={() => retirer(formArt)} style={btn('#fff', '#b91c1c')}>Retirer</button>}
            </div>
          </div>
        </Fenetre>
      )}

      {mvt && (
        <Fenetre titre={TITRES_MVT[mvt.type]} onClose={() => setMvt(null)}>
          <div style={{ fontSize: 13.5, color: '#334155', marginBottom: 10 }}><b>{mvt.article.nom}</b> · en stock : <b>{mvt.article.stock} {mvt.article.unite}</b></div>
          <div style={{ display: 'grid', gap: 10 }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px,1fr))', gap: 10 }}>
              <Champ label={mvt.type === 'correction' ? `Stock compté (${mvt.article.unite}) *` : `Quantité (${mvt.article.unite}) *`}>
                <input type="number" inputMode="numeric" min={mvt.type === 'correction' ? 0 : 1} value={mvt.quantite} onChange={e => setMvt({ ...mvt, quantite: e.target.value })} style={inp} autoFocus /></Champ>
              <Champ label="Motif"><select value={mvt.motif} onChange={e => setMvt({ ...mvt, motif: e.target.value })} style={inp}>{MOTIFS[mvt.type].map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Champ>
            </div>
            {mvt.type === 'entree' && (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px,1fr))', gap: 10 }}>
                <Champ label="Prix d'achat unitaire (FCFA)"><input type="number" inputMode="numeric" min="0" value={mvt.prix_unitaire} onChange={e => setMvt({ ...mvt, prix_unitaire: e.target.value })} style={inp} /></Champ>
                <Champ label="Fournisseur"><input value={mvt.fournisseur} onChange={e => setMvt({ ...mvt, fournisseur: e.target.value })} style={inp} /></Champ>
                <Champ label="Référence (facture, BL…)"><input value={mvt.reference} onChange={e => setMvt({ ...mvt, reference: e.target.value })} style={inp} /></Champ>
              </div>
            )}
            {mvt.type === 'sortie' && <Champ label="Destination (appartement, chambre, service…)"><input value={mvt.destination} onChange={e => setMvt({ ...mvt, destination: e.target.value })} style={inp} /></Champ>}
            <Champ label="Commentaire"><input value={mvt.commentaire} onChange={e => setMvt({ ...mvt, commentaire: e.target.value })} style={inp} /></Champ>
            <button type="button" disabled={occupe || mvt.quantite === ''} onClick={enregistrerMvt} style={{ ...btn(mvt.type === 'sortie' ? '#b45309' : mvt.type === 'entree' ? '#047857' : '#1e3a8a'), opacity: occupe || mvt.quantite === '' ? 0.6 : 1 }}>Enregistrer</button>
          </div>
        </Fenetre>
      )}
    </div>
  )
}

function Journal({ articles, mobile }) {
  const [debut, setDebut] = useState(() => jour(new Date(Date.now() - 30 * 86400000)))
  const [fin, setFin] = useState(() => jour(new Date()))
  const [type, setType] = useState('')
  const [article, setArticle] = useState('')
  const [data, setData] = useState(null)
  useEffect(() => {
    setData(null)
    W.mouvements({ debut, fin, type: type || undefined, article: article || undefined })
      .then(r => setData(r.data)).catch(e => { toast.error(erreur(e)); setData({ lignes: [], totaux: {}, valeur_achats: 0 }) })
  }, [debut, fin, type, article])
  const exporter = () => {
    const l = [['Date', 'Article', 'Type', 'Motif', 'Quantité', 'Stock avant', 'Stock après', "Prix d'achat", 'Fournisseur', 'Référence', 'Destination', 'Commentaire', 'Par'],
      ...(data?.lignes || []).map(m => [new Date(m.date).toLocaleString('fr-FR'), m.article_nom, m.type_label, m.motif_label, m.quantite, m.stock_avant, m.stock_apres,
        m.prix_unitaire ?? '', m.fournisseur, m.reference, m.destination, m.commentaire, m.par_nom])]
    const csv = '\ufeff' + l.map(x => x.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n')
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
    a.download = `warehouse_guest_house_${debut}_au_${fin}.csv`; document.body.appendChild(a); a.click(); a.remove()
  }
  const t = data?.totaux || {}
  const couleur = { entree: '#047857', sortie: '#b45309', correction: '#1e3a8a' }
  return (
    <section style={carte} aria-label="Journal des mouvements">
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px,1fr))', gap: 8, marginBottom: 12 }}>
        <Champ label="Du"><input type="date" value={debut} max={fin} onChange={e => setDebut(e.target.value)} style={inp} /></Champ>
        <Champ label="Au"><input type="date" value={fin} min={debut} onChange={e => setFin(e.target.value)} style={inp} /></Champ>
        <Champ label="Type"><select value={type} onChange={e => setType(e.target.value)} style={inp}><option value="">Tous</option><option value="entree">Entrées</option><option value="sortie">Sorties</option><option value="correction">Inventaires</option></select></Champ>
        <Champ label="Article"><select value={article} onChange={e => setArticle(e.target.value)} style={inp}><option value="">Tous</option>{articles.map(a => <option key={a.id} value={a.id}>{a.nom}</option>)}</select></Champ>
      </div>
      <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 12 }}>
        {[['entree', 'Entrées'], ['sortie', 'Sorties'], ['correction', 'Inventaires']].map(([k, l]) => (
          <div key={k}><div style={{ fontSize: 22, fontWeight: 800, color: couleur[k], fontVariantNumeric: 'tabular-nums' }}>{t[k]?.quantite ?? 0}</div>
            <div style={{ fontSize: 12, color: '#475569', fontWeight: 600 }}>{l} · {t[k]?.lignes ?? 0} mvt</div></div>
        ))}
        <div><div style={{ fontSize: 22, fontWeight: 800, color: '#0f172a', fontVariantNumeric: 'tabular-nums' }}>{fcfa(data?.valeur_achats)}</div>
          <div style={{ fontSize: 12, color: '#475569', fontWeight: 600 }}>Valeur des achats</div></div>
        <span style={{ flex: 1 }} />
        <button type="button" onClick={exporter} disabled={!data?.lignes?.length} style={btn('#fff', '#1e3a8a')}>⬇️ CSV</button>
      </div>
      {!data ? <div role="status" style={{ padding: 16, color: '#475569' }}>⏳ Chargement…</div>
        : !data.lignes.length ? <div style={{ padding: 16, color: '#475569' }}>Aucun mouvement sur la période.</div>
          : (
            <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
              {data.lignes.map(m => (
                <li key={m.id} style={{ display: 'grid', gridTemplateColumns: mobile ? '1fr auto' : '150px 1fr auto', gap: mobile ? 2 : 12, padding: '9px 2px', borderBottom: '1px solid #f1f5f9', fontSize: 13.5 }}>
                  {!mobile && <span style={{ color: '#475569', fontVariantNumeric: 'tabular-nums' }}>{new Date(m.date).toLocaleString('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>}
                  <span style={{ minWidth: 0 }}><b>{m.article_nom}</b> <span style={{ color: '#475569' }}>· {m.type_label} · {m.motif_label}</span>
                    {[m.fournisseur, m.reference, m.destination, m.prix_unitaire ? `PU ${fcfa(m.prix_unitaire)}` : '', m.commentaire].filter(Boolean).length
                      ? <div style={{ fontSize: 12, color: '#475569' }}>{[m.fournisseur, m.reference, m.destination, m.prix_unitaire ? `PU ${fcfa(m.prix_unitaire)}` : '', m.commentaire].filter(Boolean).join(' · ')}</div> : null}
                    <div style={{ fontSize: 12, color: '#64748b' }}>{mobile ? `${new Date(m.date).toLocaleString('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })} · ` : ''}{m.par_nom} · stock {m.stock_avant} → {m.stock_apres}</div></span>
                  <span style={{ fontWeight: 800, fontVariantNumeric: 'tabular-nums', color: m.quantite >= 0 ? '#047857' : '#b45309', whiteSpace: 'nowrap' }}>{m.quantite > 0 ? '+' : ''}{m.quantite} {m.article_unite}</span>
                </li>
              ))}
            </ul>
          )}
    </section>
  )
}
