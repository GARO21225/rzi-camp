// Fiche RÉELLE d'un appartement ou d'une pièce, ouverte depuis la vue 3D, le plan ou l'administration :
// état (calculé par le serveur), occupants, pièces, équipements, incidents de maintenance
// (module Maintenance existant, lié par l'identifiant), historique des modifications.
import React, { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { guesthouseAPI, incidents as incidentsAPI } from '../../api'
import { toast } from '../../toast'
import { useStore } from '../../store'
import { Link } from 'react-router-dom'
import { droitsWarehouse } from '../../constants/roleNav'
import { BoutonsSejour, TYPE_COURT } from './Sejour'
import { COULEURS_ETAT, LIBELLES_ETAT } from '../../utils/guestHouse3d'

const ResidentPermanent = lazy(() => import('./ResidentPermanent'))
const AttribuerChambre = lazy(() => import('./AttribuerChambre'))
const fmt = d => d ? new Date(d).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'
const inp = { padding: '8px 10px', border: '1px solid #cbd5e1', borderRadius: 8, fontSize: 13, width: '100%', boxSizing: 'border-box' }
const CATEGORIES = ['Plomberie', 'Electricite', 'Serrurerie', 'Climatisation', 'Toiture', 'Proprete', 'Informatique', 'Autre']

export function BadgeEtat({ etat }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 700, padding: '3px 10px', borderRadius: 99,
      background: `${COULEURS_ETAT[etat] || '#94a3b8'}22`, color: '#0f172a' }}>
      <span style={{ width: 9, height: 9, borderRadius: 99, background: COULEURS_ETAT[etat] || '#94a3b8' }} />{LIBELLES_ETAT[etat] || etat}
    </span>
  )
}

function Section({ titre, children }) {
  return (
    <div style={{ marginTop: 16 }}>
      <div style={{ fontSize: 12, fontWeight: 800, color: '#475569', textTransform: 'uppercase', letterSpacing: '.04em', marginBottom: 6 }}>{titre}</div>
      {children}
    </div>
  )
}

