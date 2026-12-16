// Uso de cada app por persona y dia, y visitas (entrada, salida y segundos por app y modulo), a partir del latido de actividad
// (gateway/public/actividad.js). El script manda los segundos que la persona uso la pagina desde el aviso anterior; el servidor
// no confia a ciegas: nunca suma mas que el tiempo transcurrido desde el aviso anterior de esa visita (mas un margen).
// Un script viejo (aun en cache del navegador) manda solo la ruta: cuenta como antes, 2 minutos por aviso.
const { QueryTypes } = require('sequelize');
const sequelize = require('../../config/db');
const { App, Usuario } = require('../../models');

const SEGUNDOS_LATIDO_VIEJO = 120;
const SEPARACION_MINIMA_S = 90;
// Una visita nueva no puede traer mas de lo que el script acumula antes de su primer aviso (avisa cada minuto).
const MAX_PRIMER_AVISO_S = 90;
const MARGEN_S = 15;
const DIAS_VISITAS = 90;
const ZONA = 'America/Bogota';

// Dia en hora de Colombia, como 'YYYY-MM-DD'.
const diaDe = (fecha) => fecha.toLocaleDateString('en-CA', { timeZone: ZONA });

// La app sale del primer tramo de la ruta (el gateway publica cada app en /<slug>/). El catalogo casi no cambia: se guarda
// unos minutos en memoria.
let catalogo = null;
let catalogoHasta = 0;
async function appPorSlug(slug) {
  if (!catalogo || Date.now() > catalogoHasta) {
    catalogo = new Map((await App.findAll({ attributes: ['id', 'slug'], raw: true })).map((a) => [a.slug, a.id]));
    catalogoHasta = Date.now() + 5 * 60 * 1000;
  }
  return catalogo.get(slug) ?? null;
}

const tramos = (ruta) => (typeof ruta === 'string' ? ruta.split('?')[0].split('/').filter(Boolean).map((t) => t.toLowerCase()) : []);

// Un tramo con algun digito es un id o una referencia (12, 3f9a..., apto-101), no una seccion. Debe coincidir con tramo() de
// gateway/public/actividad.js, que decide cuando empieza otra visita.
const esId = (tramo) => /\d/.test(tramo);
const NIVELES = 4;

// Pestaña o paso que la app refleja en la direccion (?vista=conciliacion, ?paso=valor): cuenta como una parte mas de la
// pagina. Solo estos parametros y solo palabras (los filtros y busquedas no llegan aqui: actividad.js no los manda).
const PARAMETROS_VISTA = ['vista', 'paso'];
const esVista = (v) => /^[a-z][a-z-]{0,39}$/.test(v);
function vistas(ruta) {
  const consulta = typeof ruta === 'string' ? ruta.split('?')[1] : null;
  if (!consulta) return [];
  const p = new URLSearchParams(consulta);
  return PARAMETROS_VISTA.map((n) => [n, (p.get(n) || '').toLowerCase()]).filter(([, v]) => esVista(v));
}

// App, modulo y ruta de una direccion. El modulo son hasta cuatro tramos sin ids, mas la vista: /cartera/oliv/negocios/12
// -> Cartera, "oliv/negocios"; /hrsm/empleados/5/perfil/vacaciones -> "empleados/perfil/vacaciones";
// /cartera/negocios/12?vista=conciliacion -> "negocios/conciliacion". La ruta es la direccion dentro de la app con los ids
// cambiados por :id y la vista al final (/oliv/negocios/:id?vista=conciliacion). En el portal (/admin/personas) la app es NULL.
async function ubicar(ruta) {
  const t = tramos(ruta);
  const appId = t[0] ? await appPorSlug(t[0]) : null;
  const dentro = appId ? t.slice(1) : t;
  const v = vistas(ruta);
  const modulo = [...dentro.filter((x) => !esId(x)), ...v.map(([, x]) => x)].slice(0, NIVELES).join('/').slice(0, 60) || null;
  const consulta = v.length ? `?${new URLSearchParams(v).toString()}` : '';
  const rutaLimpia = dentro.length || consulta ? `/${dentro.map((x) => (esId(x) ? ':id' : x)).join('/')}${consulta}`.slice(0, 200) : null;
  return { appId, modulo, ruta: rutaLimpia };
}

// Paginas de entrada y de cuenta: no son trabajo en la app y no se muestran en el uso por modulo.
const SIN_MODULO = ['login', 'cambiar-password', 'accesos'];

