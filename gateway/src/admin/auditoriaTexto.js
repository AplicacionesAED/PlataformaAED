// Como se lee un registro de auditoria: nombre de la accion y una frase en lenguaje natural con quien hizo que, sobre quien
// (nombres en vez de ids y slugs). Ej.: "Gabriel Valdelamar le quitó el acceso a Siger a Natalia Gómez."
import { nombrePropio } from '../nombrePropio.js';

export const ACCIONES = {
  'login.ok': 'Inicio de sesión',
  'login.fallido': 'Inicio de sesión fallido',
  'login.bloqueado': 'Cuenta bloqueada por intentos',
  logout: 'Cierre de sesión',
  'sesion.reuso': 'Posible robo de sesión',
  'sesion.suplantar': 'Entró como otra persona',
  'sesion.suplantar-fin': 'Regresó a su cuenta',
  'password.cambio': 'Cambio de contraseña',
  'usuario.crear': 'Persona creada',
  'usuario.actualizar': 'Persona modificada',
  'usuario.reset-password': 'Contraseña restablecida',
  'usuario.eliminar': 'Persona eliminada',
  'equipo.crear': 'Equipo creado',
  'equipo.actualizar': 'Equipo modificado',
  'equipo.eliminar': 'Equipo eliminado',
  'equipo.miembros': 'Miembros del equipo',
  'acceso.conceder': 'Acceso concedido',
  'acceso.revocar': 'Acceso quitado',
  'app.actualizar': 'Aplicación modificada',
  'app.administrador.agregar': 'Administrador de la aplicación agregado',
  'app.administrador.quitar': 'Administrador de la aplicación quitado',
  'servicio.registrar': 'Alta desde una aplicación',
  'servicio.quitar-acceso': 'Acceso quitado desde una aplicación',
  'servicio.cambiar-correo': 'Correo cambiado desde una aplicación',
  'servicio.password-temporal': 'Contraseña temporal desde una aplicación',
};

const hora = (v) => new Date(v).toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Bogota' });

// Lista de nombres en español: "Ana", "Ana y Beto", "Ana, Beto y Carla", "Ana, Beto, … y 3 más".
function enumerar(nombres, max = 5) {
  if (nombres.length > max) return `${nombres.slice(0, max).join(', ')} y ${nombres.length - max} más`;
  if (nombres.length <= 1) return nombres.join('');
  return `${nombres.slice(0, -1).join(', ')} y ${nombres[nombres.length - 1]}`;
}

// Primera letra en mayuscula (la frase puede empezar con un nombre de app o con "alguien").
const capital = (t) => (t ? t[0].toUpperCase() + t.slice(1) : t);

