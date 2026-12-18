const ApiError = require('../../utils/ApiError');
const security = require('../../utils/security');
const { generateRandomPassword } = require('../../utils/passwordRules');
const { normalizarEmail, esDominioCorporativo } = require('../../utils/identidad');
const { QueryTypes } = require('sequelize');
const sequelize = require('../../config/db');
const { Usuario, Equipo, AppAdministrador } = require('../../models');
const auditoria = require('../auditoria/auditoria.service');
const { conSincronizacion } = require('../appAdmin/sincronizacion');
const authService = require('../auth/auth.service');

const INCLUIR_EQUIPOS = [{ model: Equipo, as: 'equipos', attributes: ['id', 'nombre'], through: { attributes: [] } }];

// Nunca sale el hash: solo si la persona tiene contrasena y si ya vinculo su cuenta de Microsoft.
function serializar(u) {
  return {
    id: u.id,
    email: u.email,
    nombre: u.nombre,
    activo: u.activo,
    esAdmin: u.es_admin,
    corporativo: esDominioCorporativo(u.email),
    tienePassword: Boolean(u.password_hash),
    debeCambiarPassword: u.debe_cambiar_password,
    microsoftVinculado: Boolean(u.microsoft_id),
    ultimoLogin: u.ultimo_login,
    ultimaActividad: u.ultima_actividad,
    ultimaAppId: u.ultima_app_id,
    ultimaSalida: u.ultima_salida,
    equipos: (u.equipos ?? []).map((e) => ({ id: e.id, nombre: e.nombre })),
  };
}

async function obtener(id) {
  const usuario = await Usuario.findByPk(id, { include: INCLUIR_EQUIPOS });
  if (!usuario) throw new ApiError(404, 'La persona no existe');
  return usuario;
}

// Con `alcance` (administracion delegada): todas las personas (para buscar a quien darle acceso) pero solo con lo basico; la
// actividad y los equipos solo de quien tiene acceso a sus apps, y nada de administrador, contraseña ni Microsoft.
async function listar(alcance = null) {
  const usuarios = await Usuario.findAll({ include: INCLUIR_EQUIPOS, order: [['nombre', 'ASC']] });
  if (!alcance) return usuarios.map(serializar);
  const { equipos, personas } = await require('../acceso/acceso.service').enAlcance(alcance); // eslint-disable-line global-require -- evita el ciclo
  return usuarios.map((u) => {
    const suya = personas.has(u.id);
    return {
      id: u.id,
      email: u.email,
      nombre: u.nombre,
      activo: u.activo,
      esAdmin: false,
      corporativo: esDominioCorporativo(u.email),
      ultimoLogin: suya ? u.ultimo_login : null,
      ultimaActividad: suya ? u.ultima_actividad : null,
      ultimaAppId: suya && alcance.has(u.ultima_app_id) ? u.ultima_app_id : null,
      ultimaSalida: suya ? u.ultima_salida : null,
      equipos: (u.equipos ?? []).filter((e) => equipos.has(e.id)).map((e) => ({ id: e.id, nombre: e.nombre })),
    };
  });
}

// Solo la ultima actividad de cada persona (y en que app fue): el panel la consulta cada minuto para mostrar quien esta en
// linea sin recargar toda la lista.
async function actividad(alcance = null) {
  const filas = await Usuario.findAll({ attributes: ['id', 'ultima_actividad', 'ultima_app_id', 'ultima_salida'], raw: true });
  const todas = filas.map((f) => ({ id: f.id, ultimaActividad: f.ultima_actividad, ultimaAppId: f.ultima_app_id, ultimaSalida: f.ultima_salida }));
  if (!alcance) return todas;
  const { personas } = await require('../acceso/acceso.service').enAlcance(alcance); // eslint-disable-line global-require -- evita el ciclo
  return todas.filter((f) => personas.has(f.id)).map((f) => ({ ...f, ultimaAppId: alcance.has(f.ultimaAppId) ? f.ultimaAppId : null }));
}

// Contrasena temporal: se devuelve UNA vez en la respuesta y nunca se guarda en claro. La persona debe cambiarla al entrar.
async function conTemporal(usuario) {
  const temporal = generateRandomPassword();
  await usuario.update({ password_hash: await security.hashPassword(temporal), debe_cambiar_password: true, intentos_fallidos: 0, bloqueado_hasta: null });
  return temporal;
}

