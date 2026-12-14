// Règles du projet vérifiées AUTOMATIQUEMENT (CI + hook avant chaque push) : chacune correspond à un
// bug réellement rencontré (voir CLAUDE.md / JOURNAL-ERREURS.md). Si un test échoue, corriger le code
// plutôt que la règle — ou, si l'exception est voulue, l'ajouter à la liste ci-dessous en l'expliquant.
import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'

const SRC = path.resolve(__dirname, '../src')
const fichiers = (dir = SRC) => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
  const p = path.join(dir, e.name)
  if (e.isDirectory()) return e.name === 'node_modules' ? [] : fichiers(p)
  return /\.(jsx?|tsx?)$/.test(e.name) && !/\.test\./.test(e.name) ? [p] : []
})
const tous = fichiers().map(p => ({ p: path.relative(SRC, p), lignes: fs.readFileSync(p, 'utf8').split('\n') }))
// Feuilles de style aussi (index.css…) pour les règles d'animation
const css = (dir = SRC) => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
  const p = path.join(dir, e.name)
  if (e.isDirectory()) return e.name === 'node_modules' ? [] : css(p)
  return /\.css$/.test(e.name) ? [{ p: path.relative(SRC, p), lignes: fs.readFileSync(p, 'utf8').split('\n') }] : []
})
const chercherPartout = (re) => [...tous, ...css()].flatMap(f => f.lignes.flatMap((l, i) => (re.test(l) ? [{ ou: `${f.p}:${i + 1}`, l }] : [])))
const chercher = (re) => tous.flatMap(f => f.lignes.flatMap((l, i) => (re.test(l) ? [{ ou: `${f.p}:${i + 1}`, l }] : [])))

