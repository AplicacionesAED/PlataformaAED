const { QueryTypes } = require('sequelize');
const sequelize = require('../../config/db');
const ApiError = require('../../utils/ApiError');
const { App, Acceso, Usuario, Equipo } = require('../../models');
const auditoria = require('../auditoria/auditoria.service');
const { conSincronizacion, miembros } = require('../appAdmin/sincronizacion');

// Acceso efectivo = apps dadas directamente a la persona + apps de cualquiera de sus equipos, siempre que la persona y la
// app esten activas. Quitar a alguien de un equipo le quita lo que ese equipo daba y conserva lo directo.
async function appsEfectivas(usuarioId) {
  return sequelize.query(
    `SELECT DISTINCT a.id, a.slug, a.nombre
       FROM apps a
       JOIN accesos x ON x.app_id = a.id
      WHERE a.activa = TRUE
        AND EXISTS (SELECT 1 FROM usuarios u WHERE u.id = :usuarioId AND u.activo = TRUE)
        AND (x.usuario_id = :usuarioId
             OR x.equipo_id IN (SELECT equipo_id FROM equipo_miembros WHERE usuario_id = :usuarioId))
      ORDER BY a.nombre`,
    { replacements: { usuarioId }, type: QueryTypes.SELECT }
  );
}

// Todo lo que necesita la pantalla de administracion para pintar la matriz; el cruce persona/equipo/app lo hace el frontend.
async function matriz() {
  const [apps, usuarios, equipos, accesos] = await Promise.all([
    App.findAll({ order: [['nombre', 'ASC']] }),
    Usuario.findAll({
      attributes: ['id', 'email', 'nombre', 'activo', 'es_admin'],
      include: [{ model: Equipo, as: 'equipos', attributes: ['id', 'nombre'], through: { attributes: [] } }],
      order: [['nombre', 'ASC']],
    }),
    Equipo.findAll({ attributes: ['id', 'nombre'], order: [['nombre', 'ASC']] }),
    Acceso.findAll({ attributes: ['id', 'app_id', 'usuario_id', 'equipo_id', 'gestionado_por'] }),
  ]);
  return { apps, usuarios, equipos, accesos };
}

// Idempotente: conceder dos veces lo mismo deja un solo acceso. `gestionadoPor` (solo la API de servicio) marca el acceso
// directo como administrado por esa app; si ya existia uno dado a mano, pasa a ser de la app (ella lo repondria igual).
async function conceder({ appId, usuarioId, equipoId, gestionadoPor = null }, ctx) {
  const app = await App.findByPk(appId);
  if (!app) throw new ApiError(404, 'La aplicación no existe');
  if (usuarioId != null && !(await Usuario.findByPk(usuarioId))) throw new ApiError(404, 'La persona no existe');
  if (equipoId != null && !(await Equipo.findByPk(equipoId))) throw new ApiError(404, 'El equipo no existe');

  // Quien gana la app por este acceso y ya existia (inactivo) en ella vuelve a quedar activo (ver appAdmin/sincronizacion.js).
  const afectados = async () => (usuarioId != null ? [usuarioId] : miembros(equipoId));
  const [acceso, creado] = await conSincronizacion(afectados, ctx, () =>
    Acceso.findOrCreate({
      where: { app_id: appId, usuario_id: usuarioId ?? null, equipo_id: equipoId ?? null },
      defaults: { gestionado_por: usuarioId != null ? gestionadoPor : null },
    })
  );
  if (!creado && gestionadoPor && usuarioId != null && acceso.gestionado_por !== gestionadoPor) {
    await acceso.update({ gestionado_por: gestionadoPor });
  }
  if (creado) {
    await auditoria.registrar({ ...ctx, accion: 'acceso.conceder', entidad: 'acceso', entidadId: acceso.id, detalle: { app: app.slug, usuarioId, equipoId } });
  }
  return acceso;
}

async function revocar(id, ctx) {
  const acceso = await Acceso.findByPk(id, { include: [{ model: App, as: 'app' }] });
  if (!acceso) throw new ApiError(404, 'El acceso no existe');
  // Quien pierde la app del todo queda desactivado en ella (ver appAdmin/sincronizacion.js).
  await conSincronizacion(async () => (acceso.usuario_id != null ? [acceso.usuario_id] : miembros(acceso.equipo_id)), ctx, () => acceso.destroy());
  await auditoria.registrar({
    ...ctx,
    accion: 'acceso.revocar',
    entidad: 'acceso',
    entidadId: id,
    detalle: { app: acceso.app.slug, usuarioId: acceso.usuario_id, equipoId: acceso.equipo_id },
  });
}

module.exports = { appsEfectivas, matriz, conceder, revocar };
