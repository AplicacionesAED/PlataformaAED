// Administracion de usuarios y roles de cada app desde el portal (docs/ADMIN-CENTRALIZADA.md). Los datos viven en cada app:
// aqui solo se valida quien pide, se llama a la app y se deja todo en la auditoria del portal.
const ApiError = require('../../utils/ApiError');
const { App, Usuario } = require('../../models');
const auditoria = require('../auditoria/auditoria.service');
const { llamar, conectada } = require('./conexion');

async function appPorSlug(slug) {
  const app = await App.findOne({ where: { slug } });
  if (!app) throw new ApiError(404, 'La aplicación no existe');
  return app;
}

const enc = encodeURIComponent;
const actorDe = (ctx) => ctx.actorEmail ?? null;
const registrar = (ctx, app, accion, detalle) =>
  auditoria.registrar({ actorId: ctx.actorId, ip: ctx.ip, accion, entidad: 'app', entidadId: app.id, detalle: { app: app.slug, ...detalle } });

// Para el panel: que apps tienen la administracion conectada (URL y llave configuradas).
async function estado() {
  const apps = await App.findAll({ order: [['nombre', 'ASC']] });
  return apps.map((a) => ({ id: a.id, slug: a.slug, conectada: conectada(a.slug) }));
}

async function esquema(slug) {
  const app = await appPorSlug(slug);
  return llamar(app, 'GET', '/esquema');
}

async function usuarios(slug) {
  const app = await appPorSlug(slug);
  return llamar(app, 'GET', '/usuarios');
}

async function opciones(slug, campo, q) {
  const app = await appPorSlug(slug);
  return llamar(app, 'GET', `/opciones/${enc(campo)}?q=${enc(q ?? '')}`);
}

// Crea o actualiza a una persona del portal dentro de la app (rol, campos propios). Con `darAcceso` ademas le da acceso
// directo a la app en el portal; la app se escribe primero para no dejar un acceso sin usuario si la app rechaza los datos.
async function guardarPersona(slug, usuarioId, { roles, campos, funcionalidades_adicionales: adicionales, activo, darAcceso }, ctx) {
  const app = await appPorSlug(slug);
  const persona = await Usuario.findByPk(usuarioId);
  if (!persona) throw new ApiError(404, 'La persona no existe');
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
async function desactivar(slug, email, ctx) {
  const app = await appPorSlug(slug);
  const resultado = await llamar(app, 'POST', `/usuarios/${enc(email)}/desactivar`, { actor: actorDe(ctx) });
  await registrar(ctx, app, 'app.usuario.desactivar', { email, ...resultado });
  return resultado;
}

async function reactivar(slug, email, ctx) {
  const app = await appPorSlug(slug);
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
