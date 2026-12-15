const asyncHandler = require('../../utils/asyncHandler');
const ApiError = require('../../utils/ApiError');
const { ok, noContent } = require('../../utils/ApiResponse');
const { REFRESH_COOKIE_NAME, ACCESS_COOKIE_NAME, setSessionCookies, clearSessionCookies, getJwks } = require('../../utils/security');
const { verificar } = require('./auth.verificar');
const service = require('./auth.service');

// Contexto que acompaña cada operacion para la auditoria y para registrar desde donde se abrio la sesion.
const contexto = (req) => ({ ip: req.ip, userAgent: req.get('user-agent') });

const login = asyncHandler(async (req, res) => {
  const { tokens, perfil } = await service.login(req.body, contexto(req));
  setSessionCookies(res, tokens);
  return ok(res, perfil);
});

const refresh = asyncHandler(async (req, res) => {
  try {
    const { tokens, perfil } = await service.refrescar(req.cookies?.[REFRESH_COOKIE_NAME], contexto(req));
    setSessionCookies(res, tokens);
    return ok(res, perfil);
  } catch (err) {
    clearSessionCookies(res); // una renovacion rechazada deja la sesion limpia en el navegador
    throw err;
  }
});

const logout = asyncHandler(async (req, res) => {
  await service.logout(req.cookies?.[REFRESH_COOKIE_NAME], contexto(req));
  clearSessionCookies(res);
  return noContent(res);
});

const cambiarPassword = asyncHandler(async (req, res) => {
  if (req.suplantador) throw new ApiError(403, 'No puedes cambiar la contraseña de otra persona');
  const { tokens, perfil } = await service.cambiarPassword(req.usuario, req.body, contexto(req));
  setSessionCookies(res, tokens);
  return ok(res, perfil);
});

const suplantar = asyncHandler(async (req, res) => {
  const { tokens, perfil } = await service.suplantar(req.usuario, req.body.usuarioId, req.cookies?.[REFRESH_COOKIE_NAME], contexto(req));
  setSessionCookies(res, tokens);
  return ok(res, perfil);
});

const terminarSuplantacion = asyncHandler(async (req, res) => {
  const { tokens, perfil } = await service.terminarSuplantacion(req.cookies?.[REFRESH_COOKIE_NAME], contexto(req));
  setSessionCookies(res, tokens);
  return ok(res, perfil);
});

const me = asyncHandler(async (req, res) => {
  await service.marcarActividad(req.usuario, { suplantado: Boolean(req.suplantador) });
  return ok(res, await service.perfil(req.usuario, req.suplantador));
});

// Sin limpiar cookies si falla: el latido nunca debe cerrar una sesion.
const actividad = asyncHandler(async (req, res) => {
  const b = req.body ?? {};
  await service.latido(req.cookies?.[REFRESH_COOKIE_NAME], {
    ruta: typeof b.ruta === 'string' ? b.ruta.slice(0, 200) : null,
    segundos: typeof b.segundos === 'number' ? b.segundos : undefined,
    visita: typeof b.visita === 'string' && /^[\w-]{8,40}$/.test(b.visita) ? b.visita : null,
    salio: b.salio === true,
  });
  return noContent(res);
});

// Lo consulta el gateway (auth_request) antes de cada llamada a la API de una app: ver auth.verificar.js. Solo mira la
// cookie de quien llama, asi que no expone nada de otras personas.
const verificarGateway = asyncHandler(async (req, res) => {
  const slug = String(req.query.app ?? '').toLowerCase();
  if (!/^[a-z0-9-]{1,40}$/.test(slug)) return res.status(400).end();
  const { status, motivo } = await verificar(req.cookies?.[ACCESS_COOKIE_NAME], slug);
  res.set('Cache-Control', 'no-store');
  res.set('X-Portal-Motivo', motivo);
  return res.status(status).end();
});

// Las apps descargan esta llave publica para verificar las sesiones; cambia solo al rotar la llave.
const jwks = (req, res) => {
  res.set('Cache-Control', 'public, max-age=300');
  res.json(getJwks());
};

module.exports = { login, refresh, logout, cambiarPassword, suplantar, terminarSuplantacion, actividad, verificarGateway, me, jwks, contexto };
