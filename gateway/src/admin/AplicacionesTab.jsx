import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { Aviso, Cargando } from '../components/ui.jsx';
import { useDatos } from './datos.jsx';
import { IconoApp, MiniEquipo, colorApp } from './colores.jsx';
import { enLinea } from './useCarga.js';
import { APPS } from '../apps.js';
import s from './Admin.module.css';

// Lista de aplicaciones; cada una abre su pagina (/admin/aplicaciones/:slug, PaginaApp.jsx).
export default function AplicacionesTab() {
  const ix = useDatos();

  const resumen = useMemo(() => {
    if (!ix.datos) return [];
    const origenes = ix.datos.usuarios.map((u) => [u, ix.origenes(u)]);
    // De la que mas personas tiene a la que menos.
    return ix.datos.apps
      .map((a) => ({
        app: a,
        personas: origenes.filter(([u, o]) => u.activo && o.has(a.id)).length,
        equipos: ix.datos.equipos.filter((e) => ix.deEquipo.get(e.id)?.has(a.id)),
        directas: ix.datos.usuarios.filter((u) => ix.directos.get(u.id)?.has(a.id)).length,
        sobran: ix.redundantes(a.id).length,
      }))
      .sort((x, y) => y.personas - x.personas);
  }, [ix]);

  if (ix.cargando && !ix.datos) return <Cargando />;
  const enLineaAhora = (a) => ix.datos.usuarios.filter((u) => enLinea(u) && u.ultimaAppId === a.id).length;
  const activas = ix.datos.usuarios.filter((u) => u.activo).length;

  return (
    <>
      {ix.error && <Aviso>{ix.error}</Aviso>}
      <section aria-label="Aplicaciones" className={s.tarjeta}>
        <div className={s.tarjetaCabeza}>
          <div>
            <h2 className={s.tarjetaTitulo}>Quién entra a cada aplicación</h2>
            <p className={s.tarjetaSub}>La barra muestra qué parte de las {activas} personas activas tiene acceso; a su lado, cuántas la usaron. Elige una para ver quién la usa y dar o quitar acceso.</p>
          </div>
        </div>

        <div className={s.filasEquipo}>
          {resumen.map(({ app: a, personas, equipos, directas, sobran }) => {
            const parte = activas ? Math.round((personas / activas) * 100) : 0;
            const enLinea = APPS.find((x) => x.slug === a.slug)?.estado === 'disponible';
            const estado = !a.activa ? ['Inactiva', s.pildoraNeutra] : enLinea ? ['En línea', s.pildoraOk] : ['En desarrollo', s.pildoraNeutra];
            const aMano = `${directas} ${directas === 1 ? 'acceso dado' : 'accesos dados'} a mano`;
            return (
              <Link key={a.id} to={`/admin/aplicaciones/${a.slug}`} className={`${s.filaEquipo} ${s.filaApp}`} style={{ '--c': colorApp(a) }}>
                <IconoApp app={a} tam={20} />
                <span className={s.filaEquipoTexto}>
                  <strong>{a.nombre}</strong>
                  <span className={s.filaAppVia}>
                    {equipos.map((e) => (
                      <MiniEquipo key={e.id} equipo={e} tam={20} />
                    ))}
                    <span className={s.sub}>
                      {equipos.length ? equipos.map((e) => `Equipo ${e.nombre}`).join(' · ') : aMano}
                      {equipos.length > 0 && directas > 0 && ` · ${aMano}`}
                      {sobran > 0 && ` · ${sobran} ${sobran === 1 ? 'sobra' : 'sobran'}`}
                      {ix.sinUso(a.id)?.personas.size > 0 && ` · ${ix.sinUso(a.id).personas.size} sin usarla en ${ix.sinUso(a.id).dias} días`}
                    </span>
                  </span>
                </span>
                <span className={s.filaAppProporcion} role="img" aria-label={`${personas} ${personas === 1 ? 'persona' : 'personas'}, ${parte} % de las personas activas`}>
                  <span className={s.filaAppCifras}>
                    <strong>{personas} {personas === 1 ? 'persona' : 'personas'}</strong>
                    <span>{parte} %</span>
                  </span>
                  <span className={s.barraProgreso}>
                    <span style={{ width: `${parte}%` }} />
                  </span>
                </span>
                <span className={s.filaAppUso}>
                  <strong>{ix.usoApp(a.id)?.dias7 ?? 0} en 7 días</strong>
                  <span className={s.sub}>
                    {ix.usoApp(a.id)?.hoy ?? 0} hoy
                    {enLineaAhora(a) > 0 && ` · ${enLineaAhora(a)} en línea`}
                  </span>
                </span>
                <span className={s.filaAppEstado}>
                  <span className={`${s.pildora} ${estado[1]}`}>{estado[0]}</span>
                </span>
                <ChevronRight size={18} aria-hidden="true" className={s.filaEquipoFlecha} />
              </Link>
            );
          })}
        </div>
      </section>
    </>
  );
}
