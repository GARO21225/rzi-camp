import { describe, it, expect } from 'vitest'
import { nettoyerHtml, documentComplet } from './impression'

describe('impression : aucun code exécutable', () => {
  it('retire scripts, attributs on…, liens javascript:', () => {
    const sale = '<div><b>KONE</b><img src="x" onerror="alert(1)"><script>alert(2)</script><a href="javascript:alert(3)">x</a><svg onload="alert(4)"></svg></div>'
    const p = nettoyerHtml(sale)
    expect(p).toContain('<b>KONE</b>')
    expect(p).not.toMatch(/onerror|onload|<script|javascript:/i)
  })
  it('garde la mise en page, les styles et les images', () => {
    const p = nettoyerHtml('<html><head><style>td{color:red}</style></head><body><table><tr><td style="padding:4px">A</td></tr></table><img src="data:image/png;base64,AAA"></body></html>')
    expect(p).toContain('<style>td{color:red}</style>')
    expect(p).toContain('padding:4px')
    expect(p).toContain('data:image/png;base64,AAA')
  })
  it('titre sans balise', () => {
    expect(documentComplet('<p>x</p>', '<script>t</script>Rapport')).not.toContain('<script>t')
  })
})

describe('aperçu : boutons rebranchés', () => {
  it("bouton Imprimer et impression auto conservés, par un script de l'appli", () => {
    const d = documentComplet('<html><body><button onclick="window.print()">🖨️ Imprimer</button><script>setTimeout(()=>window.print(),400)</script><img src=x onerror="alert(1)"></body></html>')
    expect(d).not.toContain('onerror')
    expect(d).not.toContain('onclick')
    expect(d).toContain("b.addEventListener('click',function(){window.print()})")
    expect(d).toContain('window.top===window')
  })
})
