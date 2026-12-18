// Eliminar de verdad a una persona (2026-12-18): solo sin ninguna app asignada (directa, por equipo o como administradora de
// una app) y sin ser administradora del portal.
const { describe, it, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { migrar, limpiar } = require('./helpers');
const sequelize = require('../src/config/db');
const { Usuario, Equipo, EquipoMiembro, App, Acceso, AppAdministrador, Auditoria } = require('../src/models');
const usuarios = require('../src/modules/usuario/usuario.service');

const appId = async (slug) => (await App.findOne({ where: { slug } })).id;
const persona = (email, extra = {}) => Usuario.create({ email, nombre: email, ...extra });

describe('eliminar persona', () => {
  before(() => migrar());
  beforeEach(() => limpiar());
  after(() => sequelize.close());

  it('sin apps se elimina, sale de sus equipos y queda en la auditoria', async () => {
    const admin = await persona('admin@x.test', { es_admin: true });
    const u = await persona('a@x.test');
    const eq = await Equipo.create({ nombre: 'Sin apps' });
    await EquipoMiembro.create({ equipo_id: eq.id, usuario_id: u.id });
    await usuarios.eliminar(u.id, { actorId: admin.id });
    assert.equal(await Usuario.findByPk(u.id), null);
    assert.equal(await EquipoMiembro.count({ where: { usuario_id: u.id } }), 0);
    const reg = await Auditoria.findOne({ where: { accion: 'usuario.eliminar' } });
    assert.equal(reg.entidad_id, String(u.id));
    assert.equal(reg.detalle.email, 'a@x.test');
  });

  it('con un acceso directo, aunque este inactiva, no se elimina', async () => {
    const admin = await persona('admin@x.test', { es_admin: true });
    const u = await persona('a@x.test', { activo: false });
    await Acceso.create({ app_id: await appId('bitacora'), usuario_id: u.id });
    await assert.rejects(usuarios.eliminar(u.id, { actorId: admin.id }), { statusCode: 409 });
    assert.ok(await Usuario.findByPk(u.id));
  });

  it('con una app por su equipo no se elimina', async () => {
    const admin = await persona('admin@x.test', { es_admin: true });
    const u = await persona('a@x.test');
    const eq = await Equipo.create({ nombre: 'Obra' });
    await EquipoMiembro.create({ equipo_id: eq.id, usuario_id: u.id });
    await Acceso.create({ app_id: await appId('siger'), equipo_id: eq.id });
    await assert.rejects(usuarios.eliminar(u.id, { actorId: admin.id }), { statusCode: 409 });
  });

  it('si administra una app no se elimina', async () => {
    const admin = await persona('admin@x.test', { es_admin: true });
    const u = await persona('a@x.test');
    await AppAdministrador.create({ app_id: await appId('cartera'), usuario_id: u.id });
    await assert.rejects(usuarios.eliminar(u.id, { actorId: admin.id }), { statusCode: 409 });
  });

  it('un administrador del portal no se elimina, ni a si mismo', async () => {
    const admin = await persona('admin@x.test', { es_admin: true });
    const otro = await persona('otro@x.test', { es_admin: true });
    await assert.rejects(usuarios.eliminar(otro.id, { actorId: admin.id }), { statusCode: 409 });
    await assert.rejects(usuarios.eliminar(admin.id, { actorId: admin.id }), { statusCode: 409 });
  });

  it('una persona que no existe da 404', async () => {
    await assert.rejects(usuarios.eliminar(999, { actorId: 1 }), { statusCode: 404 });
  });
});