export default function FicheEspace({ type, id, onClose, onOuvrir, onEntrer, onChange }) {
  const { user } = useStore()
  const [f, setF] = useState(null)
  const [signal, setSignal] = useState(null), [biens, setBiens] = useState(null), [attribuer, setAttribuer] = useState(false)      // objets suivis du warehouse (lot 3a)
  const charger = useCallback(() => {
    const api = type === 'piece' ? guesthouseAPI.pieces : guesthouseAPI.appartements
    api.fiche(id).then(r => setF(r.data)).catch(() => toast.error('Fiche introuvable.'))
  }, [type, id])
  useEffect(() => { setF(null); charger() }, [charger])
  useEffect(() => { setBiens(null); if (droitsWarehouse(user).size) guesthouseAPI.warehouse.biens.list({ espace: `${type}:${id}` }).then(r => setBiens(r.data.biens)).catch(() => {}) }, [type, id, user])

  const signaler = async () => {
    if (!signal.titre?.trim()) { toast.error('Décrivez le problème.'); return }
    try {
      await incidentsAPI.create({ titre: signal.titre.trim(), description: signal.description || signal.titre, categorie: signal.categorie,
        priorite: signal.priorite, residence: f.code, bloc: f.batiment_code })
      toast.success('Incident transmis à la maintenance.')
      setSignal(null); charger(); onChange?.()
    } catch (e) { toast.error(e.response?.data?.error || 'Envoi impossible.') }
  }

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 1200, background: 'rgba(15,23,42,.6)', backdropFilter: 'blur(4px)', display: 'flex', justifyContent: 'flex-end' }}>
      <div onClick={e => e.stopPropagation()} role="dialog" aria-label="Fiche de l'espace"
        style={{ width: 'min(460px, 100%)', height: '100%', overflowY: 'auto', background: '#fff', boxShadow: '-12px 0 40px rgba(15,23,42,.2)' }}>
        <div style={{ position: 'sticky', top: 0, background: '#fff', borderBottom: '1px solid #e2e8f0', padding: '14px 16px', display: 'flex', alignItems: 'center', gap: 10, zIndex: 1 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 12, color: '#64748b' }}>{type === 'piece' ? `Pièce · appartement ${f?.appartement_code || ''}` : `Appartement · niveau ${f?.niveau_numero ?? ''}`}</div>
            <div style={{ fontSize: 18, fontWeight: 800, color: '#0f172a', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {f ? `${f.type_icone || ''} ${f.code}${f.nom ? ` — ${f.nom}` : ''}` : 'Chargement…'}
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Fermer" style={{ border: 'none', background: '#f1f5f9', borderRadius: 10, width: 38, height: 38, fontSize: 18, cursor: 'pointer' }}>✕</button>
        </div>
        {f && (
          <div style={{ padding: 16 }}>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <BadgeEtat etat={f.etat_affiche} />
              {f.type_label && <span style={{ fontSize: 12, color: '#475569' }}>{f.type_label}</span>}
              {!f.actif && <span style={{ fontSize: 12, color: '#b91c1c' }}>Retiré du parc</span>}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 8, marginTop: 12 }}>
              {[['Surface', f.surface_m2 ? `${f.surface_m2} m²` : '—'], [type === 'piece' ? 'Résidents' : 'Capacité', type === 'piece' ? (f.est_chambre ? '1 (chambre)' : '— (pas une chambre)') : `${f.capacite} chambre(s) · ${f.chambres_libres ?? 0} libre(s)`],
                ['État saisi', { disponible: 'Disponible', maintenance: 'Maintenance', hors_service: 'Hors service' }[f.etat] || f.etat],
                ['Modèle 3D', f.ref_modele_3d || (f.geometrie ? 'plan saisi' : 'non relié')]].map(([l, v]) => (
                <div key={l} style={{ background: '#f8fafc', borderRadius: 10, padding: '8px 10px' }}>
                  <div style={{ fontSize: 11, color: '#64748b' }}>{l}</div><div style={{ fontWeight: 700, fontSize: 14, overflowWrap: 'anywhere' }}>{v}</div>
                </div>
              ))}
            </div>
            {f.description && <p style={{ fontSize: 13, color: '#334155', marginTop: 10 }}>{f.description}</p>}
            {type === 'appartement' && onEntrer && (
              <button type="button" onClick={() => onEntrer(f)} style={{ marginTop: 12, width: '100%', padding: '10px', borderRadius: 10, border: 'none', background: '#1e3a8a', color: '#fff', fontWeight: 700, cursor: 'pointer' }}>🚪 Entrer dans l'appartement (vue intérieure)</button>
            )}
            <Section titre="Équipements">
              {f.equipements?.length ? <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>{f.equipements.map(e => <span key={e} style={{ fontSize: 12, background: '#eef2ff', borderRadius: 99, padding: '3px 10px' }}>{e}</span>)}</div>
                : <div style={{ fontSize: 13, color: '#475569' }}>Aucun équipement renseigné.</div>}
            </Section>
            {biens?.length > 0 && (
              <Section titre={`Linge, équipements et mobilier suivis (${biens.length})`}>
                {biens.slice(0, 40).map(b => <Link key={b.id} to={`/warehouse?objet=${b.id}`} style={{ display: 'flex', gap: 8, padding: '9px 0', borderBottom: '1px solid #f1f5f9', fontSize: 13.5, color: '#0f172a', textDecoration: 'none' }}><span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}><b>{b.designation}</b> <span style={{ color: '#475569' }}>{b.code}{type === 'appartement' ? `, ${b.lieu_nom}` : ''}</span></span><span style={{ color: b.manquant_depuis ? '#b91c1c' : '#475569' }}>{b.manquant_depuis ? 'Manquant' : b.statut_label}</span></Link>)}
                {biens.length > 40 && <Link to="/warehouse">Voir les {biens.length} objets</Link>}
              </Section>
            )}
            {type === 'appartement' && (
              <Section titre={`Pièces (${f.pieces?.length || 0})`}>
                {f.pieces?.length ? f.pieces.map(p => (
                  <button key={p.id} type="button" onClick={() => onOuvrir?.('piece', p.id)}
                    style={{ display: 'flex', width: '100%', alignItems: 'center', gap: 8, padding: '8px 10px', border: '1px solid #e2e8f0', borderRadius: 10, background: '#fff', marginBottom: 6, cursor: 'pointer', textAlign: 'left' }}>
                    <span>{p.type_icone}</span><b style={{ fontSize: 13 }}>{p.code}</b><span style={{ fontSize: 12, color: '#64748b', flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.nom || p.type_label}</span>
                    <BadgeEtat etat={p.etat_affiche} />
                  </button>
                )) : <div style={{ fontSize: 13, color: '#475569' }}>Aucune pièce saisie.</div>}
              </Section>
            )}
            {f.titulaire && <Section titre="Résident permanent"><Suspense fallback={null}><ResidentPermanent droit={f.titulaire} chambre={f.code} onFait={() => { charger(); onChange?.() }} /></Suspense></Section>}
            <Section titre="Occupation">
              {type === 'piece' && f.est_chambre && f.actif && ['disponible', 'reserve'].includes(f.etat_affiche) && (
                <button type="button" onClick={() => setAttribuer(true)} style={{ width: '100%', minHeight: 44, marginBottom: 6, borderRadius: 10, border: 'none', background: '#33408b', color: '#fff', fontWeight: 700, cursor: 'pointer' }}>Attribuer à une personne</button>)}
              {attribuer && <Suspense fallback={null}><AttribuerChambre chambre={{ id, code: f.code, appartement_code: f.appartement_code, titulaire: f.titulaire }} onClose={() => setAttribuer(false)} onFait={() => { setAttribuer(false); charger(); onChange?.() }} /></Suspense>}
              {f.occupations?.length ? f.occupations.slice(0, 12).map(o => (
                <div key={o.id} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 13.5, padding: '9px 0', borderBottom: '1px solid #f1f5f9' }}>
                  <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                    <b style={{ overflowWrap: 'anywhere' }}>{o.occupant_nom}</b> <span style={{ color: '#475569' }}>· {TYPE_COURT[o.type_resident || '']}</span>
                    <div style={{ color: '#475569', fontSize: 13 }}>{fmt(o.date_arrivee)} → {fmt(o.date_depart)} · {{ prevue: o.preparee ? 'attendu, chambre prête' : 'attendu', en_cours: 'présent', terminee: 'parti', annulee: 'annulé' }[o.statut] || o.statut}</div>
                  </div>
                  <BoutonsSejour sejour={o} onFait={() => { charger(); onChange?.() }} />
                </div>
              )) : <div style={{ fontSize: 13, color: '#475569' }}>Aucun séjour enregistré.</div>}
            </Section>
            <Section titre="Maintenance">
              {f.incidents?.length ? f.incidents.slice(0, 15).map(i => (
                <div key={i.id} style={{ fontSize: 13, padding: '6px 0', borderBottom: '1px solid #f1f5f9', display: 'flex', gap: 8 }}>
                  <span>{['declare', 'assigne', 'en_cours'].includes(i.statut) ? '🔴' : '✅'}</span>
                  <span style={{ flex: 1, minWidth: 0 }}>{i.titre}<span style={{ color: '#475569' }}> · {i.categorie} · {fmt(i.date_creation)}</span></span>
                  <span style={{ fontSize: 11, color: '#64748b' }}>{i.statut}</span>
                </div>
              )) : <div style={{ fontSize: 13, color: '#475569' }}>Aucune intervention.</div>}
              {!signal ? (
                <button type="button" onClick={() => setSignal({ categorie: 'Autre', priorite: 'moyenne', titre: '' })}
                  style={{ marginTop: 8, padding: '8px 12px', borderRadius: 9, border: '1px solid #fca5a5', background: '#fff1f2', color: '#b91c1c', fontWeight: 700, cursor: 'pointer' }}>🔧 Signaler un problème</button>
              ) : (
                <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 6, background: '#f8fafc', padding: 10, borderRadius: 10 }}>
                  <input value={signal.titre} onChange={e => setSignal({ ...signal, titre: e.target.value })} placeholder="Problème (ex. fuite sous l'évier)" style={inp} />
                  <div style={{ display: 'flex', gap: 6 }}>
                    <select value={signal.categorie} onChange={e => setSignal({ ...signal, categorie: e.target.value })} style={inp}>{CATEGORIES.map(c => <option key={c}>{c}</option>)}</select>
                    <select value={signal.priorite} onChange={e => setSignal({ ...signal, priorite: e.target.value })} style={inp}>{['basse', 'moyenne', 'haute', 'critique'].map(c => <option key={c}>{c}</option>)}</select>
                  </div>
                  <textarea rows={2} value={signal.description || ''} onChange={e => setSignal({ ...signal, description: e.target.value })} placeholder="Détails (facultatif)" style={inp} />
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button type="button" onClick={signaler} style={{ flex: 1, padding: 9, borderRadius: 9, border: 'none', background: '#b91c1c', color: '#fff', fontWeight: 700, cursor: 'pointer' }}>Envoyer à la maintenance</button>
                    <button type="button" onClick={() => setSignal(null)} style={{ padding: 9, borderRadius: 9, border: '1px solid #cbd5e1', background: '#fff', cursor: 'pointer' }}>Annuler</button>
                  </div>
                </div>
              )}
            </Section>
            <Section titre="Historique des modifications">
              {f.historique?.length ? f.historique.map((h, i) => (
                <div key={i} style={{ fontSize: 12, color: '#475569', padding: '4px 0' }}>
                  {new Date(h.date).toLocaleString('fr-FR')} · <b>{h.type}</b> par {h.par}{h.champs?.length ? ` (${h.champs.join(', ')})` : ''}
                </div>
              )) : <div style={{ fontSize: 13, color: '#475569' }}>—</div>}
            </Section>
          </div>
        )}
      </div>
    </div>
  )
}
