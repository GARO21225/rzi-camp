// Suivi du Warehouse (bar & boutique) — 16/12/2026, Edgar : « le bar devient le warehouse, on doit pouvoir
// faire les suivis ». Journal réel des mouvements (MouvementStock) : ventes, entrées, sorties, corrections,
// avec stock avant / après, qui et pourquoi ; filtres période / type / article ; totaux ; export CSV.
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { boutique as boutiqueAPI } from '../api'
import { toast } from '../toast'
import ImportTableau from './ImportTableau'

const TYPES = [['', 'Tous les mouvements'], ['entree', 'Entrées'], ['sortie', 'Sorties'], ['vente', 'Ventes'], ['correction', "Corrections d'inventaire"]]
const COULEUR = { entree: '#047857', sortie: '#b45309', vente: '#1d4ed8', correction: '#7c3aed' }
const jour = d => d.toISOString().slice(0, 10)
const inp = { padding: '8px 10px', border: '1px solid #cbd5e1', borderRadius: 8, fontSize: 13, background: '#fff', minHeight: 38 }

export default function MouvementsStock({ articles = [], onStockModifie }) {
  const [debut, setDebut] = useState(() => jour(new Date(Date.now() - 30 * 86400000)))
  const [fin, setFin] = useState(() => jour(new Date()))
  const [type, setType] = useState('')
  const [article, setArticle] = useState('')
  const [data, setData] = useState(null)
  const charger = useCallback(() => {
    setData(null)
    boutiqueAPI.mouvements({ debut, fin, type: type || undefined, article: article || undefined })
      .then(r => setData(r.data)).catch(e => { toast.error(e?.response?.data?.detail || 'Suivi indisponible.'); setData({ lignes: [], totaux: {} }) })
  }, [debut, fin, type, article])
  useEffect(() => { charger() }, [charger])
  const totaux = data?.totaux || {}
  const tuiles = useMemo(() => [['entree', 'Entrées'], ['sortie', 'Sorties'], ['vente', 'Ventes'], ['correction', 'Corrections']]
    .map(([k, l]) => [k, l, totaux[k]?.quantite || 0, totaux[k]?.lignes || 0]), [totaux])
  const exporter = () => {
    const l = data?.lignes || []
    const csv = ['Date;Article;Type;Quantité;Stock avant;Stock après;Motif;Par',
      ...l.map(m => [new Date(m.date).toLocaleString('fr-FR'), m.article_nom, m.type_label, m.quantite, m.stock_avant ?? '', m.stock_apres ?? '',
        (m.motif || '').replace(/;/g, ','), m.par].join(';'))].join('\n')
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }))
    a.download = `suivi-warehouse-${debut}-au-${fin}.csv`; a.click()
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {/* Liste des achats fournie par la Guest House (17/12/2026) → entrées de stock */}
      <ImportTableau titre="📥 Importer une liste d'achats"
        aide={<>Une ligne par achat : <b>Article</b> et <b>Quantité</b>, et si vous les avez : Prix d'achat, Fournisseur, Date,
          Référence, Catégorie, Unité. Chaque ligne devient une entrée de stock (visible ci-dessous). Le prix d'achat est noté
          dans le mouvement : il ne change pas le prix de vente. Un article inconnu du catalogue est créé <b>hors vente</b> —
          activez-le dans le catalogue une fois son prix de vente fixé.</>}
        modele={{ nom: 'modele_achats_warehouse.csv', lignes: [['Article', 'Quantité', "Prix d'achat", 'Fournisseur', 'Date', 'Référence'], ['Eau minérale 1,5 L', '24', '300', '', '', '']] }}
        colonnes={[{ cle: 'article', label: 'Article', rendu: l => <>{l.article}{l.nouveau ? <b style={{ color: '#b45309' }}> · nouveau (hors vente)</b> : null}</> },
          { cle: 'quantite', label: 'Quantité' }, { cle: 'prix_achat', label: "Prix d'achat", rendu: l => (l.prix_achat != null ? `${l.prix_achat.toLocaleString('fr-FR')} FCFA` : '—') },
          { cle: 'fournisseur', label: 'Fournisseur' }, { cle: 'date', label: 'Date' }, { cle: 'reference', label: 'Référence' }]}
        envoyer={(f, confirmer) => boutiqueAPI.importAchats(f, confirmer)}
        resume={r => `${r.resume.achats} achat(s), ${r.resume.unites} unité(s)${r.resume.articles_crees ? `, ${r.resume.articles_crees} article(s) ${r.importe ? 'créé(s)' : 'à créer'}` : ''}${r.resume.valeur ? ` · valeur d'achat ${r.resume.valeur.toLocaleString('fr-FR')} FCFA` : ''}`}
        onImporte={() => { charger(); onStockModifie?.() }} />
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <label style={{ fontSize: 12, fontWeight: 700, color: '#475569' }}>Du<br /><input type="date" value={debut} max={fin} onChange={e => setDebut(e.target.value)} style={inp} /></label>
        <label style={{ fontSize: 12, fontWeight: 700, color: '#475569' }}>Au<br /><input type="date" value={fin} min={debut} onChange={e => setFin(e.target.value)} style={inp} /></label>
        <label style={{ fontSize: 12, fontWeight: 700, color: '#475569' }}>Type<br />
          <select value={type} onChange={e => setType(e.target.value)} style={inp}>{TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <label style={{ fontSize: 12, fontWeight: 700, color: '#475569' }}>Article<br />
          <select value={article} onChange={e => setArticle(e.target.value)} style={{ ...inp, maxWidth: 220 }}>
            <option value="">Tous les articles</option>{articles.map(a => <option key={a.id} value={a.id}>{a.nom}</option>)}
          </select></label>
        <button type="button" onClick={exporter} disabled={!data?.lignes?.length}
          style={{ ...inp, marginLeft: 'auto', background: '#047857', color: '#fff', border: 'none', fontWeight: 700, cursor: 'pointer', opacity: data?.lignes?.length ? 1 : 0.5 }}>📤 Export CSV</button>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10 }}>
        {tuiles.map(([k, l, q, n]) => (
          <div key={k} style={{ background: '#fff', border: '1px solid #e2e8f0', borderLeft: `4px solid ${COULEUR[k]}`, borderRadius: 12, padding: '10px 12px' }}>
            <div style={{ fontSize: 12, color: '#475569', fontWeight: 600 }}>{l} · {n} mouvement(s)</div>
            <div style={{ fontSize: 22, fontWeight: 800, color: COULEUR[k], fontVariantNumeric: 'tabular-nums' }}>{q > 0 ? `+${q}` : q}</div>
          </div>
        ))}
      </div>
      <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 12, overflowX: 'auto' }}>
        {!data ? <div style={{ padding: 30, textAlign: 'center', color: '#64748b' }}>⏳ Chargement…</div>
          : !data.lignes.length ? <div style={{ padding: 30, textAlign: 'center', color: '#64748b' }}>Aucun mouvement sur la période. Chaque vente, entrée, sortie ou correction de stock s'inscrit ici.</div>
            : (
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, minWidth: 720 }}>
                <thead><tr style={{ background: '#f8fafc', textAlign: 'left' }}>
                  {['Date', 'Article', 'Mouvement', 'Quantité', 'Stock', 'Motif', 'Par'].map(h => <th key={h} style={{ padding: '10px 12px', fontSize: 12, color: '#475569' }}>{h}</th>)}
                </tr></thead>
                <tbody>
                  {data.lignes.map(m => (
                    <tr key={m.id} style={{ borderTop: '1px solid #f1f5f9' }}>
                      <td style={{ padding: '9px 12px', whiteSpace: 'nowrap' }}>{new Date(m.date).toLocaleString('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</td>
                      <td style={{ padding: '9px 12px', fontWeight: 600 }}>{m.article_nom}</td>
                      <td style={{ padding: '9px 12px' }}><span style={{ color: COULEUR[m.type], fontWeight: 700 }}>{m.type_label}</span></td>
                      <td style={{ padding: '9px 12px', fontWeight: 800, fontVariantNumeric: 'tabular-nums', color: m.quantite >= 0 ? '#047857' : '#b91c1c' }}>{m.quantite > 0 ? `+${m.quantite}` : m.quantite} {m.unite}</td>
                      <td style={{ padding: '9px 12px', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{m.stock_avant ?? '—'} → <b>{m.stock_apres ?? '—'}</b></td>
                      <td style={{ padding: '9px 12px', color: '#334155' }}>{m.motif || '—'}</td>
                      <td style={{ padding: '9px 12px', color: '#475569' }}>{m.par || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
        {data?.tronque && <div style={{ padding: 10, fontSize: 12, color: '#b45309' }}>Seuls les 2 000 mouvements les plus récents sont affichés : réduisez la période.</div>}
      </div>
    </div>
  )
}
