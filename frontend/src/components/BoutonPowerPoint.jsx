// Bouton « PowerPoint » d'un évènement (2 diapos), sans ouvrir le rapport (23/12/2026, Edgar :
// « je ne vois pas le bouton PowerPoint », il n'était qu'à l'intérieur du rapport complet). Admins.
// Le générateur (≈ 400 Ko) n'est chargé qu'au clic. `rapport` = données déjà chargées, sinon relues.
import React, { useState } from 'react'
import { evenements as evtAPI } from '../api'
import { toast } from '../toast'
import { Icone } from './rapportIcones'

export default function BoutonPowerPoint({ evtId, rapport, desactive = false, libelle = 'PowerPoint', style, className }) {
  const [enCours, setEnCours] = useState(false)
  const creer = async () => {
    setEnCours(true)
    try {
      const { telechargerRapportPptx } = await import('../utils/rapportPptx')
      await telechargerRapportPptx(rapport || (await evtAPI.rapport(evtId)).data)
      toast.success('PowerPoint prêt')
    } catch (e) {
      console.error('PowerPoint du rapport', e)
      toast.error(e.response?.data?.error || 'PowerPoint non créé : vérifiez la connexion puis réessayez')
    } finally { setEnCours(false) }
  }
  return (
    <button type="button" className={className} onClick={creer} disabled={desactive || enCours} aria-busy={enCours}
      style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6, background: '#f2a600', color: '#1a1206', border: '1px solid #f2a600', borderRadius: 7, minHeight: 32, padding: '3px 10px', fontSize: 11.5, fontWeight: 700, cursor: 'pointer', opacity: desactive ? .5 : 1, ...style }}>
      <Icone nom="diapo" />{enCours ? 'Création…' : libelle}
    </button>
  )
}
