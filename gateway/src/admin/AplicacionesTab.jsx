import { useMemo, useState } from 'react';
import { ChevronRight, ClipboardList, Eraser, Plus, Trash2, UserMinus, UserPlus, Users, X } from 'lucide-react';
import { api } from '../api/client.js';
import { Aviso, BotonIcono, Button, Cargando, Insignia, Modal } from '../components/ui.jsx';
import BuscarPersona from './BuscarPersona.jsx';
import ListaPaginada from './ListaPaginada.jsx';
import { ConfirmarQuitarApp, OfrecerLimpieza } from './Impacto.jsx';
import { AgregarVarios, PasarAEquipo, QuitarDirectos } from './AccionesLote.jsx';
import { FILTROS_PERSONA } from './filtrosPersona.js';
import { useAbrirPersona, useDatos } from './datos.jsx';
import { Avatar, IconoApp, IconoEquipo, MiniEquipo, colorApp } from './colores.jsx';
import { SelectorEquipo } from './Selector.jsx';
import { UsoDeApp } from './Uso.jsx';
import { EditorPersonaApp, PersonasEnApp, RolesDeApp, useAdminApp, useConexiones } from './AppGestion.jsx';
import { enLinea } from './useCarga.js';
import { APPS } from '../apps.js';
import s from './Admin.module.css';

const textoPersona = (u) => `${u.nombre} ${u.email}`;

