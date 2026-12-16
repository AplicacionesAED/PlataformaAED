import { useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import s from './Admin.module.css';

// Orden por columna de las tablas del admin (Personas, personas de cada app, uso por modulo). Cada tabla define sus
// columnas: valor a comparar, como compararlo y sentido del primer clic (fechas y conteos, de mayor a menor).

export const texto = (a, b) => a.localeCompare(b, 'es', { sensitivity: 'base' });
export const numero = (a, b) => a - b;

// Primer clic: sentido inicial de la columna; segundo: el contrario; tercero: vuelve al orden normal (sin ordenar).
export function useOrden(columnas, alCambiar) {
  const [orden, setOrden] = useState({ clave: null, sentido: 'asc' });
  const onOrdenar = (clave) => {
    setOrden((o) => {
      if (o.clave !== clave) return { clave, sentido: columnas[clave].inicial };
      if (o.sentido === columnas[clave].inicial) return { clave, sentido: o.sentido === 'asc' ? 'desc' : 'asc' };
      return { clave: null, sentido: 'asc' };
    });
    alCambiar?.();
  };
  return { orden, onOrdenar };
}

// Ordena una copia de la lista. Los vacios (p. ej. nunca ha entrado) van siempre al final; el desempate (por nombre)
// evita que el orden salte al recargar.
export function ordenarLista(lista, columnas, orden, desempate) {
  const col = columnas[orden.clave];
  if (!col) return lista;
  const signo = orden.sentido === 'asc' ? 1 : -1;
  return lista
    .map((x) => ({ x, v: col.valor(x) }))
    .sort((a, b) => {
      if (a.v == null || b.v == null) return a.v == null ? (b.v == null ? 0 : 1) : -1;
      return signo * col.comparar(a.v, b.v) || (desempate ? desempate(a.x, b.x) : 0);
    })
    .map((y) => y.x);
}

export function Encabezado({ clave, orden, onOrdenar, children, title }) {
  const activa = orden.clave === clave;
  const Icono = !activa ? ArrowUpDown : orden.sentido === 'asc' ? ArrowUp : ArrowDown;
  return (
    <th scope="col" title={title} aria-sort={activa ? (orden.sentido === 'asc' ? 'ascending' : 'descending') : undefined}>
      <button type="button" className={`${s.ordenBoton} ${activa ? s.ordenActivo : ''}`} onClick={() => onOrdenar(clave)}>
        {children}
        <Icono size={13} aria-hidden="true" />
      </button>
    </th>
  );
}
