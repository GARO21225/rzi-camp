// Tableau de bord du warehouse et exports (lot 5, 23/12/2026). Tous les chiffres viennent du serveur (guesthouse/synthese.py) : rien
// n'est estimé, ce qui n'a pas de prix est signalé à part. Une seule échelle par graphique.
import React, { useEffect, useState } from 'react'
import { guesthouseAPI } from '../../api'
import { toast } from '../../toast'
import { unite } from '../../utils/entrepot'
import { Btn, C, Champ, messageErreur } from './ui'

const W = guesthouseAPI.warehouse
const nombre = n => Number(n || 0).toLocaleString('fr-FR'), fcfa = n => `${nombre(Math.round(n || 0))} FCFA`, pluriel = (n, m) => `${nombre(n)} ${m}${n > 1 ? 's' : ''}`
const court = n => (n >= 1e6 ? `${(n / 1e6).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} M` : n >= 1e3 ? `${Math.round(n / 1e3).toLocaleString('fr-FR')} k` : nombre(n))
const iso = n => { const d = new Date(Date.now() + n * 864e5); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10) }
const OR = '#b7791f'
const STYLE = `
.sy-grille { columns: 340px 3; column-gap: 14px; } .sy-grille > section { break-inside: avoid; margin-bottom: 14px; }
.sy-lien { display: flex; width: 100%; gap: 12px; align-items: baseline; padding: 9px 0; border: 0; border-top: 1px solid #eceff6; background: none; font: inherit; color: inherit; text-align: left; }
button.sy-lien { cursor: pointer; } .sy-lien:first-child { border-top: 0; }
@media (pointer: coarse) { button.sy-lien { min-height: 44px; align-items: center; } }
@media (hover: hover) and (pointer: fine) { button.sy-lien:hover b { color: ${C.marque}; text-decoration: underline; } }
`

/** Télécharge un export du serveur (Excel ou PDF). Dans l'appli installée, utils/fichiersNatifs.js ouvre le menu « Partager ». */
export async function telechargerExport(nom, fichier, p = {}) {
  try {
    const r = await W.exporter(nom, { ...p, fichier })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(r.data); a.download = `${nom}_guest_house_${iso(0)}.${fichier}`
    document.body.appendChild(a); a.click(); a.remove()
  } catch (e) {
    // Avec un fichier attendu, le message d'erreur du serveur arrive lui aussi sous forme de fichier
    if (e.response?.data instanceof Blob) try { e.response.data = JSON.parse(await e.response.data.text()) } catch { /* pas un message */ }
    toast.error(messageErreur(e))
  }
}

const Carte = ({ titre, sous, children }) => <section className="ghx-carte" aria-label={titre}><h2>{titre}</h2>{sous && <div className="ghx-doux" style={{ marginTop: 2 }}>{sous}</div>}<div style={{ marginTop: 10 }}>{children}</div></section>
function Rang({ l, v, sous, alerte, onClick }) {
  const T = onClick ? 'button' : 'div'
  return <T className="sy-lien" {...(onClick ? { type: 'button', onClick } : {})}><span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}><b style={{ fontWeight: 600 }}>{l}</b>{sous && <span className="ghx-doux" style={{ display: 'block' }}>{sous}</span>}</span><b className="ghx-num" style={{ whiteSpace: 'nowrap', color: alerte ? C.rouge : C.encre }}>{v}</b></T>
}
/** Barres horizontales, même échelle pour toutes. */
function Barres({ lignes }) {
  const max = Math.max(...lignes.map(l => l.v || 0), 1)
  return <div style={{ display: 'grid', gap: 11 }}>{lignes.map(l => <div key={l.nom}><div style={{ display: 'flex', gap: 10 }}><span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{l.nom}{l.sous && <span className="ghx-doux"> {l.sous}</span>}</span><b className="ghx-num" style={{ whiteSpace: 'nowrap' }}>{l.v == null ? 'coût inconnu' : fcfa(l.v)}</b></div>
    <div aria-hidden="true" style={{ height: 6, borderRadius: 99, background: '#e9ecf6', marginTop: 4 }}><div style={{ height: '100%', borderRadius: 99, background: C.marque, clipPath: `inset(0 ${100 - ((l.v || 0) / max) * 100}% 0 0 round 99px)` }} /></div></div>)}</div>
}
/** Achats et consommation des six derniers mois. Toucher un mois affiche ses valeurs exactes. */
function Mois({ mois }) {
  const [vu, setVu] = useState(mois.length - 1), max = Math.max(...mois.flatMap(m => [m.achats, m.consommation]), 1), m = mois[vu]
  const nom = (d, f) => new Date(`${d}T12:00:00`).toLocaleDateString('fr-FR', { month: f, ...(f === 'long' ? { year: 'numeric' } : {}) })
  if (!mois.some(x => x.achats || x.consommation)) return <div className="ghx-doux">Aucun achat ni sortie valorisés sur ces six mois.</div>
  return <>
    <div style={{ display: 'flex', gap: '4px 16px', flexWrap: 'wrap', fontSize: 13 }}>{[[C.marque, 'Achats', m.achats], [OR, 'Consommation', m.consommation]].map(([c, t, v]) => <span key={t}><span aria-hidden="true" style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 3, background: c, marginRight: 6 }} />{t} : <b className="ghx-num">{fcfa(v)}</b></span>)}<span className="ghx-doux">{nom(m.mois, 'long')}</span></div>
    <div style={{ display: 'flex', gap: 4, height: 168, marginTop: 12, borderBottom: `1px solid ${C.filet}` }}>{mois.map((x, k) => (
      <button key={x.mois} type="button" onClick={() => setVu(k)} onMouseEnter={() => setVu(k)} onFocus={() => setVu(k)} aria-label={`${nom(x.mois, 'long')} : achats ${fcfa(x.achats)}, consommation ${fcfa(x.consommation)}`}
        style={{ flex: 1, minWidth: 0, border: 0, borderRadius: '8px 8px 0 0', padding: '0 2px', background: vu === k ? C.fond : 'none', cursor: 'pointer', display: 'flex', gap: 2, alignItems: 'flex-end', justifyContent: 'center', font: 'inherit' }}>
        {[[x.achats, C.marque], [x.consommation, OR]].map(([v, c]) => <span key={c} style={{ flex: '0 1 22px', height: `${Math.max(v ? 1.5 : 0, (v / max) * 86)}%`, background: c, borderRadius: '4px 4px 0 0' }} />)}</button>))}</div>
    <div aria-hidden="true" style={{ display: 'flex', gap: 4, marginTop: 5 }}>{mois.map(x => <span key={x.mois} className="ghx-doux" style={{ flex: 1, textAlign: 'center', fontSize: 12.5, minWidth: 0 }}>{nom(x.mois, 'short')}</span>)}</div>
    <div className="ghx-doux" style={{ marginTop: 6, fontSize: 12.5 }}>Barre la plus haute : {court(max)} FCFA</div></>
}

