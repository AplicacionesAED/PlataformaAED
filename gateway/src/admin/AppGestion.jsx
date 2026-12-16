import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, CircleAlert, ClipboardList, Clock, ExternalLink, KeyRound, Lock, Pencil, Plus, Search, ShieldCheck, Trash2, UserCheck, UserMinus, UserPlus, UserX, Users, X } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api/client.js';
import { Aviso, BotonIcono, Button, Campo, Cargando, Insignia, Modal } from '../components/ui.jsx';
import BuscarPersona from './BuscarPersona.jsx';
import { AgregarVarios, PasarAEquipo, QuitarDirectos } from './AccionesLote.jsx';
import { coincide, normalizar, useAbrirPersona, useDatos } from './datos.jsx';
import { Avatar, MiniEquipo } from './colores.jsx';
import { formatoMinutos } from './Uso.jsx';
import { enLinea, formatoRelativo } from './useCarga.js';
import { Encabezado, numero, ordenarLista, texto, useOrden } from './orden.jsx';
import s from './Admin.module.css';

// Administracion de usuarios y roles DENTRO de cada app (los datos viven en la app; el portal los lee y escribe por
// /portal/api/apps/:slug/admin, ver docs/ADMIN-CENTRALIZADA.md). La pagina de cada aplicacion (PaginaApp.jsx) usa estas piezas.

// Que apps tienen la administracion conectada (URL y llave configuradas en el servicio del portal).
export function useConexiones() {
  const [conexiones, setConexiones] = useState(null);
  useEffect(() => {
    let vivo = true;
    api
      .get('/apps/conexiones')
      .then((d) => vivo && setConexiones(new Map(d.map((a) => [a.slug, a.conectada]))))
      .catch(() => vivo && setConexiones(new Map()));
    return () => {
      vivo = false;
    };
  }, []);
  return conexiones;
}

// Esquema (roles, funcionalidades, campos) y usuarios de la app, con recarga.
export function useAdminApp(app, conectada) {
  const [estado, setEstado] = useState({ cargando: true, error: null, esquema: null, usuarios: [] });
  const recargar = useCallback(async () => {
    if (!conectada) return;
    setEstado((e) => ({ ...e, cargando: true, error: null }));
    try {
      const [esquema, usuarios] = await Promise.all([api.get(`/apps/${app.slug}/admin/esquema`), api.get(`/apps/${app.slug}/admin/usuarios`)]);
      setEstado({ cargando: false, error: null, esquema, usuarios });
    } catch (err) {
      setEstado((e) => ({ ...e, cargando: false, error: err.message }));
    }
  }, [app.slug, conectada]);
  useEffect(() => {
    recargar();
  }, [recargar]);
  return { ...estado, recargar };
}

const grupos = (funcionalidades) => {
  const mapa = new Map();
  funcionalidades.forEach((f) => {
    const g = f.grupo ?? '';
    if (!mapa.has(g)) mapa.set(g, []);
    mapa.get(g).push(f);
  });
  return [...mapa.entries()];
};

// Un grupo de funcionalidades con su casilla de grupo: marcada si estan todas, a medias si solo algunas. La casilla del grupo
// no toca las heredadas del rol (esas no se pueden quitar aqui).
function GrupoFuncionalidades({ nombre, lista, marcadas, heredadas, onCambiar }) {
  const ref = useRef(null);
  const tiene = (clave) => heredadas.has(clave) || marcadas.includes(clave);
  const n = lista.filter((f) => tiene(f.clave)).length;
  const todas = n === lista.length;
  const aMedias = n > 0 && !todas;
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = aMedias;
  }, [aMedias]);
  const libres = lista.filter((f) => !heredadas.has(f.clave)).map((f) => f.clave);
  const alternarGrupo = () => onCambiar(todas ? marcadas.filter((c) => !libres.includes(c)) : [...new Set([...marcadas, ...libres])]);
  const alternar = (clave) => onCambiar(marcadas.includes(clave) ? marcadas.filter((c) => c !== clave) : [...marcadas, clave]);

  return (
    <div className={s.grupoFunc}>
      <label className={s.grupoFuncCabeza}>
        <input ref={ref} type="checkbox" checked={todas} disabled={!libres.length} onChange={alternarGrupo} aria-label={`Todas las de ${nombre}`} />
        <span>{nombre}</span>
        <span className={s.chipTotal}>
          {n} de {lista.length}
        </span>
      </label>
      <div className={s.grupoFuncOpciones}>
        {lista.map((f) => (
          <label key={f.clave} className={s.opcion}>
            <input type="checkbox" checked={tiene(f.clave)} disabled={heredadas.has(f.clave)} onChange={() => alternar(f.clave)} />
            <span>
              {f.nombre}
              {heredadas.has(f.clave) && <span className={s.sub}>Ya la tiene por su rol</span>}
              {f.descripcion && <span className={s.sub}>{f.descripcion}</span>}
            </span>
          </label>
        ))}
      </div>
    </div>
  );
}

// Casillas de funcionalidades agrupadas (rol o funcionalidades adicionales de una persona).
function ListaFuncionalidades({ funcionalidades, marcadas, onCambiar, heredadas = new Set(), leyenda }) {
  const total = funcionalidades.filter((f) => heredadas.has(f.clave) || marcadas.includes(f.clave)).length;
  const lista = grupos(funcionalidades);
  return (
    <fieldset className={s.opciones}>
      <legend>
        {leyenda} <span className={s.chipTotal}>· {total} de {funcionalidades.length}</span>
      </legend>
      <div className={s.gruposFunc}>
        {lista.map(([grupo, fs]) => (
          <GrupoFuncionalidades key={grupo || 'general'} nombre={grupo || (lista.length > 1 ? 'Generales' : 'Todas')} lista={fs} marcadas={marcadas} heredadas={heredadas} onCambiar={onCambiar} />
        ))}
      </div>
    </fieldset>
  );
}

