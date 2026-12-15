// Pagina de una aplicacion en la administracion (/admin/aplicaciones/:slug): cabecera con su identidad y cifras, y pestañas
// a todo el ancho: Personas, Roles (solo con la administracion conectada), Acceso por equipos, Uso, Actividad y
// Administradores. Quien administra solo esta app (administracion delegada) ve Personas, Uso y Actividad. La pestaña va en
// la URL (?vista=), asi el boton atras y la recarga dejan a la persona donde estaba.
import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { ArrowUpRight, ChevronLeft, Eraser, Plus, RefreshCw, Unplug, X } from 'lucide-react';
import { api } from '../api/client.js';
import { Aviso, BotonIcono, Button, Cargando } from '../components/ui.jsx';
import BuscarPersona from './BuscarPersona.jsx';
import { ACCIONES, describir } from './auditoriaTexto.js';
import { Avatar, tonoAccion } from './colores.jsx';
import { formatoFecha } from './useCarga.js';
import { ConfirmarQuitarApp, OfrecerLimpieza } from './Impacto.jsx';
import { useDatos } from './datos.jsx';
import { IconoApp, IconoEquipo, MiniEquipo, colorApp } from './colores.jsx';
import { SelectorEquipo } from './Selector.jsx';
import { Cifra, Resumen } from './Resumen.jsx';
import { PersonasEnApp, RolesDeApp, useAdminApp, useConexiones } from './AppGestion.jsx';
import { UsoPorModulo } from './Uso.jsx';
import { enLinea } from './useCarga.js';
import { APPS } from '../apps.js';
import s from './Admin.module.css';

function Volver() {
  return (
    <Link to="/admin/aplicaciones" className={s.volver}>
      <ChevronLeft size={16} aria-hidden="true" /> Aplicaciones
    </Link>
  );
}

// Equipos del portal que dan la app: agregar y quitar (con el impacto de quitarlo) y limpiar accesos directos que sobran.
function AccesoPorEquipos({ app, conectada }) {
  const ix = useDatos();
  const [equipoNuevo, setEquipoNuevo] = useState('');
  const [error, setError] = useState(null);
  const [quitandoEquipo, setQuitandoEquipo] = useState(null); // equipo
  const [limpieza, setLimpieza] = useState(null); // { lista, motivo }

  const equipos = (ix.datos?.equipos ?? []).filter((e) => ix.deEquipo.get(e.id)?.has(app.id));
  const sinAcceso = (ix.datos?.equipos ?? []).filter((e) => !ix.deEquipo.get(e.id)?.has(app.id));
  const sobran = ix.redundantes(app.id);
  const activosDe = (e) => e.miembros.filter((m) => ix.personaPorId.get(m.id)?.activo).length;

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

  return (
    <div className={s.formulario}>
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

      <section aria-label={`Equipos con acceso a ${app.nombre}`} className={s.tarjeta}>
        <div className={s.tarjetaCabeza}>
          <div>
            <h3 className={s.tarjetaTitulo}>Equipos que dan acceso</h3>
            <p className={s.tarjetaSub}>Todo miembro activo de estos equipos entra a {app.nombre}. Quien entra a un equipo después, también.</p>
          </div>
          {sinAcceso.length > 0 && (
            <div className={s.agregar}>
              <SelectorEquipo equipos={sinAcceso} valor={equipoNuevo} onCambiar={setEquipoNuevo} vacio="Elegir un equipo…" etiqueta="Equipo al que dar acceso" />
              <Button
                icono={Plus}
                disabled={!equipoNuevo}
                onClick={() => {
                  const equipoId = Number(equipoNuevo);
                  setEquipoNuevo('');
                  darAEquipo(equipoId);
                }}
              >
                Dar acceso
              </Button>
            </div>
          )}
        </div>
        {equipos.length === 0 ? (
          <p className={s.vacio}>Ningún equipo da acceso a {app.nombre}: solo entra quien lo tiene dado de forma directa.</p>
        ) : (
          <ul className={s.equiposApp}>
            {equipos.map((e) => (
              <li key={e.id}>
                <IconoEquipo equipo={e} />
                <span className={s.equiposAppTexto}>
                  <strong>{e.nombre}</strong>
                  <span className={s.sub}>
                    {e.miembros.length} {e.miembros.length === 1 ? 'miembro' : 'miembros'} · {activosDe(e)} {activosDe(e) === 1 ? 'activo' : 'activos'}
                    {e.descripcion ? ` · ${e.descripcion}` : ''}
                  </span>
                </span>
                <BotonIcono icono={X} etiqueta={`Quitar ${app.nombre} al equipo ${e.nombre}`} onClick={() => setQuitandoEquipo(e)} />
              </li>
            ))}
          </ul>
        )}
      </section>
      {conectada && <p className={s.sub}>Quien recibe {app.nombre} por un equipo queda sin usuario en la app: créalo desde la pestaña Personas. Quien pierde el acceso queda desactivado en {app.nombre}.</p>}

      {quitandoEquipo && <ConfirmarQuitarApp equipo={quitandoEquipo} app={app} onCerrar={() => setQuitandoEquipo(null)} />}
      {limpieza && <OfrecerLimpieza app={app} lista={limpieza.lista} motivo={limpieza.motivo} onCerrar={() => setLimpieza(null)} />}
    </div>
  );
}

