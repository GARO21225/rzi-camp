// Accès à l'application d'une personne logée à la Guest House (23/12/2026, Edgar : « le profil pour les gens qui passent par la Guest »).
// L'accès est automatique (serveur : guesthouse/sorties.acces_sorties), à deux conditions : son séjour est relié à sa fiche, et sa fiche a
// un compte. Ce badge dit laquelle manque et permet de la régler.
import React, { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { guesthouseAPI } from '../../api'
import { toast } from '../../toast'
import ChoixPersonne from './ChoixPersonne'
import { Badge, Btn, C, Fenetre, messageErreur, STYLE_GH } from './ui'

const TEXTES = { ok: ['vert', "Accès à l'application"], sans_compte: ['ambre', 'Pas de compte'], non_relie: ['ambre', 'Fiche non reliée'] }

function Fiche({ r, onClose, onFait }) {
  const naviguer = useNavigate(), [p, setP] = useState(null), [occupe, setOccupe] = useState(false)
  const relier = async () => { setOccupe(true); try { await guesthouseAPI.occupations.update(r.id, { personnel: p.id }); toast.success(`Séjour relié à ${p.nom}.`); onFait() } catch (e) { toast.error(messageErreur(e)); setOccupe(false) } }
  return (
    <Fenetre titre={r.occupant || 'Résident'} sous={TEXTES[r.acces][1]} onClose={onClose} largeur={460} pied={r.acces === 'sans_compte' || r.acces === 'non_relie' ? <Btn genre={r.acces === 'sans_compte' ? 'plein' : undefined} onClick={() => naviguer('/personnel')} style={{ flex: 1 }}>Ouvrir Personnel</Btn> : null}>
      <div style={{ display: 'grid', gap: 12, color: C.texte, lineHeight: 1.5 }}>
        {r.acces === 'ok' && <p style={{ margin: 0 }}>Jusqu'à son départ confirmé, cette personne voit sur son accueil sa chambre, son parcours, ses transferts et « Sorties en ville ». Elle peut aussi signaler une panne ou une plainte. Un expatrié garde cet accès après son départ.</p>}
        {r.acces === 'sans_compte' && <p style={{ margin: 0 }}>Son séjour est relié à sa fiche, mais elle ne peut pas se connecter. Créez ou réactivez son compte dans Personnel : l'accès s'ouvrira tout seul.</p>}
        {r.acces === 'non_relie' && <><p style={{ margin: 0 }}>Ce séjour porte seulement un nom. Choisissez la fiche de cette personne pour ouvrir son accès. Si elle n'a pas de fiche, créez-la dans Personnel.</p>
          <ChoixPersonne label="Sa fiche" focus valeur={p} onChange={x => setP(x.id ? x : null)} />
          <Btn genre="plein" disabled={!p || occupe} onClick={relier}>Relier le séjour à cette fiche</Btn></>}
      </div>
    </Fenetre>
  )
}

export default function AccesResident({ r, onFait }) {
  const [ouvert, setOuvert] = useState(false), [ton, texte] = TEXTES[r.acces] || TEXTES.ok
  return <><button type="button" onClick={() => setOuvert(true)} aria-label={`${texte} : ${r.occupant}`} style={{ border: 0, background: 'none', padding: '4px 0', minHeight: 32, cursor: 'pointer', font: 'inherit' }}><style>{STYLE_GH}</style><Badge ton={ton}>{texte}</Badge></button>
    {ouvert && <Fiche r={r} onClose={() => setOuvert(false)} onFait={() => { setOuvert(false); onFait() }} />}</>
}
