// Administracion de usuarios y roles de las apps desde el portal: llamadas a la app (simulada aqui con un servidor HTTP que
// registra lo que recibe), auditoria y sincronizacion automatica al perder o recuperar el acceso.
const { describe, it, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { migrar, limpiar } = require('./helpers');
const sequelize = require('../src/config/db');
const { Usuario, Equipo, App, Auditoria } = require('../src/models');
const acceso = require('../src/modules/acceso/acceso.service');
const equipos = require('../src/modules/equipo/equipo.service');
const usuarios = require('../src/modules/usuario/usuario.service');
const appAdmin = require('../src/modules/appAdmin/appAdmin.service');
const { esperar } = require('../src/modules/appAdmin/sincronizacion');

let servidor;
let llamadas = [];
let responder = () => ({ status: 200, body: { success: true, data: { ok: true } } });

const appId = async (slug) => (await App.findOne({ where: { slug } })).id;
const ctx = (u) => ({ actorId: u.id, actorEmail: u.email, ip: '127.0.0.1' });
const rutas = () => llamadas.map((l) => `${l.metodo} ${l.ruta}`);

describe('administracion de apps desde el portal', () => {
  before(async () => {
    migrar();
    servidor = http.createServer((req, res) => {
      let cuerpo = '';
      req.on('data', (c) => (cuerpo += c));
      req.on('end', () => {
        const llamada = { metodo: req.method, ruta: req.url.replace('/api/portal-admin', ''), llave: req.headers['x-portal-admin-key'], actor: req.headers['x-portal-actor'], cuerpo: cuerpo ? JSON.parse(cuerpo) : undefined };
        llamadas.push(llamada);
        const r = responder(llamada);
        setTimeout(() => {
          res.writeHead(r.status, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(r.body));
        }, r.demora ?? 0);
      });
    });
    await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
    process.env.PORTAL_APP_CARTERA_URL = `http://127.0.0.1:${servidor.address().port}/api/`;
    process.env.PORTAL_APP_CARTERA_KEY = 'llave-de-prueba';
  });
  beforeEach(async () => {
    await limpiar();
    llamadas = [];
    responder = (l) => ({ status: 200, body: { success: true, data: l.ruta.endsWith('/desactivar') ? { desactivado: true } : l.ruta.endsWith('/reactivar') ? { reactivado: true } : { ok: true } } });
  });
  after(async () => {
    servidor.close();
    delete process.env.PORTAL_APP_CARTERA_URL;
    delete process.env.PORTAL_APP_CARTERA_KEY;
    await sequelize.close();
  });

  it('informa que apps estan conectadas', async () => {
    const estado = await appAdmin.estado();
    assert.equal(estado.find((a) => a.slug === 'cartera').conectada, true);
    assert.equal(estado.find((a) => a.slug === 'siger').conectada, false);
  });

  it('una app sin conectar responde 409 y no llama a nadie', async () => {
    await assert.rejects(appAdmin.esquema('siger'), (e) => e.statusCode === 409);
    assert.equal(llamadas.length, 0);
  });

  it('guarda a una persona en la app con la llave y el actor, y con darAcceso le da la app en el portal', async () => {
    const admin = await Usuario.create({ email: 'ti@aed.com.co', nombre: 'TI', es_admin: true });
    const p = await Usuario.create({ email: 'ana@gmail.com', nombre: 'Ana' });
    await appAdmin.guardarPersona('cartera', p.id, { roles: ['ANALISTA'], darAcceso: true }, ctx(admin));
    assert.deepEqual(rutas(), ['PUT /usuarios/ana%40gmail.com']);
    assert.equal(llamadas[0].llave, 'llave-de-prueba');
    assert.equal(llamadas[0].actor, 'ti@aed.com.co');
    assert.deepEqual(llamadas[0].cuerpo, { nombre: 'Ana', roles: ['ANALISTA'], activo: true });
    assert.deepEqual((await acceso.appsEfectivas(p.id)).map((a) => a.slug), ['cartera']);
    await esperar();
    assert.equal(llamadas.length, 1, 'dar el acceso aqui no dispara una reactivacion aparte');
    const registro = await Auditoria.findOne({ where: { accion: 'app.usuario.guardar' } });
    assert.equal(registro.actor_id, admin.id);
    assert.deepEqual(registro.detalle.roles, ['ANALISTA']);
  });

  it('si la app rechaza los datos no se da el acceso y el mensaje de la app llega tal cual', async () => {
    const admin = await Usuario.create({ email: 'ti@aed.com.co', nombre: 'TI', es_admin: true });
    const p = await Usuario.create({ email: 'ana@gmail.com', nombre: 'Ana' });
    responder = () => ({ status: 400, body: { success: false, error: { message: 'Roles inexistentes en Cartera: NOPE' } } });
    await assert.rejects(appAdmin.guardarPersona('cartera', p.id, { roles: ['NOPE'], darAcceso: true }, ctx(admin)), (e) => e.statusCode === 400 && /NOPE/.test(e.message));
    assert.deepEqual(await acceso.appsEfectivas(p.id), []);
  });

  it('llave rechazada o app caida se reportan como 502', async () => {
    responder = () => ({ status: 401, body: { success: false, error: { message: 'Llave de administración inválida' } } });
    await assert.rejects(appAdmin.esquema('cartera'), (e) => e.statusCode === 502 && /PORTAL_ADMIN_KEY/.test(e.message));
    responder = () => ({ status: 404, body: { success: false, error: { message: 'Ruta no encontrada: GET /api/portal-admin/esquema' } } });
    await assert.rejects(appAdmin.esquema('cartera'), (e) => e.statusCode === 502);
    responder = () => ({ status: 404, body: { success: false, error: { message: 'Rol no encontrado' } } });
    await assert.rejects(appAdmin.eliminarRol('cartera', 'X', {}), (e) => e.statusCode === 404 && e.message === 'Rol no encontrado');
  });

  it('roles: crear, actualizar (guarda el antes) y eliminar quedan en la auditoria', async () => {
    const admin = await Usuario.create({ email: 'ti@aed.com.co', nombre: 'TI', es_admin: true });
    responder = (l) => ({ status: 200, body: { success: true, data: l.ruta === '/esquema' ? { roles: [{ nombre: 'A', permisos: ['x'], campos: {} }] } : { ok: true } } });
    await appAdmin.crearRol('cartera', { nombre: 'A', permisos: ['x'] }, ctx(admin));
    await appAdmin.actualizarRol('cartera', 'A', { nombre: 'B', permisos: ['y'] }, ctx(admin));
    await appAdmin.eliminarRol('cartera', 'B', ctx(admin));
    assert.deepEqual(rutas(), ['POST /roles', 'GET /esquema', 'PUT /roles/A', 'DELETE /roles/B']);
    const acciones = (await Auditoria.findAll({ order: [['id', 'ASC']] })).map((a) => a.accion);
    assert.deepEqual(acciones, ['app.rol.crear', 'app.rol.actualizar', 'app.rol.eliminar']);
    const act = await Auditoria.findOne({ where: { accion: 'app.rol.actualizar' } });
    assert.deepEqual(act.detalle.antes.permisos, ['x']);
  });

  it('quitar el acceso directo desactiva en la app; con la app tambien por equipo no', async () => {
    const admin = await Usuario.create({ email: 'ti@aed.com.co', nombre: 'TI', es_admin: true });
    const p = await Usuario.create({ email: 'ana@gmail.com', nombre: 'Ana' });
    const q = await Usuario.create({ email: 'beto@gmail.com', nombre: 'Beto' });
    const eq = await equipos.crear({ nombre: 'Cartera' }, ctx(admin));
    await equipos.fijarMiembros(eq.id, [q.id], ctx(admin));
    await acceso.conceder({ appId: await appId('cartera'), equipoId: eq.id }, ctx(admin));
    const directoP = await acceso.conceder({ appId: await appId('cartera'), usuarioId: p.id }, ctx(admin));
    const directoQ = await acceso.conceder({ appId: await appId('cartera'), usuarioId: q.id }, ctx(admin));
    await esperar();
    llamadas = [];
    await acceso.revocar(directoP.id, ctx(admin));
    await acceso.revocar(directoQ.id, ctx(admin));
    await esperar();
    assert.deepEqual(rutas(), ['POST /usuarios/ana%40gmail.com/desactivar']);
    const reg = await Auditoria.findOne({ where: { accion: 'app.usuario.desactivar' } });
    assert.equal(reg.detalle.automatico, true);
    assert.equal(reg.actor_id, admin.id);
  });

  it('DELETE /accesos/:id responde cuando la app ya desactivo la cuenta', async () => {
    const admin = await Usuario.create({ email: 'ti@aed.com.co', nombre: 'TI', es_admin: true });
    const p = await Usuario.create({ email: 'ana@gmail.com', nombre: 'Ana' });
    const directo = await acceso.conceder({ appId: await appId('cartera'), usuarioId: p.id }, ctx(admin));
    await esperar();
    llamadas = [];
    const normal = responder;
    responder = (l) => ({ ...normal(l), demora: 300 });
    let fallo = null;
    const res = { status: () => res, end: () => res };
    await require('../src/modules/acceso/acceso.controller').revocar({ params: { id: directo.id }, usuario: admin, ip: '127.0.0.1', alcance: null }, res, (e) => (fallo = e));
    assert.equal(fallo, null);
    assert.deepEqual(rutas(), ['POST /usuarios/ana%40gmail.com/desactivar']);
    assert.ok(await Auditoria.findOne({ where: { accion: 'app.usuario.desactivar' } }), 'sin esperar aparte: la app ya respondio');
  });

  it('sacar del equipo, borrar el equipo y desactivar a la persona desactivan; volver a darle acceso reactiva', async () => {
    const admin = await Usuario.create({ email: 'ti@aed.com.co', nombre: 'TI', es_admin: true });
    const [a, b, c] = await Promise.all(['a', 'b', 'c'].map((x) => Usuario.create({ email: `${x}@gmail.com`, nombre: x })));
    const eq = await equipos.crear({ nombre: 'Cartera' }, ctx(admin));
    await acceso.conceder({ appId: await appId('cartera'), equipoId: eq.id }, ctx(admin));
    await equipos.fijarMiembros(eq.id, [a.id, b.id], ctx(admin));
    await esperar();
    assert.deepEqual(rutas().sort(), ['POST /usuarios/a%40gmail.com/reactivar', 'POST /usuarios/b%40gmail.com/reactivar']);
    llamadas = [];
    await equipos.fijarMiembros(eq.id, [a.id], ctx(admin)); // sale b
    await esperar();
    assert.deepEqual(rutas(), ['POST /usuarios/b%40gmail.com/desactivar']);
    llamadas = [];
    await acceso.conceder({ appId: await appId('cartera'), usuarioId: c.id }, ctx(admin));
    await usuarios.actualizar(c.id, { activo: false }, ctx(admin));
    await usuarios.actualizar(c.id, { nombre: 'Otro' }, ctx(admin)); // sin cambio de estado: nada
    await esperar();
    assert.deepEqual(rutas(), ['POST /usuarios/c%40gmail.com/reactivar', 'POST /usuarios/c%40gmail.com/desactivar']);
    llamadas = [];
    await equipos.eliminar(eq.id, ctx(admin)); // a pierde la app
    await esperar();
    assert.deepEqual(rutas(), ['POST /usuarios/a%40gmail.com/desactivar']);
  });

  it('las apps sin conectar no se tocan y un error de la app queda en la auditoria sin romper la operacion', async () => {
    const admin = await Usuario.create({ email: 'ti@aed.com.co', nombre: 'TI', es_admin: true });
    const p = await Usuario.create({ email: 'ana@gmail.com', nombre: 'Ana' });
    const d1 = await acceso.conceder({ appId: await appId('siger'), usuarioId: p.id }, ctx(admin));
    await acceso.revocar(d1.id, ctx(admin));
    await esperar();
    assert.equal(llamadas.length, 0);
    responder = () => ({ status: 500, body: { success: false, error: { message: 'boom' } } });
    const d2 = await acceso.conceder({ appId: await appId('cartera'), usuarioId: p.id }, ctx(admin));
    await acceso.revocar(d2.id, ctx(admin));
    await esperar();
    const errores = await Auditoria.findAll({ where: { accion: 'app.usuario.sincronizar-error' } });
    assert.deepEqual(errores.map((e) => e.detalle.tipo).sort(), ['desactivar', 'reactivar']);
  });
});
