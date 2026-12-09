// Uso de las apps (latido de actividad, ver gateway/public/actividad.js): cuando la uso cada persona y cuanto. El portal
// empezo a registrarlo el 2026-12-02; antes de eso no hay datos.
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
