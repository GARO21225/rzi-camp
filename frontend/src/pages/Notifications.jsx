// Centre de notifications (étape 3 du plan, 23/12/2026) : tout ce qui a été reçu, pas seulement les 10 dernières de la cloche.
// Filtres, compteurs et pages viennent du serveur (evenements/centre.py) ; chacun ne voit que les siennes.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { notifications as api } from '../api'
import { toast } from '../toast'
import { useSurPulse } from '../hooks/useSurPulse'
import { pageDe, parJour, titreCourt } from '../utils/centreNotif'
import { Badge, Btn, C, messageErreur, STYLE_GH } from '../components/guesthouse/ui'

const STYLE = `
.cn { max-width: 860px; padding-bottom: 130px; }      /* le bouton du bas passe au-dessus des bandeaux fixes */
.cn-chips { display: flex; gap: 6px; overflow-x: auto; padding: 3px 3px 8px; margin: 0 -3px; }
.cn-chips .ghx-btn { flex-shrink: 0; }
.cn-liste { list-style: none; margin: 0; padding: 0; }
.cn-liste li { display: flex; align-items: flex-start; border-top: 1px solid #eceff6; }
.cn-liste li:first-child { border-top: 0; }
.cn-ouvrir { flex: 1; min-width: 0; display: grid; gap: 3px; text-align: left; border: 0; background: transparent; padding: 13px 4px 13px 18px; font: inherit; color: inherit; cursor: pointer; border-radius: 8px; position: relative; }
.cn-point { position: absolute; left: 3px; top: 20px; width: 8px; height: 8px; border-radius: 50%; background: ${C.marque}; }
.cn-msg { font-size: 13.5px; line-height: 1.45; color: ${C.texte}; white-space: pre-line; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden; }
.cn-etat.ghx-btn { margin-top: 8px; white-space: normal; max-width: 86px; line-height: 1.2; text-align: center; }
@media (hover: hover) and (pointer: fine) { .cn-ouvrir:hover { background: ${C.fond}; } }
`

