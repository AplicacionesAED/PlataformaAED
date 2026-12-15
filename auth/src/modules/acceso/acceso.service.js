const { QueryTypes } = require('sequelize');
const sequelize = require('../../config/db');
const ApiError = require('../../utils/ApiError');
const { App, Acceso, Usuario, Equipo, EquipoMiembro, AppAdministrador } = require('../../models');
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

// Administracion delegada: equipos que dan alguna app del alcance y personas con acceso efectivo a alguna de ellas.
async function enAlcance(alcance) {
  const accesos = await Acceso.findAll({ where: { app_id: [...alcance] }, attributes: ['usuario_id', 'equipo_id'], raw: true });
  const equipos = new Set(accesos.filter((a) => a.equipo_id != null).map((a) => a.equipo_id));
  const personas = new Set(accesos.filter((a) => a.usuario_id != null).map((a) => a.usuario_id));
  if (equipos.size) {
    const miembrosEnAlcance = await EquipoMiembro.findAll({ where: { equipo_id: [...equipos] }, attributes: ['usuario_id'], raw: true });
    for (const m of miembrosEnAlcance) personas.add(m.usuario_id);
  }
  return { equipos, personas };
}

// Todo lo que necesita la pantalla de administracion para pintar la matriz; el cruce persona/equipo/app lo hace el frontend.
// Con `alcance` (administracion delegada) solo van sus apps, los accesos y equipos de ellas y las personas sin datos de
// administrador. `administradores` (quien administra cada app) solo para el administrador del portal.
async function matriz(alcance = null) {
  if (alcance) {
    const { equipos: equiposEnAlcance } = await enAlcance(alcance);
    const [apps, usuarios, equipos, accesos] = await Promise.all([
      App.findAll({ where: { id: [...alcance] }, order: [['nombre', 'ASC']] }),
      Usuario.findAll({
        attributes: ['id', 'email', 'nombre', 'activo'],
        include: [{ model: Equipo, as: 'equipos', attributes: ['id', 'nombre'], through: { attributes: [] } }],
        order: [['nombre', 'ASC']],
      }),
      Equipo.findAll({ where: { id: [...equiposEnAlcance] }, attributes: ['id', 'nombre'], order: [['nombre', 'ASC']] }),
      Acceso.findAll({ where: { app_id: [...alcance] }, attributes: ['id', 'app_id', 'usuario_id', 'equipo_id', 'gestionado_por'] }),
    ]);
    const personas = usuarios.map((u) => ({ id: u.id, email: u.email, nombre: u.nombre, activo: u.activo, es_admin: false, equipos: u.equipos.filter((e) => equiposEnAlcance.has(e.id)) }));
    return { apps, usuarios: personas, equipos, accesos, administradores: null };
  }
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
  const administradores = await AppAdministrador.findAll({ attributes: ['app_id', 'usuario_id'], raw: true });
  return { apps, usuarios, equipos, accesos, administradores };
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

async function revocar(id, ctx, alcance = null) {
  const acceso = await Acceso.findByPk(id, { include: [{ model: App, as: 'app' }] });
  if (!acceso) throw new ApiError(404, 'El acceso no existe');
  if (alcance) {
    // Administracion delegada: solo accesos directos de sus apps, dados a mano, y nunca a un administrador.
    if (!alcance.has(acceso.app_id)) throw new ApiError(403, 'No administras esta aplicación');
    if (acceso.equipo_id != null) throw new ApiError(403, 'El acceso por equipo solo lo quita un administrador del portal');
    if (acceso.gestionado_por) throw new ApiError(403, `Este acceso lo gestiona ${acceso.gestionado_por}: se quita desde esa aplicación`);
    const persona = await Usuario.findByPk(acceso.usuario_id);
    const esAdminDeApp = await AppAdministrador.count({ where: { app_id: acceso.app_id, usuario_id: acceso.usuario_id } });
    if (persona?.es_admin || esAdminDeApp) throw new ApiError(403, 'El acceso de un administrador solo lo quita un administrador del portal');
  }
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

module.exports = { appsEfectivas, enAlcance, matriz, conceder, revocar };