// Las cuentas de dominio corporativo entran solo con Microsoft: no se les crea contrasena.
async function crear({ email, nombre, esAdmin }, ctx) {
  const correo = normalizarEmail(email);
  if (await Usuario.findOne({ where: { email: correo } })) throw new ApiError(409, 'Ya existe una persona con ese correo');

  const usuario = await Usuario.create({ email: correo, nombre, es_admin: Boolean(esAdmin) });
  const passwordTemporal = esDominioCorporativo(correo) ? null : await conTemporal(usuario);
  await auditoria.registrar({ ...ctx, accion: 'usuario.crear', entidad: 'usuario', entidadId: usuario.id, detalle: { email: correo, esAdmin: usuario.es_admin } });
  return { usuario: serializar(await obtener(usuario.id)), passwordTemporal };
}

async function actualizar(id, { nombre, activo, esAdmin }, ctx) {
  const usuario = await obtener(id);
  if (id === ctx.actorId && (activo === false || esAdmin === false)) {
    throw new ApiError(409, 'No puedes desactivarte ni quitarte el rol de administrador a ti mismo');
  }

  const cambios = {};
  if (nombre !== undefined) cambios.nombre = nombre;
  if (activo !== undefined) cambios.activo = activo;
  if (esAdmin !== undefined) cambios.es_admin = esAdmin;
  const detalle = auditoria.cambiosConAntes(usuario, cambios);
  // Desactivarla la desactiva en las apps conectadas; reactivarla las reactiva (ver appAdmin/sincronizacion.js).
  await conSincronizacion(activo !== undefined ? [usuario.id] : [], ctx, () => usuario.update(cambios));

  // Desactivar corta las sesiones abiertas: el acceso se pierde en menos de lo que dura el token de acceso.
  if (activo === false) await authService.revocarSesiones(usuario.id);
  await auditoria.registrar({ ...ctx, accion: 'usuario.actualizar', entidad: 'usuario', entidadId: usuario.id, detalle });
  return serializar(usuario);
}

async function resetearPassword(id, ctx) {
  const usuario = await obtener(id);
  if (esDominioCorporativo(usuario.email)) throw new ApiError(409, 'Esta persona entra solo con Microsoft: no usa contraseña');
  const passwordTemporal = await conTemporal(usuario);
  await authService.revocarSesiones(usuario.id);
  await auditoria.registrar({ ...ctx, accion: 'usuario.reset-password', entidad: 'usuario', entidadId: usuario.id });
  return { passwordTemporal };
}

// Eliminar de verdad (2026-12-18): solo a quien no tiene ninguna app asignada (directa o por un equipo, este activa o no) ni
// administra alguna, y no es administrador del portal. Sus sesiones, sus equipos y su uso se borran en cascada; la auditoria
// conserva lo que hizo (actor_id queda nulo) y registra el borrado con su correo.
async function eliminar(id, ctx) {
  const usuario = await obtener(id);
  if (usuario.id === ctx.actorId) throw new ApiError(409, 'No puedes eliminarte a ti mismo');
  if (usuario.es_admin) throw new ApiError(409, 'Es administrador del portal: quítale ese rol antes de eliminarla');
  const [{ apps }] = await sequelize.query(
    `SELECT count(*)::int AS apps
       FROM accesos x
      WHERE x.usuario_id = :id
         OR x.equipo_id IN (SELECT equipo_id FROM equipo_miembros WHERE usuario_id = :id)`,
    { replacements: { id: usuario.id }, type: QueryTypes.SELECT }
  );
  const administra = await AppAdministrador.count({ where: { usuario_id: usuario.id } });
  if (apps > 0 || administra > 0) {
    throw new ApiError(409, 'Tiene aplicaciones asignadas: quítaselas (también las de sus equipos y las que administra) antes de eliminarla');
  }
  const { email, nombre } = usuario;
  await usuario.destroy();
  await auditoria.registrar({ ...ctx, accion: 'usuario.eliminar', entidad: 'usuario', entidadId: id, detalle: { email, nombre } });
}

module.exports = { listar, actividad, crear, actualizar, resetearPassword, eliminar, serializar, obtener };
