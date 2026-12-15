// Administracion delegada (administradores por app): lo que ve y lo que puede hacer quien administra una app, contra el
// servicio real por HTTP y con Cartera simulada (servidor que responde el contrato /portal-admin).
const { describe, it, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { migrar, limpiar } = require('./helpers');

const sequelize = require('../src/config/db');
const app = require('../src/app');
const security = require('../src/utils/security');
const { Usuario, App, Acceso, Equipo, EquipoMiembro, AppAdministrador, Auditoria } = require('../src/models');

let server;
let base;
let falsa;
let llamadas = [];
let cuentas = [];

function cliente() {
  const jar = new Map();
  async function pedir(metodo, ruta, cuerpo) {
    const res = await fetch(base + ruta, {
      method: metodo,
      headers: { 'content-type': 'application/json', cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') },
      body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
    });
    for (const c of res.headers.getSetCookie()) {
      const [par] = c.split(';');
      const [nombre, ...valor] = par.split('=');
      if (valor.join('=') === '') jar.delete(nombre.trim());
      else jar.set(nombre.trim(), valor.join('='));
    }
    const texto = await res.text();
    return { status: res.status, body: texto ? JSON.parse(texto) : null };
  }
  return { get: (r) => pedir('GET', r), post: (r, b) => pedir('POST', r, b ?? {}), put: (r, b) => pedir('PUT', r, b), del: (r) => pedir('DELETE', r) };
}

const PASS = 'Clave-Segura1!';
const persona = async (email, extra = {}) => Usuario.create({ email, nombre: email, password_hash: await security.hashPassword(PASS), ...extra });
const entrar = async (email) => {
  const c = cliente();
  assert.equal((await c.post('/api/auth/login', { email, password: PASS })).status, 200);
  return c;
};
const idDe = async (slug) => (await App.findOne({ where: { slug } })).id;

describe('administración delegada por app', () => {
  let cartera;
  let siger;
  let ana; // administra Cartera
  let beto;
  let caro;

  before(async () => {
    migrar();
    await new Promise((ok) => {
      server = app.listen(0, '127.0.0.1', ok);
    });
    base = `http://127.0.0.1:${server.address().port}`;
    falsa = http.createServer((req, res) => {
      let cuerpo = '';
      req.on('data', (c) => (cuerpo += c));
      req.on('end', () => {
        const ruta = req.url.replace('/api/portal-admin', '');
        llamadas.push(`${req.method} ${ruta}`);
        const data =
          ruta === '/esquema'
            ? { roles: [{ nombre: 'ADMIN', es_admin: true, permisos: [] }, { nombre: 'ANALISTA', es_admin: false, permisos: [] }], funcionalidades: [] }
            : ruta === '/usuarios'
              ? cuentas
              : { ok: true };
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, data }));
      });
    });
    await new Promise((ok) => falsa.listen(0, '127.0.0.1', ok));
    process.env.PORTAL_APP_CARTERA_URL = `http://127.0.0.1:${falsa.address().port}/api/`;
    process.env.PORTAL_APP_CARTERA_KEY = 'llave-de-prueba';
  });
  beforeEach(async () => {
    await limpiar();
    llamadas = [];
    cartera = await idDe('cartera');
    siger = await idDe('siger');
    await persona('ti@gmail.test', { es_admin: true });
    ana = await persona('ana@gmail.test');
    beto = await persona('beto@gmail.test');
    caro = await persona('caro@gmail.test');
    await AppAdministrador.create({ app_id: cartera, usuario_id: ana.id });
    cuentas = [
      { email: 'beto@gmail.test', roles: ['ANALISTA'], activo: true },
      { email: 'caro@gmail.test', roles: ['ADMIN'], activo: true },
    ];
  });
  after(async () => {
    await new Promise((ok) => server.close(ok));
    falsa.close();
    delete process.env.PORTAL_APP_CARTERA_URL;
    delete process.env.PORTAL_APP_CARTERA_KEY;
    await sequelize.close();
  });

  it('el administrador del portal agrega y quita administradores de una app (queda en la auditoría y en la matriz)', async () => {
    const ti = await entrar('ti@gmail.test');
    assert.equal((await ti.post(`/api/apps/${siger}/administradores`, { usuarioId: beto.id })).status, 204);
    let matriz = (await ti.get('/api/accesos/matriz')).body.data;
    assert.ok(matriz.administradores.some((a) => a.app_id === siger && a.usuario_id === beto.id));
    assert.equal((await ti.del(`/api/apps/${siger}/administradores/${beto.id}`)).status, 204);
    matriz = (await ti.get('/api/accesos/matriz')).body.data;
    assert.ok(!matriz.administradores.some((a) => a.app_id === siger));
    const acciones = (await Auditoria.findAll({ where: { accion: ['app.administrador.agregar', 'app.administrador.quitar'] } })).map((a) => a.accion);
    assert.deepEqual(acciones.sort(), ['app.administrador.agregar', 'app.administrador.quitar']);
    // A un administrador del portal no se le asigna (ya administra todo); y solo el portal asigna.
    const ti2 = await Usuario.findOne({ where: { email: 'ti@gmail.test' } });
    assert.equal((await ti.post(`/api/apps/${siger}/administradores`, { usuarioId: ti2.id })).status, 409);
    const a = await entrar('ana@gmail.test');
    assert.equal((await a.post(`/api/apps/${cartera}/administradores`, { usuarioId: beto.id })).status, 403);
  });

  it('/me dice qué apps administra; quien no administra nada no entra a la administración', async () => {
    const a = await entrar('ana@gmail.test');
    assert.deepEqual((await a.get('/api/me')).body.data.administra.map((x) => x.slug), ['cartera']);
    const b = await entrar('beto@gmail.test');
    assert.deepEqual((await b.get('/api/me')).body.data.administra, []);
    assert.equal((await b.get('/api/accesos/matriz')).status, 403);
    assert.equal((await b.get('/api/usuarios')).status, 403);
  });

  it('solo ve sus apps, sus accesos y los equipos que las dan; de las personas, lo básico', async () => {
    const obra = await Equipo.create({ nombre: 'Obra' });
    const otro = await Equipo.create({ nombre: 'Otro' });
    await Acceso.create({ app_id: cartera, equipo_id: obra.id });
    await Acceso.create({ app_id: siger, equipo_id: otro.id });
    await Acceso.create({ app_id: siger, usuario_id: beto.id });
    await EquipoMiembro.create({ equipo_id: obra.id, usuario_id: beto.id });
    await Usuario.update({ ultima_actividad: new Date(), ultima_app_id: siger }, { where: { id: beto.id } });

    const a = await entrar('ana@gmail.test');
    const matriz = (await a.get('/api/accesos/matriz')).body.data;
    assert.deepEqual(matriz.apps.map((x) => x.slug), ['cartera']);
    assert.ok(matriz.accesos.every((x) => x.app_id === cartera));
    assert.deepEqual(matriz.equipos.map((e) => e.nombre), ['Obra']);
    assert.equal(matriz.administradores, null);
    assert.deepEqual((await a.get('/api/equipos')).body.data.map((e) => e.nombre), ['Obra']);

    const personas = (await a.get('/api/usuarios')).body.data;
    assert.equal(personas.length, 4); // todas, para poder buscar a quien darle acceso
    const b = personas.find((p) => p.email === 'beto@gmail.test');
    assert.equal(b.ultimaAppId, null); // estaba en SIGER: no es de su alcance
    assert.ok(b.ultimaActividad);
    assert.deepEqual(b.equipos.map((e) => e.nombre), ['Obra']);
    assert.equal(personas.find((p) => p.email === 'caro@gmail.test').ultimaActividad, null); // sin acceso a Cartera
    assert.ok(personas.every((p) => p.esAdmin === false && !('tienePassword' in p)));

    assert.equal((await a.get('/api/apps/conexiones')).body.data.length, 1);
    assert.equal((await a.get(`/api/usuarios/uso/apps/${siger}/modulos`)).status, 403);
    assert.equal((await a.get(`/api/usuarios/uso/apps/${cartera}/modulos`)).status, 200);
  });

  it('da y quita acceso directo a su app; no a otras apps, ni a equipos, ni accesos por equipo o de administradores', async () => {
    const a = await entrar('ana@gmail.test');
    const dado = await a.post('/api/accesos', { appId: cartera, usuarioId: beto.id });
    assert.equal(dado.status, 201);
    assert.equal((await a.post('/api/accesos', { appId: siger, usuarioId: beto.id })).status, 403);
    const obra = await Equipo.create({ nombre: 'Obra' });
    assert.equal((await a.post('/api/accesos', { appId: cartera, equipoId: obra.id })).status, 403);

    assert.equal((await a.del(`/api/accesos/${dado.body.data.id}`)).status, 204);
    const deSiger = await Acceso.create({ app_id: siger, usuario_id: beto.id });
    assert.equal((await a.del(`/api/accesos/${deSiger.id}`)).status, 403);
    const deEquipo = await Acceso.create({ app_id: cartera, equipo_id: obra.id });
    assert.equal((await a.del(`/api/accesos/${deEquipo.id}`)).status, 403);
    const gestionado = await Acceso.create({ app_id: cartera, usuario_id: caro.id, gestionado_por: 'hrsm' });
    assert.equal((await a.del(`/api/accesos/${gestionado.id}`)).status, 403);
    const ti = await Usuario.findOne({ where: { email: 'ti@gmail.test' } });
    const deAdmin = await Acceso.create({ app_id: cartera, usuario_id: ti.id });
    assert.equal((await a.del(`/api/accesos/${deAdmin.id}`)).status, 403);
    const propio = await Acceso.create({ app_id: cartera, usuario_id: ana.id });
    assert.equal((await a.del(`/api/accesos/${propio.id}`)).status, 403); // ella administra Cartera
  });

  it('asigna roles existentes en su app, pero no da ni quita el de administrador ni edita roles', async () => {
    const a = await entrar('ana@gmail.test');
    assert.equal((await a.get('/api/apps/cartera/admin/esquema')).status, 200);
    assert.equal((await a.get('/api/apps/siger/admin/esquema')).status, 403);
    assert.equal((await a.put(`/api/apps/cartera/admin/personas/${beto.id}`, { roles: ['ANALISTA'] })).status, 200);
    assert.equal((await a.put(`/api/apps/cartera/admin/personas/${beto.id}`, { roles: ['ANALISTA', 'ADMIN'] })).status, 403);
    assert.equal((await a.put(`/api/apps/cartera/admin/personas/${caro.id}`, { roles: ['ANALISTA'] })).status, 403); // quitarle ADMIN
    assert.equal((await a.put(`/api/apps/cartera/admin/personas/${caro.id}`, { roles: ['ADMIN', 'ANALISTA'] })).status, 200); // conserva ADMIN
    assert.equal((await a.put(`/api/apps/cartera/admin/personas/${beto.id}`, { roles: ['ANALISTA'], funcionalidades_adicionales: ['x'] })).status, 403);
    assert.equal((await a.post('/api/apps/cartera/admin/usuarios/desactivar', { email: 'beto@gmail.test' })).status, 200);
    assert.equal((await a.post('/api/apps/cartera/admin/usuarios/desactivar', { email: 'caro@gmail.test' })).status, 403);
    assert.equal((await a.post('/api/apps/cartera/admin/roles', { nombre: 'NUEVO' })).status, 403);
    assert.equal((await a.del('/api/apps/cartera/admin/roles/ANALISTA')).status, 403);
  });

  it('entrando como la persona, el administrador ve su administración en modo lectura', async () => {
    const ti = await entrar('ti@gmail.test');
    assert.equal((await ti.post('/api/auth/suplantar', { usuarioId: ana.id })).status, 200);
    assert.deepEqual((await ti.get('/api/me')).body.data.administra.map((x) => x.slug), ['cartera']);
    const matriz = await ti.get('/api/accesos/matriz');
    assert.equal(matriz.status, 200);
    assert.deepEqual(matriz.body.data.apps.map((x) => x.slug), ['cartera']);
    assert.equal((await ti.get('/api/apps/cartera/admin/esquema')).status, 200);
    const dar = await ti.post('/api/accesos', { appId: cartera, usuarioId: beto.id });
    assert.equal(dar.status, 403);
    assert.match(dar.body.error.message, /solo de lectura/);
    assert.equal((await ti.put(`/api/apps/cartera/admin/personas/${beto.id}`, { roles: ['ANALISTA'] })).status, 403);
    // La administracion completa sigue cerrada durante la suplantacion.
    assert.equal((await ti.post(`/api/apps/${cartera}/administradores`, { usuarioId: beto.id })).status, 403);
    assert.equal((await ti.get('/api/auditoria/alertas')).status, 403);
  });

  it('en la auditoría solo ve lo de sus apps; nada de lo demás de la administración', async () => {
    const ti = await entrar('ti@gmail.test');
    await ti.post('/api/accesos', { appId: siger, usuarioId: beto.id });
    const a = await entrar('ana@gmail.test');
    await a.post('/api/accesos', { appId: cartera, usuarioId: beto.id });
    const filas = (await a.get('/api/auditoria')).body.data;
    assert.ok(filas.length > 0 && filas.every((f) => f.detalle.app === 'cartera'));
    assert.equal((await a.get('/api/auditoria?app=siger')).body.data.length, 0);
    assert.equal((await a.get('/api/auditoria/alertas')).status, 403);
    assert.equal((await a.post('/api/usuarios', { email: 'nueva@gmail.test', nombre: 'Nueva' })).status, 403);
    assert.equal((await a.post('/api/equipos', { nombre: 'X' })).status, 403);
    assert.equal((await a.post(`/api/usuarios/${beto.id}/reset-password`)).status, 403);
    // El administrador del portal puede filtrar la auditoría por app.
    assert.ok((await ti.get('/api/auditoria?app=siger')).body.data.every((f) => f.detalle.app === 'siger'));
  });
});
