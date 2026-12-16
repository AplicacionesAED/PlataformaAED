const { describe, it, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { migrar, limpiar } = require('./helpers');

process.env.PORTAL_CORPORATE_DOMAINS = 'aed.com.co';
process.env.PORTAL_ADMIN_EMAILS = 'jefe@aed.com.co';

const sequelize = require('../src/config/db');
const app = require('../src/app');
const security = require('../src/utils/security');
const { Usuario, App, Acceso, RefreshToken, Auditoria } = require('../src/models');
const authService = require('../src/modules/auth/auth.service');

let server;
let base;

// Cliente HTTP con "jar" de cookies (como un navegador): guarda las que llegan y borra las que el servidor limpia.
function cliente() {
  const jar = new Map();
  async function pedir(metodo, ruta, cuerpo) {
    const res = await fetch(base + ruta, {
      method: metodo,
      headers: { 'content-type': 'application/json', cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') },
      body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
    });
    for (const c of res.headers.getSetCookie()) {
      const [par, ...atributos] = c.split(';');
      const [nombre, ...valor] = par.split('=');
      const vencida = atributos.some((a) => /expires=.*1970/i.test(a)) || valor.join('=') === '';
      if (vencida) jar.delete(nombre.trim());
      else jar.set(nombre.trim(), valor.join('='));
    }
    const texto = await res.text();
    return { status: res.status, body: texto ? JSON.parse(texto) : null };
  }
  return { jar, get: (r) => pedir('GET', r), post: (r, b) => pedir('POST', r, b ?? {}), patch: (r, b) => pedir('PATCH', r, b), put: (r, b) => pedir('PUT', r, b), del: (r) => pedir('DELETE', r) };
}

const PASS = 'Clave-Segura1!';
async function persona(email, extra = {}) {
  return Usuario.create({ email, nombre: email, password_hash: await security.hashPassword(PASS), ...extra });
}
const entrar = async (email, password = PASS) => {
  const c = cliente();
  const r = await c.post('/api/auth/login', { email, password });
  return { c, r };
};
const appId = async (slug) => (await App.findOne({ where: { slug } })).id;

describe('portal-auth (HTTP)', () => {
  before(async () => {
    migrar();
    await new Promise((ok) => {
      server = app.listen(0, '127.0.0.1', ok);
    });
    base = `http://127.0.0.1:${server.address().port}`;
  });
  beforeEach(() => limpiar());
  after(async () => {
    await new Promise((ok) => server.close(ok));
    await sequelize.close();
  });

  describe('login por contraseña', () => {
    it('entra con credenciales correctas y /me muestra sus apps', async () => {
      const u = await persona('ana@gmail.test');
      const { c, r } = await entrar('ANA@gmail.test'); // el correo no distingue mayusculas
      assert.equal(r.status, 200);
      assert.ok(c.jar.has('portal_session') && c.jar.has('portal_refresh'));

      const admin = await persona('adm@gmail.test', { es_admin: true });
      const a = cliente();
      await a.post('/api/auth/login', { email: admin.email, password: PASS });
      await a.post('/api/accesos', { appId: await appId('cartera'), usuarioId: u.id });

      const re = await c.post('/api/auth/refresh'); // la sesion nueva ya trae la app
      assert.deepEqual(re.body.data.apps.map((x) => x.slug), ['cartera']);
      const me = await c.get('/api/me');
      assert.equal(me.body.data.email, 'ana@gmail.test');
    });

    it('da el mismo error para correo inexistente, contraseña mala, cuenta inactiva y sin contraseña', async () => {
      await persona('ana@gmail.test');
      await persona('baja@gmail.test', { activo: false });
      await persona('ms@gmail.test', { password_hash: null });
      const respuestas = [
        await entrar('nadie@gmail.test'),
        await entrar('ana@gmail.test', 'Equivocada1!'),
        await entrar('baja@gmail.test'),
        await entrar('ms@gmail.test'),
      ];
      for (const { r } of respuestas) {
        assert.equal(r.status, 401);
        assert.equal(r.body.error.message, 'Correo o contraseña incorrectos');
      }
    });

    it('las cuentas de dominio corporativo no entran con contraseña', async () => {
      await persona('juan@aed.com.co');
      const { r } = await entrar('juan@aed.com.co');
      assert.equal(r.status, 409);
      assert.equal(r.body.error.details.usarMicrosoft, true);
    });

    it('bloquea la cuenta tras 5 intentos fallidos, aunque luego mande la contraseña correcta', async () => {
      await persona('ana@gmail.test');
      for (let i = 0; i < 5; i += 1) assert.equal((await entrar('ana@gmail.test', 'Mala-clave1!')).r.status, 401);
      assert.equal((await entrar('ana@gmail.test')).r.status, 429);
      await Usuario.update({ bloqueado_hasta: new Date(Date.now() - 1000) }, { where: { email: 'ana@gmail.test' } });
      assert.equal((await entrar('ana@gmail.test')).r.status, 200);
    });

    it('un login correcto reinicia el contador de intentos', async () => {
      await persona('ana@gmail.test');
      for (let i = 0; i < 4; i += 1) await entrar('ana@gmail.test', 'Mala-clave1!');
      assert.equal((await entrar('ana@gmail.test')).r.status, 200);
      for (let i = 0; i < 4; i += 1) await entrar('ana@gmail.test', 'Mala-clave1!');
      assert.equal((await entrar('ana@gmail.test')).r.status, 200);
    });

    it('deja constancia de los accesos y de los fallos', async () => {
      await persona('ana@gmail.test');
      await entrar('ana@gmail.test');
      await entrar('ana@gmail.test', 'Mala-clave1!');
      const acciones = (await Auditoria.findAll()).map((a) => a.accion);
      assert.ok(acciones.includes('login.ok') && acciones.includes('login.fallido'));
    });

    it('el intento fallido guarda el motivo (la persona recibe siempre la misma respuesta, salvo el correo corporativo)', async () => {
      await persona('ana@gmail.test');
      await persona('ina@gmail.test', { activo: false });
      await persona('sin@gmail.test', { password_hash: null });
      await persona('jefa@aed.com.co');
      for (const correo of ['ana@gmail.test', 'ina@gmail.test', 'sin@gmail.test', 'jefa@aed.com.co', 'nadie@gmail.test']) {
        // El corporativo recibe 409 para ir a Microsoft: depende solo del dominio, no dice si la cuenta existe.
        assert.equal((await cliente().post('/api/auth/login', { email: correo, password: 'Mala-clave1!' })).status, correo.endsWith('@aed.com.co') ? 409 : 401);
      }
      const motivos = Object.fromEntries((await Auditoria.findAll({ where: { accion: 'login.fallido' } })).map((a) => [a.detalle.email, a.detalle.motivo]));
      assert.deepEqual(motivos, { 'ana@gmail.test': 'password', 'ina@gmail.test': 'inactivo', 'sin@gmail.test': 'sin-password', 'jefa@aed.com.co': 'corporativo', 'nadie@gmail.test': 'no-existe' });
    });
  });

  describe('última actividad', () => {
    const actividad = async (id) => (await Usuario.findByPk(id)).ultima_actividad;
    const hace = (min) => new Date(Date.now() - min * 60 * 1000);

    it('se marca al entrar, al renovar la sesión y al abrir el portal (este, a lo sumo cada 30 segundos)', async () => {
      const ana = await persona('ana@gmail.test');
      const { c } = await entrar('ana@gmail.test');
      const alEntrar = await actividad(ana.id);
      assert.ok(alEntrar && Date.now() - alEntrar < 5000);
      assert.equal((await Usuario.findByPk(ana.id)).ultimo_login.getTime(), alEntrar.getTime());

      await Usuario.update({ ultima_actividad: hace(30) }, { where: { id: ana.id } });
      await c.post('/api/auth/refresh');
      assert.ok(Date.now() - (await actividad(ana.id)) < 5000);
      // El ultimo inicio de sesion no cambia al renovar.
      assert.equal((await Usuario.findByPk(ana.id)).ultimo_login.getTime(), alEntrar.getTime());

      await Usuario.update({ ultima_actividad: hace(0.25) }, { where: { id: ana.id } });
      await c.get('/api/me');
      assert.ok(Date.now() - (await actividad(ana.id)) > 10 * 1000); // reciente: no se reescribe
      await Usuario.update({ ultima_actividad: hace(2) }, { where: { id: ana.id } });
      await c.get('/api/me');
      assert.ok(Date.now() - (await actividad(ana.id)) < 5000);
    });

    it('el latido la marca con la cookie de renovación, sin rotarla, aunque el token de acceso haya vencido', async () => {
      const ana = await persona('ana@gmail.test');
      const { c } = await entrar('ana@gmail.test');
      const renovacion = c.jar.get('portal_refresh');
      c.jar.delete('portal_session'); // como si el token de acceso ya hubiera vencido
      await Usuario.update({ ultima_actividad: hace(3) }, { where: { id: ana.id } });

      assert.equal((await c.post('/api/auth/actividad')).status, 204);
      assert.ok(Date.now() - (await actividad(ana.id)) < 5000);
      assert.equal(c.jar.get('portal_refresh'), renovacion);
      assert.equal(await RefreshToken.count({ where: { usuario_id: ana.id, revocado: false } }), 1);
      assert.equal((await c.post('/api/auth/refresh')).status, 200); // la sesion sigue intacta
    });

    it('el latido sin sesión válida da 401 sin borrar cookies, y el de una sesión suplantada no cuenta', async () => {
      assert.equal((await cliente().post('/api/auth/actividad')).status, 401);
      const x = cliente();
      x.jar.set('portal_refresh', 'inventado');
      assert.equal((await x.post('/api/auth/actividad')).status, 401);
      assert.equal(x.jar.get('portal_refresh'), 'inventado');

      await persona('adm@gmail.test', { es_admin: true });
      const ana = await persona('ana@gmail.test');
      const { c } = await entrar('adm@gmail.test');
      await c.post('/api/auth/suplantar', { usuarioId: ana.id });
      assert.equal((await c.post('/api/auth/actividad')).status, 204);
      assert.equal(await actividad(ana.id), null);
    });

    it('el panel la muestra junto al último inicio de sesión', async () => {
      await persona('adm@gmail.test', { es_admin: true });
      const ana = await persona('ana@gmail.test', { ultima_actividad: hace(3) });
      const { c } = await entrar('adm@gmail.test');
      const fila = (await c.get('/api/usuarios')).body.data.find((u) => u.id === ana.id);
      assert.equal(new Date(fila.ultimaActividad).getTime(), (await actividad(ana.id)).getTime());
      assert.equal(fila.ultimoLogin, null);

      const ligera = (await c.get('/api/usuarios/actividad')).body.data.find((u) => u.id === ana.id);
      assert.deepEqual(Object.keys(ligera).sort(), ['id', 'ultimaActividad', 'ultimaAppId', 'ultimaSalida']);
      assert.equal(new Date(ligera.ultimaActividad).getTime(), (await actividad(ana.id)).getTime());
      const { c: comun } = await entrar('ana@gmail.test');
      assert.equal((await comun.get('/api/usuarios/actividad')).status, 403);
    });
  });

  describe('uso de cada app', () => {
    const db = sequelize;
    const usos = () => db.query('SELECT usuario_id, app_id, dia, segundos, ultima FROM uso_apps ORDER BY id', { type: 'SELECT' });
    const visitas = () => db.query('SELECT usuario_id, clave, app_id, modulo, inicio, fin, segundos FROM visitas ORDER BY id', { type: 'SELECT' });
    const idDe = async (slug) => (await App.findOne({ where: { slug } })).id;

    it('un latido viejo (solo la ruta) registra la app, una fila por día, sin sumar dos veces latidos seguidos', async () => {
      const ana = await persona('ana@gmail.test');
      const { c } = await entrar('ana@gmail.test');
      const cartera = await idDe('cartera');

      assert.equal((await c.post('/api/auth/actividad', { ruta: '/cartera/clientes/12' })).status, 204);
      let filas = await usos();
      assert.equal(filas.length, 1);
      assert.equal(filas[0].app_id, cartera);
      assert.equal(filas[0].segundos, 120);
      assert.equal((await Usuario.findByPk(ana.id)).ultima_app_id, cartera);

      // Otra pestaña al instante: no suma.
      await c.post('/api/auth/actividad', { ruta: '/cartera/' });
      assert.equal((await usos())[0].segundos, 120);

      // Dos minutos despues: suma.
      await db.query("UPDATE uso_apps SET ultima = ultima - interval '2 minutes'");
      await c.post('/api/auth/actividad', { ruta: '/cartera/' });
      filas = await usos();
      assert.equal(filas.length, 1);
      assert.equal(filas[0].segundos, 240);

      // Otra app: otra fila, y pasa a ser la ultima app.
      await c.post('/api/auth/actividad', { ruta: '/siger/inspecciones' });
      assert.equal((await usos()).length, 2);
      assert.equal((await Usuario.findByPk(ana.id)).ultima_app_id, await idDe('siger'));
    });

    it('el latido con segundos suma lo que la persona usó, nunca más que el tiempo transcurrido, y arma la visita', async () => {
      const ana = await persona('ana@gmail.test');
      const { c } = await entrar('ana@gmail.test');
      const cartera = await idDe('cartera');
      const aviso = (cuerpo) => c.post('/api/auth/actividad', { ruta: '/cartera/negocios/12', visita: 'visita-0001', ...cuerpo });

      // Abrir sin usar no crea visita ni suma.
      assert.equal((await aviso({ segundos: 0 })).status, 204);
      assert.equal((await visitas()).length, 0);
      // Primer aviso: lo que trae, con un tope (no puede traer horas).
      await aviso({ segundos: 5000 });
      let [v] = await visitas();
      assert.deepEqual([v.app_id, v.modulo, v.segundos], [cartera, 'negocios', 90]);
      assert.equal((await usos())[0].segundos, 90);
      // Un minuto despues trae 50 s: suman. Al instante trae 300: solo cuenta el tiempo transcurrido (mas el margen).
      await db.query("UPDATE visitas SET fin = fin - interval '60 seconds'");
      await aviso({ segundos: 50 });
      await aviso({ segundos: 300 });
      [v] = await visitas();
      assert.ok(v.segundos >= 140 && v.segundos <= 156, `segundos: ${v.segundos}`);
      assert.equal((await usos())[0].segundos, v.segundos);
      // Otro modulo con otra visita: otra fila.
      await c.post('/api/auth/actividad', { ruta: '/cartera/fiducia', visita: 'visita-0002', segundos: 10 });
      assert.deepEqual((await visitas()).map((x) => x.modulo), ['negocios', 'fiducia']);
      // Una visita mal formada se trata como un latido viejo (sin visita).
      assert.equal((await c.post('/api/auth/actividad', { ruta: '/cartera/', visita: 'x', segundos: 10 })).status, 204);
      assert.equal((await visitas()).length, 2);
    });

    it('al salir se apaga el "En línea" y al volver se marca de inmediato', async () => {
      const ana = await persona('ana@gmail.test');
      const { c } = await entrar('ana@gmail.test');
      await c.post('/api/auth/actividad', { ruta: '/cartera/', visita: 'visita-0001', segundos: 20 });
      await c.post('/api/auth/actividad', { ruta: '/cartera/', visita: 'visita-0001', segundos: 5, salio: true });
      let u = await Usuario.findByPk(ana.id);
      assert.ok(u.ultima_salida && u.ultima_salida >= u.ultima_actividad);
      // Vuelve al instante: aunque la actividad sea reciente, se reescribe para quedar despues de la salida.
      await new Promise((r) => setTimeout(r, 20));
      await c.post('/api/auth/actividad', { ruta: '/cartera/', visita: 'visita-0002', segundos: 0 });
      u = await Usuario.findByPk(ana.id);
      assert.ok(u.ultima_actividad > u.ultima_salida);
      // Cerrar sesion tambien es salir.
      await c.post('/api/auth/logout');
      assert.ok((await Usuario.findByPk(ana.id)).ultima_salida > u.ultima_actividad);
      u = await Usuario.findByPk(ana.id);
      // El panel recibe la salida.
      await persona('adm@gmail.test', { es_admin: true });
      const { c: adm } = await entrar('adm@gmail.test');
      const fila = (await adm.get('/api/usuarios/actividad')).body.data.find((x) => x.id === ana.id);
      assert.equal(new Date(fila.ultimaSalida).getTime(), u.ultima_salida.getTime());
    });

    it('uso por módulo de una app: tiempo, personas y visitas en el periodo (solo administradores)', async () => {
      await persona('adm@gmail.test', { es_admin: true });
      const ana = await persona('ana@gmail.test');
      const beto = await persona('beto@gmail.test');
      const cartera = await idDe('cartera');
      const { c: a } = await entrar('ana@gmail.test');
      const { c: b } = await entrar('beto@gmail.test');
      await a.post('/api/auth/actividad', { ruta: '/cartera/negocios/3', visita: 'visita-a001', segundos: 50 });
      await b.post('/api/auth/actividad', { ruta: '/cartera/negocios', visita: 'visita-b001', segundos: 30 });
      await a.post('/api/auth/actividad', { ruta: '/cartera/fiducia', visita: 'visita-a002', segundos: 20 });
      await a.post('/api/auth/actividad', { ruta: '/cartera/', visita: 'visita-a003', segundos: 10 });
      // Una visita vieja (fuera de 7 dias) solo cuenta en 30.
      await db.query("INSERT INTO visitas (usuario_id, clave, app_id, modulo, inicio, fin, segundos) VALUES (:u, 'vieja-0001', :app, 'fiducia', now() - interval '10 days', now() - interval '10 days', 100)", { replacements: { u: beto.id, app: cartera } });
      const { c } = await entrar('adm@gmail.test');
      const r7 = (await c.get(`/api/usuarios/uso/apps/${cartera}/modulos?dias=7`)).body.data;
      assert.equal(r7.dias, 7);
      // Negocios y Fiducia van dentro de Baía Kristal (su grupo en el menu de Cartera); personas distintas por grupo.
      assert.deepEqual(r7.modulos.map((m) => [m.modulo, m.segundos, m.personas, m.visitas]), [['baia', 100, 2, 3], [null, 10, 1, 1]]);
      assert.deepEqual(r7.modulos[0].partes.map((m) => [m.modulo, m.segundos, m.personas]), [['negocios', 80, 2], ['fiducia', 20, 1]]);
      const r30 = (await c.get(`/api/usuarios/uso/apps/${cartera}/modulos`)).body.data;
      assert.deepEqual(r30.modulos[0].partes[0].modulo, 'fiducia');
      assert.ok(new Date(r30.desde) < new Date(Date.now() - 9 * 24 * 60 * 60 * 1000));
      assert.equal((await a.get(`/api/usuarios/uso/apps/${cartera}/modulos`)).status, 403);
      void ana;
    });

    it('el uso por módulo distingue subsecciones (sin ids), guarda la ruta y deja fuera el login', async () => {
      await persona('adm@gmail.test', { es_admin: true });
      await persona('ana@gmail.test');
      await persona('beto@gmail.test');
      const cartera = await idDe('cartera');
      const { c: a } = await entrar('ana@gmail.test');
      const { c: b } = await entrar('beto@gmail.test');
      await a.post('/api/auth/actividad', { ruta: '/cartera/oliv/negocios/12', visita: 'visita-a001', segundos: 50 });
      await b.post('/api/auth/actividad', { ruta: '/cartera/oliv/encargos/3/hojas/7', visita: 'visita-b001', segundos: 30 });
      await a.post('/api/auth/actividad', { ruta: '/cartera/oliv/encargos', visita: 'visita-a002', segundos: 20 });
      await a.post('/api/auth/actividad', { ruta: '/cartera/fiducia/APTO-101', visita: 'visita-a003', segundos: 15 });
      await a.post('/api/auth/actividad', { ruta: '/cartera/login', visita: 'visita-a004', segundos: 10 });
      const filas = await db.query('SELECT modulo, ruta FROM visitas ORDER BY id', { type: 'SELECT' });
      assert.deepEqual(filas.map((f) => [f.modulo, f.ruta]), [
        ['oliv/negocios', '/oliv/negocios/:id'],
        ['oliv/encargos/hojas', '/oliv/encargos/:id/hojas/:id'],
        ['oliv/encargos', '/oliv/encargos'],
        ['fiducia', '/fiducia/:id'],
        ['login', '/login'],
      ]);
      const { c } = await entrar('adm@gmail.test');
      const { modulos } = (await c.get(`/api/usuarios/uso/apps/${cartera}/modulos?dias=7`)).body.data;
      // Seccion con sus partes (personas distintas por seccion, no la suma de las partes); el login no aparece. Fiducia va
      // dentro de Baía Kristal, su grupo en el menu de Cartera, con cada modulo completo como parte.
      assert.deepEqual(modulos.map((m) => [m.modulo, m.segundos, m.personas, m.visitas, m.grupo]), [['oliv', 100, 2, 3, false], ['baia', 15, 1, 1, true]]);
      assert.deepEqual(modulos[0].partes.map((m) => [m.modulo, m.segundos, m.personas]), [['oliv/negocios', 50, 1], ['oliv/encargos/hojas', 30, 1], ['oliv/encargos', 20, 1]]);
      assert.deepEqual(modulos[1].partes.map((m) => [m.modulo, m.segundos]), [['fiducia', 15]]);
    });

    it('la pestaña o el paso de la dirección (?vista=, ?paso=) cuenta como parte de la página; lo demás de la consulta no', async () => {
      await persona('ana@gmail.test');
      const { c: a } = await entrar('ana@gmail.test');
      await a.post('/api/auth/actividad', { ruta: '/cartera/negocios/12?vista=conciliacion', visita: 'visita-a001', segundos: 5 });
      await a.post('/api/auth/actividad', { ruta: '/solicitudes/solicitudes-directas/nueva/orden-servicio?paso=valor', visita: 'visita-a002', segundos: 5 });
      await a.post('/api/auth/actividad', { ruta: '/cartera/cartera-mora?buscar=Ana&vista=Mal%20Escrita', visita: 'visita-a003', segundos: 5 });
      await a.post('/api/auth/actividad', { ruta: '/cartera/negocios?vista=tab-2', visita: 'visita-a004', segundos: 5 });
      const filas = await db.query('SELECT modulo, ruta FROM visitas ORDER BY id', { type: 'SELECT' });
      assert.deepEqual(filas.map((f) => [f.modulo, f.ruta]), [
        ['negocios/conciliacion', '/negocios/:id?vista=conciliacion'],
        ['solicitudes-directas/nueva/orden-servicio/valor', '/solicitudes-directas/nueva/orden-servicio?paso=valor'],
        ['cartera-mora', '/cartera-mora'],
        ['negocios', '/negocios'],
      ]);
    });

    it('el panel ve las visitas de una persona, la que empezó más reciente primero (solo administradores)', async () => {
      await persona('adm@gmail.test', { es_admin: true });
      const ana = await persona('ana@gmail.test');
      const { c } = await entrar('ana@gmail.test');
      await c.post('/api/auth/actividad', { ruta: '/admin/personas', visita: 'visita-0001', segundos: 30 });
      await c.post('/api/auth/actividad', { ruta: '/siger/inspecciones', visita: 'visita-0002', segundos: 40 });
      const { c: adm } = await entrar('adm@gmail.test');
      const { status, body } = await adm.get(`/api/usuarios/${ana.id}/visitas`);
      assert.equal(status, 200);
      assert.deepEqual(body.data.map((x) => [x.appId, x.modulo, x.segundos]), [[null, 'admin/personas', 30], [await idDe('siger'), 'inspecciones', 40]]);
      assert.equal((await c.get(`/api/usuarios/${ana.id}/visitas`)).status, 403);
    });

    it('el portal, una ruta desconocida o sin ruta no cuentan como uso de una app', async () => {
      const ana = await persona('ana@gmail.test');
      const { c } = await entrar('ana@gmail.test');
      await c.post('/api/auth/actividad', { ruta: '/cartera/' });
      for (const cuerpo of [{ ruta: '/' }, { ruta: '/admin/personas' }, { ruta: '/no-existe/' }, {}, { ruta: 123 }]) {
        assert.equal((await c.post('/api/auth/actividad', cuerpo)).status, 204);
      }
      assert.equal((await usos()).length, 1);
      assert.equal((await Usuario.findByPk(ana.id)).ultima_app_id, null);
    });

    it('lo que hace un administrador suplantando no cuenta como uso de la persona', async () => {
      await persona('adm@gmail.test', { es_admin: true });
      const ana = await persona('ana@gmail.test');
      const { c } = await entrar('adm@gmail.test');
      await c.post('/api/auth/suplantar', { usuarioId: ana.id });
      assert.equal((await c.post('/api/auth/actividad', { ruta: '/cartera/' })).status, 204);
      assert.equal((await usos()).length, 0);
      assert.equal((await Usuario.findByPk(ana.id)).ultima_app_id, null);
    });

    it('accesos sin uso: directo o por equipo, solo en la ventana medida de cada app y no los recién dados', async () => {
      const { Equipo, EquipoMiembro } = require('../src/models');
      const [ana, beto, caro, dani, eva] = await Promise.all(['ana', 'beto', 'caro', 'dani', 'eva'].map((n) => persona(`${n}@gmail.test`)));
      await Usuario.update({ activo: false }, { where: { id: eva.id } });
      const cartera = await idDe('cartera');
      const siger = await idDe('siger');
      const hace = (dias) => new Date(Date.now() - dias * 24 * 60 * 60 * 1000);
      const dia = (n) => hace(n).toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
      // Cartera se mide desde hace 40 dias (ventana: 30); SIGER no tiene ningun registro (no se evalua).
      await db.query(
        `INSERT INTO uso_apps (usuario_id, app_id, dia, segundos, ultima) VALUES
         (:ana, :cartera, :d40, 60, :t40), (:beto, :cartera, :d5, 60, :t5)`,
        { replacements: { ana: ana.id, beto: beto.id, cartera, d40: dia(40), t40: hace(40), d5: dia(5), t5: hace(5) } }
      );
      const dar = (u, app, dias) => Acceso.create({ app_id: app, usuario_id: u.id, creado_en: hace(dias) });
      await dar(ana, cartera, 60); // la uso hace 40 dias: sin uso en 30
      await dar(beto, cartera, 60); // la uso hace 5 dias
      await dar(caro, cartera, 3); // recien dada
      await dar(eva, cartera, 60); // inactiva
      await dar(ana, siger, 60); // app sin registros
      const equipo = await Equipo.create({ nombre: 'Obra' });
      await Acceso.create({ app_id: cartera, equipo_id: equipo.id, creado_en: hace(60) });
      await EquipoMiembro.create({ equipo_id: equipo.id, usuario_id: dani.id, creado_en: hace(50) }); // por equipo, nunca la uso

      const uso = require('../src/modules/uso/uso.service');
      const { apps, filas } = await uso.sinUso();
      assert.deepEqual(apps.map((a) => [a.appId, a.dias]), [[cartera, 30]]);
      assert.deepEqual(filas.map((f) => [f.usuarioId, f.appId]).sort(), [[ana.id, cartera], [dani.id, cartera]].sort());
      assert.ok(filas.find((f) => f.usuarioId === ana.id).ultima);
      assert.equal(filas.find((f) => f.usuarioId === dani.id).ultima, null);
    });

    it('accesos sin uso: con menos de 30 días medidos, la ventana empieza en el primer registro de la app', async () => {
      const ana = await persona('ana@gmail.test');
      const beto = await persona('beto@gmail.test');
      const cartera = await idDe('cartera');
      const hace = (dias) => new Date(Date.now() - dias * 24 * 60 * 60 * 1000);
      const dia = (n) => hace(n).toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
      await db.query(`INSERT INTO uso_apps (usuario_id, app_id, dia, segundos, ultima) VALUES (:beto, :cartera, :d, 60, :t)`, {
        replacements: { beto: beto.id, cartera, d: dia(10), t: hace(10) },
      });
      await Acceso.create({ app_id: cartera, usuario_id: ana.id, creado_en: hace(20) });
      await Acceso.create({ app_id: cartera, usuario_id: beto.id, creado_en: hace(20) });
      const { apps, filas } = await require('../src/modules/uso/uso.service').sinUso();
      assert.ok(apps[0].dias >= 9 && apps[0].dias <= 11, `dias: ${apps[0].dias}`);
      assert.deepEqual(filas.map((f) => f.usuarioId), [ana.id]);
    });

    it('el panel recibe el resumen por persona y por app (solo administradores)', async () => {
      await persona('adm@gmail.test', { es_admin: true });
      const ana = await persona('ana@gmail.test');
      const beto = await persona('beto@gmail.test');
      const cartera = await idDe('cartera');
      const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
      const dia = (n) => new Date(Date.now() - n * 24 * 60 * 60 * 1000).toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
      await db.query(
        `INSERT INTO uso_apps (usuario_id, app_id, dia, segundos, ultima) VALUES
         (:ana, :cartera, :hoy, 600, now()), (:ana, :cartera, :d3, 350, now() - interval '3 days'),
         (:beto, :cartera, :d10, 240, now() - interval '10 days'), (:beto, :cartera, :d40, 480, now() - interval '40 days')`,
        { replacements: { ana: ana.id, beto: beto.id, cartera, hoy, d3: dia(3), d10: dia(10), d40: dia(40) } }
      );
      const { c } = await entrar('adm@gmail.test');
      const { status, body } = await c.get('/api/usuarios/uso');
      assert.equal(status, 200);
      const deAna = body.data.personas.find((p) => p.usuarioId === ana.id && p.appId === cartera);
      assert.deepEqual([deAna.minutos30, deAna.dias30], [16, 2]);
      const deBeto = body.data.personas.find((p) => p.usuarioId === beto.id && p.appId === cartera);
      // Lo de hace 40 dias no suma a los 30 dias, pero si cuenta para la ultima vez.
      assert.deepEqual([deBeto.minutos30, deBeto.dias30], [4, 1]);
      assert.ok(Date.now() - new Date(deBeto.ultima) < 11 * 24 * 60 * 60 * 1000);
      const appCartera = body.data.apps.find((a) => a.appId === cartera);
      assert.deepEqual([appCartera.hoy, appCartera.dias7, appCartera.dias30], [1, 1, 2]);

      const { c: comun } = await entrar('ana@gmail.test');
      assert.equal((await comun.get('/api/usuarios/uso')).status, 403);
    });
  });

  describe('renovación de la sesión', () => {
    it('rota el token: el nuevo sirve y el viejo ya no', async () => {
      await persona('ana@gmail.test');
      const { c } = await entrar('ana@gmail.test');
      const viejo = c.jar.get('portal_refresh');
      assert.equal((await c.post('/api/auth/refresh')).status, 200);
      assert.notEqual(c.jar.get('portal_refresh'), viejo);
      assert.equal((await c.post('/api/auth/refresh')).status, 200);
    });

    it('reusar enseguida un token revocado (carrera entre pestañas) falla sin cerrar las demás sesiones', async () => {
      await persona('ana@gmail.test');
      const { c } = await entrar('ana@gmail.test');
      const viejo = c.jar.get('portal_refresh');
      await c.post('/api/auth/refresh');
      const vigente = c.jar.get('portal_refresh');

      const otra = cliente();
      otra.jar.set('portal_refresh', viejo);
      assert.equal((await otra.post('/api/auth/refresh')).status, 401);

      c.jar.set('portal_refresh', vigente);
      assert.equal((await c.post('/api/auth/refresh')).status, 200);
    });

    it('reusar un token revocado hace rato se toma como robo y cierra todas las sesiones', async () => {
      await persona('ana@gmail.test');
      const { c } = await entrar('ana@gmail.test');
      const viejo = c.jar.get('portal_refresh');
      await c.post('/api/auth/refresh');
      const vigente = c.jar.get('portal_refresh');
      await RefreshToken.update({ revocado_en: new Date(Date.now() - 5 * 60 * 1000) }, { where: { token_hash: security.hashRefreshToken(viejo) } });

      const ladron = cliente();
      ladron.jar.set('portal_refresh', viejo);
      assert.equal((await ladron.post('/api/auth/refresh')).status, 401);

      c.jar.set('portal_refresh', vigente);
      assert.equal((await c.post('/api/auth/refresh')).status, 401);
      assert.ok((await Auditoria.findAll()).some((a) => a.accion === 'sesion.reuso'));
    });

    it('rechaza un token vencido o inventado y limpia las cookies', async () => {
      await persona('ana@gmail.test');
      const { c } = await entrar('ana@gmail.test');
      await RefreshToken.update({ expira_en: new Date(Date.now() - 1000) }, { where: {} });
      assert.equal((await c.post('/api/auth/refresh')).status, 401);
      assert.equal(c.jar.has('portal_refresh'), false);

      const x = cliente();
      x.jar.set('portal_refresh', 'inventado');
      assert.equal((await x.post('/api/auth/refresh')).status, 401);
      assert.equal((await cliente().post('/api/auth/refresh')).status, 401);
    });

    it('cerrar sesión revoca el token', async () => {
      await persona('ana@gmail.test');
      const { c } = await entrar('ana@gmail.test');
      const token = c.jar.get('portal_refresh');
      assert.equal((await c.post('/api/auth/logout')).status, 204);
      assert.equal(c.jar.has('portal_session'), false);
      const otra = cliente();
      otra.jar.set('portal_refresh', token);
      assert.equal((await otra.post('/api/auth/refresh')).status, 401);
    });
  });

  describe('contraseña', () => {
    it('con cambio pendiente: ve /me, no administra, y al cambiarla queda libre', async () => {
      await persona('adm@gmail.test', { es_admin: true, debe_cambiar_password: true });
      const { c, r } = await entrar('adm@gmail.test');
      assert.equal(r.body.data.debeCambiarPassword, true);
      assert.equal((await c.get('/api/me')).status, 200);
      assert.equal((await c.get('/api/usuarios')).status, 403);

      assert.equal((await c.post('/api/auth/cambiar-password', { passwordActual: PASS, passwordNueva: 'debil' })).status, 422);
      assert.equal((await c.post('/api/auth/cambiar-password', { passwordActual: 'Otra-clave1!', passwordNueva: 'Nueva-Clave2@' })).status, 403);
      assert.equal((await c.post('/api/auth/cambiar-password', { passwordActual: PASS, passwordNueva: PASS })).status, 422);
      const ok = await c.post('/api/auth/cambiar-password', { passwordActual: PASS, passwordNueva: 'Nueva-Clave2@' });
      assert.equal(ok.status, 200);
      assert.equal(ok.body.data.debeCambiarPassword, false);
      assert.equal((await c.get('/api/usuarios')).status, 200);

      assert.equal((await entrar('adm@gmail.test')).r.status, 401);
      assert.equal((await entrar('adm@gmail.test', 'Nueva-Clave2@')).r.status, 200);
    });

    it('cambiarla cierra las demás sesiones abiertas', async () => {
      await persona('ana@gmail.test');
      const { c } = await entrar('ana@gmail.test');
      const { c: otro } = await entrar('ana@gmail.test');
      await c.post('/api/auth/cambiar-password', { passwordActual: PASS, passwordNueva: 'Nueva-Clave2@' });
      assert.equal((await otro.post('/api/auth/refresh')).status, 401);
    });
  });

  describe('suplantación', () => {
    const claims = (c) => security.verifyAccessToken(c.jar.get(security.ACCESS_COOKIE_NAME));

    it('un administrador entra como otra persona, no administra, renueva sin pasar la hora y regresa a su cuenta', async () => {
      const adm = await persona('adm@gmail.test', { es_admin: true, nombre: 'Admin' });
      const ana = await persona('ana@gmail.test', { nombre: 'Ana', debe_cambiar_password: true });
      await Acceso.create({ app_id: await appId('cartera'), usuario_id: ana.id });
      const { c } = await entrar('adm@gmail.test');

      const r = await c.post('/api/auth/suplantar', { usuarioId: ana.id });
      assert.equal(r.status, 200);
      assert.equal(r.body.data.email, 'ana@gmail.test');
      assert.deepEqual(r.body.data.suplantadoPor, { id: adm.id, nombre: 'Admin' });
      // La contraseña pendiente de Ana no se le exige ni se le ofrece a quien suplanta.
      assert.equal(r.body.data.debeCambiarPassword, false);
      assert.equal(r.body.data.tienePassword, false);
      assert.deepEqual(r.body.data.apps.map((a) => a.slug), ['cartera']);

      const t = claims(c);
      assert.equal(t.sub, String(ana.id));
      assert.deepEqual(t.act, { sub: String(adm.id), nombre: 'Admin' });
      assert.equal(t.cpw, false);
      assert.ok(t.exp - t.iat <= 60 * 60);

      assert.equal((await c.get('/api/me')).body.data.suplantadoPor.id, adm.id);
      const crudo = await fetch(`${base}/api/me`, { headers: { cookie: `${security.ACCESS_COOKIE_NAME}=${c.jar.get(security.ACCESS_COOKIE_NAME)}` } });
      assert.equal(crudo.headers.get('cache-control'), 'no-store');
      assert.equal((await c.get('/api/usuarios')).status, 403);
      assert.equal((await c.post('/api/auth/suplantar', { usuarioId: ana.id })).status, 403);
      assert.equal((await c.post('/api/auth/cambiar-password', { passwordActual: PASS, passwordNueva: 'Nueva-Clave2@' })).status, 403);
      // La sesion propia del administrador quedo cerrada; la suplantada vence en una hora como maximo.
      assert.equal(await RefreshToken.count({ where: { usuario_id: adm.id, revocado: false } }), 0);
      const fila = await RefreshToken.findOne({ where: { usuario_id: ana.id, revocado: false } });
      assert.equal(fila.suplantado_por, adm.id);
      assert.ok(fila.expira_en.getTime() <= Date.now() + 60 * 60 * 1000 + 1000);

      const re = await c.post('/api/auth/refresh');
      assert.equal(re.status, 200);
      assert.equal(re.body.data.suplantadoPor.id, adm.id);
      const renovada = await RefreshToken.findOne({ where: { usuario_id: ana.id, revocado: false } });
      assert.equal(renovada.expira_en.getTime(), fila.expira_en.getTime());

      const fin = await c.post('/api/auth/suplantar/fin');
      assert.equal(fin.status, 200);
      assert.equal(fin.body.data.email, 'adm@gmail.test');
      assert.equal(fin.body.data.suplantadoPor, null);
      assert.equal(claims(c).act, undefined);
      assert.equal((await c.get('/api/usuarios')).status, 200);
      assert.equal(await RefreshToken.count({ where: { usuario_id: ana.id, revocado: false } }), 0);
      assert.equal((await c.post('/api/auth/suplantar/fin')).status, 409);

      // Ana no figura como si hubiera entrado; la auditoria lo anota a nombre del administrador.
      assert.equal((await Usuario.findByPk(ana.id)).ultimo_login, null);
      assert.equal((await Usuario.findByPk(ana.id)).ultima_actividad, null);
      const acciones = await Auditoria.findAll({ where: { actor_id: adm.id, entidad_id: String(ana.id) }, order: [['id', 'ASC']] });
      assert.deepEqual(acciones.map((a) => a.accion), ['sesion.suplantar', 'sesion.suplantar-fin']);
    });

    it('solo un administrador, y nunca como otro administrador, como sí mismo o como alguien inactivo', async () => {
      const adm = await persona('adm@gmail.test', { es_admin: true });
      const otroAdm = await persona('otro@gmail.test', { es_admin: true });
      const inactiva = await persona('ina@gmail.test', { activo: false });
      const ana = await persona('ana@gmail.test');
      const { c } = await entrar('adm@gmail.test');
      assert.equal((await c.post('/api/auth/suplantar', { usuarioId: otroAdm.id })).status, 409);
      assert.equal((await c.post('/api/auth/suplantar', { usuarioId: adm.id })).status, 409);
      assert.equal((await c.post('/api/auth/suplantar', { usuarioId: inactiva.id })).status, 409);
      assert.equal((await c.post('/api/auth/suplantar', { usuarioId: 9999 })).status, 404);
      assert.equal((await c.post('/api/auth/suplantar', { usuarioId: 'x' })).status, 422);

      const { c: comun } = await entrar('ana@gmail.test');
      assert.equal((await comun.post('/api/auth/suplantar', { usuarioId: otroAdm.id })).status, 403);
      assert.equal((await comun.post('/api/auth/suplantar/fin')).status, 409);
      assert.equal((await cliente().post('/api/auth/suplantar', { usuarioId: ana.id })).status, 401);
    });

    it('si quien suplanta deja de ser administrador, la sesión suplantada ya no se renueva ni permite regresar', async () => {
      const adm = await persona('adm@gmail.test', { es_admin: true });
      const ana = await persona('ana@gmail.test');
      const { c } = await entrar('adm@gmail.test');
      await c.post('/api/auth/suplantar', { usuarioId: ana.id });
      await Usuario.update({ es_admin: false }, { where: { id: adm.id } });
      assert.equal((await c.post('/api/auth/refresh')).status, 401);

      await Usuario.update({ es_admin: true }, { where: { id: adm.id } });
      const { c: c2 } = await entrar('adm@gmail.test');
      await c2.post('/api/auth/suplantar', { usuarioId: ana.id });
      await Usuario.update({ activo: false }, { where: { id: adm.id } });
      assert.equal((await c2.post('/api/auth/suplantar/fin')).status, 401);
    });
  });

  describe('administración', () => {
    it('exige sesión y rol de administrador', async () => {
      await persona('ana@gmail.test');
      assert.equal((await cliente().get('/api/usuarios')).status, 401);
      const { c } = await entrar('ana@gmail.test');
      for (const ruta of ['/api/usuarios', '/api/equipos', '/api/apps', '/api/accesos/matriz', '/api/auditoria']) {
        assert.equal((await c.get(ruta)).status, 403, ruta);
      }
    });

    it('crea personas: con contraseña temporal si no es corporativa, sin ella si lo es', async () => {
      await persona('adm@gmail.test', { es_admin: true });
      const { c: admin } = await entrar('adm@gmail.test');

      const ext = await admin.post('/api/usuarios', { email: 'Externo@Gmail.test', nombre: 'Externo' });
      assert.equal(ext.status, 201);
      assert.ok(ext.body.data.passwordTemporal.length >= 12);
      assert.equal(ext.body.data.usuario.email, 'externo@gmail.test');
      assert.equal(JSON.stringify(ext.body).includes('password_hash'), false);

      const { r } = await entrar('externo@gmail.test', ext.body.data.passwordTemporal);
      assert.equal(r.status, 200);
      assert.equal(r.body.data.debeCambiarPassword, true);

      const corp = await admin.post('/api/usuarios', { email: 'nuevo@aed.com.co', nombre: 'Nuevo' });
      assert.equal(corp.body.data.passwordTemporal, null);
      assert.equal(corp.body.data.usuario.corporativo, true);

      assert.equal((await admin.post('/api/usuarios', { email: 'externo@gmail.test', nombre: 'Otra vez' })).status, 409);
      assert.equal((await admin.post('/api/usuarios', { email: 'no-es-correo', nombre: 'X' })).status, 422);
    });

    it('resetear la contraseña da una temporal nueva, invalida la vieja y cierra sesiones; no aplica a corporativos', async () => {
      await persona('adm@gmail.test', { es_admin: true });
      const ana = await persona('ana@gmail.test');
      const corp = await persona('juan@aed.com.co');
      const { c: admin } = await entrar('adm@gmail.test');
      const { c: sesionAna } = await entrar('ana@gmail.test');

      const r = await admin.post(`/api/usuarios/${ana.id}/reset-password`);
      assert.equal(r.status, 200);
      assert.equal((await entrar('ana@gmail.test')).r.status, 401);
      assert.equal((await entrar('ana@gmail.test', r.body.data.passwordTemporal)).r.status, 200);
      assert.equal((await sesionAna.post('/api/auth/refresh')).status, 401);
      assert.equal((await admin.post(`/api/usuarios/${corp.id}/reset-password`)).status, 409);
    });

    it('desactivar a alguien le corta la sesión de inmediato y la renovación', async () => {
      await persona('adm@gmail.test', { es_admin: true });
      const ana = await persona('ana@gmail.test');
      const { c: admin } = await entrar('adm@gmail.test');
      const { c } = await entrar('ana@gmail.test');
      assert.equal((await c.get('/api/me')).status, 200);

      assert.equal((await admin.patch(`/api/usuarios/${ana.id}`, { activo: false })).status, 200);
      assert.equal((await c.get('/api/me')).status, 401);
      assert.equal((await c.post('/api/auth/refresh')).status, 401);
      assert.equal((await entrar('ana@gmail.test')).r.status, 401);
    });

    it('un administrador no puede desactivarse ni quitarse el rol a sí mismo', async () => {
      const adm = await persona('adm@gmail.test', { es_admin: true });
      const { c } = await entrar('adm@gmail.test');
      assert.equal((await c.patch(`/api/usuarios/${adm.id}`, { activo: false })).status, 409);
      assert.equal((await c.patch(`/api/usuarios/${adm.id}`, { esAdmin: false })).status, 409);
      assert.equal((await c.patch(`/api/usuarios/${adm.id}`, { nombre: 'Nuevo nombre' })).status, 200);
      assert.equal((await c.patch(`/api/usuarios/${adm.id}`, {})).status, 422);
    });

    it('da acceso por equipo y lo quita al sacar a la persona del equipo', async () => {
      await persona('adm@gmail.test', { es_admin: true });
      const ana = await persona('ana@gmail.test');
      const { c: admin } = await entrar('adm@gmail.test');
      const { c } = await entrar('ana@gmail.test');

      const eq = (await admin.post('/api/equipos', { nombre: 'Contabilidad' })).body.data;
      assert.equal((await admin.post('/api/equipos', { nombre: 'Contabilidad' })).status, 409);
      await admin.put(`/api/equipos/${eq.id}/miembros`, { usuarioIds: [ana.id] });
      const acc = await admin.post('/api/accesos', { appId: await appId('bases'), equipoId: eq.id });
      assert.equal(acc.status, 201);

      let re = await c.post('/api/auth/refresh');
      assert.deepEqual(re.body.data.apps.map((x) => x.slug), ['bases']);
      assert.deepEqual(re.body.data.equipos, ['Contabilidad']);

      await admin.put(`/api/equipos/${eq.id}/miembros`, { usuarioIds: [] });
      re = await c.post('/api/auth/refresh');
      assert.deepEqual(re.body.data.apps, []);

      const m = await admin.get('/api/accesos/matriz');
      assert.equal(m.body.data.accesos.length, 1);
      assert.equal((await admin.del(`/api/accesos/${acc.body.data.id}`)).status, 204);
      assert.equal((await admin.del(`/api/accesos/${acc.body.data.id}`)).status, 404);
    });

    it('valida los datos de los accesos', async () => {
      const adm = await persona('adm@gmail.test', { es_admin: true });
      const { c } = await entrar('adm@gmail.test');
      const cartera = await appId('cartera');
      assert.equal((await c.post('/api/accesos', { appId: cartera })).status, 422);
      assert.equal((await c.post('/api/accesos', { appId: cartera, usuarioId: adm.id, equipoId: 1 })).status, 422);
      assert.equal((await c.post('/api/accesos', { appId: 9999, usuarioId: adm.id })).status, 404);
      assert.equal((await c.post('/api/accesos', { appId: cartera, usuarioId: 9999 })).status, 404);
      // El panel no puede marcar un acceso como gestionado por una app: eso solo lo hace la API de servicio.
      const r = await c.post('/api/accesos', { appId: cartera, usuarioId: adm.id, gestionadoPor: 'hrsm' });
      assert.equal((await Acceso.findByPk(r.body.data.id)).gestionado_por, null);
      const m = await c.get('/api/accesos/matriz');
      assert.ok('gestionado_por' in m.body.data.accesos[0]);
    });

    it('desactivar una app la quita del acceso de todos', async () => {
      const adm = await persona('adm@gmail.test', { es_admin: true });
      const { c } = await entrar('adm@gmail.test');
      const cartera = await appId('cartera');
      await c.post('/api/accesos', { appId: cartera, usuarioId: adm.id });
      assert.deepEqual((await c.get('/api/me')).body.data.apps.map((x) => x.slug), ['cartera']);
      await c.patch(`/api/apps/${cartera}`, { activa: false });
      assert.deepEqual((await c.get('/api/me')).body.data.apps, []);
    });

    it('lista la auditoría con paginación', async () => {
      await persona('adm@gmail.test', { es_admin: true });
      const { c } = await entrar('adm@gmail.test');
      const r = await c.get('/api/auditoria?limit=1');
      assert.equal(r.status, 200);
      assert.equal(r.body.data.length, 1);
      assert.equal(r.body.data[0].actor.email, 'adm@gmail.test');
      assert.ok(r.body.meta.total >= 1);
      assert.equal((await c.get('/api/auditoria?limit=1000')).status, 200); // paginas grandes para exportar
      assert.equal((await c.get('/api/auditoria?limit=1001')).status, 422);
    });

    it('guarda el antes y el después de cada modificación, y quién entró y salió de un equipo', async () => {
      await persona('adm@gmail.test', { es_admin: true });
      const ana = await persona('ana@gmail.test', { nombre: 'Ana' });
      const beto = await persona('beto@gmail.test');
      const { c } = await entrar('adm@gmail.test');
      const ultimo = async (accion) => (await c.get(`/api/auditoria?accion=${accion}&limit=1`)).body.data[0].detalle;

      await c.patch(`/api/usuarios/${ana.id}`, { nombre: 'Ana Pérez', activo: false, esAdmin: false });
      // es_admin ya era false: no se anota.
      assert.deepEqual(await ultimo('usuario.actualizar'), { nombre: 'Ana Pérez', activo: false, antes: { nombre: 'Ana', activo: true } });

      const eq = (await c.post('/api/equipos', { nombre: 'Obra' })).body.data;
      await c.patch(`/api/equipos/${eq.id}`, { nombre: 'Obra Norte', descripcion: 'Frente 1' });
      assert.deepEqual(await ultimo('equipo.actualizar'), { nombre: 'Obra Norte', descripcion: 'Frente 1', antes: { nombre: 'Obra', descripcion: null } });

      await c.put(`/api/equipos/${eq.id}/miembros`, { usuarioIds: [ana.id] });
      await c.put(`/api/equipos/${eq.id}/miembros`, { usuarioIds: [beto.id] });
      assert.deepEqual(await ultimo('equipo.miembros'), { usuarioIds: [beto.id], agregados: [beto.id], quitados: [ana.id] });
      // A Ana la sacaron: el filtro por persona lo encuentra aunque ya no este en la lista final.
      const deAna = (await c.get(`/api/auditoria?usuarioId=${ana.id}&accion=equipo.miembros`)).body.meta.total;
      assert.equal(deAna, 2);

      const cartera = await appId('cartera');
      await c.patch(`/api/apps/${cartera}`, { activa: false });
      assert.deepEqual(await ultimo('app.actualizar'), { slug: 'cartera', activa: false, antes: { activa: true } });
    });

    it('resume las alertas de seguridad de los últimos días', async () => {
      await persona('adm@gmail.test', { es_admin: true });
      const ana = await persona('ana@gmail.test');
      for (let i = 0; i < 3; i += 1) await entrar('ana@gmail.test', 'Mala-clave1!');
      for (let i = 0; i < 4; i += 1) await entrar('nadie@gmail.test', 'Mala-clave1!');
      await entrar('beto@gmail.test', 'Mala-clave1!'); // un solo fallo: no aparece en los repetidos
      await Auditoria.create({ accion: 'sesion.reuso', actor_id: ana.id, entidad: 'usuario', entidad_id: String(ana.id) });
      await Auditoria.create({ accion: 'login.bloqueado', actor_id: ana.id, creado_en: new Date(Date.now() - 10 * 24 * 3600 * 1000) });

      const { c } = await entrar('adm@gmail.test');
      const r = (await c.get('/api/auditoria/alertas')).body.data;
      assert.equal(r.dias, 7);
      assert.equal(r.sesionReuso, 1);
      assert.equal(r.bloqueos, 0); // fue hace 10 dias
      assert.equal(r.fallidos, 8);
      assert.deepEqual(r.repetidos.map((x) => [x.email, x.intentos, x.usuarioId]), [
        ['nadie@gmail.test', 4, null],
        ['ana@gmail.test', 3, ana.id],
      ]);
      assert.equal((await c.get('/api/auditoria/alertas?dias=30')).body.data.bloqueos, 1);
      assert.equal((await c.get('/api/auditoria/alertas?dias=0')).status, 422);
      const { c: comun } = await entrar('ana@gmail.test');
      assert.equal((await comun.get('/api/auditoria/alertas')).status, 403);
    });

    it('filtra la auditoría por persona (lo que hizo y lo que se hizo sobre ella) y por fechas', async () => {
      const adm = await persona('adm@gmail.test', { es_admin: true });
      const ana = await persona('ana@gmail.test');
      const beto = await persona('beto@gmail.test');
      const { c } = await entrar('adm@gmail.test');
      const eq = (await c.post('/api/equipos', { nombre: 'Obra' })).body.data;
      await c.put(`/api/equipos/${eq.id}/miembros`, { usuarioIds: [ana.id] });
      await c.post('/api/accesos', { appId: await appId('cartera'), usuarioId: ana.id });
      await c.patch(`/api/usuarios/${beto.id}`, { nombre: 'Beto' });
      await entrar('ana@gmail.test');

      const deAna = (await c.get(`/api/auditoria?usuarioId=${ana.id}`)).body.data.map((f) => f.accion).sort();
      assert.deepEqual(deAna, ['acceso.conceder', 'equipo.miembros', 'login.ok']);
      const deBeto = (await c.get(`/api/auditoria?usuarioId=${beto.id}`)).body.data.map((f) => f.accion);
      assert.deepEqual(deBeto, ['usuario.actualizar']);
      // Lo que hizo el administrador (actor) tambien cuenta como suyo.
      assert.ok((await c.get(`/api/auditoria?usuarioId=${adm.id}`)).body.meta.total >= 5);

      const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
      assert.ok((await c.get(`/api/auditoria?desde=${hoy}&hasta=${hoy}`)).body.meta.total >= 6);
      assert.equal((await c.get('/api/auditoria?hasta=2000-01-01')).body.meta.total, 0);
      assert.equal((await c.get('/api/auditoria?desde=ayer')).status, 422);
    });
  });

  describe('login con Microsoft (servicio)', () => {
    const ctx = { ip: '127.0.0.1' };

    it('vincula la cuenta de Microsoft por el correo en el primer ingreso y luego entra por el id', async () => {
      const u = await persona('ana@gmail.test');
      const { perfil } = await authService.loginMicrosoft({ microsoftId: 'oid-1', email: 'Ana@Gmail.test', nombre: 'Ana' }, ctx);
      assert.equal(perfil.email, 'ana@gmail.test');
      assert.equal((await u.reload()).microsoft_id, 'oid-1');
      const otra = await authService.loginMicrosoft({ microsoftId: 'oid-1', email: 'otro-correo@gmail.test' }, ctx);
      assert.equal(otra.perfil.id, u.id);
    });

    it('otra cuenta de Microsoft con el mismo correo no se queda con una cuenta ya vinculada', async () => {
      await persona('ana@gmail.test', { microsoft_id: 'oid-original' });
      await assert.rejects(authService.loginMicrosoft({ microsoftId: 'oid-impostor', email: 'ana@gmail.test' }, ctx), { message: 'OAuthAccountNotFound' });
    });

    it('quien no existe en el portal no entra', async () => {
      await assert.rejects(authService.loginMicrosoft({ microsoftId: 'oid-9', email: 'desconocido@aed.com.co' }, ctx), { message: 'OAuthAccountNotFound' });
    });

    it('una cuenta inactiva no entra', async () => {
      await persona('ana@aed.com.co', { activo: false });
      await assert.rejects(authService.loginMicrosoft({ microsoftId: 'oid-2', email: 'ana@aed.com.co' }, ctx), { message: 'OAuthAccountInactive' });
    });

    it('un administrador inicial se crea solo, queda como admin y puede administrar', async () => {
      const { perfil, tokens } = await authService.loginMicrosoft({ microsoftId: 'oid-3', email: 'jefe@aed.com.co', nombre: 'Jefe' }, ctx);
      assert.equal(perfil.esAdmin, true);
      const c = cliente();
      c.jar.set('portal_session', tokens.accessToken);
      assert.equal((await c.get('/api/usuarios')).status, 200);
    });

    it('un administrador inicial que ya existía sin rol de admin lo recibe al entrar', async () => {
      await persona('jefe@aed.com.co', { password_hash: null });
      const { perfil } = await authService.loginMicrosoft({ microsoftId: 'oid-4', email: 'jefe@aed.com.co' }, ctx);
      assert.equal(perfil.esAdmin, true);
    });
  });

  describe('retorno de Microsoft (HTTP)', () => {
    const volver = async (ruta) => {
      const res = await fetch(base + ruta, { redirect: 'manual' });
      return { status: res.status, location: res.headers.get('location') };
    };

    it('un retorno sin code, con error de Microsoft o sin la cookie de state termina en el login con OAuthError', async () => {
      for (const ruta of [
        '/api/auth/azure/callback',
        '/api/auth/azure/callback?error=access_denied&error_description=cancelado',
        '/api/auth/azure/callback?code=abc&state=xyz',
      ]) {
        const r = await volver(ruta);
        assert.equal(r.status, 302, ruta);
        assert.match(r.location, /\/login\?error=OAuthError$/, ruta);
      }
    });

    it('nunca deja una sesion abierta tras un retorno rechazado', async () => {
      const res = await fetch(`${base}/api/auth/azure/callback?code=abc&state=xyz`, { redirect: 'manual' });
      assert.equal(res.headers.getSetCookie().some((c) => c.startsWith('portal_session=') && !/Max-Age=0|1970/.test(c)), false);
    });
  });

  describe('JWKS', () => {
    it('publica la llave pública y no la privada', async () => {
      const r = await cliente().get('/api/.well-known/jwks.json');
      assert.equal(r.status, 200);
      assert.equal(r.body.keys[0].kty, 'RSA');
      assert.equal(r.body.keys[0].d, undefined);
      // Las apps pueden guardarla un rato; el resto de la API nunca se guarda en cache.
      const crudo = await fetch(`${base}/api/.well-known/jwks.json`);
      assert.equal(crudo.headers.get('cache-control'), 'public, max-age=300');
    });
  });
});
