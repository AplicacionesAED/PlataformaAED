// Datos compartidos por toda la administracion: personas, equipos, apps y accesos se cargan una vez y se recargan tras cada
// cambio. Las fichas (persona, equipo, aplicacion) y las pestañas leen de aqui, asi todas muestran lo mismo.
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api/client.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { nombrePropio } from '../nombrePropio.js';

export const normalizar = (t) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
// `q` ya normalizada; vacia coincide con todo.
export const coincide = (q, ...textos) => !q || normalizar(textos.join(' ')).includes(q);

function indexar({ usuarios, equipos, apps, accesos, administradores, uso }) {
  const personaPorId = new Map(usuarios.map((u) => [u.id, u]));
  const equipoPorId = new Map(equipos.map((e) => [e.id, e]));
  const appPorId = new Map(apps.map((a) => [a.id, a]));
  const appPorSlug = new Map(apps.map((a) => [a.slug, a]));
  const directos = new Map(); // usuarioId -> Map(appId -> id del acceso)
  const deEquipo = new Map(); // equipoId -> Map(appId -> id del acceso)
  for (const a of accesos) {
    const [mapa, clave] = a.usuario_id != null ? [directos, a.usuario_id] : [deEquipo, a.equipo_id];
    if (!mapa.has(clave)) mapa.set(clave, new Map());
    mapa.get(clave).set(a.app_id, a.id);
  }

  // Por cada app que la persona tiene por algun lado: si es directa (id del acceso) y por cuales equipos le llega.
  const origenes = (u) => {
    const r = new Map();
    const de = (appId) => {
      if (!r.has(appId)) r.set(appId, { app: appPorId.get(appId), accesoId: null, equipos: [] });
      return r.get(appId);
    };
    for (const [appId, accesoId] of directos.get(u.id) ?? []) de(appId).accesoId = accesoId;
    for (const e of u.equipos) for (const appId of deEquipo.get(e.id)?.keys() ?? []) de(appId).equipos.push(e);
    return r;
  };
  // Apps activas que tiene asignadas (no mira si la persona esta activa).
  const appsDe = (u) => [...origenes(u).values()].map((o) => o.app).filter((a) => a?.activa);

  // App que administra un acceso directo (slug, p. ej. 'hrsm') o null si lo dio un administrador.
  const gestionPorId = new Map(accesos.map((a) => [a.id, a.gestionado_por ?? null]));
  const gestionadoPor = (accesoId) => (accesoId ? gestionPorId.get(accesoId) ?? null : null);

  // Que pasa si `equipo` deja de dar `appId`: quien la pierde y quien la conserva (directa o por otro equipo).
  const impactoQuitarApp = (equipo, appId) => {
    const pierden = [];
    const conservan = [];
    for (const m of equipo.miembros) {
      const u = personaPorId.get(m.id);
      if (!u) continue;
      const o = origenes(u).get(appId);
      if (o?.accesoId || o?.equipos.some((e) => e.id !== equipo.id)) conservan.push(u);
      else pierden.push(u);
    }
    return { pierden, conservan };
  };

  // Apps que `u` perderia al salir de `equipo` (si ademas entra a `destino`, lo que ese equipo da no se pierde).
  const pierdeAlSalir = (equipo, u, destino = null) => {
    const perdidas = [];
    for (const appId of deEquipo.get(equipo.id)?.keys() ?? []) {
      if (destino && deEquipo.get(destino.id)?.has(appId)) continue;
      const o = origenes(u).get(appId);
      if (o?.accesoId || o?.equipos.some((e) => e.id !== equipo.id)) continue;
      perdidas.push(appPorId.get(appId));
    }
    return perdidas;
  };

  // Que pasa si se elimina `equipo`: por persona, las apps que dejaria de tener.
  const impactoEliminarEquipo = (equipo) => {
    const porPersona = [];
    for (const appId of deEquipo.get(equipo.id)?.keys() ?? []) {
      for (const u of impactoQuitarApp(equipo, appId).pierden) {
        let fila = porPersona.find((f) => f.persona.id === u.id);
        if (!fila) porPersona.push((fila = { persona: u, apps: [] }));
        fila.apps.push(appPorId.get(appId));
      }
    }
    return porPersona;
  };

  // Accesos directos que sobran: dados a mano (no gestionados por una app) a alguien que ya tiene la app por un equipo.
  // Con `equipo`, solo entre sus miembros y contando la app que ese equipo va a dar.
  const redundantes = (appId, equipo = null) => {
    const lista = [];
    const candidatos = equipo ? equipo.miembros.map((m) => personaPorId.get(m.id)).filter(Boolean) : usuarios;
    for (const u of candidatos) {
      const accesoId = directos.get(u.id)?.get(appId);
      if (!accesoId || gestionadoPor(accesoId)) continue;
      if (equipo || origenes(u).get(appId)?.equipos.length) lista.push({ persona: u, accesoId });
    }
    return lista;
  };

  // Accesos directos (dados a mano) de `ids` a apps que el equipo ya da: al entrar al equipo quedan con las dos vias.
  const sobranAlEntrar = (equipoId, ids) => {
    const lista = [];
    for (const appId of deEquipo.get(equipoId)?.keys() ?? []) {
      for (const id of ids) {
        const accesoId = directos.get(id)?.get(appId);
        const persona = personaPorId.get(id);
        if (accesoId && persona && !gestionadoPor(accesoId)) lista.push({ persona, app: appPorId.get(appId), accesoId });
      }
    }
    return lista;
  };

  // Uso de las apps (latido): por persona y app, y por app.
  const usoPorPersonaApp = new Map((uso?.personas ?? []).map((u) => [`${u.usuarioId}-${u.appId}`, u]));
  const usoPorApp = new Map((uso?.apps ?? []).map((u) => [u.appId, u]));
  const usoDe = (usuarioId, appId) => usoPorPersonaApp.get(`${usuarioId}-${appId}`) ?? null;
  const usoApp = (appId) => usoPorApp.get(appId) ?? null;
  // Accesos sin uso (ver auth uso.service.js#sinUso): por app, cuantos dias se miraron y a quien no la uso en ese tiempo.
  // null = esa app aun no tiene registros de uso (no se puede saber).
  const sinUsoPorApp = new Map((uso?.sinUso?.apps ?? []).map((a) => [a.appId, { dias: a.dias, desde: a.desde, personas: new Map() }]));
  for (const f of uso?.sinUso?.filas ?? []) sinUsoPorApp.get(f.appId)?.personas.set(f.usuarioId, f);
  const sinUso = (appId) => sinUsoPorApp.get(appId) ?? null;
  // Quien administra cada app (solo lo recibe el administrador del portal).
  const administradoresDe = (appId) => (administradores ?? []).filter((a) => a.app_id === appId).map((a) => personaPorId.get(a.usuario_id)).filter(Boolean);

  return { personaPorId, equipoPorId, appPorId, appPorSlug, directos, deEquipo, origenes, appsDe, gestionadoPor, impactoQuitarApp, impactoEliminarEquipo, redundantes, pierdeAlSalir, sobranAlEntrar, usoDe, usoApp, sinUso, administradoresDe };
}

