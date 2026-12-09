// Cliente HTTP hacia la API de administracion de cada app (/portal-admin, ver docs/ADMIN-CENTRALIZADA.md). Por app:
// PORTAL_APP_<SLUG>_URL = base de su API (p. ej. https://<dominio de Cartera>/api) y PORTAL_APP_<SLUG>_KEY = la misma llave
// que la app tiene en PORTAL_ADMIN_KEY. Sin las dos, esa app no se administra desde el portal.
const ApiError = require('../../utils/ApiError');

const TIEMPO_MS = Number(process.env.PORTAL_APP_TIMEOUT_MS ?? 15000);
const variable = (slug, sufijo) => process.env[`PORTAL_APP_${String(slug).toUpperCase().replace(/-/g, '_')}_${sufijo}`];

function config(slug) {
  const url = variable(slug, 'URL');
  const llave = variable(slug, 'KEY');
  return url && llave ? { url: url.replace(/\/+$/, ''), llave } : null;
}

const conectada = (slug) => Boolean(config(slug));

// Devuelve `data` o lanza ApiError: los 4xx de la app pasan con su mensaje (son errores de lo que se pidio, p. ej. "el rol
// tiene cuentas asignadas"); cualquier otra falla es 502 para no confundirla con un error del portal.
async function llamar(app, metodo, ruta, { cuerpo, actor } = {}) {
  const cfg = config(app.slug);
  if (!cfg) throw new ApiError(409, `${app.nombre} todavía no está conectada a la administración del portal`);
  let res;
  try {
    res = await fetch(`${cfg.url}/portal-admin${ruta}`, {
      method: metodo,
      headers: {
        'X-Portal-Admin-Key': cfg.llave,
        ...(actor && { 'X-Portal-Actor': actor }),
        ...(cuerpo !== undefined && { 'Content-Type': 'application/json' }),
      },
      body: cuerpo !== undefined ? JSON.stringify(cuerpo) : undefined,
      signal: AbortSignal.timeout(TIEMPO_MS),
    });
  } catch (err) {
    throw new ApiError(502, `${app.nombre} no respondió (${err.name === 'TimeoutError' ? 'tiempo agotado' : 'sin conexión'})`);
  }
  let json = null;
  try {
    json = await res.json();
  } catch {
    // respuesta sin JSON: se trata abajo como falla de la app
  }
  if (res.ok && json?.success) return json.data;
  const mensaje = json?.error?.message ?? json?.message;
  // 401 (llave distinta) o 404 sin mensaje propio (la app no tiene PORTAL_ADMIN_KEY o la URL no es la de su API).
  if (res.status === 401 || (res.status === 404 && (!mensaje || /ruta no encontrada|not found/i.test(mensaje)))) {
    throw new ApiError(502, `${app.nombre} rechazó la conexión del portal (revisa PORTAL_ADMIN_KEY y la URL)`);
  }
  if (res.status >= 400 && res.status < 500 && mensaje) throw new ApiError(res.status, mensaje, json?.error?.details ?? json?.details);
  throw new ApiError(502, `${app.nombre} respondió con un error${mensaje ? `: ${mensaje}` : ''}`);
}

module.exports = { llamar, conectada };
