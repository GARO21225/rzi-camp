// Interrupteur « Camp / Guest House » du Super Admin (en-tête sur ordinateur, menu et accueil sur téléphone).
import React from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store'
import Icon from './Icon'

const CHOIX = [['camp', 'Camp', 'tent'], ['guesthouse', 'Guest House', 'bed']]

export default function ChoixEspace({ large = false, onChange }) {
  const espace = useStore(s => s.espace)
  const setEspace = useStore(s => s.setEspace)
  const navigate = useNavigate()
  return (
    <div className="choix-espace" role="group" aria-label="Espace de travail" data-large={large || undefined}>
      {CHOIX.map(([k, l, ico]) => (
        <button key={k} type="button" aria-pressed={espace === k} onClick={() => {
          if (espace === k) return
          setEspace(k); navigate('/'); onChange?.(k)
        }}>
          <Icon name={ico} size={16} />{l}
        </button>
      ))}
    </div>
  )
}
