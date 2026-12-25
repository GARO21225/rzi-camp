import { useEffect } from 'react'
import { parametres as paramAPI } from '../api'
import { useStore } from '../store'

/**
 * Applique au chargement de l'app les paramètres visuels enregistrés dans
 * Paramétrage : couleur primaire/accent (variables CSS --rzc-navy /
 * --rzc-ore-gold, source unique dont héritent toutes les pages) et logo
 * custom. Se contente de ne rien faire si aucun paramètre n'est encore
 * défini (valeurs par défaut du design system inchangées).
 */
export function useTheme() {
  const setLogoUrl = useStore(s => s.setLogoUrl)

  useEffect(() => {
    paramAPI.list()
      .then(r => {
        const byKey = {}
        for (const p of (r.data || [])) byKey[p.cle] = p.valeur
        const root = document.documentElement.style
        if (byKey.theme_primaire) root.setProperty('--rzc-navy', byKey.theme_primaire)
        if (byKey.theme_accent)   root.setProperty('--rzc-ore-gold', byKey.theme_accent)
        // #16A34A = ancien vert par défaut, trop clair sous un texte blanc (3,3:1) : le vert de index.css le remplace
        if (byKey.theme_succes && byKey.theme_succes.toUpperCase() !== '#16A34A') root.setProperty('--rzc-green', byKey.theme_succes)
        if (byKey.theme_danger)   root.setProperty('--rzc-red', byKey.theme_danger)
        if (byKey.theme_info)     root.setProperty('--rzc-blue', byKey.theme_info)
        if (byKey.theme_police)   root.setProperty('--rzc-font', `'${byKey.theme_police}', Icones, system-ui, sans-serif`)
        if (['Roboto', 'Poppins'].includes(byKey.theme_police)) chargerPolice(byKey.theme_police)
        if (byKey.theme_fond_induction) root.setProperty('--rzc-fond-induction', byKey.theme_fond_induction)
        if (byKey.theme_fond_app) root.setProperty('--rzc-fond-app', byKey.theme_fond_app)
        if (byKey.logo_base64) {
          setLogoUrl(`data:${byKey.logo_mime || 'image/png'};base64,${byKey.logo_base64}`)
        }
      })
      .catch(() => { /* paramètres indisponibles -> valeurs par défaut, silencieux */ })
  }, [setLogoUrl])
}

/** Police facultative (Paramétrage → Police) : chargée seulement si un admin l'a choisie. */
export function chargerPolice(nom) {
  if (typeof document === 'undefined' || !['Roboto', 'Poppins'].includes(nom) || document.getElementById(`police-${nom}`)) return
  const l = document.createElement('link')
  l.id = `police-${nom}`; l.rel = 'stylesheet'
  l.href = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(nom)}:wght@400;500;600;700&display=swap`
  document.head.appendChild(l)
}