// Quien entra a una app: equipos con acceso, personas con acceso directo y el total que resulta.
function FichaApp({ app, conectada, onCerrar }) {
  const ix = useDatos();
  // Con la administracion conectada, dar acceso pide el rol en la app y la crea ahi (AppGestion.jsx).
  const admin = useAdminApp(app, conectada);
  const [vista, setVista] = useState('acceso'); // acceso | personas | roles
  const [dandoAcceso, setDandoAcceso] = useState(null); // persona del portal
  const abrirPersona = useAbrirPersona();
  const [equipoNuevo, setEquipoNuevo] = useState('');
  const [error, setError] = useState(null);
  const [quitandoEquipo, setQuitandoEquipo] = useState(null); // equipo
  const [limpieza, setLimpieza] = useState(null); // { lista, motivo }
  const [quitandoGestionado, setQuitandoGestionado] = useState(null); // persona con acceso gestionado por una app
  const [lote, setLote] = useState(null); // { tipo: 'quitar' | 'equipo' | 'agregar', personas? }

  async function tras(promesa) {
    setError(null);
    try {
      await promesa;
      await ix.recargar();
    } catch (err) {
      setError(err.message);
    }
  }

  const equipos = (ix.datos?.equipos ?? []).filter((e) => ix.deEquipo.get(e.id)?.has(app.id));
  const sinAcceso = (ix.datos?.equipos ?? []).filter((e) => !ix.deEquipo.get(e.id)?.has(app.id));
  const directas = (ix.datos?.usuarios ?? []).filter((u) => ix.directos.get(u.id)?.has(app.id));
  const conDirecta = new Set(directas.map((u) => u.id));
  const total = (ix.datos?.usuarios ?? []).filter((u) => u.activo && ix.origenes(u).has(app.id)).length;
  const accesoDe = (u) => ix.directos.get(u.id).get(app.id);
  const gestor = (u) => ix.gestionadoPor(accesoDe(u));
  const nombreGestor = (slug) => ix.appPorSlug.get(slug)?.nombre ?? slug;
  const gestionadas = directas.filter((u) => gestor(u)).length;
  const sobran = ix.redundantes(app.id);
  const sobranIds = new Set(sobran.map((r) => r.persona.id));
  const inactivas = directas.filter((u) => !u.activo && !gestor(u));
  // Filtros de la lista: los comunes y, segun el caso, "tambien por equipo" y gestionadas o manuales (solo si hay mezcla).
  const filtros = [
    ...FILTROS_PERSONA,
    { clave: 'equipo', nombre: 'También por equipo', fn: (u) => sobranIds.has(u.id) },
    ...(gestionadas && gestionadas < directas.length
      ? [
          { clave: 'gestionadas', nombre: `Gestionadas por ${nombreGestor(gestor(directas.find((u) => gestor(u))))}`, fn: (u) => Boolean(gestor(u)) },
          { clave: 'manuales', nombre: 'Dadas a mano', fn: (u) => !gestor(u) },
        ]
      : []),
  ];

  // Dar la app a un equipo; si algunos miembros ya la tenian dada a mano, se ofrece dejarla solo por el equipo.
  async function darAEquipo(equipoId) {
    const equipo = ix.equipoPorId.get(equipoId);
    const lista = ix.redundantes(app.id, equipo);
    setError(null);
    try {
      await api.post('/accesos', { appId: app.id, equipoId });
      await ix.recargar();
      if (lista.length) setLimpieza({ lista, motivo: `${equipo.nombre} ya da ${app.nombre} a ${lista.length === 1 ? 'esta persona' : 'estas personas'}.` });
    } catch (err) {
      setError(err.message);
    }
  }

  function quitarDirecto(u) {
    if (gestor(u)) setQuitandoGestionado(u);
    else tras(api.delete(`/accesos/${accesoDe(u)}`));
  }

  return (
    <Modal abierto onCerrar={onCerrar} titulo={app.nombre} ancho={760} lateral>
      <div className={s.fichaHero} style={{ '--c': colorApp(app) }}>
        <IconoApp app={app} tam={26} />
        <div className={s.fichaHeroTexto}>
          <span className={s.fichaHeroCifra}>{total}</span>
          <span className={s.fichaHeroDato}>{total === 1 ? 'persona activa entra' : 'personas activas entran'} a esta aplicación</span>
        </div>
      </div>
      {!app.activa && <Aviso tipo="info">La aplicación está inactiva: nadie entra, aunque tenga acceso asignado.</Aviso>}
      {error && <Aviso>{error}</Aviso>}
      {sobran.length > 0 && (
        <div className={s.avisoAccion}>
          <Eraser size={18} aria-hidden="true" />
          <p>
            <strong>{sobran.length}</strong> {sobran.length === 1 ? 'acceso directo sobra' : 'accesos directos sobran'}: esas personas también tienen {app.nombre} por un equipo.
          </p>
          <Button variante="secundario" onClick={() => setLimpieza({ lista: sobran, motivo: `También tienen ${app.nombre} por un equipo.` })}>
            Revisar
          </Button>
        </div>
      )}

      <div className={`${s.chips} ${s.pestanasFicha}`} role="tablist" aria-label={`Secciones de ${app.nombre}`}>
        {[
          ['acceso', 'Acceso'],
          ['personas', `Personas en ${app.nombre}`],
          ['roles', 'Roles'],
        ].map(([v, nombre]) => (
          <button key={v} type="button" role="tab" aria-selected={vista === v} aria-pressed={vista === v} className={s.chip} onClick={() => setVista(v)}>
            {nombre}
          </button>
        ))}
      </div>
      {vista !== 'acceso' && !conectada && (
        <Aviso tipo="info">
          {app.nombre} todavía no está conectada a la administración del portal: sus usuarios y roles se siguen manejando dentro de la aplicación.
        </Aviso>
      )}
      {vista === 'personas' && conectada && <PersonasEnApp app={app} admin={admin} />}
      {vista === 'roles' && conectada && <RolesDeApp app={app} admin={admin} />}

      {vista === 'acceso' && (
      <>
      <UsoDeApp app={app} />

      <section className={s.fichaSeccion} aria-labelledby="app-equipos">
        <h3 id="app-equipos">Equipos</h3>
        {equipos.length === 0 ? (
          <p className={s.sub}>Ningún equipo tiene acceso.</p>
        ) : (
          <ul className={s.listaFilas}>
            {equipos.map((e) => (
              <li key={e.id}>
                <span>
                  <IconoEquipo equipo={e} />
                  {e.nombre} <span className={s.sub}>{e.miembros.length} {e.miembros.length === 1 ? 'miembro' : 'miembros'}</span>
                </span>
                <BotonIcono icono={X} etiqueta={`Quitar ${app.nombre} al equipo ${e.nombre}`} onClick={() => setQuitandoEquipo(e)} />
              </li>
            ))}
          </ul>
        )}
        {sinAcceso.length > 0 && (
          <div className={s.agregar}>
            <SelectorEquipo equipos={sinAcceso} valor={equipoNuevo} onCambiar={setEquipoNuevo} vacio="Dar acceso a un equipo…" etiqueta="Equipo al que dar acceso" />
            <Button
              variante="secundario"
              icono={Plus}
              disabled={!equipoNuevo}
              onClick={() => {
                const equipoId = Number(equipoNuevo);
                setEquipoNuevo('');
                darAEquipo(equipoId);
              }}
            >
              Agregar
            </Button>
          </div>
        )}
      </section>

      <section className={s.fichaSeccion} aria-labelledby="app-personas">
        <div className={s.fichaSeccionCabecera}>
          <h3 id="app-personas">Personas con acceso directo ({directas.length})</h3>
          <span className={s.fichaSeccionAcciones}>
            {inactivas.length > 0 && (
              <Button variante="secundario" icono={UserMinus} onClick={() => setLote({ tipo: 'quitar', personas: inactivas })}>
                Quitar {inactivas.length} {inactivas.length === 1 ? 'inactiva' : 'inactivas'}
              </Button>
            )}
            <Button variante="secundario" icono={ClipboardList} onClick={() => setLote({ tipo: 'agregar' })}>
              Agregar varios
            </Button>
          </span>
        </div>
        {gestionadas > 0 && (
          <p className={s.sub}>
            {gestionadas === directas.length ? 'Todas las gestiona' : `${gestionadas} de ellas las gestiona`} {nombreGestor(gestor(directas.find((u) => gestor(u))))}: se crean y se quitan desde esa aplicación.
          </p>
        )}
        <BuscarPersona
          personas={ix.datos?.usuarios ?? []}
          excluir={conDirecta}
          etiqueta={`Buscar persona para dar acceso a ${app.nombre}`}
          placeholder="Dar acceso a una persona…"
          icono={UserPlus}
          onElegir={(p) => (conectada && admin.esquema ? setDandoAcceso(p) : tras(api.post('/accesos', { appId: app.id, usuarioId: p.id })))}
        />
        <ListaPaginada
          items={directas}
          etiqueta={`las personas con acceso a ${app.nombre}`}
          vacio="Nadie tiene acceso directo."
          textoDe={textoPersona}
          filtros={filtros}
          claseDe={(u) => (u.activo ? '' : s.inactiva)}
          acciones={(sel) => (
            <>
              <Button variante="secundario" icono={UserMinus} onClick={() => setLote({ tipo: 'quitar', personas: sel })}>
                Quitar acceso
              </Button>
              <Button variante="secundario" icono={Users} onClick={() => setLote({ tipo: 'equipo', personas: sel })}>
                Pasar a un equipo
              </Button>
            </>
          )}
          renderItem={(u) => (
            <>
              <div className={s.personaCelda}>
                <Avatar nombre={u.nombre} />
                <span>
                  <button type="button" className={s.nombreBoton} onClick={() => abrirPersona(u.id)}>{u.nombre}</button>
                  <span className={s.sub}>{u.email}{u.activo ? '' : ' · inactiva'}</span>
                </span>
              </div>
              <span className={s.filaMarcas}>
                {/* Si todas son gestionadas ya lo dice el encabezado: la marca por fila solo distingue cuando hay mezcla. */}
                {gestor(u) && gestionadas !== directas.length && <Insignia tono="info">Gestionado por {nombreGestor(gestor(u))}</Insignia>}
                {sobranIds.has(u.id) && <Insignia tono="aviso">También por equipo</Insignia>}
                <BotonIcono icono={X} etiqueta={`Quitar ${app.nombre} a ${u.nombre}`} onClick={() => quitarDirecto(u)} />
              </span>
            </>
          )}
        />
      </section>

      {conectada && (
        <p className={s.sub}>
          Quien recibe {app.nombre} por un equipo o con «Agregar varios» queda sin rol: asígnaselo en la pestaña Personas en {app.nombre}. Quien pierde el acceso queda desactivado en {app.nombre}.
        </p>
      )}
      </>
      )}

      {dandoAcceso && (
        <EditorPersonaApp
          app={app}
          esquema={admin.esquema}
          persona={dandoAcceso}
          usuarioApp={admin.usuarios.find((u) => u.email.toLowerCase() === dandoAcceso.email.toLowerCase()) ?? null}
          darAcceso
          onCerrar={() => setDandoAcceso(null)}
          onGuardado={async () => {
            await Promise.all([ix.recargar(), admin.recargar()]);
          }}
        />
      )}
      {lote?.tipo === 'quitar' && <QuitarDirectos app={app} personas={lote.personas} onCerrar={() => setLote(null)} />}
      {lote?.tipo === 'equipo' && <PasarAEquipo app={app} personas={lote.personas} onCerrar={() => setLote(null)} />}
      {lote?.tipo === 'agregar' && (
        <AgregarVarios
          titulo={`Dar ${app.nombre} a varias personas`}
          yaEstan={conDirecta}
          boton="Dar acceso"
          onAgregar={async (nuevas) => {
            for (const p of nuevas) await api.post('/accesos', { appId: app.id, usuarioId: p.id });
          }}
          onCerrar={() => setLote(null)}
        />
      )}

      {quitandoEquipo && <ConfirmarQuitarApp equipo={quitandoEquipo} app={app} onCerrar={() => setQuitandoEquipo(null)} />}
      {limpieza && <OfrecerLimpieza app={app} lista={limpieza.lista} motivo={limpieza.motivo} onCerrar={() => setLimpieza(null)} />}
      {quitandoGestionado && (
        <Modal
          abierto
          onCerrar={() => setQuitandoGestionado(null)}
          icono={Trash2}
          tono="peligro"
          titulo={`Quitar ${app.nombre} a ${quitandoGestionado.nombre}`}
          descripcion={`Este acceso lo gestiona ${nombreGestor(gestor(quitandoGestionado))}.`}
          pie={
            <>
              <Button variante="secundario" onClick={() => setQuitandoGestionado(null)}>Cancelar</Button>
              <Button
                variante="peligro"
                onClick={() => {
                  const u = quitandoGestionado;
                  setQuitandoGestionado(null);
                  tras(api.delete(`/accesos/${accesoDe(u)}`));
                }}
              >
                Quitar de todas formas
              </Button>
            </>
          }
        >
          <p>
            Si la cuenta sigue activa en {nombreGestor(gestor(quitandoGestionado))}, el acceso vuelve a aparecer en su próxima sincronización. Para quitarlo
            de forma definitiva, desactiva la cuenta en {nombreGestor(gestor(quitandoGestionado))}.
          </p>
        </Modal>
      )}
    </Modal>
  );
}

export default function AplicacionesTab() {
  const ix = useDatos();
  const [abierta, setAbierta] = useState(null);
  const conexiones = useConexiones();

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
  const app = abierta != null ? ix.appPorId.get(abierta) : null;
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
              <button key={a.id} type="button" className={`${s.filaEquipo} ${s.filaApp}`} style={{ '--c': colorApp(a) }} onClick={() => setAbierta(a.id)}>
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
              </button>
            );
          })}
        </div>
      </section>

      {app && <FichaApp key={app.id} app={app} conectada={Boolean(conexiones?.get(app.slug))} onCerrar={() => setAbierta(null)} />}
    </>
  );
}
