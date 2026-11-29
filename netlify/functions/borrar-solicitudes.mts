/**
 * Borrado automático de las solicitudes de visita guardadas en Netlify (llevan datos de menores).
 *
 * La política de privacidad (src/data/legal.ts) promete que las solicitudes del formulario se borran de Netlify a los
 * site.mesesGuardarSolicitudes meses. Las dueñas no entran en el panel de Netlify, así que esta tarea programada lo
 * hace sola: cada día (ver `config` al final) borra los envíos, válidos y de spam, con más antigüedad que ese plazo.
 * Es la misma función que la de la carpintería (2026-11-27).
 *
 * Variables de entorno (panel de Netlify del proyecto, Project configuration > Environment variables):
 *   FORMS_CLEANUP_TOKEN    token personal de la cuenta de Netlify DUEÑA del proyecto (obligatoria; mejor con fecha
 *                          de caducidad). Si el proyecto cambia de cuenta, hay que crear un token nuevo en la nueva.
 *                          Sin él, la función no borra nada y lo apunta en el registro.
 *   FORMS_CLEANUP_DRY_RUN  "true" = solo cuenta lo que borraría, sin borrar nada (para probarla).
 *
 * Solo se ejecuta en la versión publicada (no en previsualizaciones). Para probarla: panel de Netlify > Logs >
 * Functions > borrar-solicitudes > "Run now", y mirar el registro.
 */
import { site } from '../../src/data/site.ts'

const API = 'https://api.netlify.com/api/v1'
const POR_PAGINA = 100

interface Envio {
  id: string
  created_at: string
}

/** Lo que usamos del objeto Context que Netlify pasa a cada función. */
interface ContextoFuncion {
  site?: { id?: string }
}

/** Objeto global de Netlify en las funciones (solo usamos la lectura de variables de entorno). */
declare const Netlify: { env: { get(nombre: string): string | undefined } }

type Estado = 'verified' | 'spam'

/** Todas las páginas de envíos de un estado (válidos o spam). */
async function listarEnvios(idProyecto: string, estado: Estado, cabeceras: Record<string, string>): Promise<Envio[]> {
  const todos: Envio[] = []
  for (let pagina = 1; ; pagina++) {
    const parametros = new URLSearchParams({ page: String(pagina), per_page: String(POR_PAGINA) })
    if (estado === 'spam') parametros.set('state', 'spam')
    const respuesta = await fetch(`${API}/sites/${idProyecto}/submissions?${parametros}`, { headers: cabeceras })
    if (!respuesta.ok) throw new Error(`No se pudieron listar los envíos (${estado}): HTTP ${respuesta.status}`)
    const lote = (await respuesta.json()) as Envio[]
    todos.push(...lote)
    if (lote.length < POR_PAGINA) return todos
  }
}

export default async (_peticion: Request, contexto: ContextoFuncion): Promise<Response> => {
  const token = Netlify.env.get('FORMS_CLEANUP_TOKEN')
  const idProyecto = contexto.site?.id ?? Netlify.env.get('SITE_ID')
  const prueba = Netlify.env.get('FORMS_CLEANUP_DRY_RUN') === 'true'

  if (!token || !idProyecto) {
    console.error('[borrado] Falta FORMS_CLEANUP_TOKEN o el identificador del proyecto: no se borra nada.')
    return new Response('Falta configuración', { status: 500 })
  }

  const limite = new Date()
  limite.setMonth(limite.getMonth() - site.mesesGuardarSolicitudes)
  const cabeceras = { Authorization: `Bearer ${token}`, 'User-Agent': 'escuela-borrado-solicitudes' }

  let borrados = 0
  let fallidos = 0
  for (const estado of ['verified', 'spam'] as const) {
    const antiguos = (await listarEnvios(idProyecto, estado, cabeceras)).filter((envio) => new Date(envio.created_at) < limite)
    for (const envio of antiguos) {
      if (prueba) {
        borrados++
        continue
      }
      const respuesta = await fetch(`${API}/submissions/${envio.id}`, { method: 'DELETE', headers: cabeceras })
      if (respuesta.ok) borrados++
      else fallidos++
    }
  }

  const resumen = `${prueba ? '[prueba, sin borrar] ' : ''}Solicitudes anteriores al ${limite.toISOString().slice(0, 10)}: ${borrados} ${prueba ? 'se borrarían' : 'borradas'}${fallidos ? `, ${fallidos} con error` : ''}.`
  console.log(`[borrado] ${resumen}`)
  return new Response(resumen, { status: fallidos ? 500 : 200 })
}

// Tarea programada de Netlify: una vez al día (a medianoche, hora UTC).
export const config = { schedule: '@daily' }