// Quien administra esta app (administracion delegada): la ve en el portal reducida a ella. Solo el administrador del portal
// agrega o quita.
function AdministradoresApp({ app }) {
  const ix = useDatos();
  const [error, setError] = useState(null);
  const lista = ix.administradoresDe(app.id);
  const yaSon = new Set(lista.map((p) => p.id));
  const candidatas = (ix.datos?.usuarios ?? []).filter((u) => u.activo && !u.esAdmin);

  async function tras(promesa) {
    setError(null);
    try {
      await promesa;
      await ix.recargar();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className={s.formulario}>
      {error && <Aviso>{error}</Aviso>}
      <section aria-label={`Administradores de ${app.nombre}`} className={s.tarjeta}>
        <div className={s.tarjetaCabeza}>
          <div>
            <h3 className={s.tarjetaTitulo}>Administradores de {app.nombre}</h3>
            <p className={s.tarjetaSub}>
              Entran a la administración del portal solo con {app.nombre}: dan y quitan acceso directo, asignan los roles que ya existen (no el de
              administrador) y ven el uso y la actividad de la app. No crean personas, no manejan equipos ni editan roles.
            </p>
          </div>
        </div>
        <div className={s.tarjetaCuerpo}>
          <BuscarPersona
            personas={candidatas}
            excluir={yaSon}
            etiqueta={`Buscar persona para hacerla administradora de ${app.nombre}`}
            onElegir={(p) => tras(api.post(`/apps/${app.id}/administradores`, { usuarioId: p.id }))}
          />
        </div>
        {lista.length === 0 ? (
          <p className={s.vacio}>Nadie administra {app.nombre} aparte de los administradores del portal.</p>
        ) : (
          <ul className={s.equiposApp}>
            {lista.map((p) => (
              <li key={p.id}>
                <Avatar nombre={p.nombre} apagado={!p.activo} />
                <span className={s.equiposAppTexto}>
                  <strong>{p.nombre}</strong>
                  <span className={s.sub}>{p.email}</span>
                </span>
                <BotonIcono icono={X} etiqueta={`Quitar a ${p.nombre} como administrador de ${app.nombre}`} onClick={() => tras(api.delete(`/apps/${app.id}/administradores/${p.id}`))} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

// Lo que se hizo en esta app: accesos dados y quitados, usuarios y roles dentro de ella, administradores.
function ActividadApp({ app }) {
  const ix = useDatos();
  const [estado, setEstado] = useState({ filas: null, error: null });
  useEffect(() => {
    let vigente = true;
    api
      .pagina(`/auditoria?app=${encodeURIComponent(app.slug)}&limit=50`)
      .then(({ data }) => vigente && setEstado({ filas: data, error: null }))
      .catch((err) => vigente && setEstado({ filas: [], error: err.message }));
    return () => {
      vigente = false;
    };
  }, [app.slug]);

  return (
    <section aria-label={`Actividad en ${app.nombre}`} className={s.tarjeta}>
      <div className={s.tarjetaCabeza}>
        <div>
          <h3 className={s.tarjetaTitulo}>Actividad</h3>
          <p className={s.tarjetaSub}>Los últimos 50 cambios de acceso, usuarios, roles y administradores de {app.nombre}.</p>
        </div>
      </div>
      <div className={s.tarjetaCuerpo}>
        {estado.error && <Aviso>{estado.error}</Aviso>}
        {!estado.filas ? (
          <Cargando />
        ) : estado.filas.length === 0 ? (
          <p className={s.vacio}>Sin cambios registrados en {app.nombre}.</p>
        ) : (
          <ol className={s.actividad}>
            {estado.filas.map((f) => (
              <li key={f.id} className={s[`tono_${tonoAccion(f.accion)}`]}>
                <span className={s.actividadFecha}>{formatoFecha(f.creado_en)}</span>
                <strong>{ACCIONES[f.accion] ?? f.accion}</strong>
                {describir(f, ix) && <span className={s.sub}>{describir(f, ix)}</span>}
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  );
}

function ContenidoApp({ app, conectada }) {
  const ix = useDatos();
  const admin = useAdminApp(app, Boolean(conectada));
  const [params, setParams] = useSearchParams();

  const porApp = APPS.find((x) => x.slug === app.slug);
  const usuarios = ix.datos.usuarios;
  const conAcceso = usuarios.filter((u) => u.activo && ix.origenes(u).has(app.id));
  const soloEquipo = conAcceso.filter((u) => !ix.directos.get(u.id)?.has(app.id)).length;
  const equipos = ix.datos.equipos.filter((e) => ix.deEquipo.get(e.id)?.has(app.id));
  const esquema = conectada ? admin.esquema : null;
  const cuentas = esquema ? admin.usuarios : [];
  const activasApp = cuentas.filter((u) => u.activo).length;
  const sinUsuario = esquema ? conAcceso.filter((u) => !cuentas.some((c) => c.email.toLowerCase() === u.email.toLowerCase())).length : 0;
  const uso = ix.usoApp(app.id);
  const ahora = usuarios.filter((u) => enLinea(u) && u.ultimaAppId === app.id).length;

  const delegado = ix.delegado;
  const vistas = [
    ['personas', 'Personas', conAcceso.length],
    ...(conectada && !delegado ? [['roles', 'Roles', esquema?.roles.length]] : []),
    ...(!delegado ? [['equipos', 'Acceso por equipos', equipos.length]] : []),
    ['uso', 'Uso', null],
    ['actividad', 'Actividad', null],
    ...(!delegado ? [['administradores', 'Administradores', ix.administradoresDe(app.id).length]] : []),
  ];
  const vista = vistas.some(([v]) => v === params.get('vista')) ? params.get('vista') : 'personas';
  const irA = (v) =>
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        if (v === 'personas') n.delete('vista');
        else n.set('vista', v);
        return n;
      },
      { replace: true }
    );

  const estadoApp = !app.activa ? ['Inactiva', s.pildoraNeutra] : porApp?.estado === 'disponible' ? ['En línea', s.pildoraOk] : ['En desarrollo', s.pildoraNeutra];
  const nombresEquipos = equipos.map((e) => e.nombre).join(' · ');

  return (
    <div className={s.paginaApp}>
      <Volver />
      <header className={s.appCabecera} style={{ '--c': colorApp(app) }}>
        <IconoApp app={app} tam={28} />
        <div className={s.appCabeceraTexto}>
          {porApp?.area && <span className={s.appCabeceraArea}>{porApp.area}</span>}
          <h2 className={s.appCabeceraNombre}>{app.nombre}</h2>
          <span className={s.appCabeceraEstados}>
            {conectada == null ? null : conectada ? (
              <span className={`${s.pildora} ${s.pildoraOk} ${s.pildoraPunto}`} title="El portal lee y escribe los usuarios y roles de la aplicación">
                Administración conectada
              </span>
            ) : (
              <span className={`${s.pildora} ${s.pildoraNeutra}`} title="Los usuarios y roles se manejan dentro de la aplicación">
                Sin conectar
              </span>
            )}
            <span className={`${s.pildora} ${estadoApp[1]}`}>{estadoApp[0]}</span>
          </span>
        </div>
        <span className={s.appCabeceraAcciones}>
          {conectada && (
            <Button variante="secundario" icono={RefreshCw} cargando={admin.cargando} onClick={() => Promise.all([ix.recargar(), admin.recargar()])}>
              Actualizar
            </Button>
          )}
          {porApp?.href && porApp.estado === 'disponible' && (
            <a href={porApp.href} className={s.botonEnlace}>
              Abrir aplicación <ArrowUpRight size={16} aria-hidden="true" />
            </a>
          )}
        </span>
      </header>

      {!app.activa && <Aviso tipo="info">La aplicación está inactiva: nadie entra, aunque tenga acceso asignado.</Aviso>}
      {conectada === false && (
        <div className={s.noConectada} role="status">
          <Unplug size={20} aria-hidden="true" />
          <div>
            <strong>Administración no conectada</strong>
            <p>
              Los usuarios y roles de {app.nombre} se siguen manejando dentro de la aplicación. Desde aquí se da y se quita el acceso por el portal
              {delegado ? '.' : ': a personas o a equipos.'}
            </p>
          </div>
        </div>
      )}

      <Resumen>
        <Cifra etiqueta="Con acceso" valor={conAcceso.length} nota={`${conAcceso.length - soloEquipo} directo · ${soloEquipo} solo por equipo`} />
        {esquema ? (
          <>
            <Cifra etiqueta={`Activas en ${app.nombre}`} valor={activasApp} nota={sinUsuario ? `${sinUsuario} con acceso aún sin usuario` : 'Todas con usuario'} />
            <Cifra etiqueta={`Inactivas en ${app.nombre}`} valor={cuentas.length - activasApp} nota="Cuentas desactivadas; no se borran" />
            <Cifra etiqueta="Roles" valor={esquema.roles.length} nota={esquema.rolesEditables === false ? 'Fijos' : `${esquema.roles.filter((r) => r.protegido || r.es_admin).length} protegidos o de administrador`} />
          </>
        ) : (
          <Cifra etiqueta="Uso" valor={`${uso?.dias7 ?? 0}`} nota={`personas en 7 días · ${uso?.hoy ?? 0} hoy${ahora ? ` · ${ahora} en línea` : ''}`} />
        )}
        <div className={s.resumenCelda}>
          <div className={s.resumenEtiqueta}>Equipos que dan acceso</div>
          <div className={s.resumenValor}>{equipos.length}</div>
          {equipos.length > 0 && (
            <div className={s.resumenEquipos} title={nombresEquipos}>
              {equipos.slice(0, 6).map((e) => (
                <MiniEquipo key={e.id} equipo={e} tam={22} />
              ))}
              <span className={s.resumenNota}>{nombresEquipos}</span>
            </div>
          )}
        </div>
      </Resumen>

      <div className={`${s.chips} ${s.pestanasApp}`} role="tablist" aria-label={`Secciones de ${app.nombre}`}>
        {vistas.map(([v, nombre, n]) => (
          <button key={v} type="button" role="tab" id={`pestana-${v}`} aria-selected={vista === v} aria-controls="panel-app" className={s.chip} onClick={() => irA(v)}>
            {nombre}
            {n != null && <span className={s.chipTotal}>{n}</span>}
          </button>
        ))}
      </div>

      <div id="panel-app" role="tabpanel" aria-labelledby={`pestana-${vista}`}>
        {conectada == null ? (
          <Cargando />
        ) : vista === 'personas' ? (
          <PersonasEnApp app={app} admin={admin} conectada={conectada} />
        ) : vista === 'roles' ? (
          <RolesDeApp app={app} admin={admin} />
        ) : vista === 'uso' ? (
          <UsoPorModulo app={app} />
        ) : vista === 'actividad' ? (
          <ActividadApp app={app} />
        ) : vista === 'administradores' ? (
          <AdministradoresApp app={app} />
        ) : (
          <AccesoPorEquipos app={app} conectada={conectada} />
        )}
      </div>
    </div>
  );
}

export default function PaginaApp() {
  const { slug } = useParams();
  const ix = useDatos();
  const conexiones = useConexiones();

  if (ix.cargando && !ix.datos) return <Cargando />;
  if (!ix.datos) {
    return (
      <>
        <Volver />
        <Aviso>{ix.error ?? 'No se pudieron cargar los datos.'}</Aviso>
      </>
    );
  }
  const app = ix.appPorSlug.get(slug);
  if (!app) {
    return (
      <>
        <Volver />
        <Aviso tipo="info">No hay ninguna aplicación «{slug}» en el portal.</Aviso>
      </>
    );
  }
  return <ContenidoApp key={app.id} app={app} conectada={conexiones ? Boolean(conexiones.get(app.slug)) : null} />;
}
