// Choisir une personne : la liste du personnel s'ouvre d'un toucher, sans rien écrire ; écrire la réduit (24/12/2026, Edgar : « pourquoi
// pour l'attribution des chambres la liste des personnes doit être saisie ? »). Une seule lecture de la liste, partagée 60 s.
import React, { useEffect, useMemo, useState } from 'react'
import { guesthouseAPI } from '../../api'
import { groupesPersonnes } from '../../utils/choixSaisie'
import ChoixSaisie from './ChoixSaisie'
import { Btn, C, messageErreur } from './ui'

let garde = null
const lire = () => {
  if (!garde || Date.now() - garde.quand > 60000) {
    const g = { quand: Date.now(), p: guesthouseAPI.toutesPersonnes().then(r => r.data) }
    garde = g; g.p.catch(() => { if (garde === g) garde = null })
  }
  return garde.p
}

/** valeur = { id, nom } ; onChange({ id, nom, societe }) ; `libre` : un nom sans fiche est accepté (id null). */
export default function ChoixPersonne({ label = 'Personne', valeur, onChange, libre = false, focus, vide }) {
  const [l, setL] = useState(null), [erreur, setErreur] = useState(''), [essai, setEssai] = useState(0)
  useEffect(() => { let vivant = true; setErreur(''); lire().then(x => vivant && setL(x)).catch(e => vivant && setErreur(messageErreur(e))); return () => { vivant = false } }, [essai])
  const groupes = useMemo(() => groupesPersonnes(l || []), [l])
  return (
    <div style={{ minWidth: 0 }}>
      <ChoixSaisie label={label} libre={libre} focus={focus} groupes={groupes} valeur={valeur?.id ? `#${valeur.id}` : valeur?.nom || ''} texteLibre={valeur?.nom || ''} placeholder={libre ? 'Choisir ou écrire un nom…' : 'Choisir ou écrire pour chercher…'}
        vide={erreur || !l ? '' : vide || 'Aucune fiche à ce nom.'} onChange={(v, p) => onChange(p ? { id: p.id, nom: p.nom, societe: p.detail } : { id: null, nom: libre ? v : '' })} />
      {!l && !erreur && <div role="status" className="ghx-doux" style={{ marginTop: 6 }}>Chargement de la liste…</div>}
      {erreur && <div role="alert" style={{ marginTop: 6, color: C.rouge, fontSize: 13.5 }}>{erreur} <Btn petit onClick={() => setEssai(essai + 1)}>Réessayer</Btn></div>}
    </div>
  )
}
