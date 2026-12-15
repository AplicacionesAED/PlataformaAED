// Uso de las apps (latido de actividad, ver gateway/public/actividad.js): cuando la uso cada persona y cuanto. El portal
// empezo a registrarlo el 2026-12-02; antes de eso no hay datos.
import { useEffect, useState } from 'react';
import { api } from '../api/client.js';
import { Aviso, Cargando } from '../components/ui.jsx';
import { useDatos } from './datos.jsx';
import { MiniApp } from './colores.jsx';
import { formatoRelativo } from './useCarga.js';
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
// "negocios" -> "Negocios", "cartera-mora" -> "Cartera mora".
const nombreModulo = (m) => (m ? m.charAt(0).toUpperCase() + m.slice(1).replace(/[-_]+/g, ' ') : null);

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
              {v.modulo && <> › {nombreModulo(v.modulo)}</>}
            </span>
            <span className={s.sub}>{formatoSegundos(v.segundos)} de uso</span>
          </li>
        );
      })}
    </ol>
  );
}