describe('règles du projet', () => {
  it("pas de gridColumn 'span 2' (sur téléphone, crée une 2e colonne invisible → le formulaire déborde)", () => {
    // Exception voulue : grille de petites cases (minmax 110 px) de l'étape de convoi, toujours ≥ 2 colonnes.
    const permis = ['pages/MissionControl.jsx']
    const trouves = chercher(/gridColumn\s*:\s*['"]span 2['"]/).filter(x => !permis.some(p => x.ou.startsWith(p + ':')))
    expect(trouves.map(x => x.ou), "utiliser gridColumn:'1 / -1' (toute la ligne)").toEqual([])
  })

  it("pas de « transition: all » ni de transition sans propriété (anime aussi la taille, la position… hors carte graphique)", () => {
    // Revue des animations du 14/12/2026 : 53 occurrences remplacées par des propriétés précises.
    const trouves = chercherPartout(/transition:\s*['"`]?\s*(all\b|\.?\d+(\.\d+)?m?s\s*['"`,;}])/)
    expect(trouves.map(x => `${x.ou}  ${x.l.trim().slice(0, 90)}`), 'lister les propriétés : background-color .15s ease-out, transform …').toEqual([])
  })

  it("barres de progression : pas d'animation de « width » (recalcul de mise en page à chaque image) → clip-path", () => {
    const trouves = chercherPartout(/transition:\s*['"`]?[^'"`;]*\bwidth\b/)
    expect(trouves.map(x => `${x.ou}  ${x.l.trim().slice(0, 90)}`), "width:'100%' + clipPath:`inset(0 ${100 - pct}% 0 0 round 99px)` + transition clip-path").toEqual([])
  })

  it('les pages sont chargées à la demande (lazy) dans App.jsx, jamais importées en haut', () => {
    const app = fs.readFileSync(path.join(SRC, 'App.jsx'), 'utf8')
    const statiques = [...app.matchAll(/^import\s+(\w+)\s+from\s+['"]\.\/pages\/(\w+)['"]/gm)].map(m => m[2])
    expect(statiques.filter(n => n !== 'Login'), 'const X = lazy(() => import(...)) + <Suspense>').toEqual([])
  })

  it('pas de liste coupée en silence : page_size < 1000 seulement pour les aperçus voulus', () => {
    // Aperçus volontairement courts (derniers éléments, recherche rapide) — PAS des listes complètes.
    const permis = [
      ['components/GlobalSearch.jsx', /page_size: ?4\b/], ['components/EventNotifBanner.jsx', /page_size: ?5\b/],
      ['components/AlerteLive.jsx', /page_size: ?20\b/], ['pages/WorkflowHub.jsx', /page_size: ?20\b/],
      ['pages/BarClient.jsx', /consommations/], ['pages/BoutiquePOS.jsx', /consommations/], ['pages/Boutique.jsx', /consommations/],
    ]
    const trouves = chercher(/page_size\s*:\s*\d+/).filter(x => Number(x.l.match(/page_size\s*:\s*(\d+)/)[1]) < 1000)
      .filter(x => !permis.some(([f, re]) => x.ou.startsWith(f + ':') && re.test(x.l)))
    expect(trouves.map(x => `${x.ou}  ${x.l.trim().slice(0, 90)}`)).toEqual([])
  })

  it("idem dans les adresses : « ?page_size=N » < 1000 seulement pour les aperçus voulus", () => {
    // 04/12/2026 : la règle ci-dessus ne voyait pas la forme « /api/…?page_size=500 » → Centre de mobilité
    // limité aux 200 derniers voyages, rapports (CA du bar, incidents) calculés sur des listes coupées.
    const permis = [
      ['hooks/useOffline.js', /page_size=1\b/],            // test de connexion
      ['pages/CentreOperationnel.jsx', /page_size=1\b/],   // seul le total (count) est lu
      ['pages/Maintenance.jsx', /mon_residence=1/],        // ma chambre
      // Rapport global : les TOTAUX viennent du serveur (stats-sql?details=1, voyages count) ; seules les
      // lignes affichées sont téléchargées (25 pannes en cours, 20 derniers voyages).
      ['pages/RapportsPage.jsx', /ouverts=1&page_size=25\b/],
      ['pages/RapportsPage.jsx', /voyages\/\?page_size=20\b/],
    ]
    const trouves = chercher(/page_size=\d+/).filter(x => Number(x.l.match(/page_size=(\d+)/)[1]) < 1000)
      .filter(x => !permis.some(([f, re]) => x.ou.startsWith(f + ':') && re.test(x.l)))
    expect(trouves.map(x => `${x.ou}  ${x.l.trim().slice(0, 90)}`)).toEqual([])
  })

  it('listes de personnel ≥ 5000 et de chambres ≥ 2000 (sinon des personnes / chambres manquent)', () => {
    const trop = chercher(/(personnel\w*|batiments|bats\w*|batAPI)\.list\(\{[^}]*page_size\s*:\s*\d+/i).filter(x => {
      const n = Number(x.l.match(/page_size\s*:\s*(\d+)/)[1])
      return /personnel/i.test(x.l) ? n < 5000 : n < 2000
    })
    expect(trop.map(x => x.ou)).toEqual([])
  })

  it("pas de window.open + w.print() direct (ne fait rien dans l'appli installée : utils/impression.js)", () => {
    const trouves = chercher(/\w+\.print\(\)/).filter(x => !/window\.print\(\)/.test(x.l) && !x.ou.startsWith('utils/impression.js'))
    expect(trouves.map(x => x.ou)).toEqual([])
  })

  it('aucune bibliothèque chargée depuis un site extérieur (unpkg, cdnjs, jsdelivr) : tout est dans l\'appli', () => {
    // Le tableau de bord téléchargeait une 2e copie de Leaflet depuis unpkg.com, index.html bloquait
    // l'affichage sur unpkg.com (03/12/2026) : lent au camp, et rien ne s'affiche si le site ne répond pas.
    const trouves = chercher(/https?:\/\/(unpkg\.com|cdnjs\.cloudflare\.com|cdn\.jsdelivr\.net)/).filter(x => !/^\s*(\/\/|\*)/.test(x.l))
    const html = fs.readFileSync(path.resolve(SRC, '../index.html'), 'utf8').replace(/<!--[\s\S]*?-->/g, '')
    expect(trouves.map(x => x.ou)).toEqual([])
    expect(/unpkg\.com|cdnjs\.cloudflare\.com|cdn\.jsdelivr\.net/.test(html)).toBe(false)
  })
})