const EXPORTS = [['stocks', 'État des stocks'], ['mouvements', 'Historique des mouvements', 1], ['inventaires', 'Inventaires', 1], ['approvisionnements', 'Approvisionnements', 1], ['consommations', 'Consommations par chambre', 1], ['patrimoine', 'Linge, équipements et mobilier']]

export default function SyntheseWarehouse({ version, onVue, onInventaire }) {
  const [f, setF] = useState({ debut: iso(-29), fin: iso(0) }), [d, setD] = useState(null), [occupe, setOccupe] = useState('')
  useEffect(() => { let vivant = true; W.synthese(f).then(r => vivant && setD(r.data)).catch(e => vivant && (toast.error(messageErreur(e)), setD(x => x || false))); return () => { vivant = false } }, [f, version])
  if (d === null) return <div role="status" className="ghx-doux">Chargement…</div>
  if (!d) return <div className="ghx-carte">Le tableau de bord n'a pas pu être chargé. <Btn petit onClick={() => { setD(null); setF({ ...f }) }}>Réessayer</Btn></div>
  const exporter = async (n, t) => { setOccupe(n + t); await telechargerExport(n, t, f); setOccupe('') }
  const { articles: a, valeur: v, periode: p, linge: l, equipements: e, mobilier: m } = d
  return (
    <>
      <style>{STYLE}</style>
      <div className="ghx-carte" style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 14 }}><Champ label="Du" style={{ flex: '1 1 130px', maxWidth: 220 }}><input type="date" className="ghx-in" max={f.fin} value={f.debut} onChange={x => x.target.value && setF({ ...f, debut: x.target.value })} /></Champ><Champ label="Au" style={{ flex: '1 1 130px', maxWidth: 220 }}><input type="date" className="ghx-in" min={f.debut} max={iso(0)} value={f.fin} onChange={x => x.target.value && setF({ ...f, fin: x.target.value })} /></Champ>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>{[[7, '7 jours'], [30, '30 jours'], [90, '90 jours']].map(([n, t]) => <Btn key={n} petit aria-pressed={f.debut === iso(1 - n) && f.fin === iso(0)} onClick={() => setF({ debut: iso(1 - n), fin: iso(0) })}>{t}</Btn>)}</div></div>
      <div className="sy-grille">
        <Carte titre="À traiter" sous="Situation d'aujourd'hui">
          <Rang l="Articles épuisés" v={nombre(a.epuises)} alerte={a.epuises > 0} onClick={() => onVue('commander')} /><Rang l="Articles sous leur seuil" v={nombre(a.bas)} onClick={() => onVue('commander')} />
          <Rang l="Lots périmés" v={nombre(a.lots_perimes)} alerte={a.lots_perimes > 0} onClick={() => onVue('lots')} /><Rang l="Lots à consommer bientôt" v={nombre(a.lots_bientot)} onClick={() => onVue('lots')} />
          <Rang l="Demandes d'achat à valider" v={nombre(d.achats.demandes)} onClick={() => onVue('achats')} /><Rang l="Commandes pas encore reçues" sous={d.achats.retards > 0 ? `dont ${d.achats.retards} en retard` : ''} v={nombre(d.achats.commandes)} onClick={() => onVue('achats')} />
          <Rang l="Objets manquants" v={nombre(d.manquants)} alerte={d.manquants > 0} onClick={() => onVue('objets')} /><Rang l="Inventaires en cours" v={nombre(d.inventaires.ouverts)} onClick={() => onVue('inventaires')} /></Carte>
        <Carte titre="Achats et consommation par mois" sous="Six mois jusqu'à la fin de la période, en FCFA"><Mois key={d.fin} mois={d.mois} /></Carte>
        <Carte titre="Sur la période"><Rang l="Achats entrés en stock" sous={`${pluriel(p.entrees, 'entrée')}${p.achats_sans_prix ? `, dont ${p.achats_sans_prix} sans prix` : ''}`} v={fcfa(p.achats)} /><Rang l="Consommation, au coût moyen" sous={`${pluriel(p.sorties, 'sortie')}${p.sorties_sans_cout ? `, dont ${p.sorties_sans_cout} sans coût connu` : ''}`} v={fcfa(p.consommation)} /></Carte>
        <Carte titre="Valeur du stock par famille" sous={`${fcfa(v.total)}${v.sans_prix ? `. ${pluriel(v.sans_prix, 'article')} sans prix, non compté${v.sans_prix > 1 ? 's' : ''}` : ''}`}>{v.familles.length ? <Barres lignes={v.familles.map(x => ({ nom: x.nom, sous: `(${pluriel(x.articles, 'article')})`, v: x.valeur }))} /> : <div className="ghx-doux">Aucun article en stock.</div>}</Carte>
        <Carte titre="Consommation par chambre" sous="Les plus élevées de la période">{d.chambres.length ? <Barres lignes={d.chambres.map(x => ({ nom: x.destination, sous: x.sans_cout ? `(${pluriel(x.sans_cout, 'sortie')} sans coût)` : '', v: x.valeur || (x.sans_cout ? null : 0) }))} /> : <div className="ghx-doux">Aucune consommation sur cette période.</div>}</Carte>
        <Carte titre="Articles les plus consommés" sous="En valeur, sur la période">{d.articles_consommes.length ? <Barres lignes={d.articles_consommes.map(x => ({ nom: x.nom, sous: `(${nombre(x.quantite)} ${unite(x.quantite, x.unite)})`, v: x.valeur }))} /> : <div className="ghx-doux">Aucune consommation sur cette période.</div>}</Carte>
        <Carte titre="Linge et équipements" sous="Objets suivis à l'unité"><Rang l="Linge disponible" v={`${nombre(l.disponible)} sur ${nombre(l.total)}`} onClick={() => onVue('objets')} /><Rang l="Linge dans les chambres" v={nombre(l.chambres)} /><Rang l="Linge en blanchisserie" v={nombre(l.blanchisserie)} />{l.a_controler > 0 && <Rang l="Linge revenu, à contrôler" v={nombre(l.a_controler)} />}{l.endommage > 0 && <Rang l="Linge endommagé" v={nombre(l.endommage)} alerte />}
          <Rang l="Équipements affectés" v={`${nombre(e.affectes)} sur ${nombre(e.total)}`} /><Rang l="Équipements en panne ou en maintenance" v={nombre(e.maintenance)} alerte={e.maintenance > 0} /></Carte>
        <Carte titre="Mobilier par appartement" sous={pluriel(m.total, 'meuble')}>{m.appartements.length ? m.appartements.map(x => <Rang key={x.code} l={x.code} v={nombre(x.nb)} />) : <div className="ghx-doux">Aucun meuble enregistré dans un appartement.</div>}</Carte>
        <Carte titre="Derniers écarts d'inventaire">{d.inventaires.derniers.length ? d.inventaires.derniers.map(i => <Rang key={i.id} l={i.nom} sous={`${i.numero}, ${new Date(i.date).toLocaleDateString('fr-FR')}, ${pluriel(i.ecarts, 'écart')}`} v={i.moins || i.plus ? `${i.moins ? `−${nombre(i.moins)}` : ''}${i.moins && i.plus ? ' / ' : ''}${i.plus ? `+${nombre(i.plus)}` : ''}` : '0'} alerte={i.moins > 0} onClick={() => onInventaire(i.id)} />) : <div className="ghx-doux">Aucun inventaire clôturé.</div>}</Carte>
        <Carte titre="Exports" sous="Les listes datées suivent la période choisie en haut">{EXPORTS.map(([n, t, daté]) => <div key={n} className="sy-lien" style={{ alignItems: 'center', flexWrap: 'wrap' }}><span style={{ flex: '1 1 150px', minWidth: 0 }}><b style={{ fontWeight: 600 }}>{t}</b>{daté && <span className="ghx-doux" style={{ display: 'block' }}>sur la période</span>}</span><span style={{ display: 'flex', gap: 6 }}>{[['xlsx', 'Excel'], ['pdf', 'PDF']].map(([x, y]) => <Btn key={x} petit disabled={!!occupe} aria-label={`${t}, ${y}`} onClick={() => exporter(n, x)}>{occupe === n + x ? '…' : y}</Btn>)}</span></div>)}</Carte>
      </div>
    </>
  )
}
