import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  // Identifiant de build affiché dans le menu : permet de vérifier d'un coup d'œil quelle version tourne.
  // __BUNDLE_VERSION__ : version de l'interface (AAAAMMJJHHMMSS) pour la mise à jour automatique de
  // l'application installée (src/utils/miseAJourAppli.js) ; BUNDLE_VERSION est fixé par le Dockerfile.
  define: {
    __BUILD_ID__: JSON.stringify(new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC'),
    __BUNDLE_VERSION__: JSON.stringify(process.env.BUNDLE_VERSION || new Date().toISOString().replace(/\D/g, '').slice(0, 14)),
  },
  plugins: [react()],
  build: {
    // Compatibilité des téléphones anciens (WebView Android 10, iPhone iOS 14) : c'était la valeur par défaut de Vite 5 ;
    // celle de Vite 7 exige Chrome 107 / Safari 16. Ne pas retirer.
    target: ['es2020', 'edge88', 'firefox78', 'chrome87', 'safari14'],
    outDir: 'dist',
    emptyOutDir: true,
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      output: {
        manualChunks: {
          'react-vendor': ['react', 'react-dom', 'react-router-dom'],
          'charts': ['recharts'],
          'map': ['leaflet', 'react-leaflet'],
          'utils': ['axios', 'zustand'],
        },
      },
    },
  },
  server: { port: 5173 },
})