export default function Notifications() {
  const naviguer = useNavigate()
  const [etat, setEtat] = useState('non_lues'), [cat, setCat] = useState(''), [urgent, setUrgent] = useState(false)
  const [saisie, setSaisie] = useState(''), [q, setQ] = useState('')
  const [d, setD] = useState(null), [panne, setPanne] = useState(false), [occupe, setOccupe] = useState(false)
  useEffect(() => { const t = setTimeout(() => setQ(saisie.trim()), 300); return () => clearTimeout(t) }, [saisie])
  const filtres = useMemo(() => ({ categorie: cat || undefined, urgent: urgent ? 1 : undefined, q: q || undefined }), [cat, urgent, q])
  const tour = useRef(0)      // seule la dernière demande compte (filtre changé pendant un chargement)

  const charger = useCallback(async () => {
    const n = ++tour.current
    try { const r = await api.centre({ etat, ...filtres }); if (n === tour.current) { setD(r.data); setPanne(false) } } catch { if (n === tour.current) setPanne(true) }
  }, [etat, filtres])
  useEffect(() => { charger() }, [charger])
  // Une nouvelle notification arrive : la première page se met à jour, sauf si la personne est remontée plus loin dans le passé
  const etendu = (d?.notifications.length || 0) > 30
  useSurPulse(['notifs'], () => { if (!etendu) charger() })

  const suite = async () => {
    const n = tour.current
    setOccupe(true)
    try {
      const r = await api.centre({ etat, ...filtres, avant: d.suite })
      if (n === tour.current) setD(x => ({ ...x, notifications: [...x.notifications, ...r.data.notifications], suite: r.data.suite }))
    } catch (e) { toast.error(messageErreur(e)) }
    setOccupe(false)
  }
  const poser = (n, lu) => setD(x => ({ ...x, non_lues: x.non_lues + (lu ? -1 : 1), notifications: x.notifications.map(y => (y.id === n.id ? { ...y, lu } : y)),
    categories: x.categories.map(c => (c.code === n.categorie ? { ...c, non_lues: c.non_lues + (lu ? -1 : 1) } : c)) }))
  const marquer = async (n, lu) => {
    poser(n, lu)
    try { await api.lire(n.id, lu) } catch (e) { poser(n, !lu); toast.error(messageErreur(e)) }
  }
  const ouvrir = n => { if (!n.lu) api.lire(n.id).catch(() => {}); naviguer(pageDe(n.lien)) }
  const filtre = cat || urgent || q
  const toutLire = async () => {
    setOccupe(true)
    try { await api.toutLire(filtres); toast.success(filtre ? 'Notifications affichées marquées comme lues.' : 'Toutes les notifications sont lues.'); await charger() } catch (e) { toast.error(messageErreur(e)) }
    setOccupe(false)
  }
  const nom = Object.fromEntries((d?.categories || []).map(c => [c.code, c.libelle]))
  const reste = d?.notifications.some(n => !n.lu)

  return (
    <div className="ghx cn">
      <style>{STYLE_GH + STYLE}</style>
      <header className="ghx-tete" style={{ marginBottom: 16 }}>
        <div style={{ flex: '1 1 220px', minWidth: 0 }}><h1>Notifications</h1><div className="ghx-doux" style={{ marginTop: 3 }} aria-live="polite">{!d ? 'Chargement…' : d.non_lues ? `${d.non_lues} non lue${d.non_lues > 1 ? 's' : ''}` : 'Tout est lu'}</div></div>
        <Btn ico="coche" disabled={occupe || !reste} onClick={toutLire}>{filtre ? 'Marquer ce filtre comme lu' : 'Tout marquer comme lu'}</Btn>
      </header>
      <div className="ghx-tete" style={{ marginBottom: 10 }}>
        <div role="group" aria-label="État" style={{ display: 'flex', gap: 6 }}>{[['non_lues', 'Non lues'], ['', 'Toutes']].map(([k, l]) => <Btn key={k} petit aria-pressed={etat === k} onClick={() => setEtat(k)}>{l}</Btn>)}</div>
        <Btn petit ico="alerte" aria-pressed={urgent} onClick={() => setUrgent(v => !v)}>Urgentes</Btn>
        <input className="ghx-in" type="search" value={saisie} onChange={e => setSaisie(e.target.value)} placeholder="Nom, chambre, numéro…" aria-label="Chercher dans les notifications" style={{ flex: '1 1 200px' }} />
      </div>
      {d?.categories.length > 1 && <div role="group" aria-label="Module" className="cn-chips">
        <Btn petit aria-pressed={!cat} onClick={() => setCat('')}>Tous les modules</Btn>
        {d.categories.map(c => <Btn key={c.code} petit aria-pressed={cat === c.code} onClick={() => setCat(x => (x === c.code ? '' : c.code))}>{c.libelle}{c.non_lues > 0 && <span className="ghx-num" style={{ color: C.marque }} aria-label={`${c.non_lues} non lues`}>{c.non_lues}</span>}</Btn>)}</div>}

      {panne && <div role="alert" className="ghx-carte ghx-tete" style={{ background: C.rougeClair, borderColor: '#f0c4bf', marginTop: 8 }}><span style={{ flex: 1, color: C.rouge, fontWeight: 600 }}>Les notifications n'ont pas pu être chargées.</span><Btn petit onClick={charger}>Réessayer</Btn></div>}
      {!d ? !panne && <div role="status" className="ghx-doux" style={{ padding: 24 }}>Chargement…</div> : !d.notifications.length ? (
        <div className="ghx-carte" style={{ marginTop: 8, padding: '34px 18px', textAlign: 'center' }}>
          <div style={{ fontWeight: 600 }}>{filtre ? 'Aucune notification ne correspond.' : etat ? 'Rien de nouveau.' : 'Aucune notification pour le moment.'}</div>
          <div style={{ marginTop: 10, display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>
            {filtre && <Btn petit onClick={() => { setCat(''); setUrgent(false); setSaisie(''); setQ('') }}>Retirer les filtres</Btn>}
            {etat && d.categories.length > 0 && <Btn petit onClick={() => setEtat('')}>Voir aussi les notifications lues</Btn>}</div></div>
      ) : <>
        {parJour(d.notifications).map(g => (
          <section key={g.jour} style={{ marginTop: 14 }}><h2 style={{ margin: '0 0 8px', fontSize: 14, color: C.texte }}>{g.jour}</h2>
            <ul className="cn-liste ghx-carte" style={{ padding: '2px 10px 2px 8px' }}>{g.lignes.map(n => (
              <li key={n.id}>
                <button type="button" className="cn-ouvrir" onClick={() => ouvrir(n)}>
                  {!n.lu && <span className="cn-point" role="img" aria-label="Non lue" />}
                  <span style={{ display: 'flex', gap: '4px 8px', flexWrap: 'wrap', alignItems: 'center' }}><span style={{ fontWeight: n.lu ? 500 : 700, fontSize: 14.5, overflowWrap: 'anywhere', minWidth: 0 }}>{titreCourt(n.titre)}</span>{n.urgent && <Badge ton="rouge">Urgent</Badge>}</span>
                  {n.message && <span className="cn-msg">{n.message}</span>}
                  <span className="ghx-doux ghx-num">{nom[n.categorie] || 'Autres'}, {new Date(n.date).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</span>
                </button>
                <button type="button" className="ghx-btn cn-etat" data-genre="lien" data-petit onClick={() => marquer(n, !n.lu)} aria-label={`Marquer « ${titreCourt(n.titre)} » comme ${n.lu ? 'non lue' : 'lue'}`}>{n.lu ? 'Marquer non lu' : 'Marquer lu'}</button>
              </li>))}</ul></section>))}
        {d.suite && <div style={{ textAlign: 'center', marginTop: 16 }}><Btn disabled={occupe} onClick={suite}>{occupe ? 'Chargement…' : 'Afficher les plus anciennes'}</Btn></div>}
      </>}
    </div>
  )
}
