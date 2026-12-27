import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App'
import './assets/polices/icones.css'
import './index.css'
import './theme.css'
import { initI18n, i18nPret } from './i18n'
import { confirmerInterface, demarrerMisesAJour } from './utils/miseAJourAppli'
import { installerTelechargementsNatifs } from './utils/fichiersNatifs'
import { installerEspaceFetch } from './utils/espace'
import { API_BASE, renouvelerSession } from './api'
import { surveillerNouvelleVersion } from './utils/nouvelleVersion'

// Appli installée : confirme TOUT DE SUITE que cette interface démarre (sinon le module de mise à
// jour revient à la version précédente), puis cherche une interface plus récente sur le serveur.
confirmerInterface()
// Appli installée : exports CSV / PDF / JMP… -> menu « Partager » du téléphone (sinon rien ne se passe)
installerTelechargementsNatifs()
installerEspaceFetch(API_BASE, renouvelerSession)
surveillerNouvelleVersion()

initI18n()

// Application installée (Capacitor) : l'écran de démarrage reste affiché jusqu'à ce
// que la première page soit vraiment dessinée (capacitor.config.ts : launchAutoHide
// false). Avant, il disparaissait au bout de 0,8 s quoi qu'il arrive : écran vide,
// puis page construite par à-coups (et en anglais, le français d'abord).
const masquerDemarrage = (() => {
  let fait = false
  return () => {
    if (fait || !window.Capacitor?.isNativePlatform?.()) return
    fait = true
    import('@capacitor/splash-screen').then(m => m.SplashScreen.hide({ fadeOutDuration: 250 })).catch(() => {})
  }
})()
// Filet de sécurité : jamais plus de 5 s d'écran de démarrage, même si la page plante.
setTimeout(masquerDemarrage, 5000)


ReactDOM.createRoot(document.getElementById('root')).render(
  <BrowserRouter>
    <App />
  </BrowserRouter>
)

// Deux images plus tard la première page est peinte ; on attend aussi la langue.
i18nPret().then(() => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(masquerDemarrage, 150))))
demarrerMisesAJour()
