// Verificacion para el gateway (auth_request de nginx, ver gateway/nginx.conf.template): antes de dejar pasar una llamada a
// la API de una app, el gateway pregunta aqui si la sesion del portal sigue valida y si la persona tiene HOY acceso a esa
// app. Es la segunda barrera: la app sigue verificando la firma de la sesion como siempre (utils/portalAuth.js), pero el
// token dice que apps tenia la persona al emitirse (hasta 60 min antes); aqui se mira la base, asi quitar un acceso o
// desactivar a alguien corta al instante (con un retraso de CACHE_MS como mucho).
//
// Responde sin cuerpo: 204 pasa; 401 sin sesion valida (la app hace lo de siempre: renovar o mandar al login); 403 sin
// acceso a esa app. El motivo va en la cabecera X-Portal-Motivo para el log y para el mensaje que arma el gateway.
const security = require('../../utils/security');
const { Usuario } = require('../../models');
const acceso = require('../acceso/acceso.service');

const CACHE_MS = 15 * 1000;
const MAX_CACHE = 5000;
const cache = new Map(); // `${usuarioId}:${slug}` -> { hasta, status, motivo }

async function verificar(token, slug) {
  if (!token) return { status: 401, motivo: 'sin-sesion' };
  let payload;
  try {
    payload = security.verifyAccessToken(token);
  } catch {
    return { status: 401, motivo: 'sin-sesion' };
  }
  const clave = `${payload.sub}:${slug}`;
  const guardado = cache.get(clave);
  if (guardado && guardado.hasta > Date.now()) return guardado;

  const usuario = await Usuario.findByPk(Number(payload.sub), { attributes: ['id', 'activo'] });
  let resultado;
  if (!usuario?.activo) resultado = { status: 401, motivo: 'inactiva' };
  else {
    const apps = await acceso.appsEfectivas(usuario.id);
    resultado = apps.some((a) => a.slug === slug) ? { status: 204, motivo: 'ok' } : { status: 403, motivo: 'sin-acceso' };
  }
  if (cache.size >= MAX_CACHE) cache.clear();
  cache.set(clave, { ...resultado, hasta: Date.now() + CACHE_MS });
  return resultado;
}

const _vaciarCache = () => cache.clear();

module.exports = { verificar, _vaciarCache, CACHE_MS };
