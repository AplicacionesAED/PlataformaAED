import { useCallback, useEffect, useMemo, useState } from 'react';
import { CircleAlert, KeyRound, Pencil, Plus, ShieldCheck, Trash2, UserCheck, UserMinus, UserPlus } from 'lucide-react';
import { api } from '../api/client.js';
import { Aviso, Button, Campo, Cargando, Insignia, Modal } from '../components/ui.jsx';
import ListaPaginada from './ListaPaginada.jsx';
import { useAbrirPersona, useDatos } from './datos.jsx';
import { Avatar } from './colores.jsx';
import s from './Admin.module.css';

// Administracion de usuarios y roles DENTRO de cada app (los datos viven en la app; el portal los lee y escribe por
// /portal/api/apps/:slug/admin, ver docs/ADMIN-CENTRALIZADA.md). La ficha de la aplicacion usa estas piezas.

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

// Casillas de funcionalidades agrupadas (rol o funcionalidades adicionales de una persona).
function ListaFuncionalidades({ funcionalidades, marcadas, onCambiar, heredadas = new Set(), leyenda }) {
  const alternar = (clave) => onCambiar(marcadas.includes(clave) ? marcadas.filter((c) => c !== clave) : [...marcadas, clave]);
  return (
    <fieldset className={s.opciones}>
      <legend>{leyenda}</legend>
      {grupos(funcionalidades).map(([grupo, lista]) => (
        <div key={grupo || 'general'} className={s.opcionesGrupo}>
          {grupo && <h4>{grupo}</h4>}
          {lista.map((f) => (
            <label key={f.clave} className={s.opcion}>
              <input type="checkbox" checked={heredadas.has(f.clave) || marcadas.includes(f.clave)} disabled={heredadas.has(f.clave)} onChange={() => alternar(f.clave)} />
              <span>
                {f.nombre}
                {heredadas.has(f.clave) && <span className={s.sub}>Ya la tiene por su rol</span>}
                {f.descripcion && <span className={s.sub}>{f.descripcion}</span>}
              </span>
            </label>
          ))}
        </div>
      ))}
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

// Crear o editar a una persona DENTRO de la app. `persona` es la del portal; `usuarioApp`, la de la app (si ya existe).
// Con `darAcceso` el portal ademas le da la app (acceso directo) al guardar.
export function EditorPersonaApp({ app, esquema, persona, usuarioApp, darAcceso = false, onCerrar, onGuardado }) {
  const rolesValidos = new Set(esquema.roles.map((r) => r.nombre));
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
        ...(esquema.funcionalidadesPorPersona && { funcionalidades_adicionales: adicionales.filter((a) => !heredadas.has(a)) }),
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
    <Modal
      abierto
      onCerrar={onCerrar}
      titulo={titulo}
      descripcion={persona.email}
      icono={darAcceso || !usuarioApp ? UserPlus : Pencil}
      ancho={560}
      pie={
        <>
          <Button variante="secundario" onClick={onCerrar}>Cancelar</Button>
          <Button cargando={guardando} disabled={!puedeGuardar} onClick={guardar}>{darAcceso ? 'Dar acceso' : 'Guardar'}</Button>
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
        {esquema.funcionalidadesPorPersona && (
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
            <input type="checkbox" checked={activo} onChange={(e) => setActivo(e.target.checked)} />
            <span>
              Activa en {app.nombre}
              <span className={s.sub}>Desactivarla aquí no le quita el acceso en el portal; para eso usa la pestaña Acceso.</span>
            </span>
          </label>
        )}
      </div>
    </Modal>
  );
}

// Asignar el mismo rol a varias personas a la vez (las crea en la app si no existian).
function RolParaVarias({ app, esquema, personas, onCerrar, onGuardado }) {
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
              {esquema.roles.map((r) => (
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

// Pestaña "Personas en la app": cruza quien entra por el portal con las cuentas de la app.
export function PersonasEnApp({ app, admin }) {
  const ix = useDatos();
  const abrirPersona = useAbrirPersona();
  const [editando, setEditando] = useState(null); // fila
  const [lote, setLote] = useState(null); // filas para asignar rol
  const [error, setError] = useState(null);

  const filas = useMemo(() => {
    const porCorreo = new Map(admin.usuarios.map((u) => [u.email.toLowerCase(), u]));
    const usuarios = ix.datos?.usuarios ?? [];
    const delPortal = new Map(usuarios.map((u) => [u.email.toLowerCase(), u]));
    const lista = usuarios
      .filter((u) => u.activo && ix.origenes(u).has(app.id))
      .map((u) => ({ id: `p${u.id}`, persona: u, app: porCorreo.get(u.email.toLowerCase()) ?? null, conAcceso: true }));
    admin.usuarios.forEach((a) => {
      const p = delPortal.get(a.email.toLowerCase());
      if (p && p.activo && ix.origenes(p).has(app.id)) return;
      lista.push({ id: `a${a.email}`, persona: p ?? null, app: a, conAcceso: false });
    });
    return lista.sort((x, y) => (x.persona?.nombre ?? x.app.nombre).localeCompare(y.persona?.nombre ?? y.app.nombre, 'es'));
  }, [admin.usuarios, ix, app.id]);

  const sinUsuario = filas.filter((f) => f.conAcceso && !f.app);
  const inactivosConAcceso = filas.filter((f) => f.conAcceso && f.app && !f.app.activo);
  const sobranEnApp = filas.filter((f) => !f.conAcceso && f.app.activo);

  const filtros = useMemo(
    () => [
      { clave: 'sin-usuario', nombre: `Sin usuario en ${app.nombre}`, fn: (f) => f.conAcceso && !f.app },
      { clave: 'sin-acceso', nombre: 'Sin acceso en el portal', fn: (f) => !f.conAcceso && f.app.activo },
      { clave: 'inactivos', nombre: `Inactivas en ${app.nombre}`, fn: (f) => f.app && !f.app.activo },
      ...(admin.esquema?.roles ?? []).map((r) => ({ clave: `rol-${r.nombre}`, nombre: r.nombre, fn: (f) => Boolean(f.app?.activo && f.app.roles.includes(r.nombre)) })),
    ],
    [admin.esquema, app.nombre]
  );

  async function desactivarVarias(lista) {
    setError(null);
    try {
      for (const f of lista) await api.post(`/apps/${app.slug}/admin/usuarios/desactivar`, { email: f.app.email });
      await admin.recargar();
    } catch (err) {
      setError(err.message);
    }
  }

  async function reactivar(f) {
    setError(null);
    try {
      await api.post(`/apps/${app.slug}/admin/usuarios/reactivar`, { email: f.app.email });
      await admin.recargar();
    } catch (err) {
      setError(err.message);
    }
  }

  if (admin.cargando && !admin.esquema) return <Cargando />;
  if (admin.error && !admin.esquema) return <Aviso>{admin.error}</Aviso>;
  const nombre = (f) => f.persona?.nombre ?? f.app.nombre;
  const correo = (f) => f.persona?.email ?? f.app.email;

  return (
    <section className={s.fichaSeccion} aria-labelledby="app-cuentas">
      <div className={s.fichaSeccionCabecera}>
        <h3 id="app-cuentas">Personas en {app.nombre}</h3>
      </div>
      {error && <Aviso>{error}</Aviso>}
      {admin.error && <Aviso>{admin.error}</Aviso>}
      {sinUsuario.length > 0 && (
        <div className={s.avisoAccion}>
          <CircleAlert size={18} aria-hidden="true" />
          <p>
            <strong>{sinUsuario.length}</strong> {sinUsuario.length === 1 ? 'persona tiene' : 'personas tienen'} acceso en el portal pero no {sinUsuario.length === 1 ? 'existe' : 'existen'} en {app.nombre}: no {sinUsuario.length === 1 ? 'puede' : 'pueden'} entrar hasta tener un rol.
          </p>
          <Button variante="secundario" icono={ShieldCheck} onClick={() => setLote(sinUsuario)}>Asignar rol</Button>
        </div>
      )}
      {inactivosConAcceso.length > 0 && (
        <div className={s.avisoAccion}>
          <CircleAlert size={18} aria-hidden="true" />
          <p>
            <strong>{inactivosConAcceso.length}</strong> con acceso en el portal {inactivosConAcceso.length === 1 ? 'está desactivada' : 'están desactivadas'} en {app.nombre}.
          </p>
        </div>
      )}
      {sobranEnApp.length > 0 && (
        <div className={s.avisoAccion}>
          <UserMinus size={18} aria-hidden="true" />
          <p>
            <strong>{sobranEnApp.length}</strong> {sobranEnApp.length === 1 ? 'cuenta sigue activa' : 'cuentas siguen activas'} en {app.nombre} sin acceso en el portal (no pueden entrar).
          </p>
          <Button variante="secundario" onClick={() => desactivarVarias(sobranEnApp)}>Desactivarlas</Button>
        </div>
      )}
      <ListaPaginada
        items={filas}
        etiqueta={`las personas de ${app.nombre}`}
        vacio={`Nadie tiene acceso a ${app.nombre} ni cuenta en ella.`}
        textoDe={(f) => `${nombre(f)} ${correo(f)} ${(f.app?.roles ?? []).join(' ')}`}
        filtros={filtros}
        claseDe={(f) => (f.app && !f.app.activo ? s.inactiva : '')}
        acciones={(sel) => (
          <>
            <Button variante="secundario" icono={ShieldCheck} disabled={!sel.some((f) => f.persona && f.conAcceso)} onClick={() => setLote(sel.filter((f) => f.persona && f.conAcceso))}>
              Asignar rol
            </Button>
            <Button variante="secundario" icono={UserMinus} disabled={!sel.some((f) => f.app?.activo)} onClick={() => desactivarVarias(sel.filter((f) => f.app?.activo))}>
              Desactivar en {app.nombre}
            </Button>
          </>
        )}
        renderItem={(f) => (
          <>
            <div className={s.personaCelda}>
              <Avatar nombre={nombre(f)} />
              <span>
                {f.persona ? (
                  <button type="button" className={s.nombreBoton} onClick={() => abrirPersona(f.persona.id)}>{nombre(f)}</button>
                ) : (
                  <strong>{nombre(f)}</strong>
                )}
                <span className={s.sub}>{correo(f)}</span>
              </span>
            </div>
            <span className={s.filaMarcas}>
              {f.app?.roles.map((r) => (
                <Insignia key={r} tono={admin.esquema.roles.find((x) => x.nombre === r)?.es_admin ? 'aviso' : 'neutro'}>{r}</Insignia>
              ))}
              {f.conAcceso && !f.app && <Insignia tono="aviso">Sin usuario en {app.nombre}</Insignia>}
              {f.app && !f.app.activo && <Insignia>Inactiva en {app.nombre}</Insignia>}
              {!f.conAcceso && !f.persona && <Insignia tono="info">Sin cuenta en el portal</Insignia>}
              {!f.conAcceso && f.persona && <Insignia tono="info">Sin acceso en el portal</Insignia>}
              {f.conAcceso && f.app && !f.app.activo && (
                <Button variante="secundario" icono={UserCheck} onClick={() => reactivar(f)}>Reactivar</Button>
              )}
              {f.persona && f.conAcceso && (
                <Button variante="secundario" icono={f.app ? Pencil : UserPlus} onClick={() => setEditando(f)}>
                  {f.app ? 'Editar' : 'Crear'}
                </Button>
              )}
            </span>
          </>
        )}
      />
      {editando && (
        <EditorPersonaApp app={app} esquema={admin.esquema} persona={editando.persona} usuarioApp={editando.app} onCerrar={() => setEditando(null)} onGuardado={admin.recargar} />
      )}
      {lote && <RolParaVarias app={app} esquema={admin.esquema} personas={lote} onCerrar={() => setLote(null)} onGuardado={admin.recargar} />}
    </section>
  );
}

function EditorRol({ app, esquema, rol, onCerrar, onGuardado }) {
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
      await onGuardado();
      onCerrar();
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
      await onGuardado();
      onCerrar();
    } catch (err) {
      setError(err.message);
      setGuardando(false);
      setConfirmarBorrar(false);
    }
  }

  const soloLectura = Boolean(rol?.protegido) || esquema.rolesEditables === false;
  const bloqueoBorrar = soloLectura ? 'Este rol está protegido en la aplicación.' : rol?.es_admin ? 'El rol de administrador no se puede eliminar.' : rol?.total_usuarios ? `Lo tienen ${rol.total_usuarios} ${rol.total_usuarios === 1 ? 'cuenta' : 'cuentas'}: quítaselo primero.` : null;
  return (
    <Modal
      abierto
      onCerrar={onCerrar}
      titulo={rol ? `Rol ${rol.nombre}` : `Nuevo rol en ${app.nombre}`}
      icono={KeyRound}
      ancho={620}
      lateral
      pie={
        <>
          {rol && !soloLectura && (
            <Button variante="peligro" icono={Trash2} disabled={Boolean(bloqueoBorrar) || guardando} title={bloqueoBorrar ?? undefined} onClick={() => setConfirmarBorrar(true)}>
              Eliminar
            </Button>
          )}
          <span className={s.empujarDerecha} />
          <Button variante="secundario" onClick={onCerrar}>{soloLectura ? 'Cerrar' : 'Cancelar'}</Button>
          {!soloLectura && <Button cargando={guardando} disabled={!nombre.trim()} onClick={guardar}>Guardar</Button>}
        </>
      }
    >
      <div className={s.formulario}>
        {error && <Aviso>{error}</Aviso>}
        {soloLectura && <Aviso tipo="info">{app.nombre} protege este rol: lo usa por su nombre, así que no se renombra, no se borra y sus funcionalidades no se cambian desde aquí.</Aviso>}
        {rol?.descripcion && <p className={s.sub}>{rol.descripcion}</p>}
        {rol?.es_admin && <Aviso tipo="info">Rol de administrador de {app.nombre}: tiene todas las funcionalidades sin importar las casillas.</Aviso>}
        {bloqueoBorrar && rol && !rol.es_admin && !soloLectura && <p className={s.sub}>{bloqueoBorrar}</p>}
        <fieldset disabled={soloLectura} className={s.opciones}>
        <Campo etiqueta="Nombre" ayuda={rol?.total_usuarios ? 'Al renombrarlo, quienes lo tienen lo conservan con el nombre nuevo.' : undefined}>
          {(id, aria) => <input id={id} {...aria} type="text" value={nombre} maxLength={100} onChange={(e) => setNombre(e.target.value)} data-autofocus />}
        </Campo>
        {esquema.rolCampos.map((c) => (
          <CampoPropio key={c.clave} app={app} campo={c} valor={campos[c.clave]} onCambiar={(v) => setCampos((x) => ({ ...x, [c.clave]: v }))} />
        ))}
        {esquema.funcionalidades.length > 0 && <ListaFuncionalidades leyenda="Funcionalidades" funcionalidades={esquema.funcionalidades} marcadas={permisos} onCambiar={setPermisos} />}
        </fieldset>
      </div>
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
    </Modal>
  );
}

// Pestaña "Roles": los roles de la app con cuantas cuentas los tienen.
export function RolesDeApp({ app, admin }) {
  const [editando, setEditando] = useState(null); // rol | 'nuevo'
  if (admin.cargando && !admin.esquema) return <Cargando />;
  if (admin.error && !admin.esquema) return <Aviso>{admin.error}</Aviso>;
  const { esquema } = admin;
  const nombreDe = new Map(esquema.funcionalidades.map((f) => [f.clave, f.nombre]));
  return (
    <section className={s.fichaSeccion} aria-labelledby="app-roles">
      <div className={s.fichaSeccionCabecera}>
        <h3 id="app-roles">Roles de {app.nombre} ({esquema.roles.length})</h3>
        <span className={s.fichaSeccionAcciones}>
          {esquema.rolesEditables !== false && <Button variante="secundario" icono={Plus} onClick={() => setEditando('nuevo')}>Nuevo rol</Button>}
        </span>
      </div>
      {esquema.rolesEditables === false && <p className={s.sub}>{app.nombre} tiene roles fijos: se asignan a cada persona, pero no se crean ni se editan.</p>}
      <ul className={s.listaFilas}>
        {esquema.roles.map((r) => (
          <li key={r.nombre}>
            <span>
              <button type="button" className={s.nombreBoton} onClick={() => setEditando(r)}>{r.nombre}</button>
              <span className={s.sub}>
                {r.descripcion ?? (r.es_admin ? 'Todas las funcionalidades' : r.permisos.length ? r.permisos.map((p) => nombreDe.get(p) ?? p).join(' · ') : esquema.funcionalidades.length ? 'Sin funcionalidades' : '')}
              </span>
            </span>
            <span className={s.filaMarcas}>
              {r.es_admin && <Insignia tono="aviso">Administrador</Insignia>}
              {r.protegido && !r.es_admin && <Insignia tono="info">Protegido</Insignia>}
              <Insignia>{r.total_usuarios} {r.total_usuarios === 1 ? 'cuenta' : 'cuentas'}</Insignia>
            </span>
          </li>
        ))}
      </ul>
      {editando && <EditorRol app={app} esquema={esquema} rol={editando === 'nuevo' ? null : editando} onCerrar={() => setEditando(null)} onGuardado={admin.recargar} />}
    </section>
  );
}
