import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight, History, Lock, Search, SlidersHorizontal } from 'lucide-react';
import { APPS } from './apps.js';
import { AUTH_ACTIVA, useAuth } from './auth/AuthContext.jsx';
import { useAlertas } from './alertas.js';
import Encabezado, { AccionEncabezado } from './Encabezado.jsx';
import styles from './App.module.css';

const CLAVE_RECIENTES = 'aed-portal-recientes';

function normalizar(texto) {
  return texto.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

function leerRecientes() {
  try {
    const ids = JSON.parse(localStorage.getItem(CLAVE_RECIENTES) || '[]');
    return Array.isArray(ids) ? ids : [];
  } catch {
    return [];
  }
}

function guardarReciente(id) {
  try {
    const ids = [id, ...leerRecientes().filter((x) => x !== id)].slice(0, 4);
    localStorage.setItem(CLAVE_RECIENTES, JSON.stringify(ids));
  } catch {
    /* sin almacenamiento: no se recuerdan recientes */
  }
}

function saludo(fecha) {
  const h = Number(fecha.toLocaleString('en-US', { hour: 'numeric', hour12: false, timeZone: 'America/Bogota' }));
  if (h < 12) return 'Buenos días';
  if (h < 19) return 'Buenas tardes';
  return 'Buenas noches';
}

function useAhora() {
  const [ahora, setAhora] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setAhora(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);
  return ahora;
}

// Estado en vivo de cada app con `salud`: 'ok', 'caida' o undefined (sin dato: p. ej. en desarrollo, donde Vite
// responde 404 o HTML en vez de JSON).
function useSalud(apps) {
  const [salud, setSalud] = useState({});
  const claves = apps.map((a) => a.id).join(',');
  useEffect(() => {
    let vivo = true;
    async function revisar() {
      const res = await Promise.all(
        apps.filter((a) => a.salud && a.estado === 'disponible').map(async (a) => {
          try {
            const r = await fetch(a.salud, { cache: 'no-store', signal: AbortSignal.timeout(6000) });
            // 5xx = el gateway no llega a la app. Un 404 (p. ej. Vite en desarrollo) no dice nada: sin dato.
            if (r.status >= 500) return [a.id, 'caida'];
            if (!r.ok) return [a.id, undefined];
            const tipo = r.headers.get('content-type') || '';
            return [a.id, tipo.includes('json') ? 'ok' : undefined];
          } catch {
            return [a.id, 'caida'];
          }
        }),
      );
      if (vivo) setSalud(Object.fromEntries(res));
    }
    revisar();
    const t = setInterval(revisar, 60_000);
    return () => {
      vivo = false;
      clearInterval(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [claves]);
  return salud;
}

function Insignia({ estado }) {
  if (estado === 'caida') {
    return (
      <span className={`${styles.badge} ${styles.badgeDown}`}>
        <span className={styles.dot} /> Sin respuesta
      </span>
    );
  }
  return (
    <span className={`${styles.badge} ${styles.badgeLive}`}>
      <span className={`${styles.dot} ${estado === 'ok' ? styles.dotPulse : ''}`} />
      {estado === 'ok' ? 'En línea' : 'Disponible'}
    </span>
  );
}

// Luz que sigue al cursor sobre la tarjeta (posición en variables CSS, sin re-render).
function moverLuz(e) {
  const r = e.currentTarget.getBoundingClientRect();
  e.currentTarget.style.setProperty('--mx', `${e.clientX - r.left}px`);
  e.currentTarget.style.setProperty('--my', `${e.clientY - r.top}px`);
}

// `administrable`: quien la administra (administrador del portal o administracion delegada de esa app) ve un boton que lleva
// directo a su pagina en la administracion. Va fuera del enlace de la tarjeta (un enlace no puede ir dentro de otro).
function AppCard({ app, indice, estado, administrable }) {
  const Icono = app.icono;
  const disponible = app.estado === 'disponible';
  // Bloqueada: figura como disponible pero la tarjeta no abre la app (se sigue pudiendo entrar por URL).
  const bloqueada = disponible && app.bloqueada;

  const contenido = (
    <>
      <div className={styles.cardHead}>
        <span className={styles.icon} aria-hidden="true">
          <Icono size={20} strokeWidth={1.9} />
        </span>
        <span className={styles.cardNombre}>
          <h3 className={styles.cardTitle}>{app.nombre}</h3>
          <span className={styles.area}>{app.area}</span>
        </span>
        {disponible && !bloqueada && <ChevronRight size={18} strokeWidth={2} className={styles.arrow} aria-hidden="true" />}
        {bloqueada && <Lock size={16} strokeWidth={2.2} className={styles.arrow} aria-label="Acceso bloqueado" />}
        {!disponible && <span className={styles.proximamente}>Próximamente</span>}
      </div>
      <p className={styles.cardText}>{app.descripcion}</p>
      {disponible && (
        <div className={styles.cardFoot}>{bloqueada ? <span className={styles.bloqueada}>Acceso bloqueado</span> : <Insignia estado={estado} />}</div>
      )}
    </>
  );

  const estilo = { '--acento': app.acento, '--i': indice };
  const tarjeta = disponible && !bloqueada ? (
      <a
        className={`${styles.card} ${styles.cardLive}`}
        href={app.href}
        style={estilo}
        onPointerMove={moverLuz}
        onClick={() => guardarReciente(app.id)}
      >
        {contenido}
      </a>
    ) : (
      <div className={`${styles.card} ${styles.cardOff}`} style={estilo} aria-disabled="true">
        {contenido}
      </div>
    );
  if (!administrable) return tarjeta;
  return (
    <div className={styles.cardCaja} style={estilo}>
      {tarjeta}
      <Link to={`/admin/aplicaciones/${app.slug}`} className={styles.cardAdmin} title={`Administrar ${app.nombre}`}>
        <SlidersHorizontal size={14} strokeWidth={2.2} aria-hidden="true" />
        Administrar
      </Link>
    </div>
  );
}

function Seccion({ titulo, apps, salud, administrable }) {
  if (apps.length === 0) return null;
  return (
    <section className={styles.section} aria-label={titulo ?? 'Disponibles'}>
      {titulo && (
        <div className={styles.sectionHead}>
          <h2 className={styles.sectionTitle}>{titulo}</h2>
          <span className={styles.count}>{apps.length}</span>
        </div>
      )}
      <div className={styles.grid}>
        {apps.map((app, i) => (
          <AppCard key={app.id} app={app} indice={i} estado={salud[app.id]} administrable={administrable(app)} />
        ))}
      </div>
    </section>
  );
}

// Saludo con la fecha y el numero de aplicaciones de la persona; a su derecha va el filtro de areas.
function Saludo({ apps, usuario }) {
  const ahora = useAhora();
  const fecha = ahora.toLocaleDateString('es-CO', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'America/Bogota',
  });
  const totalDisponibles = apps.filter((a) => a.estado === 'disponible').length;
  const nombre = usuario?.nombre?.split(' ')[0];

  return (
    <div>
      <h1 className={styles.title}>{nombre ? `${saludo(ahora)}, ${nombre}` : saludo(ahora)}</h1>
      <p className={styles.lead}>
        <span className={styles.fecha}>{fecha}</span> · {usuario ? 'Tienes' : 'Hay'} {totalDisponibles} {totalDisponibles === 1 ? 'aplicación' : 'aplicaciones'}
      </p>
    </div>
  );
}

export default function App() {
  const auth = useAuth();
  const usuario = AUTH_ACTIVA ? auth?.usuario ?? null : null;
  const administrable = (app) => Boolean(app.slug && (usuario?.esAdmin || usuario?.administra?.some((x) => x.slug === app.slug)));
  // Con login activo solo se ven las apps con acceso. Las "en desarrollo" solo las ven los administradores (2026-12-01).
  const apps = useMemo(
    () =>
      APPS.filter((a) =>
        !AUTH_ACTIVA ? true : a.estado !== 'disponible' ? Boolean(usuario?.esAdmin) : usuario?.apps.some((x) => x.slug === a.slug),
      ),
    [usuario],
  );
  const areas = useMemo(() => [...new Set(apps.map((a) => a.area))], [apps]);
  const [busqueda, setBusqueda] = useState('');
  const [area, setArea] = useState('Todas');
  const [recientes] = useState(() =>
    leerRecientes()
      .map((id) => apps.find((a) => a.id === id && a.estado === 'disponible' && !a.bloqueada))
      .filter(Boolean),
  );
  const salud = useSalud(apps);
  const alertas = useAlertas(Boolean(usuario?.esAdmin));
  const inputRef = useRef(null);

  // "/" enfoca la búsqueda desde cualquier parte de la página.
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      e.preventDefault();
      inputRef.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const filtradas = useMemo(() => {
    const q = normalizar(busqueda.trim());
    return apps.filter(
      (a) =>
        (area === 'Todas' || a.area === area) &&
        (!q || normalizar(`${a.nombre} ${a.area} ${a.descripcion}`).includes(q)),
    );
  }, [apps, busqueda, area]);

  const disponibles = filtradas.filter((a) => a.estado === 'disponible');
  const proximamente = filtradas.filter((a) => a.estado !== 'disponible');

  // Enter en la búsqueda abre la primera app que se pueda abrir.
  function abrirPrimera() {
    const app = disponibles.find((a) => !a.bloqueada);
    if (!busqueda.trim() || !app) return;
    guardarReciente(app.id);
    window.location.assign(app.href);
  }

  return (
    <>
      <Encabezado
        usuario={usuario}
        alertas={alertas}
        accion={(usuario?.esAdmin || usuario?.administra?.length > 0) && <AccionEncabezado to="/admin">Administración</AccionEncabezado>}
        centro={
          <label className={styles.search}>
            <Search size={16} strokeWidth={2} aria-hidden="true" />
            <input
              ref={inputRef}
              type="search"
              placeholder="Buscar aplicación…"
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && abrirPrimera()}
              aria-label="Buscar aplicación"
              aria-keyshortcuts="/"
            />
            <kbd className={styles.kbd} aria-hidden="true">
              /
            </kbd>
          </label>
        }
      />

      <main className={styles.main}>
        <div className={styles.cabeceraPagina}>
          <Saludo apps={apps} usuario={usuario} />
          <div className={styles.filters} role="group" aria-label="Filtrar por área">
            {['Todas', ...areas].map((a) => (
              <button
                key={a}
                type="button"
                className={`${styles.chip} ${area === a ? styles.chipOn : ''}`}
                aria-pressed={area === a}
                onClick={() => setArea(a)}
              >
                {a}
              </button>
            ))}
          </div>
        </div>

        {recientes.length > 0 && (
          <nav className={styles.recientes} aria-label="Usadas recientemente">
            <span className={styles.recientesTitulo}>
              <History size={15} strokeWidth={2.2} aria-hidden="true" /> Recientes
            </span>
            {recientes.map((app) => {
              const Icono = app.icono;
              return (
                <a
                  key={app.id}
                  href={app.href}
                  className={styles.reciente}
                  style={{ '--acento': app.acento }}
                  onClick={() => guardarReciente(app.id)}
                >
                  <span className={styles.recienteIcono}>
                    <Icono size={15} strokeWidth={2} aria-hidden="true" />
                  </span>
                  {app.nombre}
                </a>
              );
            })}
          </nav>
        )}

        {AUTH_ACTIVA && !apps.some((a) => a.estado === 'disponible') && (
          <p className={styles.sinApps} role="status">
            Todavía no tienes aplicaciones asignadas. Pide acceso a TI y aparecerán aquí.
          </p>
        )}

        {filtradas.length === 0 ? (
          <p className={styles.empty}>No hay aplicaciones que coincidan con la búsqueda.</p>
        ) : (
          <>
            <Seccion apps={disponibles} salud={salud} administrable={administrable} />
            <Seccion titulo="En desarrollo" apps={proximamente} salud={salud} administrable={administrable} />
          </>
        )}
      </main>

    </>
  );
}
