// Administracion de usuarios y roles de cada app desde el portal (docs/ADMIN-CENTRALIZADA.md). Los datos viven en cada app:
// aqui solo se valida quien pide, se llama a la app y se deja todo en la auditoria del portal.
const ApiError = require('../../utils/ApiError');
const { App, Usuario } = require('../../models');
const auditoria = require('../auditoria/auditoria.service');
const { llamar, conectada } = require('./conexion');

// `alcance` (administracion delegada): la app debe ser una de las suyas.
async function appPorSlug(slug, alcance = null) {
  const app = await App.findOne({ where: { slug } });
  if (!app) throw new ApiError(404, 'La aplicación no existe');
  if (alcance && !alcance.has(app.id)) throw new ApiError(403, 'No administras esta aplicación');
  return app;
}

// Administracion delegada: no da ni quita roles de administrador de la app, ni funcionalidades sueltas por persona (eso es
// editar permisos); solo asigna los roles que existen. Compara con lo que la persona tiene hoy en la app.
const SOLO_PORTAL_ROLES = 'Dar o quitar el rol de administrador de la aplicación solo lo hace un administrador del portal';
async function cuentaEnApp(app, email) {
  const r = await llamar(app, 'GET', '/usuarios');
  const lista = Array.isArray(r) ? r : r?.usuarios ?? [];
  return lista.find((u) => String(u.email).toLowerCase() === String(email).toLowerCase()) ?? null;
}
async function rolesDeAdministrador(app) {
  const e = await llamar(app, 'GET', '/esquema');
  return new Set((e?.roles ?? []).filter((r) => r.es_admin).map((r) => r.nombre));
}
async function validarDelegado(app, email, { roles, adicionales, desactivar = false }) {
  const [cuenta, deAdmin] = await Promise.all([cuentaEnApp(app, email), rolesDeAdministrador(app)]);
  const actuales = cuenta?.roles ?? [];
  const adminAntes = actuales.filter((r) => deAdmin.has(r)).sort().join('|');
  if (desactivar) {
    if (adminAntes) throw new ApiError(403, 'A un administrador de la aplicación solo lo desactiva un administrador del portal');
    return;
  }
  if ((roles ?? []).filter((r) => deAdmin.has(r)).sort().join('|') !== adminAntes) throw new ApiError(403, SOLO_PORTAL_ROLES);
  if (adicionales && [...adicionales].sort().join('|') !== [...(cuenta?.funcionalidades_adicionales ?? [])].sort().join('|')) {
    throw new ApiError(403, 'Las funcionalidades por persona solo las cambia un administrador del portal');
  }
}

const enc = encodeURIComponent;
const actorDe = (ctx) => ctx.actorEmail ?? null;
const registrar = (ctx, app, accion, detalle) =>
  auditoria.registrar({ actorId: ctx.actorId, ip: ctx.ip, accion, entidad: 'app', entidadId: app.id, detalle: { app: app.slug, ...detalle } });

// Para el panel: que apps tienen la administracion conectada (URL y llave configuradas).
async function estado(alcance = null) {
  const apps = await App.findAll({ where: alcance ? { id: [...alcance] } : undefined, order: [['nombre', 'ASC']] });
  return apps.map((a) => ({ id: a.id, slug: a.slug, conectada: conectada(a.slug) }));
}

async function esquema(slug, alcance = null) {
  const app = await appPorSlug(slug, alcance);
  return llamar(app, 'GET', '/esquema');
}

async function usuarios(slug, alcance = null) {
  const app = await appPorSlug(slug, alcance);
  return llamar(app, 'GET', '/usuarios');
}

async function opciones(slug, campo, q, alcance = null) {
  const app = await appPorSlug(slug, alcance);
  return llamar(app, 'GET', `/opciones/${enc(campo)}?q=${enc(q ?? '')}`);
}

// Crea o actualiza a una persona del portal dentro de la app (rol, campos propios). Con `darAcceso` ademas le da acceso
// directo a la app en el portal; la app se escribe primero para no dejar un acceso sin usuario si la app rechaza los datos.
async function guardarPersona(slug, usuarioId, { roles, campos, funcionalidades_adicionales: adicionales, activo, darAcceso }, ctx, alcance = null) {
  const app = await appPorSlug(slug, alcance);
  const persona = await Usuario.findByPk(usuarioId);
  if (!persona) throw new ApiError(404, 'La persona no existe');
  if (alcance) await validarDelegado(app, persona.email, { roles, adicionales });
  const cuerpo = { nombre: persona.nombre, roles, ...(campos && { campos }), ...(adicionales && { funcionalidades_adicionales: adicionales }), activo: activo ?? true };
  const resultado = await llamar(app, 'PUT', `/usuarios/${enc(persona.email)}`, { cuerpo, actor: actorDe(ctx) });
  await registrar(ctx, app, 'app.usuario.guardar', { usuarioId: persona.id, email: persona.email, roles, campos: campos ?? null, funcionalidadesAdicionales: adicionales ?? null, activo: cuerpo.activo });
  if (darAcceso) {
    const acceso = require('../acceso/acceso.service'); // eslint-disable-line global-require -- evita el ciclo con acceso.service
    await acceso.conceder({ appId: app.id, usuarioId: persona.id }, { actorId: ctx.actorId, ip: ctx.ip, sinSincronizar: true });
  }
  return resultado;
}

// Desactiva en la app (no toca el portal). Sirve tambien para cuentas de la app que no existen en el portal.
async function desactivar(slug, email, ctx, alcance = null) {
  const app = await appPorSlug(slug, alcance);
  if (alcance) await validarDelegado(app, email, { desactivar: true });
  const resultado = await llamar(app, 'POST', `/usuarios/${enc(email)}/desactivar`, { actor: actorDe(ctx) });
  await registrar(ctx, app, 'app.usuario.desactivar', { email, ...resultado });
  return resultado;
}

async function reactivar(slug, email, ctx, alcance = null) {
  const app = await appPorSlug(slug, alcance);
  const resultado = await llamar(app, 'POST', `/usuarios/${enc(email)}/reactivar`, { actor: actorDe(ctx) });
  await registrar(ctx, app, 'app.usuario.reactivar', { email, ...resultado });
  return resultado;
}

async function crearRol(slug, datos, ctx) {
  const app = await appPorSlug(slug);
  const rol = await llamar(app, 'POST', '/roles', { cuerpo: datos, actor: actorDe(ctx) });
  await registrar(ctx, app, 'app.rol.crear', { rol: datos.nombre, permisos: datos.permisos, campos: datos.campos ?? null });
  return rol;
}

async function actualizarRol(slug, nombre, datos, ctx) {
  const app = await appPorSlug(slug);
  const antes = (await llamar(app, 'GET', '/esquema')).roles.find((r) => r.nombre === nombre);
  const rol = await llamar(app, 'PUT', `/roles/${enc(nombre)}`, { cuerpo: datos, actor: actorDe(ctx) });
  await registrar(ctx, app, 'app.rol.actualizar', { rol: nombre, ...datos, antes: antes ? { nombre: antes.nombre, permisos: antes.permisos, campos: antes.campos } : null });
  return rol;
}

async function eliminarRol(slug, nombre, ctx) {
  const app = await appPorSlug(slug);
  const resultado = await llamar(app, 'DELETE', `/roles/${enc(nombre)}`, { actor: actorDe(ctx) });
  await registrar(ctx, app, 'app.rol.eliminar', { rol: nombre });
  return resultado;
}

module.exports = { estado, esquema, usuarios, opciones, guardarPersona, desactivar, reactivar, crearRol, actualizarRol, eliminarRol, appPorSlug };
