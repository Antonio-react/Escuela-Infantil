import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { recorrerHastaAbajo, rutas } from './paginas'

// SEGURIDAD (2026-11-27, como en la carpintería). El test de accesibilidad ya mira la CSP, pero con el movimiento
// reducido (todo quieto) y sin abrir el menú. Aquí:
// 1. Que la CSP de public/_headers siga siendo estricta (que nadie le añada sin querer 'unsafe-inline' a los scripts).
// 2. Cada página con las animaciones normales y el menú de pizarra abierto (se descarga aparte): nada bloqueado por la
//    CSP (lo que en Netlify no cargaría), sin errores de JavaScript y sin cookies (la privacidad dice que no hay).

/** Las cabeceras del bloque "/*" de public/_headers. */
function cabecerasGenerales(): Record<string, string> {
  const cabeceras: Record<string, string> = {}
  let enBloque = false
  for (const linea of readFileSync('public/_headers', 'utf8').split(/\r?\n/)) {
    if (!linea.trim() || linea.trimStart().startsWith('#')) continue
    if (!/^\s/.test(linea)) enBloque = linea.trim() === '/*'
    else if (enBloque) {
      const i = linea.indexOf(':')
      cabeceras[linea.slice(0, i).trim()] = linea.slice(i + 1).trim()
    }
  }
  return cabeceras
}

test('la CSP de public/_headers es estricta', () => {
  const csp = new Map(
    (cabecerasGenerales()['Content-Security-Policy'] ?? '')
      .split(';')
      .map((d) => d.trim().split(/\s+/))
      .filter((partes) => partes[0])
      .map(([directiva, ...valores]) => [directiva, valores] as const),
  )
  expect(csp.size, 'Falta la cabecera Content-Security-Policy').toBeGreaterThan(0)
  const problemas: string[] = []
  const exige = (directiva: string, valor: string) => {
    if (!csp.get(directiva)?.includes(valor)) problemas.push(`${directiva} debería llevar ${valor}`)
  }
  exige('default-src', "'self'")
  exige('script-src', "'self'")
  exige('object-src', "'none'")
  exige('base-uri', "'self'")
  exige('form-action', "'self'")
  exige('frame-ancestors', "'none'")
  for (const peligroso of ["'unsafe-inline'", "'unsafe-eval'", '*', 'http:', 'https:', 'data:']) {
    if (csp.get('script-src')?.includes(peligroso)) problemas.push(`script-src permite ${peligroso}: dejaría ejecutar scripts inyectados (XSS)`)
  }
  expect(problemas, problemas.join('\n')).toEqual([])
})

for (const { nombre, ruta } of rutas) {
  test(`${nombre}: con animaciones y el menú abierto, sin bloqueos de CSP, errores ni cookies`, async ({ page, context }) => {
    // Móvil (iPhone Pro Max): así sale el menú de pizarra, lo único que se carga aparte al pulsar.
    await page.setViewportSize({ width: 440, height: 956 })
    await page.addInitScript(() =>
      document.addEventListener('securitypolicyviolation', (e) =>
        console.error(`CSP bloquea ${e.blockedURI || '(código en el HTML)'} (${e.effectiveDirective})`),
      ),
    )
    const bloqueos: string[] = []
    const errores: string[] = []
    page.on('pageerror', (e) => errores.push(e.message))
    page.on('console', (m) => {
      if (m.text().startsWith('CSP bloquea')) bloqueos.push(m.text())
    })

    await page.goto(ruta, { waitUntil: 'domcontentloaded' })
    await expect(page.locator('h1')).toBeVisible()
    await recorrerHastaAbajo(page)
    await page.evaluate(() => window.scrollTo(0, 0))
    // El botón del menú, por su aria-expanded (textos.ts no se puede importar aquí: trae imágenes que Node no carga).
    const botonMenu = page.locator('header button[aria-expanded]')
    await botonMenu.click()
    await expect(botonMenu).toHaveAttribute('aria-expanded', 'true')
    // Que la tiza termine de escribirse (la primera vez, 3 s).
    await page.waitForTimeout(3500)

    expect(bloqueos, `La CSP de public/_headers bloquearía esto en Netlify:\n  · ${bloqueos.join('\n  · ')}`).toEqual([])
    expect(errores, `Errores de JavaScript:\n  · ${errores.join('\n  · ')}`).toEqual([])
    expect(await context.cookies(), 'La web ha creado cookies (la política de privacidad dice que no usa)').toEqual([])
  })
}
