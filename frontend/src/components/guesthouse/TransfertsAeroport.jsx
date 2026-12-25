// Trajets aéroport de la Guest House (24/12/2026, Edgar : « il doit aller chercher ou déposer les gens à l'aéroport, même principe que la
// mobilité, mais l'élément déclencheur est l'arrivée ou le départ »). Chaque arrivée et chaque départ crée sa ligne tout seul ; on l'organise,
// on le suit et on le termine ici. Serveur : guesthouse/transferts.py. Utilisé par le Centre de Mobilité (onglet Aéroport) et par Parcours.
import React, { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { guesthouseAPI } from '../../api'
import { toast } from '../../toast'
import { jourCourt } from '../../utils/parcours'
import { FenetreBillet, FenetrePreciser, FenetreTransfert, STYLE_PARCOURS } from './Parcours'
import { Badge, Btn, C, messageErreur, STYLE_GH, useTranche } from './ui'

const STATUT = { a_organiser: ['ambre', 'À organiser'], organise: ['marque', 'Organisé'], en_route: ['bleu', 'En route'], fait: ['gris', 'Terminé'] }
export const titreTrajet = x => (x.sens === 'arrivee' ? "Aller chercher à l'aéroport" : "Déposer à l'aéroport")
/** Ce que l'Admin doit encore faire : organiser, préciser, loger. */
export const nombreAFaire = t => (t ? t.transferts.filter(x => x.statut === 'a_organiser').length + t.a_preciser.length + t.sans_chambre.length : 0)

/** Une seule liste, le trajet le plus proche en premier ; sans date à la fin. */
export const tousLesTrajets = t => (!t ? [] : [...t.transferts, ...t.a_preciser.map(x => ({ ...x, genre: 'preciser' })), ...t.sans_chambre.map(x => ({ ...x, genre: 'loger' }))]
  .sort((a, b) => (a.date || '9').localeCompare(b.date || '9') || (a.heure || '99').localeCompare(b.heure || '99')))

function Ligne({ date, heure, aujourdhui, nom, titre, detail, children }) {
  return (
    <li style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 16px', padding: '12px 0', borderTop: '1px solid #eceff6' }}>
      <div className="ghx-num" style={{ width: 82, fontWeight: 700 }}>{date === aujourdhui ? "Aujourd'hui" : jourCourt(date) || 'Sans date'}<div className="ghx-doux" style={{ fontWeight: 400 }}>{heure || 'heure ?'}</div></div>
      <div style={{ flex: '1 1 210px', minWidth: 0 }}><div style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{nom}</div><div style={{ fontSize: 13, color: C.texte, overflowWrap: 'anywhere' }}>{titre}</div>{detail && <div className="ghx-doux" style={{ overflowWrap: 'anywhere' }}>{detail}</div>}</div>
      {children}
    </li>
  )
}

export default function TransfertsAeroport({ t, panne, charger, style }) {
  const aller = useNavigate(), [ouvert, setOuvert] = useState(null), [occupe, setOccupe] = useState(null)
  const fait = () => { setOuvert(null); charger() }
  const etape = async (x, e) => {
    setOccupe(x.id)
    try { const r = await guesthouseAPI.transferts.etape(x.id, e); toast.success(e === 'fait' ? 'Trajet terminé.' : 'Personne prise en charge.'); if (r.data.avertissement) toast.warning(r.data.avertissement, 9000); await charger() } catch (err) { toast.error(messageErreur(err)) } finally { setOccupe(null) }
  }
  const n = nombreAFaire(t), [vus, suite] = useTranche(tousLesTrajets(t), '', 40), BTN = { display: 'flex', gap: 6, flexWrap: 'wrap' }
  return (
    <section className="ghx-carte" aria-labelledby="pc-tr" style={style}>
      <div className="ghx-tete" style={{ marginBottom: 6 }}><div style={{ flex: '1 1 220px' }}><h2 id="pc-tr">Trajets aéroport</h2><div className="ghx-doux">Chaque arrivée et chaque départ s'ajoute tout seul. {t && ` Vous êtes prévenu ${t.annonce_jours ? `${t.annonce_jours * 24} h avant` : 'le jour même'}.`}</div></div>{n > 0 && <Badge ton="ambre">{n} à traiter</Badge>}</div>
      {!t ? !panne && <div role="status" className="ghx-doux">Chargement…</div> : !t.transferts.length && !n ? <p style={{ margin: 0, color: C.texte }}>Personne à aller chercher ni à déposer pour le moment.</p> : (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {vus.map(x => {
            if (x.genre === 'loger') return <Ligne key={`d${x.demande}`} date={x.date} aujourdhui={t.date} nom={x.nom} titre="Arrive, sans chambre pour l'instant"><Badge ton="ambre">À loger</Badge><Btn petit genre="plein" onClick={() => aller(`/demandes?demande=${x.demande}`)}>Prévoir une chambre</Btn></Ligne>
            if (x.genre === 'preciser') return (
              <Ligne key={`p${x.id}${x.sens}`} date={x.date} heure={x.heure} aujourdhui={t.date} nom={x.occupant} titre={x.sens === 'arrivee' ? "Arrive : de l'aéroport ou du camp ?" : "Part : vers l'aéroport ou le camp ?"} detail={x.chambre && `Chambre ${x.chambre}`}>
                <Badge ton="ambre">À préciser</Badge><Btn petit genre="plein" onClick={() => setOuvert({ genre: 'preciser', s: x })}>Préciser</Btn></Ligne>)
            const [ton, lib] = STATUT[x.statut], jourJ = x.date && x.date <= t.date
            return (
              <Ligne key={`${x.sejour}${x.sens}`} date={x.date} heure={x.heure} aujourdhui={t.date} nom={x.nom}
                titre={[titreTrajet(x), x.hotel ? x.maison : x.chambre && `chambre ${x.chambre}`, x.numero_vol && `vol ${x.numero_vol}`, x.sens === 'depart' && x.heure_vol && `embarquement ${x.heure_vol}`].filter(Boolean).join(', ')}
                detail={x.id && [x.chauffeur_nom || x.moyen_label, x.chauffeur_tel, x.vehicule, x.point_rdv].filter(Boolean).join(', ')}>
                <Badge ton={ton}>{lib}</Badge>
                <div style={BTN}>
                  {x.billet_manquant && <Btn petit onClick={() => setOuvert({ genre: 'billet', e: x, nom: x.nom })}>Billet</Btn>}
                  {x.statut === 'a_organiser' && <Btn petit genre="plein" onClick={() => setOuvert({ genre: 'transfert', t: x })}>Organiser</Btn>}
                  {x.statut === 'organise' && <Btn petit onClick={() => setOuvert({ genre: 'transfert', t: x })}>Modifier</Btn>}
                  {x.statut === 'organise' && jourJ && <Btn petit disabled={occupe === x.id} onClick={() => etape(x, 'en_route')}>Pris en charge</Btn>}
                  {x.statut === 'en_route' && <Btn petit genre="plein" disabled={occupe === x.id} onClick={() => etape(x, 'fait')}>Déposé</Btn>}
                </div>
              </Ligne>)
          })}</ul>)}
      {suite}
      {ouvert?.genre === 'billet' && <FenetreBillet etape={ouvert.e} nom={ouvert.nom} onClose={() => setOuvert(null)} onFait={fait} />}
      {ouvert?.genre === 'transfert' && <FenetreTransfert transfert={ouvert.t} donnees={t} onClose={() => setOuvert(null)} onFait={fait} />}
      {ouvert?.genre === 'preciser' && <FenetrePreciser sejour={ouvert.s} onClose={() => setOuvert(null)} onFait={fait} />}
    </section>
  )
}

/** Lecture des trajets, relue chaque minute. actif=false : rien (écran du camp). */
export function useTransferts(actif) {
  const [t, setT] = useState(null), [panne, setPanne] = useState(false)
  const charger = useCallback(() => (actif ? guesthouseAPI.transferts.liste().then(r => { setT(r.data); setPanne(false) }).catch(() => setPanne(true)) : Promise.resolve()), [actif])
  useEffect(() => { if (!actif) return; charger(); const i = setInterval(() => { if (!document.hidden) charger() }, 60000); return () => clearInterval(i) }, [actif, charger])
  useEffect(() => { if (!panne) return; const i = setInterval(charger, 6000); return () => clearInterval(i) }, [panne, charger])      // serveur qui redémarre : on réessaie vite
  return { t, panne, charger }
}

/** Le même bloc, posé dans l'écran du camp (Centre de Mobilité, espace Guest House). */
export function OngletAeroport({ t, panne, charger }) {
  return (
    <div><style>{STYLE_GH + STYLE_PARCOURS}</style>
      {panne && <div role="alert" className="ghx-carte ghx-tete" style={{ background: C.rougeClair, borderColor: '#f0c4bf', marginBottom: 12 }}><span style={{ flex: 1, color: C.rouge, fontWeight: 600 }}>Les trajets ne sont pas encore chargés. Nouvel essai automatique.</span><Btn petit onClick={charger}>Réessayer</Btn></div>}
      <TransfertsAeroport t={t} panne={panne} charger={charger} /></div>
  )
}