async function sumarUsoApp(usuarioId, appId, segundos, ahora, { viejo = false } = {}) {
  await sequelize.query(
    `INSERT INTO uso_apps (usuario_id, app_id, dia, segundos, ultima)
     VALUES (:usuarioId, :appId, :dia, :segundos, :ahora)
     ON CONFLICT (usuario_id, app_id, dia) DO UPDATE SET
       segundos = uso_apps.segundos + CASE WHEN NOT :viejo OR :ahora - uso_apps.ultima >= make_interval(secs => :separacion) THEN :segundos ELSE 0 END,
       ultima = GREATEST(uso_apps.ultima, :ahora)`,
    { replacements: { usuarioId, appId, dia: diaDe(ahora), segundos, ahora, viejo, separacion: SEPARACION_MINIMA_S } }
  );
}

// Las visitas viejas se borran de vez en cuando (a lo sumo una vez por hora, por proceso).
let ultimaPoda = 0;
async function podarVisitas(ahora) {
  if (ahora - ultimaPoda < 60 * 60 * 1000) return;
  ultimaPoda = ahora.getTime();
  await sequelize.query(`DELETE FROM visitas WHERE inicio < :limite`, { replacements: { limite: new Date(ahora.getTime() - DIAS_VISITAS * 24 * 60 * 60 * 1000) } });
}

// Registra un aviso de la persona: { ruta, segundos, visita }. Devuelve los segundos que se contaron.
async function registrar(usuario, { ruta, segundos, visita } = {}, ahora = new Date()) {
  const { appId, modulo, ruta: rutaLimpia } = await ubicar(ruta);
  if (usuario.ultima_app_id !== appId) await Usuario.update({ ultima_app_id: appId }, { where: { id: usuario.id } });

  if (!Number.isFinite(segundos) || !visita) {
    if (appId) await sumarUsoApp(usuario.id, appId, SEGUNDOS_LATIDO_VIEJO, ahora, { viejo: true });
    return 0;
  }

  const [previa] = await sequelize.query(`SELECT fin FROM visitas WHERE usuario_id = :usuarioId AND clave = :visita`, {
    replacements: { usuarioId: usuario.id, visita },
    type: QueryTypes.SELECT,
  });
  const tope = previa ? Math.max(0, (ahora - new Date(previa.fin)) / 1000) + MARGEN_S : MAX_PRIMER_AVISO_S;
  const contados = Math.max(0, Math.min(Math.round(segundos), Math.round(tope)));
  if (!previa && contados === 0) return 0; // abrio y no la uso: no es una visita

  await sequelize.query(
    previa
      ? `UPDATE visitas SET fin = :ahora, segundos = segundos + :contados WHERE usuario_id = :usuarioId AND clave = :visita`
      : `INSERT INTO visitas (usuario_id, clave, app_id, modulo, ruta, inicio, fin, segundos)
         VALUES (:usuarioId, :visita, :appId, :modulo, :ruta, :inicio, :ahora, :contados)
         ON CONFLICT (usuario_id, clave) DO UPDATE SET fin = :ahora, segundos = visitas.segundos + :contados`,
    { replacements: { usuarioId: usuario.id, visita, appId, modulo, ruta: rutaLimpia, ahora, contados, inicio: new Date(ahora.getTime() - contados * 1000) } }
  );
  if (appId && contados > 0) await sumarUsoApp(usuario.id, appId, contados, ahora);
  await podarVisitas(ahora);
  return contados;
}

// Uso de una app por seccion (primer nivel del modulo) en los ultimos `dias` (de las visitas): tiempo, personas distintas,
// visitas y la ultima vez; `partes` trae lo mismo por modulo completo (oliv/negocios, oliv/encargos...) cuando la seccion
// tiene subsecciones. `desde` = la visita mas vieja registrada de la app (antes de eso no hay datos por modulo).
// Grupos del menu lateral de cada app, para el uso por modulo: la primera parte de la direccion -> su grupo. Asi una seccion
// que en la app cuelga de un grupo (Negocios de Baía Kristal, APU del Catalogo) se ve dentro de el, como Oliv. Lo que no esta
// aqui es su propia seccion. Mantener al dia con el menu (utils/navModulos.jsx o AppShell.jsx de cada app).
const GRUPOS_MENU = {
  cartera: { baia: ['oportunidades', 'negocios', 'inventario', 'fiducia', 'resumen', 'dashboard', 'cartera-mora', 'otrosies'] },
  bases: {
    catalogo: ['catalogo', 'apus', 'especificaciones'],
    proyectos: ['macroproyectos', 'comparativo'],
    recursos: ['insumos', 'indicadores'],
    documentacion: ['metodologia', 'tutorial'],
  },
  siger: { configuracion: ['usuarios', 'perfiles', 'frentes', 'notificaciones'] },
  hrsm: { 'mi-espacio': ['mi-perfil', 'mis-solicitudes', 'mi-equipo'] },
};
function grupoDe(grupos, tramo) {
  return Object.keys(grupos).find((g) => grupos[g].includes(tramo)) ?? null;
}

