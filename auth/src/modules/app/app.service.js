const ApiError = require('../../utils/ApiError');
const { App, AppAdministrador, Usuario } = require('../../models');
const auditoria = require('../auditoria/auditoria.service');

const listar = () => App.findAll({ order: [['nombre', 'ASC']] });

// Desactivar una app le quita el acceso a TODAS las personas (el acceso efectivo solo cuenta apps activas); las apps no se crean ni se borran aqui.
async function actualizar(id, { nombre, activa }, ctx) {
  const app = await App.findByPk(id);
  if (!app) throw new ApiError(404, 'La aplicación no existe');
  const cambios = {};
  if (nombre !== undefined) cambios.nombre = nombre;
  if (activa !== undefined) cambios.activa = activa;
  const detalle = { slug: app.slug, ...auditoria.cambiosConAntes(app, cambios) };
  await app.update(cambios);
  await auditoria.registrar({ ...ctx, accion: 'app.actualizar', entidad: 'app', entidadId: id, detalle });
  return app;
}

// Administracion delegada: quien administra la app la ve en el portal reducida a ella (ver middlewares/auth.js).
async function agregarAdministrador(appId, usuarioId, ctx) {
  const app = await App.findByPk(appId);
  if (!app) throw new ApiError(404, 'La aplicación no existe');
  const persona = await Usuario.findByPk(usuarioId);
  if (!persona) throw new ApiError(404, 'La persona no existe');
  if (!persona.activo) throw new ApiError(409, 'La persona está inactiva');
  if (persona.es_admin) throw new ApiError(409, 'Ya es administradora del portal: administra todas las aplicaciones');
  const [, creado] = await AppAdministrador.findOrCreate({ where: { app_id: app.id, usuario_id: persona.id } });
  if (creado) await auditoria.registrar({ ...ctx, accion: 'app.administrador.agregar', entidad: 'app', entidadId: app.id, detalle: { app: app.slug, usuarioId: persona.id, email: persona.email } });
}

async function quitarAdministrador(appId, usuarioId, ctx) {
  const app = await App.findByPk(appId);
  if (!app) throw new ApiError(404, 'La aplicación no existe');
  const borrados = await AppAdministrador.destroy({ where: { app_id: app.id, usuario_id: usuarioId } });
  if (borrados) await auditoria.registrar({ ...ctx, accion: 'app.administrador.quitar', entidad: 'app', entidadId: app.id, detalle: { app: app.slug, usuarioId } });
}

module.exports = { listar, actualizar, agregarAdministrador, quitarAdministrador };
