import { describe, it, expect, vi, beforeEach } from 'vitest'

const ecrits = [], partages = []
vi.mock('@capacitor/filesystem', () => ({
  Directory: { Cache: 'CACHE' },
  Filesystem: { writeFile: vi.fn(async (o) => { ecrits.push(o); return { uri: `file:///cache/${o.path}` } }) },
}))
vi.mock('@capacitor/share', () => ({ Share: { share: vi.fn(async (o) => { partages.push(o) }) } }))

// jsdom ne fournit pas URL.createObjectURL (le navigateur et la WebView, si)
let n = 0
URL.createObjectURL = () => `blob:test/${++n}`
URL.revokeObjectURL = () => {}

const attendre = () => new Promise(r => setTimeout(r, 30))

describe('téléchargements dans l\'appli installée', () => {
  beforeEach(() => { ecrits.length = 0; partages.length = 0 })

  it('a.download + blob révoqué aussitôt -> fichier écrit puis menu Partager', async () => {
    window.Capacitor = { isNativePlatform: () => true, isPluginAvailable: () => true }
    const { installerTelechargementsNatifs } = await import('./fichiersNatifs')
    installerTelechargementsNatifs()
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob(['a;b\n1;2'], { type: 'text/csv' }))
    a.download = 'manifeste: 01/12.csv'
    a.click(); URL.revokeObjectURL(a.href)
    await attendre()
    expect(ecrits[0].path).toBe('manifeste_ 01_12.csv')
    expect(ecrits[0].directory).toBe('CACHE')
    expect(partages[0].files).toEqual(['file:///cache/manifeste_ 01_12.csv'])
  })
})
