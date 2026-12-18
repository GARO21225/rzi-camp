// Import d'un tableau fourni par la Guest House (17/12/2026) : liste des chambres, liste des achats.
// Fichier Excel (.xlsx) ou CSV → APERÇU calculé par le serveur (rien n'est enregistré) → « Importer » (tout ou
// rien : le serveur refuse s'il reste une ligne en erreur). Un modèle CSV est téléchargeable.
import React, { useState } from 'react'
import { toast } from '../toast'

const carte = { background: '#fff', border: '1px solid #e2e8f0', borderRadius: 14, padding: 16 }
const btn = (fond = '#1e3a8a', texte = '#fff') => ({ minHeight: 44, padding: '0 16px', borderRadius: 10, border: fond === '#fff' ? '1px solid #cbd5e1' : 'none',
  background: fond, color: texte, fontWeight: 700, fontSize: 13, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6,
  transition: 'background-color .15s ease-out, opacity .15s ease-out' })

function telechargerModele(nom, lignes) {
  const csv = '\ufeff' + lignes.map(l => l.join(';')).join('\r\n')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
  a.download = nom
  document.body.appendChild(a); a.click(); a.remove()
}

/**
 * @param titre       titre de la carte
 * @param aide        texte d'aide (colonnes attendues)
 * @param modele      { nom, lignes: [[en-têtes], [exemple]…] } — modèle CSV à télécharger
 * @param colonnes    [{ cle, label, rendu? }] — colonnes de l'aperçu
 * @param envoyer     (fichier, confirmer) => Promise<réponse axios>
 * @param resume      (data) => texte du résumé
 * @param onImporte   appelé après un import réussi
 */
export default function ImportTableau({ titre, aide, modele, colonnes, envoyer, resume, onImporte }) {
  const [fichier, setFichier] = useState(null)
  const [res, setRes] = useState(null)
  const [occupe, setOccupe] = useState(false)
  const [erreur, setErreur] = useState('')
  const inputId = `import-${titre.replace(/\W+/g, '-')}`

  const lancer = async (confirmer, f = fichier) => {
    if (!f) return
    setOccupe(true); setErreur('')
    try {
      const r = await envoyer(f, confirmer)
      setRes(r.data)
      if (r.data.importe) { toast.success('Import terminé.'); onImporte?.(r.data) }
    } catch (e) {
      setRes(null)
      setErreur(e?.response?.data?.error || e?.response?.data?.detail || 'Import impossible (serveur injoignable ?).')
    } finally { setOccupe(false) }
  }

  const choisir = e => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    setFichier(f); setRes(null)
    lancer(false, f)   // aperçu immédiat
  }

  const nbErreurs = res?.erreurs?.length || 0
  const pret = res && !res.importe && !nbErreurs && !res.manquantes?.length && res.lignes?.length > 0
  return (
    <section style={carte} aria-labelledby={`${inputId}-titre`}>
      <h3 id={`${inputId}-titre`} style={{ margin: '0 0 4px', fontSize: 15, fontWeight: 800, color: '#0f172a' }}>{titre}</h3>
      <p style={{ margin: '0 0 12px', fontSize: 13, color: '#475569', lineHeight: 1.5 }}>{aide}</p>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <label htmlFor={inputId} style={btn()}>📂 {fichier ? 'Changer de fichier' : 'Choisir le fichier (.xlsx ou .csv)'}</label>
        <input id={inputId} type="file" accept=".xlsx,.csv,.txt,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          onChange={choisir} style={{ position: 'absolute', width: 1, height: 1, opacity: 0, pointerEvents: 'none' }} />
        {modele && <button type="button" onClick={() => telechargerModele(modele.nom, modele.lignes)} style={btn('#fff', '#1e3a8a')}>⬇️ Modèle CSV</button>}
        {fichier && <span style={{ fontSize: 12.5, color: '#475569', overflowWrap: 'anywhere' }}>{fichier.name}</span>}
      </div>

      <div aria-live="polite">
        {occupe && <div role="status" style={{ marginTop: 12, fontSize: 13, color: '#475569' }}>⏳ Lecture du fichier…</div>}
        {erreur && <div role="alert" style={{ marginTop: 12, padding: '10px 12px', borderRadius: 10, background: '#fef2f2', color: '#991b1b', fontSize: 13 }}>{erreur}</div>}
        {res?.manquantes?.length > 0 && (
          <div role="alert" style={{ marginTop: 12, padding: '10px 12px', borderRadius: 10, background: '#fef2f2', color: '#991b1b', fontSize: 13 }}>
            Colonne(s) introuvable(s) : <b>{res.manquantes.join(', ')}</b>. Vérifiez la 1re ligne du fichier (en-têtes) ou partez du modèle.
          </div>
        )}
        {res && !res.manquantes?.length && (
          <div style={{ marginTop: 12 }}>
            <div style={{ fontSize: 13, fontWeight: 700, color: res.importe ? '#166534' : '#0f172a', marginBottom: 8 }}>
              {res.importe ? '✅ ' : '👀 Aperçu — '}{resume(res)}
            </div>
            {nbErreurs > 0 && (
              <div role="alert" style={{ padding: '10px 12px', borderRadius: 10, background: '#fef2f2', color: '#991b1b', fontSize: 13, marginBottom: 10 }}>
                <b>{nbErreurs} ligne(s) à corriger</b> — rien ne sera importé tant qu'il en reste :
                <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                  {res.erreurs.slice(0, 30).map((e, i) => <li key={i}>{e.ligne ? `Ligne ${e.ligne} : ` : ''}{e.message}</li>)}
                </ul>
              </div>
            )}
            {res.lignes?.length > 0 && (
              <div style={{ overflowX: 'auto', border: '1px solid #e2e8f0', borderRadius: 10, maxHeight: 320, overflowY: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
                  <thead style={{ position: 'sticky', top: 0, background: '#f8fafc' }}>
                    <tr>{[{ cle: 'ligne', label: 'Ligne' }, ...colonnes].map(c => (
                      <th key={c.cle} scope="col" style={{ textAlign: 'left', padding: '8px 10px', color: '#334155', borderBottom: '1px solid #e2e8f0', whiteSpace: 'nowrap' }}>{c.label}</th>))}</tr>
                  </thead>
                  <tbody>
                    {res.lignes.map(l => (
                      <tr key={l.ligne}>
                        {[{ cle: 'ligne' }, ...colonnes].map(c => (
                          <td key={c.cle} style={{ padding: '7px 10px', borderBottom: '1px solid #f1f5f9', color: '#0f172a' }}>{c.rendu ? c.rendu(l) : String(l[c.cle] ?? '')}</td>))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {pret && (
              <button type="button" disabled={occupe} onClick={() => lancer(true)} style={{ ...btn('#166534'), marginTop: 12, opacity: occupe ? 0.6 : 1 }}>
                ✅ Importer
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  )
}
