// requireAuth va PRIMERO en toda ruta protegida. Verifica la cookie de sesion y RE-LEE a la persona de la base (activa, es_admin):
// nunca se confia en lo que diga el token sobre privilegios. requireAdmin exige ademas que no tenga un cambio de contraseña pendiente.
const { verifyAccessToken, ACCESS_COOKIE_NAME } = require('../utils/security');
const ApiError = require('../utils/ApiError');
const { Usuario, AppAdministrador } = require('../models');

async function requireAuth(req, res, next) {
  const token = req.cookies?.[ACCESS_COOKIE_NAME];
  if (!token) return next(new ApiError(401, 'No autenticado'));

  let payload;
  try {
    payload = verifyAccessToken(token);
  } catch {
    return next(new ApiError(401, 'Sesión inválida o expirada'));
  }

  const usuario = await Usuario.findByPk(Number(payload.sub));
  if (!usuario?.activo) return next(new ApiError(401, 'Usuario no encontrado'));

  req.usuario = usuario;
  // Sesion de suplantacion: quien esta detras (validado al emitir y al renovar la sesion).
  req.suplantador = payload.act ? { id: Number(payload.act.sub), nombre: payload.act.nombre } : null;
  next();
}

// Una sesion suplantada nunca administra, aunque la persona suplantada llegara a ser administradora.
function requireAdmin(req, res, next) {
  if (req.suplantador) return next(new ApiError(403, 'No se puede administrar mientras entras como otra persona'));
  if (!req.usuario?.es_admin) return next(new ApiError(403, 'Acceso restringido a administradores'));
  if (req.usuario.debe_cambiar_password) return next(new ApiError(403, 'Debes cambiar tu contraseña antes de continuar'));
  next();
}

// Administracion delegada: deja pasar al administrador del portal (req.alcance = null: todo) y a quien administra alguna
// app (req.alcance = Set de ids de esas apps). Cada servicio filtra o rechaza segun req.alcance. Mismas reglas que
// requireAdmin para el cambio de contraseña pendiente. En una sesion suplantada solo se puede LEER (GET) lo que la persona
// suplantada administra: el administrador ve lo mismo que ella, sin poder cambiar nada a su nombre.
async function requireAdminDeApps(req, res, next) {
  if (req.suplantador && req.method !== 'GET') return next(new ApiError(403, 'Mientras entras como otra persona la administración es solo de lectura'));
  if (!req.suplantador && req.usuario?.debe_cambiar_password) return next(new ApiError(403, 'Debes cambiar tu contraseña antes de continuar'));
  if (req.usuario?.es_admin) {
    req.alcance = null;
    return next();
  }
  const filas = await AppAdministrador.findAll({ where: { usuario_id: req.usuario.id }, attributes: ['app_id'], raw: true });
  if (!filas.length) return next(new ApiError(403, 'Acceso restringido a administradores'));
  req.alcance = new Set(filas.map((f) => f.app_id));
  next();
}

// Lanza 403 si el alcance no incluye la app (null = administrador del portal: todo).
function exigirApp(alcance, appId) {
  if (alcance && !alcance.has(Number(appId))) throw new ApiError(403, 'No administras esta aplicación');
}

module.exports = { requireAuth, requireAdmin, requireAdminDeApps, exigirApp };