// Campo propio de la app (texto, lista de opciones o busqueda contra la app, p. ej. el empleado en RR.HH.).
function CampoPropio({ app, campo, valor, onCambiar, etiquetaInicial }) {
  const [q, setQ] = useState('');
  const [resultados, setResultados] = useState([]);
  const [elegido, setElegido] = useState(etiquetaInicial ?? null);
  useEffect(() => {
    if (campo.tipo !== 'busqueda' || q.trim().length < 2) return undefined;
    const t = setTimeout(() => {
      api.get(`/apps/${app.slug}/admin/opciones/${campo.clave}?q=${encodeURIComponent(q.trim())}`).then(setResultados).catch(() => setResultados([]));
    }, 250);
    return () => clearTimeout(t);
  }, [q, campo, app.slug]);

  if (campo.tipo === 'multiple') {
    const marcados = Array.isArray(valor) ? valor : [];
    return (
      <fieldset className={s.opciones}>
        <legend>{campo.etiqueta}</legend>
        {campo.ayuda && <p className={s.sub}>{campo.ayuda}</p>}
        <div className={s.opcionesGrupo}>
          {campo.opciones.map((o) => (
            <label key={o.valor} className={s.opcion}>
              <input type="checkbox" checked={marcados.includes(o.valor)} onChange={() => onCambiar(marcados.includes(o.valor) ? marcados.filter((v) => v !== o.valor) : [...marcados, o.valor])} />
              <span>{o.etiqueta}</span>
            </label>
          ))}
        </div>
      </fieldset>
    );
  }
  return (
    <Campo etiqueta={`${campo.etiqueta}${campo.requerido ? '' : ' (opcional)'}`} ayuda={campo.ayuda}>
      {(id, aria) => {
        if (campo.tipo === 'opcion') {
          return (
            <select id={id} {...aria} value={valor ?? ''} onChange={(e) => onCambiar(e.target.value === '' ? null : campo.opciones.find((o) => String(o.valor) === e.target.value)?.valor ?? e.target.value)}>
              <option value="">{campo.requerido ? 'Elige…' : 'Sin asignar'}</option>
              {campo.opciones.map((o) => (
                <option key={o.valor} value={o.valor}>{o.etiqueta}</option>
              ))}
            </select>
          );
        }
        if (campo.tipo === 'busqueda') {
          return (
            <div className={s.formulario}>
              {valor != null && (
                <span className={s.personaElegida}>
                  {elegido ?? valor}
                  {!campo.requerido && <Button variante="secundario" onClick={() => { onCambiar(null); setElegido(null); }}>Quitar</Button>}
                </span>
              )}
              <input id={id} {...aria} type="search" placeholder="Escribe para buscar…" value={q} onChange={(e) => setQ(e.target.value)} />
              {q.trim().length >= 2 && (
                <ul className={s.resultados}>
                  {resultados.length === 0 && <li className={s.sub}>Sin coincidencias</li>}
                  {resultados.map((r) => (
                    <li key={r.valor}>
                      <button type="button" className={s.enlaceBoton} onClick={() => { onCambiar(r.valor); setElegido(r.etiqueta); setQ(''); }}>
                        {r.etiqueta}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        }
        return <input id={id} {...aria} type="text" value={valor ?? ''} onChange={(e) => onCambiar(e.target.value === '' ? null : e.target.value)} />;
      }}
    </Campo>
  );
}

// Vista de edicion DENTRO de la pagina (ni dialogo ni panel desplegable): mientras esta abierta reemplaza a la lista de
// personas y ocupa el ancho de la pagina; la X (o Escape) vuelve a la lista. Con `resumen`, el formulario va a la izquierda
// y el resumen de la persona en la app a la derecha (en celular, una sola columna).
function PanelLateral({ titulo, descripcion, icono: Icono, onCerrar, pie, resumen, children }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    (el.querySelector('[data-autofocus]') ?? el).focus({ preventScroll: true });
  }, []);
  return (
    <aside
      ref={ref}
      tabIndex={-1}
      className={s.panelLateral}
      aria-label={titulo}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          onCerrar();
        }
      }}
    >
      <header className={s.panelLateralCabeza}>
        {Icono && (
          <span className={s.panelLateralIcono} aria-hidden="true">
            <Icono size={20} strokeWidth={2} />
          </span>
        )}
        <div className={s.panelLateralTitulos}>
          <h3>{titulo}</h3>
          {descripcion && <p>{descripcion}</p>}
        </div>
        <BotonIcono icono={X} etiqueta="Cerrar" onClick={onCerrar} />
      </header>
      <div className={s.panelLateralCuerpo}>
        {resumen ? (
          <div className={s.vistaEdicion}>
            <div className={s.vistaEdicionForm}>{children}</div>
            <div className={s.vistaEdicionResumen}>{resumen}</div>
          </div>
        ) : (
          children
        )}
      </div>
      {pie && <footer className={s.panelLateralPie}>{pie}</footer>}
    </aside>
  );
}

// Crear o editar a una persona DENTRO de la app. `persona` es la del portal; `usuarioApp`, la de la app (si ya existe).
// Con `darAcceso` el portal ademas le da la app (acceso directo) al guardar. Se muestra en la vista de edicion de la pagina.
export function EditorPersonaApp({ app, esquema, persona, usuarioApp, darAcceso = false, resumen, onCerrar, onGuardado }) {
  // Administracion delegada: no da ni quita el rol de administrador de la app ni cambia funcionalidades por persona (el
  // servicio lo rechaza igual); aqui esas opciones se ven bloqueadas.
  const { delegado = false, soloLectura = false } = useDatos() ?? {};
  const rolesValidos = new Set(esquema.roles.map((r) => r.nombre));
  const deAdmin = new Set(esquema.roles.filter((r) => r.es_admin).map((r) => r.nombre));
  const teniaAdmin = (usuarioApp?.roles ?? []).some((r) => deAdmin.has(r));
  const [roles, setRoles] = useState(() => (usuarioApp?.roles ?? []).filter((r) => rolesValidos.has(r)));
  const [campos, setCampos] = useState(() => ({ ...(usuarioApp?.campos ?? {}) }));
  const [adicionales, setAdicionales] = useState(() => usuarioApp?.funcionalidades_adicionales ?? []);
  const [activo, setActivo] = useState(usuarioApp ? usuarioApp.activo : true);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState(null);

  const heredadas = useMemo(() => new Set(esquema.roles.filter((r) => roles.includes(r.nombre)).flatMap((r) => r.permisos)), [esquema, roles]);
  const faltaCampo = esquema.usuarioCampos.find((c) => c.requerido && (campos[c.clave] == null || campos[c.clave] === ''));
  const puedeGuardar = roles.length > 0 && !faltaCampo;

  async function guardar() {
    setGuardando(true);
    setError(null);
    try {
      await api.put(`/apps/${app.slug}/admin/personas/${persona.id}`, {
        roles,
        ...(esquema.usuarioCampos.length > 0 && { campos }),
        ...(esquema.funcionalidadesPorPersona && {
          funcionalidades_adicionales: delegado ? usuarioApp?.funcionalidades_adicionales ?? [] : adicionales.filter((a) => !heredadas.has(a)),
        }),
        activo,
        darAcceso,
      });
      await onGuardado?.();
      onCerrar();
    } catch (err) {
      setError(err.message);
      setGuardando(false);
    }
  }

  const titulo = darAcceso ? `Dar ${app.nombre} a ${persona.nombre}` : usuarioApp ? `${persona.nombre} en ${app.nombre}` : `Crear a ${persona.nombre} en ${app.nombre}`;
  return (
    <PanelLateral
      onCerrar={onCerrar}
      titulo={titulo}
      descripcion={persona.email}
      icono={darAcceso || !usuarioApp ? UserPlus : Pencil}
      resumen={resumen}
      pie={
        <>
          <Button variante="secundario" onClick={onCerrar}>Cancelar</Button>
          <Button cargando={guardando} disabled={!puedeGuardar || soloLectura} title={soloLectura ? 'Modo lectura' : undefined} onClick={guardar}>{darAcceso ? 'Dar acceso' : 'Guardar'}</Button>
        </>
      }
    >
      <div className={s.formulario}>
        {error && <Aviso>{error}</Aviso>}
      <fieldset className={s.opciones}>
        <legend>{esquema.rolMultiple ? 'Roles' : 'Rol'}</legend>
        <div className={s.opcionesGrupo}>
          {esquema.roles.map((r) => (
            <label key={r.nombre} className={s.opcion}>
              <input
                type={esquema.rolMultiple ? 'checkbox' : 'radio'}
                name="rol-persona"
                disabled={delegado && (r.es_admin || (!esquema.rolMultiple && teniaAdmin))}
                checked={roles.includes(r.nombre)}
                onChange={() => setRoles(esquema.rolMultiple ? (roles.includes(r.nombre) ? roles.filter((x) => x !== r.nombre) : [...roles, r.nombre]) : [r.nombre])}
              />
              <span>
                {r.nombre}
                {r.es_admin && <span className={s.sub}>Administrador de {app.nombre}: tiene todas las funcionalidades</span>}
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      {esquema.usuarioCampos.map((c) => (
        <CampoPropio key={c.clave} app={app} campo={c} valor={campos[c.clave]} etiquetaInicial={usuarioApp?.campos?.[`${c.clave}_etiqueta`]} onCambiar={(v) => setCampos((x) => ({ ...x, [c.clave]: v }))} />
      ))}
      {delegado && (deAdmin.size > 0 || esquema.funcionalidadesPorPersona) && (
        <p className={s.sub}>El rol de administrador de {app.nombre} y las funcionalidades por persona solo los cambia un administrador del portal.</p>
      )}
      {esquema.funcionalidadesPorPersona && !delegado && (
        <ListaFuncionalidades
          leyenda="Funcionalidades adicionales (además de las de su rol)"
          funcionalidades={esquema.funcionalidades}
          marcadas={adicionales}
          heredadas={heredadas}
          onCambiar={setAdicionales}
        />
      )}
      {usuarioApp && !darAcceso && (
        <label className={s.opcion}>
          <input type="checkbox" checked={activo} disabled={delegado && teniaAdmin} onChange={(e) => setActivo(e.target.checked)} />
          <span>
            Activa en {app.nombre}
            <span className={s.sub}>Desactivarla aquí no le quita el acceso en el portal.</span>
          </span>
        </label>
      )}
      </div>
    </PanelLateral>
  );
}

// Asignar el mismo rol a varias personas a la vez (las crea en la app si no existian).
function RolParaVarias({ app, esquema, personas, onCerrar, onGuardado }) {
  const delegado = Boolean(useDatos()?.delegado);
  const [rol, setRol] = useState('');
  const [hechas, setHechas] = useState(0);
  const [errores, setErrores] = useState([]);
  const [trabajando, setTrabajando] = useState(false);
  const requeridos = esquema.usuarioCampos.filter((c) => c.requerido);

  async function aplicar() {
    setTrabajando(true);
    const fallas = [];
    for (const p of personas) {
      try {
      await api.put(`/apps/${app.slug}/admin/personas/${p.persona.id}`, {
        roles: esquema.rolMultiple ? [...new Set([...(p.app?.roles ?? []), rol])] : [rol],
        ...(p.app && esquema.usuarioCampos.length > 0 && { campos: p.app.campos }),
        ...(p.app && esquema.funcionalidadesPorPersona && { funcionalidades_adicionales: p.app.funcionalidades_adicionales }),
        activo: true,
      });
      } catch (err) {
      fallas.push(`${p.persona.nombre}: ${err.message}`);
      }
      setHechas((n) => n + 1);
    }
    setErrores(fallas);
    await onGuardado();
    if (!fallas.length) onCerrar();
    setTrabajando(false);
  }

  return (
    <Modal
      abierto
      onCerrar={onCerrar}
      titulo={`Asignar un rol en ${app.nombre}`}
      descripcion={`${personas.length} ${personas.length === 1 ? 'persona' : 'personas'}. Quien no exista en ${app.nombre} se crea con este rol.`}
      icono={ShieldCheck}
      pie={
      <>
        <Button variante="secundario" onClick={onCerrar}>Cerrar</Button>
        <Button cargando={trabajando} disabled={!rol || requeridos.length > 0} onClick={aplicar}>Asignar</Button>
      </>
      }
    >
      <div className={s.formulario}>
      {requeridos.length > 0 && <Aviso tipo="info">{app.nombre} pide datos propios de cada persona ({requeridos.map((c) => c.etiqueta).join(', ')}): asígnalos una por una.</Aviso>}
      <Campo etiqueta="Rol">
        {(id, aria) => (
          <select id={id} {...aria} value={rol} onChange={(e) => setRol(e.target.value)}>
            <option value="">Elige…</option>
            {esquema.roles
              .filter((r) => !delegado || !r.es_admin)
              .map((r) => (
                <option key={r.nombre} value={r.nombre}>{r.nombre}</option>
              ))}
          </select>
        )}
      </Campo>
      {esquema.rolMultiple && <p className={s.sub}>Se agrega a los roles que ya tengan.</p>}
      {trabajando && <p className={s.sub}>{hechas} de {personas.length}…</p>}
      {errores.length > 0 && <Aviso>{errores.join(' · ')}</Aviso>}
      </div>
    </Modal>
  );
}

const POR_PAGINA = 25;

// Pestaña "Personas": cruza quien entra por el portal (acceso directo o por equipo) con las cuentas de la app. Sin la
// administracion conectada (`esquema` null) solo muestra y maneja el acceso del portal, como antes.
export function PersonasEnApp({ app, admin, conectada }) {
  const ix = useDatos();
  const abrirPersona = useAbrirPersona();
  const [panel, setPanel] = useState(null); // { tipo: 'elegir' } | { tipo: 'editar', persona, usuarioApp, darAcceso }
  const [lote, setLote] = useState(null); // { tipo: 'rol', filas } | { tipo: 'quitar' | 'equipo', personas } | { tipo: 'agregar' }
  const [quitandoGestionado, setQuitandoGestionado] = useState(null); // persona con acceso gestionado por una app
  const [error, setError] = useState(null);
  const [dado, setDado] = useState(null); // persona a la que se acaba de dar la app (sin administracion conectada)
  const [q, setQ] = useState('');
  const [estado, setEstado] = useState('todas');
  const [rol, setRol] = useState('');
  const [via, setVia] = useState('');
  const [pagina, setPagina] = useState(1);
  const [seleccion, setSeleccion] = useState(() => new Set());

  const esquema = conectada ? admin.esquema : null;
  const accesoDe = (u) => ix.directos.get(u.id)?.get(app.id) ?? null;
  const gestor = (u) => ix.gestionadoPor(accesoDe(u));
  const nombreGestor = (slug) => ix.appPorSlug.get(slug)?.nombre ?? slug;
  const sobranIds = useMemo(() => new Set(ix.redundantes(app.id).map((r) => r.persona.id)), [ix, app.id]);
  // Personas activas con acceso que no la usaron en la ventana medida (null si la app aun no tiene registros de uso).
  const sinUso = ix.sinUso(app.id);
  const sinUsoDe = (f) => Boolean(sinUso && f.persona && f.conAcceso && sinUso.personas.has(f.persona.id));
  const textoSinUso = sinUso ? `Sin uso en ${sinUso.dias} ${sinUso.dias === 1 ? 'día' : 'días'}` : null;

  const filas = useMemo(() => {
    const usuarios = ix.datos?.usuarios ?? [];
    const cuentas = esquema ? admin.usuarios : [];
    const porCorreo = new Map(cuentas.map((u) => [u.email.toLowerCase(), u]));
    const delPortal = new Map(usuarios.map((u) => [u.email.toLowerCase(), u]));
    const vistos = new Set();
    const lista = [];
    for (const u of usuarios) {
      const o = ix.origenes(u).get(app.id);
      if (!o) continue;
      vistos.add(u.email.toLowerCase());
      lista.push({ id: `p${u.id}`, persona: u, app: porCorreo.get(u.email.toLowerCase()) ?? null, conAcceso: u.activo, accesoId: o.accesoId, equipos: o.equipos });
    }
    // Cuentas de la app de gente sin acceso en el portal (no pueden entrar): se ven para desactivarlas.
    // Las ya desactivadas no se listan: es quien salio de la app (su cuenta sigue guardada por si vuelve).
    for (const a of cuentas) {
      if (vistos.has(a.email.toLowerCase()) || !a.activo) continue;
      lista.push({ id: `a${a.email}`, persona: delPortal.get(a.email.toLowerCase()) ?? null, app: a, conAcceso: false, accesoId: null, equipos: [] });
    }
    return lista.sort((x, y) => (x.persona?.nombre ?? x.app.nombre).localeCompare(y.persona?.nombre ?? y.app.nombre, 'es'));
  }, [admin.usuarios, esquema, ix, app.id]);

  // Llegada desde la ficha de una persona (?persona=<id>): con la administracion conectada se abre su vista en la app; sin
  // conectar, la lista queda filtrada por su correo. El parametro se quita al usarlo: cerrar el panel no lo vuelve a abrir.
  const [params, setParams] = useSearchParams();
  const personaPedida = Number(params.get('persona')) || null;
  useEffect(() => {
    if (!personaPedida || !ix.datos || (conectada && admin.cargando)) return;
    const f = filas.find((x) => x.persona?.id === personaPedida);
    if (f && esquema) setPanel({ tipo: 'fila', id: f.id });
    else if (f) setQ(f.persona.email);
    setParams(
      (p) => {
        p.delete('persona');
        return p;
      },
      { replace: true }
    );
  }, [personaPedida, filas, esquema, conectada, admin.cargando, ix.datos, setParams]);

  const nombre = (f) => f.persona?.nombre ?? f.app.nombre;
  const correo = (f) => f.persona?.email ?? f.app.email;

  const estados = useMemo(
    () =>
      esquema
      ? [
          ['todas', 'Todas', () => true],
          ['activas', 'Activas', (f) => Boolean(f.app?.activo)],
          ['inactivas', 'Inactivas', (f) => Boolean(f.app && !f.app.activo)],
          ['sin-usuario', `Sin usuario en ${app.nombre}`, (f) => f.conAcceso && !f.app],
          ['sin-acceso', 'Sin acceso en el portal', (f) => !f.conAcceso && Boolean(f.app?.activo)],
          ...(sinUso ? [['sin-uso', textoSinUso, sinUsoDe]] : []),
        ]
      : [
          ['todas', 'Todas', () => true],
          ['activas', 'Activas', (f) => f.persona.activo],
          ['inactivas', 'Inactivas', (f) => !f.persona.activo],
          ['nunca', 'Nunca han entrado', (f) => !f.persona.ultimoLogin],
          ...(sinUso ? [['sin-uso', textoSinUso, sinUsoDe]] : []),
        ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [esquema, app.nombre, sinUso]
  );
  const gestionadas = filas.filter((f) => f.accesoId && gestor(f.persona));
  const vias = [
    ['directo', 'Acceso directo', (f) => Boolean(f.accesoId)],
    ['equipo', 'Por equipo', (f) => f.equipos.length > 0],
    ['sobra', 'También por equipo (sobra el directo)', (f) => Boolean(f.persona && sobranIds.has(f.persona.id))],
    ...(gestionadas.length
      ? [
        ['gestionadas', `Gestionadas por ${nombreGestor(gestor(gestionadas[0].persona))}`, (f) => Boolean(f.accesoId && gestor(f.persona))],
        ['manuales', 'Dadas a mano', (f) => Boolean(f.accesoId && !gestor(f.persona))],
      ]
      : []),
    ['sin-acceso', 'Sin acceso en el portal', (f) => !f.conAcceso],
  ];

  // Columnas ordenables (ver orden.jsx). Sin ordenar, la lista va por nombre.
  const columnas = {
    nombre: { valor: nombre, comparar: texto, inicial: 'asc' },
    // Directo, gestionado, por equipo y, al final, sin acceso en el portal.
    acceso: { valor: (f) => (!f.conAcceso ? 3 : !f.accesoId ? 2 : gestor(f.persona) ? 1 : 0), comparar: numero, inicial: 'asc' },
    rol: { valor: (f) => f.app?.roles.join(', ') || null, comparar: texto, inicial: 'asc' },
    estado: { valor: (f) => (esquema ? (f.app ? (f.app.activo ? 0 : 1) : 2) : f.persona.activo ? 0 : 1), comparar: numero, inicial: 'asc' },
    // En linea en esta app va primero; luego por la ultima vez que la uso.
    uso: {
      valor: (f) => {
        if (!f.persona) return null;
        if (enLinea(f.persona) && f.persona.ultimaAppId === app.id) return Number.MAX_SAFE_INTEGER;
        const uso = ix.usoDe(f.persona.id, app.id);
        return uso ? Date.parse(uso.ultima) : null;
      },
      comparar: numero,
      inicial: 'desc',
    },
  };
  const enc = useOrden(columnas, () => setPagina(1));

  const n = normalizar(q.trim());
  const fe = estados.find((e) => e[0] === estado)?.[2] ?? (() => true);
  const fv = vias.find((v) => v[0] === via)?.[2] ?? (() => true);
  const filtradas = ordenarLista(
    filas.filter((f) => fe(f) && fv(f) && (!rol || f.app?.roles.includes(rol)) && coincide(n, nombre(f), correo(f), ...(f.app?.roles ?? []))),
    columnas,
    enc.orden,
    (a, b) => texto(nombre(a), nombre(b))
  );

  if (conectada && admin.cargando && !admin.esquema) return <Cargando texto={`Cargando las personas de ${app.nombre}…`} />;

  const totalPaginas = Math.max(1, Math.ceil(filtradas.length / POR_PAGINA));
  const actual = Math.min(pagina, totalPaginas);
  const visibles = filtradas.slice((actual - 1) * POR_PAGINA, actual * POR_PAGINA);
  const elegidas = filas.filter((f) => seleccion.has(f.id));
  const paginaMarcada = visibles.length > 0 && visibles.every((f) => seleccion.has(f.id));
  const filtroMarcado = filtradas.length > 0 && filtradas.every((f) => seleccion.has(f.id));
  const cambiar = (fn) => (valor) => {
    fn(valor);
    setPagina(1);
  };
  const alternar = (id) =>
    setSeleccion((x) => {
      const n = new Set(x);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const alternarPagina = () =>
    setSeleccion((x) => {
      const n = new Set(x);
      for (const f of visibles) {
      if (paginaMarcada) n.delete(f.id);
      else n.add(f.id);
      }
      return n;
    });

  const sinUsuario = esquema ? filas.filter((f) => f.conAcceso && !f.app) : [];
  const inactivosConAcceso = esquema ? filas.filter((f) => f.conAcceso && f.app && !f.app.activo) : [];
  const sobranEnApp = esquema ? filas.filter((f) => !f.conAcceso && f.app?.activo) : [];
  // Personas inactivas en el portal con acceso directo dado a mano: se pueden quitar de una vez.
  const inactivas = filas.filter((f) => f.accesoId && !f.persona.activo && !gestor(f.persona)).map((f) => f.persona);
  const conDirecta = new Set(filas.filter((f) => f.accesoId).map((f) => f.persona.id));

  const recargarTodo = () => Promise.all([ix.recargar(), conectada ? admin.recargar() : null]);
  async function tras(promesa) {
    setError(null);
    try {
      await promesa;
      await recargarTodo();
    } catch (err) {
      setError(err.message);
    }
  }
  const desactivarVarias = (lista) =>
    tras(
      (async () => {
        for (const f of lista) await api.post(`/apps/${app.slug}/admin/usuarios/desactivar`, { email: f.app.email });
      })()
    );
  const reactivarVarias = (lista) =>
    tras(
      (async () => {
        for (const f of lista) await api.post(`/apps/${app.slug}/admin/usuarios/reactivar`, { email: f.app.email });
      })()
    );
  function quitarDirecto(u) {
    if (gestor(u)) setQuitandoGestionado(u);
    else tras(api.delete(`/accesos/${accesoDe(u)}`));
  }
  const cerrarLote = () => {
    setLote(null);
    setSeleccion(new Set());
  };
  // Clic en la fila (como en la pestaña Personas del admin): con la administracion conectada abre la vista de la persona en la
  // app; sin conectar, su ficha del portal.
  const abrir = (f) => (esquema ? setPanel({ tipo: 'fila', id: f.id }) : f.persona && !ix.delegado && abrirPersona(f.persona.id));

  async function elegirParaDar(p) {
    setDado(null);
    if (esquema) {
      setPanel({ tipo: 'editar', persona: p, usuarioApp: admin.usuarios.find((u) => u.email.toLowerCase() === p.email.toLowerCase()) ?? null, darAcceso: true });
      return;
    }
    setError(null);
    try {
      await api.post('/accesos', { appId: app.id, usuarioId: p.id });
      await ix.recargar();
      setDado(p);
    } catch (err) {
      setError(err.message);
    }
  }

  const accesoCelda = (f) => {
    if (!f.conAcceso) {
      return <Insignia tono="info">{!f.persona ? 'Sin cuenta en el portal' : !f.persona.activo ? 'Inactiva en el portal' : 'Sin acceso en el portal'}</Insignia>;
    }
    return (
      <span className={s.celdaAcceso}>
      {f.accesoId && (gestor(f.persona) ? <Insignia tono="info">Gestionado por {nombreGestor(gestor(f.persona))}</Insignia> : sobranIds.has(f.persona.id) ? <Insignia tono="aviso">Directo · sobra</Insignia> : <Insignia>Directo</Insignia>)}
      {f.equipos.map((e) => (
        <MiniEquipo key={e.id} equipo={e} tam={24} />
      ))}
      </span>
    );
  };
  const estadoCelda = (f) => {
    if (!esquema) return <span className={`${s.pildora} ${f.persona.activo ? s.pildoraOk : s.pildoraNeutra}`}>{f.persona.activo ? 'Activa' : 'Inactiva'}</span>;
    if (f.app) return <span className={`${s.pildora} ${f.app.activo ? s.pildoraOk : s.pildoraNeutra}`}>{f.app.activo ? 'Activa' : 'Inactiva'}</span>;
    return <span className={`${s.pildora} ${s.pildoraAviso}`}>Sin usuario</span>;
  };
  const usoCelda = (f) => {
    if (!f.persona) return <span className={s.ninguna}>—</span>;
    if (enLinea(f.persona) && f.persona.ultimaAppId === app.id) return <span className={`${s.pildora} ${s.pildoraOk}`}>En línea</span>;
    const uso = ix.usoDe(f.persona.id, app.id);
    if (!uso) return <span className={s.ninguna}>Sin uso registrado</span>;
    return (
      <span className={s.celdaUso}>
      {formatoRelativo(uso.ultima)}
      {uso.dias30 > 0 && (
        <span className={s.sub}>
          {uso.dias30} {uso.dias30 === 1 ? 'día' : 'días'} · {formatoMinutos(uso.minutos30)}
        </span>
      )}
      </span>
    );
  };
  const rolesConConteo = esquema ? esquema.roles.map((r) => [r.nombre, filas.filter((f) => f.app?.roles.includes(r.nombre)).length]) : [];
  const filaAbierta = panel?.tipo === 'fila' ? filas.find((f) => f.id === panel.id) ?? null : null;
  const conPanel = panel?.tipo === 'elegir' || panel?.tipo === 'editar' || Boolean(filaAbierta);
  const editable = (f) => Boolean(esquema && f.persona && f.conAcceso);

  const textoAcceso = (f) => {
    if (!f.conAcceso) return !f.persona ? 'Sin cuenta en el portal' : !f.persona.activo ? 'Inactiva en el portal' : 'Sin acceso en el portal';
    if (f.accesoId && gestor(f.persona)) return `Directo, gestionado por ${nombreGestor(gestor(f.persona))}`;
    if (f.accesoId) return sobranIds.has(f.persona.id) ? 'Directo y por equipo (el directo sobra)' : 'Directo';
    return 'Por equipo';
  };
  // Resumen de la persona en esta app, a la derecha de la vista de edicion: de donde le llega el acceso, su estado y uso, y
  // las acciones que antes iban en la fila (quitar el acceso directo; desactivar si no se puede editar).
  const resumen = (f) => (
    <section className={s.resumenApp} aria-label={`Resumen de ${nombre(f)} en ${app.nombre}`}>
      <div className={s.resumenAppPersona}>
        <Avatar nombre={nombre(f)} grande />
        <span>
          <strong>{nombre(f)}</strong>
          <span className={s.sub}>{correo(f)}</span>
          {f.persona && !ix.delegado && (
            <button type="button" className={s.enlaceBoton} onClick={() => abrirPersona(f.persona.id)}>
              Ver ficha en Personas <ExternalLink size={14} aria-hidden="true" />
            </button>
          )}
        </span>
      </div>
      <dl className={s.resumenAppDatos}>
        <div>
          <dt>Acceso en el portal</dt>
          <dd>{textoAcceso(f)}</dd>
        </div>
        <div>
          <dt>Equipos que se la dan</dt>
          <dd>
            {f.equipos.length ? (
              <span className={s.resumenAppEquipos}>
                {f.equipos.map((e) => (
                  <span key={e.id}>
                    <MiniEquipo equipo={e} tam={22} /> {e.nombre}
                  </span>
                ))}
              </span>
            ) : (
              'Ninguno'
            )}
          </dd>
        </div>
        {esquema && (
          <div>
            <dt>En {app.nombre}</dt>
            <dd>{estadoCelda(f)}</dd>
          </div>
        )}
        <div>
          <dt>Último uso</dt>
          <dd>{usoCelda(f)}</dd>
        </div>
      </dl>
      {!ix.soloLectura && (f.accesoId || (esquema && f.app?.activo && !editable(f))) && (
        <div className={s.resumenAppAcciones}>
          {f.accesoId && (
            <Button variante="secundario" icono={X} onClick={() => quitarDirecto(f.persona)}>
              Quitar acceso directo
            </Button>
          )}
          {esquema && f.app?.activo && !editable(f) && (
            <Button variante="secundario" icono={UserMinus} onClick={() => desactivarVarias([f])}>
              Desactivar en {app.nombre}
            </Button>
          )}
        </div>
      )}
      {f.equipos.length > 0 && <p className={s.sub}>{ix.delegado ? 'El acceso por equipo solo lo quita un administrador del portal.' : 'El acceso por equipo se quita desde el equipo o en la pestaña Acceso por equipos.'}</p>}
    </section>
  );

  // Lo que hay que atender, en una sola tarjeta como «Qué atender» de la Auditoria.
  const pendientes = [
    sinUsuario.length > 0 && [
      CircleAlert,
      `${sinUsuario.length} ${sinUsuario.length === 1 ? 'persona' : 'personas'} sin usuario en ${app.nombre}`,
      'Tienen acceso en el portal, pero no entran hasta tener un rol.',
      <Button key="b" variante="secundario" icono={ShieldCheck} onClick={() => setLote({ tipo: 'rol', filas: sinUsuario })}>Asignar rol</Button>,
    ],
    inactivosConAcceso.length > 0 && [
      UserMinus,
      `${inactivosConAcceso.length} ${inactivosConAcceso.length === 1 ? 'desactivada' : 'desactivadas'} en ${app.nombre}`,
      'Tienen acceso en el portal, pero su cuenta en la aplicación está desactivada.',
      <Button key="b" variante="secundario" onClick={() => cambiar(setEstado)('inactivas')}>Ver</Button>,
    ],
    filas.some(sinUsoDe) && [
      Clock,
      `${filas.filter(sinUsoDe).length} ${filas.filter(sinUsoDe).length === 1 ? 'persona no la ha usado' : 'personas no la han usado'} en ${sinUso.dias} ${sinUso.dias === 1 ? 'día' : 'días'}`,
      sinUso.dias < 30
        ? `Tienen acceso desde antes de que se empezara a medir el uso de ${app.nombre} y no la han abierto desde entonces. Si no la necesitan, quita el acceso.`
        : `Tienen acceso hace más de 30 días y no la han abierto en ese tiempo. Si no la necesitan, quita el acceso.`,
      <Button key="b" variante="secundario" onClick={() => cambiar(setEstado)('sin-uso')}>Ver</Button>,
    ],
    sobranEnApp.length > 0 && [
      UserX,
      `${sobranEnApp.length} ${sobranEnApp.length === 1 ? 'cuenta activa' : 'cuentas activas'} sin acceso en el portal`,
      `No pueden entrar a ${app.nombre}: conviene desactivarlas.`,
      <Button key="b" variante="secundario" onClick={() => desactivarVarias(sobranEnApp)}>Desactivarlas</Button>,
    ],
  ].filter(Boolean);

  return (
    <div className={s.personasApp}>
      {error && <Aviso>{error}</Aviso>}
      {conectada && admin.error && <Aviso>No se pudieron leer las cuentas de {app.nombre}: {admin.error}. Abajo solo se ve el acceso del portal.</Aviso>}
      {!conPanel && pendientes.length > 0 && (
        <section className={`${s.tarjeta} ${s.tarjetaPanel}`} aria-label={`Qué atender en ${app.nombre}`}>
          <div className={s.panelCabeza}>
            <h3 className={s.tarjetaTitulo}>Qué atender</h3>
            <span className={`${s.pildora} ${s.pildoraAviso}`}>
              {pendientes.length} {pendientes.length === 1 ? 'aviso' : 'avisos'}
            </span>
          </div>
          {pendientes.map(([Icono, titulo, detalle, boton]) => (
            <div key={titulo} className={`${s.aviso} ${s.avisoConBoton}`}>
              <span className={s.avisoIcono} aria-hidden="true">
                <Icono size={16} strokeWidth={1.8} />
              </span>
              <span className={s.avisoTexto}>
                <strong>{titulo}</strong>
                <span className={s.sub}>{detalle}</span>
              </span>
              {!ix.soloLectura && boton}
            </div>
          ))}
        </section>
      )}

      <div className={s.conPanel}>
        {!conPanel && (
        <div className={s.conPanelPrincipal}>
          <section aria-label={`Personas de ${app.nombre}`} className={s.tarjeta}>
            <div className={s.tarjetaCabeza}>
              <div>
                <h3 className={s.tarjetaTitulo}>Quién entra a {app.nombre}</h3>
                <p className={s.tarjetaSub}>{esquema ? `Acceso en el portal y usuario en ${app.nombre}, persona por persona.` : 'Acceso en el portal: directo o por un equipo.'}</p>
              </div>
              {!ix.soloLectura && (
              <span className={s.accionesCabeza}>
                {inactivas.length > 0 && (
                  <Button variante="secundario" icono={UserMinus} onClick={() => setLote({ tipo: 'quitar', personas: inactivas })}>
                    Quitar {inactivas.length} {inactivas.length === 1 ? 'inactiva' : 'inactivas'}
                  </Button>
                )}
                <Button variante="secundario" icono={ClipboardList} onClick={() => setLote({ tipo: 'agregar' })}>
                  Agregar varios
                </Button>
                <Button icono={UserPlus} onClick={() => { setDado(null); setPanel({ tipo: 'elegir' }); }}>
                  Dar acceso
                </Button>
              </span>
              )}
              <div className={`${s.filaCompleta} ${s.filtrosApp}`}>
                <label className={s.buscador}>
                  <Search size={16} aria-hidden="true" />
                  <input type="search" placeholder="Buscar por nombre, correo o rol…" value={q} onChange={(e) => cambiar(setQ)(e.target.value)} aria-label={`Buscar en las personas de ${app.nombre}`} />
                </label>
                {esquema && (
                  <label className={s.filtro}>
                    <span className={s.soloLectores}>Rol</span>
                    <select value={rol} onChange={(e) => cambiar(setRol)(e.target.value)} aria-label="Filtrar por rol">
                      <option value="">Todos los roles</option>
                      {rolesConConteo.map(([r, n]) => (
                        <option key={r} value={r}>
                          {r} ({n})
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <label className={s.filtro}>
                  <span className={s.soloLectores}>Acceso</span>
                  <select value={via} onChange={(e) => cambiar(setVia)(e.target.value)} aria-label="Filtrar por cómo tiene el acceso">
                    <option value="">Cualquier acceso</option>
                    {vias.map(([clave, texto, fn]) => (
                      <option key={clave} value={clave}>
                        {texto} ({filas.filter(fn).length})
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className={s.filaCompleta}>
                <div className={s.chips} role="group" aria-label={esquema ? `Estado en ${app.nombre}` : 'Estado en el portal'}>
                  {estados
                    .filter(([clave, , fn]) => clave === 'todas' || clave === estado || filas.some(fn))
                    .map(([clave, texto, fn]) => (
                      <button key={clave} type="button" className={s.chip} aria-pressed={estado === clave} onClick={() => cambiar(setEstado)(clave)}>
                        {texto} <span className={s.chipTotal}>{filas.filter(fn).length}</span>
                      </button>
                    ))}
                </div>
              </div>
            </div>

            {elegidas.length > 0 && !ix.soloLectura && (
              <div className={s.barraLote} role="region" aria-label="Acciones sobre las personas seleccionadas">
                <strong>
                  {elegidas.length} {elegidas.length === 1 ? 'seleccionada' : 'seleccionadas'}
                </strong>
                {!filtroMarcado && filtradas.length > visibles.length && (
                  <Button variante="secundario" onClick={() => setSeleccion((x) => new Set([...x, ...filtradas.map((f) => f.id)]))}>
                    Seleccionar las {filtradas.length}
                  </Button>
                )}
                {esquema && (
                  <Button variante="secundario" icono={ShieldCheck} disabled={!elegidas.some((f) => f.persona && f.conAcceso)} onClick={() => setLote({ tipo: 'rol', filas: elegidas.filter((f) => f.persona && f.conAcceso) })}>
                    Asignar rol
                  </Button>
                )}
                {esquema && (
                  <Button variante="secundario" icono={UserMinus} disabled={!elegidas.some((f) => f.app?.activo)} onClick={() => desactivarVarias(elegidas.filter((f) => f.app?.activo))}>
                    Desactivar en {app.nombre}
                  </Button>
                )}
                {esquema && elegidas.some((f) => f.app && !f.app.activo && f.conAcceso) && (
                  <Button variante="secundario" icono={UserCheck} onClick={() => reactivarVarias(elegidas.filter((f) => f.app && !f.app.activo && f.conAcceso))}>
                    Reactivar en {app.nombre}
                  </Button>
                )}
                <Button variante="secundario" icono={X} disabled={!elegidas.some((f) => f.accesoId)} onClick={() => setLote({ tipo: 'quitar', personas: elegidas.filter((f) => f.accesoId).map((f) => f.persona) })}>
                  Quitar acceso
                </Button>
                {!ix.delegado && (
                  <Button variante="secundario" icono={Users} disabled={!elegidas.some((f) => f.accesoId)} onClick={() => setLote({ tipo: 'equipo', personas: elegidas.filter((f) => f.accesoId).map((f) => f.persona) })}>
                    Pasar a un equipo
                  </Button>
                )}
                <Button variante="secundario" icono={X} onClick={() => setSeleccion(new Set())}>
                  Quitar selección
                </Button>
              </div>
            )}

            <div className={s.tablaCaja}>
              <table className={`${s.tabla} ${s.tablaApp}`}>
                <thead>
                  <tr>
                    <th scope="col" className={s.celdaMarca}>
                      <input type="checkbox" checked={paginaMarcada} onChange={alternarPagina} disabled={!visibles.length} aria-label="Seleccionar las personas de esta página" />
                    </th>
                    <Encabezado clave="nombre" {...enc}>Persona</Encabezado>
                    <Encabezado clave="acceso" {...enc}>Acceso</Encabezado>
                    {esquema && <Encabezado clave="rol" {...enc}>{esquema.rolMultiple ? 'Roles' : 'Rol'}</Encabezado>}
                    <Encabezado clave="estado" {...enc}>{esquema ? `En ${app.nombre}` : 'En el portal'}</Encabezado>
                    <Encabezado clave="uso" {...enc} title="Última vez que la usó; debajo, días y tiempo de uso en los últimos 30 días">Último uso</Encabezado>
                    <th scope="col">
                      <span className={s.soloLectores}>Abrir</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {visibles.map((f) => {
                    const apagada = esquema ? Boolean(f.app && !f.app.activo) || !f.conAcceso : !f.persona.activo;
                    return (
                      <tr key={f.id} className={`${s.filaAbrible} ${apagada ? s.filaApagada : ''} ${seleccion.has(f.id) ? s.filaMarcada : ''}`} onClick={() => abrir(f)}>
                        <td className={s.celdaMarca} onClick={(e) => e.stopPropagation()}>
                          <input type="checkbox" checked={seleccion.has(f.id)} onChange={() => alternar(f.id)} aria-label={`Seleccionar a ${nombre(f)}`} />
                        </td>
                        <td>
                          <div className={s.personaCelda}>
                            <Avatar nombre={nombre(f)} apagado={apagada} />
                            <span>
                              {f.persona || esquema ? (
                                <button
                                  type="button"
                                  className={s.nombreBoton}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    abrir(f);
                                  }}
                                >
                                  {nombre(f)}
                                </button>
                              ) : (
                                <strong>{nombre(f)}</strong>
                              )}
                              <span className={s.sub}>{correo(f)}</span>
                            </span>
                          </div>
                        </td>
                        <td>{accesoCelda(f)}</td>
                        {esquema && (
                          <td>
                            {f.app?.roles.length ? (
                              <span className={s.insignias}>
                                {f.app.roles.map((r) => (
                                  <Insignia key={r} tono={esquema.roles.find((x) => x.nombre === r)?.es_admin ? 'aviso' : 'neutro'}>{r}</Insignia>
                                ))}
                              </span>
                            ) : (
                              <span className={s.ninguna}>Sin rol</span>
                            )}
                          </td>
                        )}
                        <td>{estadoCelda(f)}</td>
                        <td>{usoCelda(f)}</td>
                        <td className={s.celdaFlecha}>
                          <ChevronRight size={18} aria-hidden="true" />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {visibles.length === 0 && (
                <p className={s.vacio}>{filas.length ? 'Nadie coincide con la búsqueda o los filtros.' : `Nadie tiene acceso a ${app.nombre} todavía. Usa «Dar acceso» o dáselo a un equipo.`}</p>
              )}
            </div>

            {filtradas.length > 0 && (
              <nav className={s.tarjetaPie} aria-label={`Páginas de las personas de ${app.nombre}`}>
                <span aria-live="polite">
                  Mostrando {(actual - 1) * POR_PAGINA + 1}–{(actual - 1) * POR_PAGINA + visibles.length} de {filtradas.length} {filtradas.length === 1 ? 'persona' : 'personas'}
                </span>
                {totalPaginas > 1 && (
                  <div className={s.paginas}>
                    <Button variante="secundario" icono={ChevronLeft} disabled={actual === 1} onClick={() => setPagina(actual - 1)} aria-label="Página anterior" />
                    <span className={s.paginaTexto}>
                      Página {actual} de {totalPaginas}
                    </span>
                    <Button variante="secundario" icono={ChevronRight} disabled={actual === totalPaginas} onClick={() => setPagina(actual + 1)} aria-label="Página siguiente" />
                  </div>
                )}
              </nav>
            )}
          </section>
          {esquema && (
            <p className={s.sub}>
              Quien recibe {app.nombre} por un equipo o con «Agregar varios» queda sin usuario: créalo abriendo su fila o con «Asignar rol». Quien pierde el acceso queda desactivado en {app.nombre} y sale de esta lista; si lo recupera, vuelve con sus roles.
            </p>
          )}
        </div>
        )}

        {panel?.tipo === 'elegir' && (
          <PanelLateral
            titulo={`Dar acceso a ${app.nombre}`}
            descripcion={esquema ? `Elige a la persona; después eliges su rol en ${app.nombre}.` : 'Elige a la persona: recibe el acceso al instante.'}
            icono={UserPlus}
            onCerrar={() => setPanel(null)}
            pie={
              <>
                <Button variante="secundario" icono={ClipboardList} onClick={() => { setPanel(null); setLote({ tipo: 'agregar' }); }}>
                  Pegar varios correos
                </Button>
                <span className={s.empujarDerecha} />
                <Button variante="secundario" onClick={() => setPanel(null)}>Cerrar</Button>
              </>
            }
          >
            <div className={s.formulario}>
              {dado && <Aviso tipo="ok">{dado.nombre} ya tiene {app.nombre}. Puedes elegir a alguien más.</Aviso>}
              <BuscarPersona
                personas={ix.datos?.usuarios ?? []}
                excluir={conDirecta}
                etiqueta={`Buscar persona para dar acceso a ${app.nombre}`}
                placeholder="Nombre o correo…"
                icono={UserPlus}
                onElegir={elegirParaDar}
              />
              {!ix.delegado && <p className={s.sub}>Si muchas personas deben entrar, es mejor dar {app.nombre} a su equipo (pestaña Acceso por equipos).</p>}
            </div>
          </PanelLateral>
        )}
        {panel?.tipo === 'editar' && esquema && (
          <EditorPersonaApp
            key={`${panel.persona.id}-${panel.darAcceso}`}
            app={app}
            esquema={esquema}
            persona={panel.persona}
            usuarioApp={panel.usuarioApp}
            darAcceso={panel.darAcceso}
            resumen={resumen(filas.find((f) => f.persona?.id === panel.persona.id) ?? { id: 'nueva', persona: panel.persona, app: panel.usuarioApp, conAcceso: false, accesoId: null, equipos: [] })}
            onCerrar={() => setPanel(null)}
            onGuardado={recargarTodo}
          />
        )}
        {filaAbierta && editable(filaAbierta) && (
          <EditorPersonaApp
            key={filaAbierta.id}
            app={app}
            esquema={esquema}
            persona={filaAbierta.persona}
            usuarioApp={filaAbierta.app}
            resumen={resumen(filaAbierta)}
            onCerrar={() => setPanel(null)}
            onGuardado={recargarTodo}
          />
        )}
        {filaAbierta && !editable(filaAbierta) && (
          <PanelLateral
            titulo={`${nombre(filaAbierta)} en ${app.nombre}`}
            descripcion={correo(filaAbierta)}
            icono={UserX}
            onCerrar={() => setPanel(null)}
            resumen={resumen(filaAbierta)}
            pie={<Button variante="secundario" onClick={() => setPanel(null)}>Volver a la lista</Button>}
          >
            <Aviso tipo="info">
              {!filaAbierta.persona
                ? `Esta cuenta de ${app.nombre} no corresponde a nadie del portal: no puede entrar. Si no se usa, desactívala.`
                : `${nombre(filaAbierta)} no tiene acceso a ${app.nombre} en el portal, así que no puede entrar. Para editar su rol, dale acceso primero.`}
            </Aviso>
          </PanelLateral>
        )}
      </div>

      {lote?.tipo === 'rol' && <RolParaVarias app={app} esquema={esquema} personas={lote.filas} onCerrar={cerrarLote} onGuardado={admin.recargar} />}
      {lote?.tipo === 'quitar' && <QuitarDirectos app={app} personas={lote.personas} onCerrar={cerrarLote} onHecho={() => conectada && admin.recargar()} />}
      {lote?.tipo === 'equipo' && <PasarAEquipo app={app} personas={lote.personas} onCerrar={cerrarLote} onHecho={() => conectada && admin.recargar()} />}
      {lote?.tipo === 'agregar' && (
        <AgregarVarios
          titulo={`Dar ${app.nombre} a varias personas`}
          yaEstan={conDirecta}
          boton="Dar acceso"
          onAgregar={async (nuevas) => {
            for (const p of nuevas) await api.post('/accesos', { appId: app.id, usuarioId: p.id });
          }}
          alTerminar={() => conectada && admin.recargar()}
          onCerrar={cerrarLote}
        />
      )}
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
    </div>
  );
}

const mismos = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const ordenados = (lista) => [...lista].sort();

// Editor de un rol (o de uno nuevo, con `rol` null) a la derecha de la lista de roles.
function EditorRol({ app, esquema, rol, onGuardado, onBorrado, onCancelar }) {
  const [nombre, setNombre] = useState(rol?.nombre ?? '');
  const [permisos, setPermisos] = useState(rol?.permisos ?? []);
  const [campos, setCampos] = useState(() => ({ ...(rol?.campos ?? {}) }));
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState(null);
  const [confirmarBorrar, setConfirmarBorrar] = useState(false);

  async function guardar() {
    setGuardando(true);
    setError(null);
    try {
      const cuerpo = { nombre: nombre.trim(), permisos, ...(esquema.rolCampos.length > 0 && { campos }) };
      if (rol) await api.put(`/apps/${app.slug}/admin/roles/${encodeURIComponent(rol.nombre)}`, cuerpo);
      else await api.post(`/apps/${app.slug}/admin/roles`, cuerpo);
      await onGuardado(cuerpo.nombre);
      setGuardando(false);
    } catch (err) {
      setError(err.message);
      setGuardando(false);
    }
  }

  async function borrar() {
    setGuardando(true);
    setError(null);
    try {
      await api.delete(`/apps/${app.slug}/admin/roles/${encodeURIComponent(rol.nombre)}`);
      setConfirmarBorrar(false);
      await onBorrado();
    } catch (err) {
      setError(err.message);
      setGuardando(false);
      setConfirmarBorrar(false);
    }
  }

  const descartar = () => {
    setNombre(rol?.nombre ?? '');
    setPermisos(rol?.permisos ?? []);
    setCampos({ ...(rol?.campos ?? {}) });
    setError(null);
  };
  const cambiado = !rol || nombre !== rol.nombre || !mismos(ordenados(permisos), ordenados(rol.permisos)) || !mismos(campos, rol.campos ?? {});
  const soloLectura = Boolean(rol?.protegido) || esquema.rolesEditables === false;
  const bloqueoBorrar = soloLectura ? 'Este rol está protegido en la aplicación.' : rol?.es_admin ? 'El rol de administrador no se puede eliminar.' : rol?.total_usuarios ? `Lo tienen ${rol.total_usuarios} ${rol.total_usuarios === 1 ? 'persona' : 'personas'}: quítaselo primero.` : null;
  return (
    <section className={s.rolEditor} aria-label={rol ? `Rol ${rol.nombre}` : `Nuevo rol en ${app.nombre}`}>
      <header className={s.rolEditorCabeza}>
        <span className={s.panelLateralIcono} aria-hidden="true">
          {soloLectura ? <Lock size={20} strokeWidth={2} /> : <KeyRound size={20} strokeWidth={2} />}
        </span>
        <div className={s.panelLateralTitulos}>
          <h3>{rol ? rol.nombre : `Nuevo rol en ${app.nombre}`}</h3>
          <p>{rol ? `${rol.total_usuarios} ${rol.total_usuarios === 1 ? 'persona lo tiene' : 'personas lo tienen'}` : 'Ponle un nombre y marca lo que puede hacer.'}</p>
        </div>
        <span className={s.insignias}>
          {rol?.es_admin && <Insignia tono="aviso">Administrador</Insignia>}
          {rol?.protegido && <Insignia tono="info" icono={Lock}>Protegido</Insignia>}
        </span>
      </header>
      <div className={s.rolEditorCuerpo}>
        {error && <Aviso>{error}</Aviso>}
        {soloLectura && (
          <Aviso tipo="info">
            {esquema.rolesEditables === false
              ? `${app.nombre} tiene roles fijos: se asignan a cada persona, pero no se crean ni se editan.`
              : `${app.nombre} protege este rol: lo usa por su nombre, así que no se renombra, no se borra y sus funcionalidades no se cambian desde aquí.`}
          </Aviso>
        )}
        {rol?.descripcion && <p className={s.sub}>{rol.descripcion}</p>}
        {rol?.es_admin && <Aviso tipo="info">Rol de administrador de {app.nombre}: tiene todas las funcionalidades sin importar las casillas.</Aviso>}
        <fieldset disabled={soloLectura} className={s.opciones}>
          <div className={s.rolEditorNombre}>
            <Campo etiqueta="Nombre" ayuda={rol?.total_usuarios ? 'Al renombrarlo, quienes lo tienen lo conservan con el nombre nuevo.' : undefined}>
              {(id, aria) => <input id={id} {...aria} type="text" value={nombre} maxLength={100} onChange={(e) => setNombre(e.target.value)} autoFocus={!rol} />}
            </Campo>
          </div>
          {esquema.rolCampos.map((c) => (
            <CampoPropio key={c.clave} app={app} campo={c} valor={campos[c.clave]} onCambiar={(v) => setCampos((x) => ({ ...x, [c.clave]: v }))} />
          ))}
          {esquema.funcionalidades.length > 0 && <ListaFuncionalidades leyenda="Funcionalidades" funcionalidades={esquema.funcionalidades} marcadas={permisos} onCambiar={setPermisos} />}
        </fieldset>
      </div>
      {!soloLectura && (
        <footer className={s.rolEditorPie}>
          {rol && (
            <Button variante="peligro" icono={Trash2} disabled={Boolean(bloqueoBorrar) || guardando} title={bloqueoBorrar ?? undefined} onClick={() => setConfirmarBorrar(true)}>
              Eliminar
            </Button>
          )}
          {rol && bloqueoBorrar && <span className={s.sub}>{bloqueoBorrar}</span>}
          <span className={s.empujarDerecha} />
          {rol ? (
            <Button variante="secundario" disabled={!cambiado || guardando} onClick={descartar}>Descartar cambios</Button>
          ) : (
            <Button variante="secundario" onClick={onCancelar}>Cancelar</Button>
          )}
          <Button cargando={guardando} disabled={!nombre.trim() || !cambiado} onClick={guardar}>{rol ? 'Guardar cambios' : 'Crear rol'}</Button>
        </footer>
      )}
      {confirmarBorrar && (
        <Modal
          abierto
          onCerrar={() => setConfirmarBorrar(false)}
          icono={Trash2}
          tono="peligro"
          titulo={`Eliminar el rol ${rol.nombre}`}
          descripcion={`Se borra de ${app.nombre}. No se puede deshacer.`}
          pie={
            <>
              <Button variante="secundario" onClick={() => setConfirmarBorrar(false)}>Cancelar</Button>
              <Button variante="peligro" cargando={guardando} onClick={borrar}>Eliminar</Button>
            </>
          }
        >
          <p>Nadie lo tiene asignado.</p>
        </Modal>
      )}
    </section>
  );
}

const NUEVO = Symbol('nuevo rol');

// Pestaña "Roles": a la izquierda los roles de la app con cuantas personas los tienen; a la derecha, el editor del elegido.
export function RolesDeApp({ app, admin }) {
  const [elegido, setElegido] = useState(null); // nombre del rol | NUEVO (null: el primero)
  if (admin.cargando && !admin.esquema) return <Cargando texto={`Cargando los roles de ${app.nombre}…`} />;
  if (admin.error && !admin.esquema) return <Aviso>{admin.error}</Aviso>;
  const { esquema } = admin;
  const editables = esquema.rolesEditables !== false;
  const actual = elegido === NUEVO ? null : esquema.roles.find((r) => r.nombre === elegido) ?? esquema.roles[0] ?? null;
  const creando = elegido === NUEVO;

  return (
    <div className={s.roles}>
      <section className={s.rolesLista} aria-label={`Roles de ${app.nombre}`}>
        <div className={s.rolesListaCabeza}>
          <h3>
            Roles <span className={s.chipTotal}>{esquema.roles.length}</span>
          </h3>
          {editables && (
            <Button variante="secundario" icono={Plus} onClick={() => setElegido(NUEVO)} disabled={creando}>
              Nuevo rol
            </Button>
          )}
        </div>
        {!editables && <p className={s.rolesListaNota}>Roles fijos: se asignan, pero no se crean ni se editan.</p>}
        <ul className={s.rolesItems}>
          {creando && (
            <li>
              <span className={`${s.rolItem} ${s.rolItemNuevo}`} aria-current="true">
                <span className={s.rolItemTexto}>
                  <strong>Nuevo rol</strong>
                  <span className={s.sub}>Sin guardar</span>
                </span>
              </span>
            </li>
          )}
          {esquema.roles.map((r) => (
            <li key={r.nombre}>
              <button type="button" className={s.rolItem} aria-current={!creando && actual?.nombre === r.nombre ? 'true' : undefined} onClick={() => setElegido(r.nombre)}>
                <span className={s.rolItemTexto}>
                  <strong>{r.nombre}</strong>
                  <span className={s.sub}>
                    {r.total_usuarios} {r.total_usuarios === 1 ? 'persona' : 'personas'}
                    {!r.es_admin && esquema.funcionalidades.length > 0 && ` · ${r.permisos.length} de ${esquema.funcionalidades.length} funcionalidades`}
                  </span>
                </span>
                <span className={s.rolItemMarcas}>
                  {r.es_admin && <Insignia tono="aviso">Admin</Insignia>}
                  {r.protegido && (
                    <span className={s.rolCandado} title="Protegido" aria-label="Protegido" role="img">
                      <Lock size={14} strokeWidth={2.2} aria-hidden="true" />
                    </span>
                  )}
                </span>
              </button>
            </li>
          ))}
        </ul>
        {esquema.roles.length === 0 && !creando && <p className={s.rolesListaNota}>{app.nombre} no tiene roles todavía.</p>}
      </section>

      {creando || actual ? (
        <EditorRol
          key={creando ? 'nuevo' : actual.nombre}
          app={app}
          esquema={esquema}
          rol={creando ? null : actual}
          onGuardado={async (nombre) => {
            await admin.recargar();
            setElegido(nombre);
          }}
          onBorrado={async () => {
            await admin.recargar();
            setElegido(null);
          }}
          onCancelar={() => setElegido(null)}
        />
      ) : (
        <p className={s.vacio}>Crea el primer rol con «Nuevo rol».</p>
      )}
    </div>
  );
}
