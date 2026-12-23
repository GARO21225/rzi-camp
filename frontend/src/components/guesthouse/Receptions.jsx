// Réceptions, retours au fournisseur et factures d'une commande (lot 2b, 23/12/2026). Le serveur (guesthouse/receptions.py)
// revérifie tout : le stock n'augmente que de ce qui est accepté, un retour est validé par une AUTRE personne.
import React, { useState } from 'react'
import { guesthouseAPI } from '../../api'
import { toast } from '../../toast'
import { bonDeReception } from '../../utils/bons'
import { imprimerHtml } from '../../utils/impression'
import { controleReception, enNombre, montantLigne, nouvelleCle, unite } from '../../utils/entrepot'
import { ChampsLot } from './Lots'
import { Badge, Btn, C, Champ, Fenetre, Ico, messageErreur } from './ui'

const B = guesthouseAPI.warehouse.commandes
const nombre = n => Number(n || 0).toLocaleString('fr-FR'), fcfa = n => `${Number(n || 0).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} FCFA`, virgule = n => (n == null ? '' : String(n).replace('.', ','))
const jour = d => new Date(`${d}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' })
const aujourdhui = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10) }
const DEUX = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12 }
const bord = { padding: '12px 0', borderTop: '1px solid #eceff6' }
const chiffre = { width: 92, textAlign: 'right' }
const qte = (n, u) => `${nombre(n)} ${unite(n, u)}`

/** Envoi commun : une clé par saisie, la même saisie envoyée deux fois ne compte qu'une fois. */
function useEnvoi(c, action, onFait) {
  const [occupe, setOccupe] = useState(false), [cle] = useState(nouvelleCle)
  const envoyer = async (d, message) => {
    setOccupe(true)
    try { const r = await B.agir(c.id, action, { ...d, cle }); toast.success(typeof message === 'function' ? message(r.data) : message); onFait(r.data) } catch (e) { toast.error(messageErreur(e)); setOccupe(false) }
  }
  return [occupe, envoyer]
}

export function FormReception({ c, lieux, onClose, onFait }) {
  const lignes = c.lignes.filter(l => l.reste > 0), principal = lieux.find(l => l.principal)?.id || ''
  const [f, setF] = useState({ date_reception: aujourdhui(), bon_livraison: '', notes: '' }), [controle, setControle] = useState(false)
  // Une ligne sans quantité n'est pas encore comptée : rien n'est rempli d'office
  const [l, setL] = useState(() => Object.fromEntries(lignes.map(x => [x.id, { recue: '', refusee: '', motif_refus: '', raison_ecart: '', emplacement: x.emplacement || principal, refus: false }])))
  const [occupe, envoyer] = useEnvoi(c, 'recevoir', onFait)
  const maj = (id, p) => { setL(x => ({ ...x, [id]: { ...x[id], ...p } })); setControle(false) }
  const etats = lignes.map(x => [x, controleReception(x, l[x.id])]), remplies = etats.filter(([, e]) => e.recue > 0)
  const pret = remplies.length > 0 && etats.every(([, e]) => !e.erreur) && remplies.every(([x, e]) => !x.par_lot || !e.acceptee || l[x.id].peremption) && controle && f.date_reception
  const valider = () => envoyer({ ...f, lignes: remplies.map(([x, e]) => ({ ligne: x.id, recue: e.recue, refusee: e.refusee, motif_refus: l[x.id].motif_refus, raison_ecart: l[x.id].raison_ecart, emplacement: l[x.id].emplacement || null, ...(x.par_lot ? { peremption: l[x.id].peremption, reference_lot: l[x.id].reference_lot } : {}) })) },
    r => (r.statut === 'recue' ? 'Commande entièrement reçue. Le stock est à jour.' : 'Réception enregistrée. Le stock est à jour.'))
  return (
    <Fenetre titre="Réceptionner" sous={`${c.numero}, ${c.fournisseur_nom}`} onClose={onClose} largeur={640} pied={<Btn genre="plein" disabled={occupe || !pret} onClick={valider} style={{ flex: 1 }}>Faire entrer en stock</Btn>}>
      <div style={{ display: 'grid', gap: 14 }}>
        <div style={DEUX}><Champ label="Reçu le"><input type="date" className="ghx-in" max={aujourdhui()} value={f.date_reception} onChange={e => setF({ ...f, date_reception: e.target.value })} /></Champ>
          <Champ label="N° du bon de livraison (facultatif)"><input className="ghx-in" maxLength={80} value={f.bon_livraison} onChange={e => setF({ ...f, bon_livraison: e.target.value })} /></Champ></div>
        <div>{etats.map(([x, e]) => { const s = l[x.id], cond = x.conditionnement && Number.isInteger(x.reste / x.conditionnement_quantite) ? x.reste / x.conditionnement_quantite : 0; return (
          <div key={x.id} style={bord}>
            <div style={{ display: 'flex', gap: '8px 12px', alignItems: 'center', flexWrap: 'wrap' }}>
              <div style={{ flex: '1 1 200px', minWidth: 0 }}><b style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{x.nom}</b><div className="ghx-doux ghx-num">Attendu : {qte(x.reste, x.unite)}{cond ? `, soit ${nombre(cond)} ${unite(cond, x.conditionnement)} de ${nombre(x.conditionnement_quantite)}` : ''}</div></div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}><input className="ghx-in ghx-num" style={chiffre} aria-label={`Quantité arrivée : ${x.nom}`} placeholder="Compté" inputMode="decimal" value={s.recue} aria-invalid={!!e.erreur && s.recue !== '' || undefined} onChange={y => maj(x.id, { recue: y.target.value })} /><span className="ghx-doux">{unite(2, x.unite)}</span>
              <Btn petit onClick={() => maj(x.id, { recue: virgule(x.reste) })} aria-label={`Tout est arrivé : ${x.nom}`}>Tout</Btn></div></div>
            {e.recue > 0 && <div style={{ display: 'grid', gap: 10, marginTop: 10 }}>
              {lieux.length > 1 && <Champ label="Rangé dans"><select className="ghx-in" value={s.emplacement} onChange={y => maj(x.id, { emplacement: y.target.value })}>{lieux.map(y => <option key={y.id} value={y.id}>{y.nom}</option>)}</select></Champ>}
              {x.par_lot && e.acceptee > 0 && <><div style={DEUX}><ChampsLot valeur={s} onChange={p => maj(x.id, p)} /></div><div className="ghx-doux">Plusieurs dates dans la livraison ? Indiquez ici la première, puis réceptionnez le reste avec l'autre date.</div></>}
              {s.refus ? <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}><Champ label="Refusé"><input className="ghx-in ghx-num" style={chiffre} inputMode="decimal" value={s.refusee} onChange={y => maj(x.id, { refusee: y.target.value })} /></Champ>
                <Champ label="Pourquoi" style={{ flex: '1 1 180px' }}><input className="ghx-in" maxLength={250} placeholder="cassé, périmé, mauvais article" value={s.motif_refus} onChange={y => maj(x.id, { motif_refus: y.target.value })} /></Champ></div>
                : <Btn petit genre="lien" onClick={() => maj(x.id, { refus: true })} style={{ justifySelf: 'start' }}>Une partie n'est pas conforme</Btn>}
              {e.trop > 0 && <Champ label={`${qte(e.trop, x.unite)} de plus que prévu : pourquoi les garder ?`}><input className="ghx-in" maxLength={250} value={s.raison_ecart} onChange={y => maj(x.id, { raison_ecart: y.target.value })} /></Champ>}</div>}
            {e.erreur && s.recue !== '' && <div role="alert" style={{ color: C.rouge, marginTop: 6 }}>{e.erreur}</div>}
            {!e.erreur && e.recue > 0 && <div className="ghx-doux ghx-num" style={{ marginTop: 6 }}>{e.acceptee > 0 ? `Entre en stock : ${qte(e.acceptee, x.unite)}` : 'Rien n’entre en stock'}{e.reste > 0 ? `. Encore attendu : ${nombre(e.reste)}` : ''}</div>}
          </div>) })}</div>
        <Champ label="Remarque (facultatif)"><input className="ghx-in" maxLength={250} value={f.notes} onChange={e => setF({ ...f, notes: e.target.value })} /></Champ>
        <label style={{ display: 'flex', gap: 10, alignItems: 'center', minHeight: 44, cursor: 'pointer' }}><input type="checkbox" checked={controle} onChange={e => setControle(e.target.checked)} style={{ width: 18, height: 18, accentColor: C.marque, flexShrink: 0 }} />J'ai compté et contrôlé ces articles.</label>
      </div>
    </Fenetre>
  )
}

export function FormFacture({ c, onClose, onFait }) {
  const nb = l => (l.conditionnement ? l.conditionnement_quantite : 1)
  const [f, setF] = useState({ numero: '', date_facture: aujourdhui(), montant: '' })
  // Proposé : ce qui a été gardé et pas encore facturé, au prix de la commande. À corriger d'après le papier.
  const [l, setL] = useState(() => Object.fromEntries(c.lignes.map(x => { const n = Math.max(0, x.garde - x.facture) / nb(x); return [x.id, { q: n ? virgule(Math.round(n * 1000) / 1000) : '', prix: virgule(x.prix) }] })))
  const [occupe, envoyer] = useEnvoi(c, 'facturer', onFait)
  const prises = c.lignes.filter(x => enNombre(l[x.id].q) > 0), somme = prises.reduce((n, x) => n + (montantLigne(l[x.id].q, l[x.id].prix) || 0), 0), total = enNombre(f.montant)
  const pret = f.numero.trim() && f.date_facture && total > 0 && prises.length && prises.every(x => montantLigne(l[x.id].q, l[x.id].prix)) && c.lignes.every(x => l[x.id].q === '' || enNombre(l[x.id].q) !== null)
  const maj = (id, p) => setL(x => ({ ...x, [id]: { ...x[id], ...p } }))
  return (
    <Fenetre titre="Enregistrer la facture" sous={`${c.numero}, ${c.fournisseur_nom}`} onClose={onClose} largeur={640}
      pied={<Btn genre="plein" disabled={occupe || !pret} onClick={() => envoyer({ ...f, montant: total, lignes: prises.map(x => ({ ligne: x.id, quantite: enNombre(l[x.id].q), prix: enNombre(l[x.id].prix) })) }, r => (r.factures.at(-1)?.a_justifier ? 'Facture enregistrée, avec un écart à expliquer.' : 'Facture enregistrée, sans écart.'))} style={{ flex: 1 }}>Enregistrer la facture</Btn>}>
      <div style={{ display: 'grid', gap: 14 }}>
        <div style={DEUX}><Champ label="Numéro de la facture"><input className="ghx-in" data-focus maxLength={80} value={f.numero} onChange={e => setF({ ...f, numero: e.target.value })} /></Champ><Champ label="Date de la facture"><input type="date" className="ghx-in" value={f.date_facture} onChange={e => setF({ ...f, date_facture: e.target.value })} /></Champ></div>
        <p style={{ margin: 0, color: C.texte }}>Recopiez les quantités et les prix de la facture. Les différences avec la commande et la réception sont signalées.</p>
        <div>{c.lignes.map(x => (
          <div key={x.id} style={{ ...bord, display: 'flex', gap: '8px 12px', alignItems: 'center', flexWrap: 'wrap' }}>
            <div style={{ flex: '1 1 180px', minWidth: 0 }}><b style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{x.nom}</b><div className="ghx-doux ghx-num">Reçu et gardé : {qte(x.garde, x.unite)}{x.facture ? `. Déjà facturé : ${nombre(x.facture)}` : ''}</div></div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}><input className="ghx-in ghx-num" style={{ width: 74, textAlign: 'right' }} aria-label={`Quantité facturée : ${x.nom}`} inputMode="decimal" value={l[x.id].q} onChange={e => maj(x.id, { q: e.target.value })} /><span className="ghx-doux">{unite(2, x.conditionnement || x.unite)} à</span>
              <input className="ghx-in ghx-num" style={{ width: 104, textAlign: 'right' }} aria-label={`Prix facturé par ${x.conditionnement || x.unite} : ${x.nom}`} inputMode="decimal" value={l[x.id].prix} onChange={e => maj(x.id, { prix: e.target.value })} /></div>
          </div>))}</div>
        <div style={DEUX}><Champ label="Total écrit sur la facture (FCFA)"><input className="ghx-in ghx-num" inputMode="decimal" value={f.montant} onChange={e => setF({ ...f, montant: e.target.value })} /></Champ><div className="ghx-num" style={{ alignSelf: 'end', paddingBottom: 10, color: total && Math.abs(total - somme) >= 1 ? C.ambre : C.texte }}>Somme des articles : <b>{fcfa(somme)}</b></div></div>
      </div>
    </Fenetre>
  )
}

function FormRetour({ c, l, lieux, onClose, onFait }) {
  const [f, setF] = useState({ quantite: '', motif: '', remplacement: false, emplacement: l.emplacement || '' }), [occupe, envoyer] = useEnvoi(c, 'retourner', onFait)
  const q = enNombre(f.quantite), bon = q > 0 && q <= l.rendable && (l.fractionnable || Number.isInteger(q))
  return (
    <Fenetre titre="Rendre au fournisseur" sous={`${l.nom}, ${c.fournisseur_nom}`} onClose={onClose} pied={<Btn genre="plein" disabled={occupe || !bon || !f.motif.trim()} onClick={() => envoyer({ ...f, quantite: q, ligne: l.id }, 'Retour envoyé pour validation.')} style={{ flex: 1 }}>Demander le retour</Btn>}>
      <div style={{ display: 'grid', gap: 12 }}>
        <Champ label={`Quantité (${unite(2, l.unite)}, ${nombre(l.rendable)} au plus)`}><input data-focus className="ghx-in" inputMode="decimal" value={f.quantite} aria-invalid={(f.quantite !== '' && !bon) || undefined} onChange={e => setF({ ...f, quantite: e.target.value })} /></Champ>
        <Champ label="Pourquoi"><input className="ghx-in" maxLength={250} value={f.motif} onChange={e => setF({ ...f, motif: e.target.value })} /></Champ>
        {lieux.length > 1 && <Champ label="Pris dans"><select className="ghx-in" value={f.emplacement} onChange={e => setF({ ...f, emplacement: e.target.value })}>{lieux.map(x => <option key={x.id} value={x.id}>{x.nom}</option>)}</select></Champ>}
        <label style={{ display: 'flex', gap: 10, alignItems: 'center', minHeight: 44, cursor: 'pointer' }}><input type="checkbox" checked={f.remplacement} onChange={e => setF({ ...f, remplacement: e.target.checked })} style={{ width: 18, height: 18, accentColor: C.marque, flexShrink: 0 }} />Le fournisseur doit les remplacer.</label>
        <p style={{ margin: 0, color: C.texte }}>Une autre personne valide ce retour. Le stock baisse à ce moment-là.</p>
      </div>
    </Fenetre>
  )
}

/** Demande une explication, puis agit. */
function Raison({ titre, label, bouton, faire, onClose }) {
  const [t, setT] = useState(''), [occupe, setOccupe] = useState(false)
  return <Fenetre titre={titre} onClose={onClose} pied={<Btn genre="plein" disabled={occupe || !t.trim()} onClick={async () => { setOccupe(true); if (!(await faire(t))) setOccupe(false) }} style={{ flex: 1 }}>{bouton}</Btn>}><Champ label={label}><textarea data-focus className="ghx-in" rows={2} maxLength={250} value={t} onChange={e => setT(e.target.value)} /></Champ></Fenetre>
}

const TON_RETOUR = { en_attente: 'ambre', valide: 'marque', rejete: 'rouge', annule: 'gris' }

/** Suite d'une commande passée : ce qui est arrivé, ce qui est rendu, ce qui est facturé. */
export function SuiteCommande({ c, lieux, onMaj, onErreur }) {
  const [retour, setRetour] = useState(null), [raison, setRaison] = useState(null), [occupe, setOccupe] = useState(false)
  const peut = a => c.actions.includes(a)
  const agir = async (action, d, message) => { setOccupe(true); try { const r = await B.agir(c.id, action, d); toast.success(message); setRaison(null); setOccupe(false); onMaj(r.data); return true } catch (e) { toast.error(messageErreur(e)); setOccupe(false); onErreur(); return false } }
  const h2 = { fontSize: 14, margin: '22px 0 4px' }
  return (
    <>
      <h2 style={h2}>Réceptions</h2>
      {!c.receptions.length && <div className="ghx-doux">Rien n'est encore arrivé.</div>}
      {c.receptions.map(r => (
        <div key={r.id} style={bord}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}><b style={{ fontWeight: 600, flex: '1 1 140px' }}>{jour(r.date)}</b><span className="ghx-doux">{[r.numero, r.bon_livraison && `bon ${r.bon_livraison}`, r.par].filter(Boolean).join(', ')}</span><Btn petit ico="imprimer" onClick={() => imprimerHtml(bonDeReception(c, r), r.numero)}>Bon de réception</Btn></div>
          {r.lignes.map(l => (
            <div key={l.id} style={{ marginTop: 8, opacity: l.annulee ? .65 : 1 }}>
              <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}><span className="ghx-num" style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{l.nom}, entré en stock : <b>{qte(l.acceptee, l.unite)}</b>{l.annulee && <> <Badge>Annulée</Badge></>}</span>
                {peut('retourner') && !l.annulee && l.rendable > 0 && <Btn petit onClick={() => setRetour(l)} aria-label={`Rendre ${l.nom} au fournisseur`}>Rendre</Btn>}</div>
              {l.refusee > 0 && <div className="ghx-num" style={{ color: C.rouge, fontSize: 13 }}>Refusé : {qte(l.refusee, l.unite)}, {l.motif_refus}</div>}
              {l.raison_ecart && <div style={{ color: C.ambre, fontSize: 13 }}>Plus que prévu : {l.raison_ecart}</div>}
              {l.retours.map(x => (
                <div key={x.id} style={{ marginTop: 6, padding: '9px 11px', borderRadius: 9, background: C.fond }}>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}><span className="ghx-num" style={{ flex: '1 1 150px' }}>Retour de {qte(x.quantite, l.unite)}</span><Badge ton={TON_RETOUR[x.statut]}>{x.statut_label}</Badge></div>
                  <div className="ghx-doux" style={{ overflowWrap: 'anywhere' }}>{x.motif}{x.remplacement ? ', à remplacer' : ''}, {x.par}</div>
                  {x.a_decider && <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}><Btn petit genre="plein" disabled={occupe} onClick={() => agir('validerretour', { retour: x.id }, 'Retour validé, le stock est à jour.')}>Valider le retour</Btn><Btn petit onClick={() => setRaison({ titre: 'Rejeter ce retour', label: 'Pourquoi ?', bouton: 'Rejeter le retour', faire: t => agir('rejeterretour', { retour: x.id, raison: t }, 'Retour rejeté.') })}>Rejeter</Btn></div>}
                  {x.statut === 'en_attente' && x.a_moi && <div className="ghx-doux">Une autre personne doit le valider.</div>}
                </div>))}
            </div>))}
          {r.notes && <div className="ghx-doux" style={{ marginTop: 6 }}>{r.notes}</div>}
        </div>))}
      <div className="ghx-tete" style={{ margin: '22px 0 4px' }}><h2 style={{ fontSize: 14, flex: 1 }}>Factures</h2>{c.rapprochee && c.factures.length > 0 && <Badge ton="vert">Tout est rapproché</Badge>}</div>
      {!c.factures.length && <div className="ghx-doux">Aucune facture enregistrée.</div>}
      {c.factures.map(f => (
        <div key={f.id} style={bord}>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}><div style={{ flex: '1 1 150px', minWidth: 0, overflowWrap: 'anywhere' }}><b style={{ fontWeight: 600 }}>{f.numero}</b><div className="ghx-doux">{jour(f.date)}, {f.par}</div></div><b className="ghx-num">{fcfa(f.montant)}</b><Badge ton={f.a_justifier ? 'rouge' : f.ecarts.length ? 'ambre' : 'vert'}>{f.a_justifier ? 'Écart à expliquer' : f.ecarts.length ? 'Écart expliqué' : 'Conforme'}</Badge></div>
          {f.ecarts.length > 0 && <ul style={{ margin: '8px 0 0', paddingLeft: 18, color: C.texte }}>{f.ecarts.map(e => <li key={e} className="ghx-num" style={{ overflowWrap: 'anywhere' }}>{e}</li>)}</ul>}
          {f.justification && !f.a_justifier && <div style={{ marginTop: 6, color: C.texte, overflowWrap: 'anywhere' }}>{f.justification} <span className="ghx-doux">({f.justifiee_par})</span></div>}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
            {f.a_justifier && peut('justifier') && <Btn petit genre="plein" onClick={() => setRaison({ titre: "Expliquer l'écart", label: 'Explication', bouton: "Enregistrer l'explication", faire: t => agir('justifier', { facture: f.id, raison: t }, 'Écart expliqué.') })}>Expliquer</Btn>}
            {peut('annulerfacture') && <Btn petit genre="lien" onClick={() => setRaison({ titre: `Annuler la facture ${f.numero}`, label: 'Pourquoi ?', bouton: 'Annuler la facture', faire: t => agir('annulerfacture', { facture: f.id, raison: t }, 'Facture annulée.') })}>Annuler la facture</Btn>}</div>
        </div>))}
      {retour && <FormRetour c={c} l={retour} lieux={lieux} onClose={() => setRetour(null)} onFait={r => { setRetour(null); onMaj(r) }} />}
      {raison && <Raison {...raison} onClose={() => setRaison(null)} />}
    </>
  )
}

/** Bon de livraison, facture scannée. */
export function PiecesCommande({ c, onMaj }) {
  const [occupe, setOccupe] = useState(false)
  const joindre = async e => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; setOccupe(true); try { onMaj((await B.joindre(c.id, f)).data); toast.success('Pièce ajoutée.') } catch (x) { toast.error(messageErreur(x)) } setOccupe(false) }
  const ouvrir = async p => { try { const r = await B.piece(c.id, p.id), a = document.createElement('a'); a.href = URL.createObjectURL(r.data); a.download = p.nom; document.body.appendChild(a); a.click(); a.remove() } catch { toast.error('Cette pièce n’a pas pu être ouverte.') } }
  return (
    <><h2 style={{ fontSize: 14, margin: '22px 0 6px' }}>Pièces</h2>
      {c.pieces.map(p => <Btn key={p.id} petit genre="lien" onClick={() => ouvrir(p)} style={{ display: 'flex', minWidth: 0, whiteSpace: 'normal', overflowWrap: 'anywhere', textAlign: 'left' }}>{p.nom}</Btn>)}
      {!c.pieces.length && <div className="ghx-doux">Aucune pièce.</div>}
      {c.actions.includes('joindre') && <label className="ghx-btn" data-petit="true" aria-disabled={occupe || undefined} style={{ marginTop: 6 }}><Ico n="importer" />Ajouter un bon de livraison ou une facture<input type="file" disabled={occupe} accept=".pdf,.jpg,.jpeg,.png,.webp,.xlsx,.docx" onChange={joindre} style={{ position: 'absolute', width: 1, height: 1, opacity: 0 }} /></label>}</>
  )
}
