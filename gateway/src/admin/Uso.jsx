// Uso de las apps (latido de actividad, ver gateway/public/actividad.js): cuando la uso cada persona y cuanto. El portal
// empezo a registrarlo el 2026-12-02; antes de eso no hay datos.
import { Fragment, useEffect, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { api } from '../api/client.js';
import { Aviso, Cargando } from '../components/ui.jsx';
import { useDatos } from './datos.jsx';
import { MiniApp } from './colores.jsx';
import { nombreModulo, nombreParte } from './modulos.js';
import { formatoCorto, formatoRelativo } from './useCarga.js';
import { Encabezado, numero, ordenarLista, texto, useOrden } from './orden.jsx';
import s from './Admin.module.css';

// "45 min", "3 h", "2 h 10 min".
export function formatoMinutos(min) {
  if (!min) return '0 min';
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const resto = min % 60;
  return resto ? `${h} h ${resto} min` : `${h} h`;
}

// Una linea para la fila de una app en la ficha de persona: "Usada hace 2 h · 3 h en 30 días" o "Sin uso registrado".
export function TextoUso({ uso }) {
  if (!uso) return <span className={s.sub}>Sin uso registrado</span>;
  return (
    <span className={s.sub}>
      Usada {formatoRelativo(uso.ultima)}
      {uso.minutos30 > 0 && ` · ${formatoMinutos(uso.minutos30)} en 30 días`}
    </span>
  );
}

// "45 s" para visitas cortas; desde un minuto, como formatoMinutos.
export const formatoSegundos = (seg) => (seg < 60 ? `${seg} s` : formatoMinutos(Math.round(seg / 60)));

const ZONA = 'America/Bogota';
const hora = (v) => new Date(v).toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit', timeZone: ZONA });
const dia = (v) => new Date(v).toLocaleDateString('en-CA', { timeZone: ZONA });
function nombreDia(v) {
  const d = dia(v);
  if (d === dia(Date.now())) return 'Hoy';
  if (d === dia(Date.now() - 24 * 60 * 60 * 1000)) return 'Ayer';
  return new Date(v).toLocaleDateString('es-CO', { weekday: 'short', day: 'numeric', month: 'short', timeZone: ZONA });
}

// Visitas seguidas a la misma app y modulo con menos de JUNTAR_MS entre una y otra (cambiar de pestaña un momento) se
// muestran como una sola.
const JUNTAR_MS = 5 * 60 * 1000;
function juntar(filas) {
  const res = [];
  for (const f of [...filas].reverse()) {
    const prev = res[res.length - 1];
    if (prev && prev.appId === f.appId && prev.modulo === f.modulo && new Date(f.inicio) - new Date(prev.fin) < JUNTAR_MS) {
      prev.fin = f.fin;
      prev.segundos += f.segundos;
    } else res.push({ ...f });
  }
  return res.reverse();
}

// Visitas de los ultimos 7 dias (ficha de persona): app y modulo, de que hora a que hora y cuanto tiempo la uso de verdad.
export function Visitas({ persona }) {
  const ix = useDatos();
  const [estado, setEstado] = useState({ filas: null, error: null });

  useEffect(() => {
    let vigente = true;
    api
      .get(`/usuarios/${persona.id}/visitas`)
      .then((filas) => vigente && setEstado({ filas: juntar(filas).slice(0, 15), error: null }))
      .catch((err) => vigente && setEstado({ filas: [], error: err.message }));
    return () => {
      vigente = false;
    };
  }, [persona.id, persona.ultimaActividad]);

  if (!estado.filas) return <Cargando />;
  if (estado.error) return <Aviso>{estado.error}</Aviso>;
  if (estado.filas.length === 0) return <p className={s.sub}>Sin visitas en los últimos 7 días.</p>;
  return (
    <ol className={s.actividad}>
      {estado.filas.map((v) => {
        const app = v.appId ? ix?.appPorId?.get(v.appId) : null;
        return (
          <li key={v.id}>
            <span className={s.actividadFecha}>
              {nombreDia(v.inicio)}, {hora(v.inicio)} – {hora(v.fin)}
            </span>
            <span className={s.enApp}>
              {app && <MiniApp app={app} tam={18} />}
              <strong>{app?.nombre ?? 'Portal'}</strong>
              {v.modulo && <> › {nombreModulo(app?.slug ?? null, v.modulo)}</>}
            </span>
            <span className={s.sub}>{formatoSegundos(v.segundos)} de uso</span>
          </li>
        );
      })}
    </ol>
  );
}

// Tiempo (con su parte del total de la app), personas, visitas y ultimo uso de una fila del uso por modulo.
function CeldasUso({ m, total }) {
  const parte = total ? Math.round((m.segundos / total) * 100) : 0;
  return (
    <>
      <td>
        <span className={s.filaAppProporcion} role="img" aria-label={`${formatoSegundos(m.segundos)}, ${parte} % del tiempo`}>
          <span className={s.filaAppCifras}>
            <strong>{formatoSegundos(m.segundos)}</strong>
            <span>{parte} %</span>
          </span>
          <span className={s.barraProgreso}>
            <span style={{ width: `${parte}%` }} />
          </span>
        </span>
      </td>
      <td>{m.personas}</td>
      <td>{m.visitas}</td>
      <td>{formatoRelativo(m.ultima)}</td>
    </>
  );
}

// Uso de una app por modulo (pestaña Uso de la pagina de la app): que partes se usan, cuanto y por cuantas personas. Cada
// seccion se despliega en sus subsecciones (Oliv › Negocios, Oliv › Encargos...) cuando las tiene.
const PERIODOS = [7, 30, 90];
export function UsoPorModulo({ app }) {
  const [dias, setDias] = useState(30);
  const [estado, setEstado] = useState({ datos: null, error: null });
  const [abiertas, setAbiertas] = useState(() => new Set());
  const alternar = (modulo) =>
    setAbiertas((x) => {
      const n = new Set(x);
      if (n.has(modulo)) n.delete(modulo);
      else n.add(modulo);
      return n;
    });

  useEffect(() => {
    let vigente = true;
    setEstado((e) => ({ ...e, error: null }));
    api
      .get(`/usuarios/uso/apps/${app.id}/modulos?dias=${dias}`)
      .then((datos) => vigente && setEstado({ datos, error: null }))
      .catch((err) => vigente && setEstado({ datos: null, error: err.message }));
    return () => {
      vigente = false;
    };
  }, [app.id, dias]);

  // Columnas ordenables (ver orden.jsx); sin ordenar, como llegan (de mas a menos tiempo).
  const columnas = {
    modulo: { valor: (m) => nombreModulo(app.slug, m.modulo), comparar: texto, inicial: 'asc' },
    tiempo: { valor: (m) => m.segundos, comparar: numero, inicial: 'desc' },
    personas: { valor: (m) => m.personas, comparar: numero, inicial: 'desc' },
    visitas: { valor: (m) => m.visitas, comparar: numero, inicial: 'desc' },
    ultima: { valor: (m) => (m.ultima ? Date.parse(m.ultima) : null), comparar: numero, inicial: 'desc' },
  };
  const enc = useOrden(columnas);

  const datos = estado.datos;
  const total = datos?.modulos.reduce((n, m) => n + m.segundos, 0) ?? 0;
  return (
    <section aria-label={`Uso de ${app.nombre} por módulo`} className={s.tarjeta}>
      <div className={s.tarjetaCabeza}>
        <div>
          <h3 className={s.tarjetaTitulo}>Uso por módulo</h3>
          <p className={s.tarjetaSub}>
            Tiempo de uso real (pestaña visible, ventana al frente y actividad en los últimos 2 minutos) en cada parte de {app.nombre}.
            {datos?.desde && ` Se mide desde el ${formatoCorto(datos.desde)}.`}
          </p>
        </div>
        <div className={s.chips} role="group" aria-label="Periodo">
          {PERIODOS.map((d) => (
            <button key={d} type="button" className={s.chip} aria-pressed={dias === d} onClick={() => setDias(d)}>
              {d} días
            </button>
          ))}
        </div>
      </div>
      {estado.error && <Aviso>{estado.error}</Aviso>}
      {!datos && !estado.error ? (
        <Cargando />
      ) : datos && datos.modulos.length === 0 ? (
        <p className={s.vacio}>{datos.desde ? `Nadie ha usado ${app.nombre} en los últimos ${dias} días.` : `Todavía no hay visitas registradas de ${app.nombre}.`}</p>
      ) : datos ? (
        <div className={s.tablaCaja}>
          <table className={s.tabla}>
            <thead>
              <tr>
                <Encabezado clave="modulo" {...enc}>Módulo</Encabezado>
                <Encabezado clave="tiempo" {...enc}>Tiempo de uso</Encabezado>
                <Encabezado clave="personas" {...enc}>Personas</Encabezado>
                <Encabezado clave="visitas" {...enc}>Visitas</Encabezado>
                <Encabezado clave="ultima" {...enc}>Último uso</Encabezado>
              </tr>
            </thead>
            <tbody>
              {ordenarLista(datos.modulos, columnas, enc.orden, (a, b) => b.segundos - a.segundos).map((m) => {
                const abierta = abiertas.has(m.modulo);
                const partes = m.partes ?? [];
                return (
                  <Fragment key={m.modulo ?? ''}>
                    <tr>
                      <td>
                        {partes.length ? (
                          <button type="button" className={s.desplegarSeccion} aria-expanded={abierta} onClick={() => alternar(m.modulo)}>
                            <ChevronRight size={16} aria-hidden="true" />
                            <strong>{nombreModulo(app.slug, m.modulo)}</strong>
                            <span className={s.sub}>{partes.length} {partes.length === 1 ? 'parte' : 'partes'}</span>
                          </button>
                        ) : (
                          <strong className={s.seccionSinPartes}>{nombreModulo(app.slug, m.modulo)}</strong>
                        )}
                      </td>
                      <CeldasUso m={m} total={total} />
                    </tr>
                    {abierta &&
                      ordenarLista(partes, columnas, enc.orden, (a, b) => b.segundos - a.segundos).map((p) => (
                        <tr key={p.modulo} className={s.filaParte}>
                          <td>{m.grupo ? nombreModulo(app.slug, p.modulo) : nombreParte(app.slug, p.modulo)}</td>
                          <CeldasUso m={p} total={total} />
                        </tr>
                      ))}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}
