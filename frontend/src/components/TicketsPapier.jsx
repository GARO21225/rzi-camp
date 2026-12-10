// Tickets papier d'un évènement (admin) : un nombre de tickets par catégorie de boisson
// (🍺 Alcool, 🥤 Sucrerie, 🍺🥤 Alcool + Sucrerie), imprimés en planche sur une feuille A4 ordinaire.
// S'ajoute aux QR personnels (« Mon QR »), qui restent inchangés ; le scan à l'entrée est le même.
import React, { useEffect, useState } from 'react'
import { evenements as evtAPI } from '../api'
import { toast } from '../toast'
import { imprimerHtml } from '../utils/impression'
import { planchesTickets, CATEGORIES_TICKETS, TICKETS_PAR_PAGE } from '../utils/ticketsPapier'
import { DELAIS_SCAN } from '../utils/delaisScan'

const VIDE = { alcool: '', sucrerie: '', alcool_sucrerie: '' }

export default function TicketsPapier({ evt, onFermer, onChange }) {
  const [compte, setCompte] = useState(null)
  const [saisie, setSaisie] = useState(VIDE)
  const [occupe, setOccupe] = useState('')
  // Boissons par personne (= scans acceptés) : réglage de l'évènement, imprimé sur les nouveaux tickets.
  // Nombre général + nombre propre à chaque catégorie (vide = nombre général).
  const [boissons, setBoissons] = useState(String(evt.boissons_par_qr || 1))
  const [boissonsCat, setBoissonsCat] = useState(() => Object.fromEntries(
    CATEGORIES_TICKETS.map(c => [c.cle, evt.boissons_categories?.[c.cle] ? String(evt.boissons_categories[c.cle]) : ''])))
  const borne = (v, min) => Math.min(50, Math.max(min, parseInt(v, 10) || 0))
  const nbBoissons = borne(boissons, 1)
  const reglageCat = Object.fromEntries(Object.entries(boissonsCat).map(([k, v]) => [k, borne(v, 0)]).filter(([, v]) => v > 0))
  const boissonsDe = (cle) => reglageCat[cle] || nbBoissons
  const [delai, setDelai] = useState(evt.delai_entre_scans ?? 60)
  const changerDelai = async (v) => {
    setDelai(v)
    try {
      await evtAPI.update(evt.id, { delai_entre_scans: v })
      evt.delai_entre_scans = v; onChange?.()
      toast.success(v ? `⏱️ ${DELAIS_SCAN.find(d => d.v === v)?.l || v + ' s'} minimum entre 2 scans du même code` : '⏱️ Aucun délai entre deux scans')
    } catch (e) { toast.error(e.response?.data?.delai_entre_scans?.[0] || 'Réglage non enregistré') }
  }
  const enregistrerBoissons = async () => {
    const avant = JSON.stringify([evt.boissons_par_qr || 1, evt.boissons_categories || {}])
    if (avant === JSON.stringify([nbBoissons, reglageCat])) return
    try {
      await evtAPI.update(evt.id, { boissons_par_qr: nbBoissons, boissons_categories: reglageCat })
      evt.boissons_par_qr = nbBoissons; evt.boissons_categories = reglageCat; onChange?.()
      toast.success('🍹 Nombre de boissons enregistré')
    } catch (e) { toast.error(e.response?.data?.boissons_categories?.[0] || e.response?.data?.boissons_par_qr?.[0] || 'Réglage non enregistré') }
  }

  const charger = () => evtAPI.ticketsPapier(evt.id).then(r => setCompte(r.data.par_categorie)).catch(e => toast.error(e.response?.data?.error || 'Chargement impossible'))
  useEffect(() => { charger() }, [evt.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const imprimer = async (params, quoi) => {
    setOccupe(quoi)
    try {
      const r = await evtAPI.ticketsPapier(evt.id, { ...params, qr: 1 })
      const tickets = r.data.tickets || []
      if (!tickets.length) { toast.info('Aucun ticket à imprimer.'); return }
      imprimerHtml(planchesTickets(tickets, evt), `Tickets — ${evt.titre}`)
      toast.success(`${tickets.length} ticket(s) · ${Math.ceil(tickets.length / TICKETS_PAR_PAGE)} page(s) A4`)
    } catch (e) { toast.error(e.response?.data?.error || 'Impression impossible') }
    finally { setOccupe('') }
  }

  const nombres = Object.fromEntries(CATEGORIES_TICKETS.map(c => [c.cle, Math.max(0, parseInt(saisie[c.cle], 10) || 0)]))
  const total = Object.values(nombres).reduce((a, b) => a + b, 0)

  const creer = async () => {
    if (!total) return toast.error('Indiquez au moins un ticket.')
    setOccupe('creer')
    try {
      await enregistrerBoissons()
      const r = await evtAPI.creerTicketsPapier(evt.id, { ...nombres,
        boissons_categories: Object.fromEntries(CATEGORIES_TICKETS.map(c => [c.cle, boissonsDe(c.cle)])) })
      setCompte(r.data.par_categorie); setSaisie(VIDE); onChange?.()
      toast.success(`${r.data.crees} tickets créés (n° ${r.data.de} à ${r.data.a})`)
      setOccupe('')
      await imprimer({ de: r.data.de, a: r.data.a }, 'creer')
    } catch (e) { toast.error(e.response?.data?.error || 'Création impossible'); setOccupe('') }
  }

  const champ = { width: 70, border: '1px solid #cbd5e1', borderRadius: 8, padding: '8px 6px', fontSize: 15, fontWeight: 700, textAlign: 'center' }
  const bouton = (fond, actif = true) => ({ background: actif ? fond : '#cbd5e1', color: '#fff', border: 'none', borderRadius: 9, padding: '11px 14px', fontSize: 13.5, fontWeight: 700, cursor: actif ? 'pointer' : 'default' })

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,.6)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 16 }}
      onClick={e => e.target === e.currentTarget && onFermer()}>
      <div style={{ background: '#fff', borderRadius: 16, maxWidth: 470, width: '100%', maxHeight: '90vh', overflowY: 'auto' }}>
        <div style={{ padding: '14px 18px', background: '#0f2a5c', color: '#fff', display: 'flex', justifyContent: 'space-between', alignItems: 'center', position: 'sticky', top: 0 }}>
          <div style={{ fontWeight: 700, fontSize: 14 }}>🎟️ Tickets papier — {evt.titre}</div>
          <button onClick={onFermer} aria-label="Fermer" style={{ background: 'rgba(255,255,255,.2)', border: 'none', color: '#fff', borderRadius: 6, cursor: 'pointer', width: 28, height: 28, fontSize: 16 }}>✕</button>
        </div>
        <div style={{ padding: 18 }}>
          <p style={{ margin: '0 0 14px', fontSize: 12.5, color: '#475569', lineHeight: 1.45 }}>
            Tickets <b>anonymes</b> pour des personnes <b>non inscrites</b> : indiquez combien en imprimer par catégorie. Chaque ticket porte un QR scanné au service
            avec « 📷 Scanner » (ou son numéro saisi à la main) : <b>1 scan = 1 boisson</b>, autant de scans que de boissons prévues. Impression sur feuille A4 ordinaire, {TICKETS_PAR_PAGE} tickets par page, à découper.
            Les QR personnels (« Mon QR ») continuent de fonctionner comme avant.
          </p>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', border: '1.5px solid #d08800', borderRadius: 12, background: '#fffbeb', marginBottom: 10 }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 800, fontSize: 14, color: '#0f172a' }}>🍹 Boissons par personne (par défaut)</div>
              <div style={{ fontSize: 11.5, color: '#64748b', marginTop: 2 }}>Nombre de scans acceptés par ticket et par QR personnel, sauf nombre propre à une catégorie (🍹 ci-dessous). Les tickets déjà imprimés gardent leur nombre.</div>
            </div>
            <input type="number" min="1" max="50" inputMode="numeric" aria-label="Boissons par personne"
              value={boissons} onChange={e => setBoissons(e.target.value)} onBlur={enregistrerBoissons} style={champ} />
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', border: '1px solid #e2e8f0', borderRadius: 12, background: '#f8fafc', marginBottom: 10, fontSize: 13, fontWeight: 800, color: '#0f172a' }}>
            <span style={{ flex: 1, minWidth: 0 }}>⏱️ Délai entre 2 scans du même code
              <span style={{ display: 'block', fontSize: 11.5, fontWeight: 400, color: '#64748b', marginTop: 2 }}>Rescanné trop tôt = refusé, non compté.</span>
            </span>
            <select value={delai} onChange={e => changerDelai(Number(e.target.value))} aria-label="Délai entre deux scans du même code"
              style={{ border: '1px solid #cbd5e1', borderRadius: 8, padding: '8px 6px', fontSize: 13.5, fontWeight: 700, background: '#fff' }}>
              {DELAIS_SCAN.map(d => <option key={d.v} value={d.v}>{d.l}</option>)}
            </select>
          </label>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {CATEGORIES_TICKETS.map(c => {
              const k = compte?.[c.cle]
              return (
                <div key={c.cle} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', border: '1px solid #e2e8f0', borderRadius: 12, background: '#f8fafc' }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 800, fontSize: 14, color: '#0f172a' }}>{c.icone} {c.label}</div>
                    <div style={{ fontSize: 11.5, color: '#64748b', marginTop: 2 }}>
                      {k ? `${k.tickets} ticket(s) papier · ${k.personnels} QR perso · ${k.scannes} scanné(s)` : '…'}
                      {k && k.boissons_prevues > k.tickets + k.personnels ? ` · 🍹 ${k.boissons_servies}/${k.boissons_prevues} boissons` : ''}
                    </div>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6, fontSize: 11.5, fontWeight: 700, color: '#92400e' }}>
                      🍹 Boissons / code
                      <input type="number" min="1" max="50" inputMode="numeric" placeholder={String(nbBoissons)} aria-label={`Boissons par code ${c.label}`}
                        value={boissonsCat[c.cle]} onChange={e => setBoissonsCat(s => ({ ...s, [c.cle]: e.target.value }))} onBlur={enregistrerBoissons}
                        style={{ ...champ, width: 54, padding: '4px 4px', fontSize: 13 }} />
                    </label>
                  </div>
                  <input type="number" min="0" max="2000" inputMode="numeric" placeholder="0" aria-label={`Nombre de tickets ${c.label}`}
                    value={saisie[c.cle]} onChange={e => setSaisie(s => ({ ...s, [c.cle]: e.target.value }))} style={champ} />
                  <button title="Réimprimer les tickets non utilisés de cette catégorie" aria-label={`Réimprimer ${c.label}`}
                    disabled={!!occupe || !k?.tickets} onClick={() => imprimer({ categorie: c.cle, non_utilises: 1 }, c.cle)}
                    style={{ border: '1px solid #cbd5e1', background: '#fff', borderRadius: 8, width: 38, height: 38, cursor: k?.tickets ? 'pointer' : 'default', opacity: k?.tickets ? 1 : .4, fontSize: 16 }}>
                    {occupe === c.cle ? '⏳' : '🖨️'}
                  </button>
                </div>
              )
            })}
          </div>
          <button onClick={creer} disabled={!!occupe || !total} style={{ ...bouton('#d08800', !occupe && total > 0), width: '100%', marginTop: 16 }}>
            {occupe === 'creer' ? '⏳ Préparation…' : total ? `Créer et imprimer ${total} ticket(s)` : 'Créer et imprimer'}
          </button>
          <button onClick={() => imprimer({ non_utilises: 1 }, 'tous')} disabled={!!occupe}
            style={{ width: '100%', marginTop: 8, background: '#fff', color: '#0f2a5c', border: '1px solid #0f2a5c', borderRadius: 9, padding: '10px 14px', fontSize: 13, fontWeight: 700, cursor: 'pointer' }}>
            {occupe === 'tous' ? '⏳ Préparation…' : '🖨️ Réimprimer tous les tickets non utilisés'}
          </button>
        </div>
      </div>
    </div>
  )
}