async function modulos(appId, { dias = 30 } = {}) {
  const desde = new Date(Date.now() - dias * 24 * 60 * 60 * 1000);
  const app = await App.findByPk(appId, { attributes: ['slug'], raw: true });
  const grupos = GRUPOS_MENU[app?.slug] ?? {};
  const pares = Object.entries(grupos).flatMap(([g, lista]) => lista.map((t) => [t, g]));
  const casos = pares.map((_, i) => `WHEN :t${i} THEN :g${i}`).join(' ');
  const enGrupo = Object.fromEntries(pares.flatMap(([t, g], i) => [[`t${i}`, t], [`g${i}`, g]]));
  const primera = "NULLIF(split_part(modulo, '/', 1), '')";
  const seccionSql = pares.length ? `COALESCE(CASE split_part(modulo, '/', 1) ${casos} END, ${primera})` : primera;
  const consulta = (columna) =>
    sequelize.query(
      `SELECT ${columna} AS modulo, SUM(segundos)::int AS segundos, COUNT(DISTINCT usuario_id)::int AS personas, COUNT(*)::int AS visitas, MAX(fin) AS ultima
       FROM visitas WHERE app_id = :appId AND inicio >= :desde AND COALESCE(split_part(modulo, '/', 1), '') NOT IN (:fuera)
       GROUP BY 1 ORDER BY SUM(segundos) DESC`,
      { replacements: { appId, desde, fuera: SIN_MODULO, ...enGrupo }, type: QueryTypes.SELECT }
    );
  const [secciones, completos] = await Promise.all([consulta(seccionSql), consulta('modulo')]);
  const seccionDe = (modulo) => {
    const t = modulo?.split('/')[0] ?? null;
    return (t && grupoDe(grupos, t)) ?? t;
  };
  // En un grupo cada parte es un modulo completo (Negocios, Negocios › Conciliación); en una seccion, lo que sigue a ella.
  const filas = secciones.map((s) => {
    const partes = completos.filter((m) => seccionDe(m.modulo) === s.modulo);
    const grupo = s.modulo in grupos;
    return { ...s, grupo, partes: grupo || partes.length > 1 || (partes[0] && partes[0].modulo !== s.modulo) ? partes : [] };
  });
  const [inicio] = await sequelize.query(`SELECT MIN(inicio) AS desde FROM visitas WHERE app_id = :appId`, {
    replacements: { appId },
    type: QueryTypes.SELECT,
  });
  return { dias, desde: inicio?.desde ?? null, modulos: filas };
}

// Visitas de una persona en los ultimos `dias`, la mas reciente primero.
async function visitas(usuarioId, { dias = 7, limite = 60 } = {}) {
  return sequelize.query(
    `SELECT id, app_id AS "appId", modulo, ruta, inicio, fin, segundos FROM visitas
     WHERE usuario_id = :usuarioId AND inicio >= :desde ORDER BY inicio DESC LIMIT :limite`,
    { replacements: { usuarioId, desde: new Date(Date.now() - dias * 24 * 60 * 60 * 1000), limite }, type: QueryTypes.SELECT }
  );
}

