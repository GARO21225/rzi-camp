import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.roxgold.rzicamp',
  appName: 'Roxgold SiteLife',
  webDir: 'dist',
  backgroundColor: '#0F2A5C',
  plugins: {
    SplashScreen: {
      // Masqué par le code (src/main.jsx) une fois la première page dessinée,
      // au plus tard après 5 s.
      launchAutoHide: false,
      launchShowDuration: 5000,
      backgroundColor: '#0F2A5C',
      androidScaleType: 'CENTER_CROP',
      showSpinner: false,
    },
    // Mise à jour de l'interface depuis NOTRE serveur (src/utils/miseAJourAppli.js) : mode manuel,
    // aucun contact avec les serveurs Capgo (pas de vérification automatique, pas de statistiques).
    CapacitorUpdater: {
      autoUpdate: false,
      statsUrl: '',
      resetWhenUpdate: true,     // nouvelle version Play Store / App Store installée : repartir de son interface
      appReadyTimeout: 15000,    // sans confirmation de démarrage en 15 s : retour à l'interface précédente
    },
    // Notifications push natives (Firebase) : affichées aussi quand l'appli est ouverte (iOS).
    PushNotifications: {
      presentationOptions: ['badge', 'sound', 'alert'],
    },
    StatusBar: {
      style: 'DARK',
      backgroundColor: '#0F2A5C',
    },
  },
  android: {
    allowMixedContent: false,
  },
};

export default config;