// `ix` son los indices de datos.jsx (personaPorId, equipoPorId, appPorSlug); puede faltar mientras cargan.
export function describir(f, ix) {
  const persona = (id) => ix?.personaPorId?.get(Number(id))?.nombre ?? `la persona #${id}`;
  const equipo = (id) => ix?.equipoPorId?.get(Number(id))?.nombre ?? `#${id}`;
  const app = (slug) => ix?.appPorSlug?.get(slug)?.nombre ?? slug;
  const d = f.detalle ?? {};
  const antes = d.antes ?? {};

  // Quien lo hizo: la persona en sesion; sin ella, la app que lo pidio por su API (RR.HH.) o "el portal".
  const actor = f.actor_id ? ix?.personaPorId?.get(Number(f.actor_id))?.nombre ?? (f.actor ? nombrePropio(f.actor.nombre) : persona(f.actor_id)) : d.servicio ? app(d.servicio) : 'El portal';
  // Sobre quien se hizo (personas): su nombre; si es la misma persona que lo hizo, "su".
  const objetivo = f.entidad === 'usuario' && f.entidad_id ? persona(f.entidad_id) : null;
  const pedido = d.solicitadoPor ? `, a pedido de ${d.solicitadoPor}` : '';

  switch (f.accion) {
    case 'app.administrador.agregar':
      return `${actor} hizo a ${persona(d.usuarioId)} administrador de ${app(d.app)}.`;
    case 'app.administrador.quitar':
      return `${actor} quitó a ${persona(d.usuarioId)} como administrador de ${app(d.app)}.`;
    case 'login.ok':
      return `${actor} entró al portal ${d.metodo === 'microsoft' ? 'con su cuenta de Microsoft' : 'con su correo y contraseña'}.`;

    case 'login.fallido': {
      const correo = d.email ? ` con el correo ${d.email}` : '';
      if (d.metodo === 'microsoft') {
        if (d.motivo === 'inactivo') return `${actor} intentó entrar con Microsoft, pero su cuenta está desactivada en el portal.`;
        return `Alguien intentó entrar con Microsoft${correo}, pero ese correo no tiene cuenta en el portal.`;
      }
      switch (d.motivo) {
        case 'password':
          return `${actor} escribió mal su contraseña al intentar entrar${correo}.`;
        case 'inactivo':
          return `${actor} intentó entrar${correo}, pero su cuenta está desactivada.`;
        case 'sin-password':
          return `${actor} intentó entrar con contraseña${correo}, pero todavía no tiene una asignada.`;
        case 'corporativo':
          return `${actor} intentó entrar con contraseña${correo}; las cuentas del dominio de AED entran solo con Microsoft.`;
        case 'no-existe':
          return `Alguien intentó entrar${correo}, pero ese correo no está registrado en el portal.`;
        default:
          // Registros de antes de guardar el motivo.
          return f.actor_id
            ? `${actor} no pudo entrar${correo}: contraseña incorrecta o cuenta sin acceso.`
            : `Alguien intentó entrar${correo}, pero no pudo (correo no registrado o datos incorrectos).`;
      }
    }

    case 'login.bloqueado':
      return `${actor} intentó entrar con su cuenta bloqueada: escribió mal la contraseña 5 veces seguidas y debe esperar 15 minutos.`;

    case 'logout':
      return `${actor} cerró sesión.`;

    case 'sesion.reuso':
      return `Se usó una sesión de ${actor} que ya había sido reemplazada (posible robo de sesión). Por seguridad se cerraron todas sus sesiones.`;

    case 'sesion.suplantar':
      return `${actor} entró al portal como ${objetivo}${d.hasta ? ` hasta las ${hora(d.hasta)}` : ''} para ver lo que ve esa persona.`;

    case 'sesion.suplantar-fin':
      return `${actor} dejó de actuar como ${objetivo} y volvió a su propia cuenta.`;

    case 'password.cambio':
      return `${actor} cambió su contraseña.`;

    case 'usuario.crear': {
      const p = ix?.personaPorId?.get(Number(f.entidad_id));
      const como = d.esAdmin ? ' como administrador del portal' : '';
      const entra = p ? (p.corporativo ? '; entrará con su cuenta de Microsoft' : '; recibió una contraseña temporal') : '';
      if (d.servicio && f.actor_id == null) return `${app(d.servicio)} registró a ${objetivo} (${d.email}) en el portal al darle acceso.`;
      return `${actor} creó la cuenta de ${objetivo} (${d.email})${como}${entra}.`;
    }

    case 'usuario.actualizar': {
      const frases = [];
      if ('activo' in d)
        frases.push(d.activo ? `${actor} reactivó la cuenta de ${objetivo}` : `${actor} desactivó la cuenta de ${objetivo}: ya no puede entrar y se cerraron sus sesiones`);
      const admin = 'es_admin' in d ? d.es_admin : d.esAdmin;
      if (admin !== undefined)
        frases.push(admin ? `${actor} le dio permisos de administrador del portal a ${objetivo}` : `${actor} le quitó los permisos de administrador a ${objetivo}`);
      if ('email' in d && antes.email && antes.email !== d.email) frases.push(`${actor} cambió el correo de ${objetivo} de ${antes.email} a ${d.email}`);
      if ('nombre' in d && antes.nombre && antes.nombre !== d.nombre)
        frases.push(`${actor} cambió el nombre de "${nombrePropio(antes.nombre)}" a "${nombrePropio(d.nombre)}"`);
      if (!frases.length) return `${actor} modificó los datos de ${objetivo}.`;
      return `${frases.join('. ')}.`;
    }

    case 'usuario.reset-password':
      return `${actor} restableció la contraseña de ${objetivo}: se generó una temporal que deberá cambiar al entrar, y se cerraron sus sesiones.`;

    case 'usuario.eliminar':
      return `${actor} eliminó del portal a ${d.nombre ? nombrePropio(d.nombre) : 'una persona'}${d.email ? ` (${d.email})` : ''}, que no tenía aplicaciones asignadas.`;

    case 'equipo.crear':
      return `${actor} creó el equipo ${d.nombre ?? equipo(f.entidad_id)}.`;

    case 'equipo.actualizar': {
      const frases = [];
      if ('nombre' in d) frases.push(antes.nombre ? `${actor} cambió el nombre del equipo ${antes.nombre} a ${d.nombre}` : `${actor} le puso de nombre ${d.nombre} al equipo`);
      if ('descripcion' in d) frases.push(`${actor} cambió la descripción del equipo ${d.nombre ?? equipo(f.entidad_id)} a "${d.descripcion || '(vacía)'}"`);
      return frases.length ? `${frases.join('. ')}.` : `${actor} modificó el equipo ${equipo(f.entidad_id)}.`;
    }

    case 'equipo.eliminar':
      return `${actor} eliminó el equipo ${d.nombre ?? equipo(f.entidad_id)}; sus miembros perdieron las aplicaciones que el equipo les daba.`;

    case 'equipo.miembros': {
      const nombreEquipo = equipo(f.entidad_id);
      const nombres = (ids) => enumerar(ids.map(persona));
      const total = (d.usuarioIds ?? []).length;
      // Registros viejos: solo la lista final de miembros.
      if (!Array.isArray(d.agregados)) return `${actor} dejó el equipo ${nombreEquipo} con ${total} ${total === 1 ? 'miembro' : 'miembros'}.`;
      const frases = [];
      if (d.agregados.length) frases.push(`${actor} agregó a ${nombres(d.agregados)} al equipo ${nombreEquipo}`);
      if (d.quitados.length) frases.push(`${frases.length ? 'Sacó' : `${actor} sacó`} a ${nombres(d.quitados)} del equipo ${nombreEquipo}`);
      if (!frases.length) return `${actor} revisó los miembros del equipo ${nombreEquipo} sin cambios.`;
      return `${frases.join('. ')}. El equipo queda con ${total} ${total === 1 ? 'miembro' : 'miembros'}.`;
    }

    case 'acceso.conceder': {
      // Sin quien en sesion: lo hizo la propia app por su API (alta automatica).
      if (f.actor_id == null && d.usuarioId) return `${capital(app(d.app))} le dio acceso automáticamente a ${persona(d.usuarioId)}.`;
      const sujeto = actor;
      if (d.equipoId) return `${sujeto} le dio acceso a ${app(d.app)} al equipo ${equipo(d.equipoId)}: todos sus miembros pueden entrar.`;
      if (Number(d.usuarioId) === f.actor_id) return `${sujeto} se dio acceso a ${app(d.app)}.`;
      return `${sujeto} le dio acceso a ${app(d.app)} a ${persona(d.usuarioId)}.`;
    }

    case 'acceso.revocar': {
      if (f.actor_id == null && d.usuarioId) return `${capital(app(d.app))} le quitó el acceso automáticamente a ${persona(d.usuarioId)}.`;
      const sujeto = actor;
      if (d.equipoId) return `${sujeto} le quitó ${app(d.app)} al equipo ${equipo(d.equipoId)}: sus miembros dejan de entrar, salvo quienes la tengan por otro lado.`;
      if (Number(d.usuarioId) === f.actor_id) return `${sujeto} se quitó el acceso a ${app(d.app)}.`;
      return `${sujeto} le quitó el acceso a ${app(d.app)} a ${persona(d.usuarioId)}.`;
    }

    case 'app.actualizar': {
      const frases = [];
      if ('activa' in d)
        frases.push(d.activa ? `${actor} reactivó la aplicación ${app(d.slug)}` : `${actor} desactivó la aplicación ${app(d.slug)}: nadie puede entrar aunque tenga acceso`);
      if ('nombre' in d && antes.nombre) frases.push(`${actor} cambió el nombre de la aplicación de "${antes.nombre}" a "${d.nombre}"`);
      return frases.length ? `${frases.join('. ')}.` : `${actor} modificó la aplicación ${app(d.slug)}.`;
    }

    case 'servicio.registrar':
      return `${app(d.servicio)} dio de alta a ${d.email}${d.nuevo ? ', que no tenía cuenta en el portal' : ', que ya tenía cuenta en el portal'}${pedido}.`;

    case 'servicio.quitar-acceso':
      return `${app(d.servicio)} desactivó a ${d.email}${d.quitado ? ' y se le quitó el acceso' : '; no tenía acceso directo que quitar'}${pedido}.`;

    case 'servicio.cambiar-correo':
      return `${app(d.servicio)} cambió el correo ${d.anterior} por ${d.email}${
        d.renombrada ? ' (la misma cuenta, con su contraseña)' : ' (se dio de alta el correo nuevo y el viejo perdió el acceso)'
      }${pedido}.`;

    case 'servicio.password-temporal':
      return `${app(d.servicio)} generó una contraseña temporal para ${d.email}${pedido}.`;

    default:
      return '';
  }
}
