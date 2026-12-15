// Verificacion que pide el gateway (auth_request) antes de cada llamada a la API de una app: sesion valida y acceso de HOY.
const { describe, it, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { migrar, limpiar } = require('./helpers');

const sequelize = require('../src/config/db');
const app = require('../src/app');
const security = require('../src/utils/security');
const { Usuario, App, Acceso } = require('../src/models');
const { _vaciarCache } = require('../src/modules/auth/auth.verificar');

let server;
let base;
const PASS = 'Clave-Segura1!';

async function sesionDe(email) {
  const res = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: PASS }) });
  assert.equal(res.status, 200);
  return res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
}
const verificar = async (slug, cookie = '') => {
  const res = await fetch(`${base}/api/auth/verificar?app=${slug}`, { headers: { cookie } });
  return { status: res.status, motivo: res.headers.get('x-portal-motivo') };
};

describe('verificación del gateway', () => {
  before(async () => {
    migrar();
    await new Promise((ok) => {
      server = app.listen(0, '127.0.0.1', ok);
    });
    base = `http://127.0.0.1:${server.address().port}`;
  });
  beforeEach(async () => {
    await limpiar();
    _vaciarCache();
  });
  after(async () => {
    await new Promise((ok) => server.close(ok));
    await sequelize.close();
  });

  it('pasa con sesión y acceso; corta al instante al quitar el acceso o desactivar a la persona', async () => {
    const ana = await Usuario.create({ email: 'ana@gmail.test', nombre: 'Ana', password_hash: await security.hashPassword(PASS) });
    const cartera = (await App.findOne({ where: { slug: 'cartera' } })).id;
    const acc = await Acceso.create({ app_id: cartera, usuario_id: ana.id });
    const cookie = await sesionDe('ana@gmail.test');

    assert.deepEqual(await verificar('cartera', cookie), { status: 204, motivo: 'ok' });
    assert.deepEqual(await verificar('siger', cookie), { status: 403, motivo: 'sin-acceso' });

    // El token aun dice que tiene Cartera, pero ya no: pasado el cache se corta.
    await acc.destroy();
    _vaciarCache();
    assert.deepEqual(await verificar('cartera', cookie), { status: 403, motivo: 'sin-acceso' });

    await Acceso.create({ app_id: cartera, usuario_id: ana.id });
    await Usuario.update({ activo: false }, { where: { id: ana.id } });
    _vaciarCache();
    assert.deepEqual(await verificar('cartera', cookie), { status: 401, motivo: 'inactiva' });
  });

  it('sin cookie o con una inválida da 401; un slug raro, 400', async () => {
    assert.equal((await verificar('cartera')).status, 401);
    assert.equal((await verificar('cartera', 'portal_session=inventado')).status, 401);
    assert.equal((await verificar('../x', '')).status, 400);
  });
});