const Contexto = createContext(null);

export function AdminDatos({ children }) {
  // Administracion delegada (administrador de una o varias apps, no del portal): el servicio ya filtra lo que llega; la
  // pantalla oculta lo que esa persona no puede hacer.
  const { usuario } = useAuth();
  const delegado = !usuario?.esAdmin;
  // Entrando como otra persona: su administracion se ve pero no se cambia (el servicio solo deja leer).
  const soloLectura = Boolean(usuario?.suplantadoPor);
  const [estado, setEstado] = useState({ datos: null, cargando: true, error: null });

  const recargar = useCallback(async () => {
    try {
      // El uso es complementario: si falla, el panel sigue funcionando sin el.
      const [crudos, equiposCrudos, matriz, uso] = await Promise.all([
        api.get('/usuarios'),
        api.get('/equipos'),
        api.get('/accesos/matriz'),
        api.get('/usuarios/uso').catch(() => null),
      ]);
      const usuarios = crudos.map((u) => ({ ...u, nombre: nombrePropio(u.nombre) }));
      const equipos = equiposCrudos.map((e) => ({ ...e, miembros: e.miembros.map((m) => ({ ...m, nombre: nombrePropio(m.nombre) })) }));
      setEstado({ datos: { usuarios, equipos, apps: matriz.apps, accesos: matriz.accesos, administradores: matriz.administradores ?? [], uso }, cargando: false, error: null });
    } catch (err) {
      setEstado((anterior) => ({ ...anterior, cargando: false, error: err.message }));
    }
  }, []);

  useEffect(() => {
    recargar();
  }, [recargar]);

  // Actividad en vivo: cada 30 segundos (con la pestaña visible) trae la ultima actividad de cada persona (y en que app) y el
  // resumen de uso. Siempre crea un estado nuevo, asi tambien se actualizan los "hace N min" aunque nadie haya cambiado.
  useEffect(() => {
    const refrescar = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const [lista, uso] = await Promise.all([api.get('/usuarios/actividad'), api.get('/usuarios/uso').catch(() => null)]);
        const porId = new Map(lista.map((f) => [f.id, f]));
        setEstado((anterior) => {
          if (!anterior.datos) return anterior;
          const usuarios = anterior.datos.usuarios.map((u) => {
            const f = porId.get(u.id);
            return f && (f.ultimaActividad !== u.ultimaActividad || f.ultimaAppId !== u.ultimaAppId || f.ultimaSalida !== u.ultimaSalida)
              ? { ...u, ultimaActividad: f.ultimaActividad, ultimaAppId: f.ultimaAppId, ultimaSalida: f.ultimaSalida }
              : u;
          });
          return { ...anterior, datos: { ...anterior.datos, usuarios, uso: uso ?? anterior.datos.uso } };
        });
      } catch {
        // Sin red o sesion vencida: la proxima vuelta lo intenta de nuevo; la carga completa ya muestra sus errores.
      }
    };
    const id = setInterval(refrescar, 30 * 1000);
    return () => clearInterval(id);
  }, []);

  // Tras agregar personas a un equipo, AdminPage pregunta si conservan el acceso directo a las apps que el equipo ya da
  // (ver Impacto.jsx#DirectoOEquipo). Se llama despues de recargar los datos.
  const [alEntrar, setAlEntrar] = useState(null); // { equipoId, ids }
  const preguntarAlEntrar = useCallback((equipoId, ids) => setAlEntrar({ equipoId, ids: [...ids] }), []);
  const cerrarAlEntrar = useCallback(() => setAlEntrar(null), []);

  const indices = useMemo(() => (estado.datos ? indexar(estado.datos) : null), [estado.datos]);
  const valor = useMemo(
    () => ({ ...estado, ...indices, delegado, soloLectura, recargar, alEntrar, preguntarAlEntrar, cerrarAlEntrar }),
    [estado, indices, delegado, soloLectura, recargar, alEntrar, preguntarAlEntrar, cerrarAlEntrar]
  );
  return <Contexto.Provider value={valor}>{children}</Contexto.Provider>;
}

export const useDatos = () => useContext(Contexto);

// La ficha de persona vive en la URL (?persona=ID): se abre desde cualquier pestaña y se puede compartir el enlace.
export function useAbrirPersona() {
  const [, setParams] = useSearchParams();
  return useCallback(
    (id) =>
      setParams((p) => {
        const n = new URLSearchParams(p);
        n.set('persona', String(id));
        return n;
      }),
    [setParams]
  );
}

// Quita varios accesos (de a uno: el servicio no tiene operacion en lote). Devuelve cuantos fallaron.
export async function quitarAccesos(ids) {
  let fallos = 0;
  for (const id of ids) {
    try {
      await api.delete(`/accesos/${id}`);
    } catch {
      fallos += 1;
    }
  }
  return fallos;
}

// Fija los miembros de un equipo (el servicio reemplaza la lista completa con lo que recibe).
export const fijarMiembros = (equipo, ids) => api.put(`/equipos/${equipo.id}/miembros`, { usuarioIds: [...new Set(ids)] });