// Resumen para el panel:
//   personas: por persona y app, la ultima vez que la uso (desde siempre) y los minutos (redondeados) y dias de uso de los
//   ultimos 30 dias.
//   apps: por app, cuantas personas distintas la usaron hoy, en 7 y en 30 dias.
// Con `alcance` (administracion delegada) solo las filas de sus apps.
async function resumen(ahora = new Date(), alcance = null) {
  const hoy = diaDe(ahora);
  const hace = (dias) => diaDe(new Date(ahora.getTime() - dias * 24 * 60 * 60 * 1000));
  const desde30 = hace(29);
  const desde7 = hace(6);
  const personas = await sequelize.query(
    `SELECT usuario_id AS "usuarioId", app_id AS "appId", MAX(ultima) AS ultima,
            ROUND(COALESCE(SUM(segundos) FILTER (WHERE dia >= :desde30), 0) / 60.0)::int AS minutos30,
            COUNT(*) FILTER (WHERE dia >= :desde30)::int AS dias30
     FROM uso_apps GROUP BY usuario_id, app_id`,
    { replacements: { desde30 }, type: QueryTypes.SELECT }
  );
  const apps = await sequelize.query(
    `SELECT app_id AS "appId",
            COUNT(DISTINCT usuario_id) FILTER (WHERE dia = :hoy)::int AS hoy,
            COUNT(DISTINCT usuario_id) FILTER (WHERE dia >= :desde7)::int AS dias7,
            COUNT(DISTINCT usuario_id)::int AS dias30
     FROM uso_apps WHERE dia >= :desde30 GROUP BY app_id`,
    { replacements: { hoy, desde7, desde30 }, type: QueryTypes.SELECT }
  );
  const sinUsar = await sinUso(ahora);
  if (!alcance) return { personas, apps, sinUso: sinUsar };
  const suya = (f) => alcance.has(f.appId);
  return { personas: personas.filter(suya), apps: apps.filter(suya), sinUso: { apps: sinUsar.apps.filter(suya), filas: sinUsar.filas.filter(suya) } };
}

// Accesos sin uso: personas activas con acceso efectivo (directo o por un equipo) a una app activa que no la usaron en los
// ultimos DIAS_SIN_USO dias. Solo cuenta lo que se pudo medir: para cada app, la ventana empieza como mucho en su primer
// registro de uso (una app sin ningun registro no se evalua: quiza no carga el latido), y un acceso mas nuevo que la ventana
// no se marca (no ha tenido tiempo de usarla). `apps` dice, por app, cuantos dias se miraron.
const DIAS_SIN_USO = 30;
async function sinUso(ahora = new Date()) {
  const hace30 = new Date(ahora.getTime() - DIAS_SIN_USO * 24 * 60 * 60 * 1000);
  const ventanas = await sequelize.query(
    `SELECT app_id AS "appId", GREATEST(MIN(dia)::timestamp AT TIME ZONE :zona, :hace30::timestamptz) AS desde
     FROM uso_apps GROUP BY app_id`,
    { replacements: { zona: ZONA, hace30 }, type: QueryTypes.SELECT }
  );
  if (!ventanas.length) return { apps: [], filas: [] };
  const apps = ventanas.map((v) => {
    const desde = new Date(v.desde);
    return { appId: v.appId, desde, dias: Math.max(1, Math.floor((ahora - desde) / (24 * 60 * 60 * 1000))) };
  });
  const filas = await sequelize.query(
    `WITH ventanas AS (
       SELECT * FROM unnest(ARRAY[:appIds]::int[], ARRAY[:desdes]::timestamptz[]) AS v(app_id, desde)
     ), efectivos AS (
       SELECT usuario_id, app_id, creado_en AS dado FROM accesos WHERE usuario_id IS NOT NULL
       UNION ALL
       SELECT m.usuario_id, a.app_id, GREATEST(a.creado_en, m.creado_en)
       FROM accesos a JOIN equipo_miembros m ON m.equipo_id = a.equipo_id
     ), accesos_persona AS (
       SELECT usuario_id, app_id, MIN(dado) AS dado FROM efectivos GROUP BY usuario_id, app_id
     )
     SELECT ap.usuario_id AS "usuarioId", ap.app_id AS "appId", ap.dado,
            (SELECT MAX(ultima) FROM uso_apps u WHERE u.usuario_id = ap.usuario_id AND u.app_id = ap.app_id) AS ultima
     FROM accesos_persona ap
     JOIN ventanas v ON v.app_id = ap.app_id
     JOIN usuarios p ON p.id = ap.usuario_id AND p.activo
     JOIN apps a ON a.id = ap.app_id AND a.activa
     WHERE ap.dado <= v.desde
       AND NOT EXISTS (SELECT 1 FROM uso_apps u WHERE u.usuario_id = ap.usuario_id AND u.app_id = ap.app_id AND u.ultima >= v.desde)
     ORDER BY ap.app_id, ap.usuario_id`,
    { replacements: { appIds: apps.map((a) => a.appId), desdes: apps.map((a) => a.desde) }, type: QueryTypes.SELECT }
  );
  return { apps, filas };
}

module.exports = { registrar, resumen, sinUso, modulos, visitas, diaDe };
