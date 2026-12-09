// Mantiene a cada app al dia con el acceso efectivo del portal: quien pierde una app (le quitan el acceso, sale del equipo
// que se la daba, se borra el equipo o se desactiva la persona) queda desactivado en esa app; quien la recupera vuelve a
// quedar activo con los roles que tenia. Si nunca existio en la app no se crea: eso exige elegir rol (panel > Aplicaciones).
// Corre despues de responder (no frena al panel) y deja cada resultado o error en la auditoria. Solo para apps conectadas.
const { QueryTypes } = require('sequelize');
const sequelize = require('../../config/db');
const { Usuario, EquipoMiembro } = require('../../models');
const auditoria = require('../auditoria/auditoria.service');
const { llamar, conectada } = require('./conexion');

let ultima = Promise.resolve(); // para las pruebas: esperar a que termine la sincronizacion en curso

async function efectivas(usuarioIds) {
  const filas = await sequelize.query(
    `SELECT DISTINCT u.id AS usuario_id, a.id AS app_id, a.slug, a.nombre
       FROM usuarios u
       JOIN accesos x ON x.usuario_id = u.id
                      OR x.equipo_id IN (SELECT equipo_id FROM equipo_miembros WHERE usuario_id = u.id)
       JOIN apps a ON a.id = x.app_id
      WHERE u.id IN (:ids) AND u.activo = TRUE AND a.activa = TRUE`,
    { replacements: { ids: usuarioIds }, type: QueryTypes.SELECT }
  );
  const mapa = new Map(usuarioIds.map((id) => [id, new Map()]));
  filas.forEach((f) => mapa.get(f.usuario_id)?.set(f.slug, { id: f.app_id, slug: f.slug, nombre: f.nombre }));
  return mapa;
}

async function miembros(equipoId) {
  return (await EquipoMiembro.findAll({ where: { equipo_id: equipoId }, attributes: ['usuario_id'] })).map((m) => m.usuario_id);
}

async function ejecutar(tareas, ctx) {
  for (const t of tareas) {
    try {
      const resultado = await llamar(t.app, 'POST', `/usuarios/${encodeURIComponent(t.email)}/${t.tipo}`, { actor: ctx.actorEmail ?? null });
      if (resultado?.desactivado || resultado?.reactivado) {
        await auditoria.registrar({ actorId: ctx.actorId ?? null, ip: ctx.ip ?? null, accion: `app.usuario.${t.tipo}`, entidad: 'app', entidadId: t.app.id, detalle: { app: t.app.slug, email: t.email, usuarioId: t.usuarioId, automatico: true } });
      }
    } catch (err) {
      await auditoria.registrar({ actorId: ctx.actorId ?? null, ip: ctx.ip ?? null, accion: 'app.usuario.sincronizar-error', entidad: 'app', entidadId: t.app.id, detalle: { app: t.app.slug, email: t.email, usuarioId: t.usuarioId, tipo: t.tipo, error: err.message } }).catch(() => {});
    }
  }
}

// Corre `fn` y compara el acceso efectivo de `usuarioIds` antes y despues. `usuarioIds` puede ser una funcion async (se
// evalua ANTES de fn, p. ej. los miembros de un equipo que se va a borrar).
async function conSincronizacion(usuarioIds, ctx, fn) {
  if (ctx?.sinSincronizar) return fn();
  const ids = [...new Set((typeof usuarioIds === 'function' ? await usuarioIds() : usuarioIds).filter((id) => id != null).map(Number))];
  if (!ids.length) return fn();
  const antes = await efectivas(ids);
  const resultado = await fn();
  const despues = await efectivas(ids);
  const usuarios = new Map((await Usuario.findAll({ where: { id: ids }, attributes: ['id', 'email'] })).map((u) => [u.id, u.email]));
  const tareas = [];
  ids.forEach((id) => {
    const a = antes.get(id);
    const d = despues.get(id);
    a.forEach((app, slug) => !d.has(slug) && conectada(slug) && tareas.push({ tipo: 'desactivar', app, usuarioId: id, email: usuarios.get(id) }));
    d.forEach((app, slug) => !a.has(slug) && conectada(slug) && tareas.push({ tipo: 'reactivar', app, usuarioId: id, email: usuarios.get(id) }));
  });
  if (tareas.length) ultima = ultima.then(() => ejecutar(tareas.filter((t) => t.email), ctx ?? {}));
  return resultado;
}

const esperar = () => ultima;

module.exports = { conSincronizacion, miembros, esperar };
