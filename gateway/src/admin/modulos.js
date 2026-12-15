// Nombre legible de un modulo de una app para las visitas y el uso por modulo. El modulo es el tramo de la ruta despues de la
// app (/cartera/cartera-mora -> "cartera-mora"; en el portal, el primero: /admin -> "admin"); sin modulo es la pagina de
// inicio. Lo que no esta aqui se muestra con la primera letra en mayuscula y los guiones como espacios.
const COMUNES = {
  configuracion: 'Configuración',
  'cambiar-password': 'Cambiar contraseña',
  login: 'Inicio de sesión',
  perfil: 'Perfil',
  usuarios: 'Usuarios',
  roles: 'Roles',
  reportes: 'Reportes',
  inventario: 'Inventario',
  dashboard: 'Dashboard',
};

const POR_APP = {
  portal: { admin: 'Administración' },
  cartera: { 'cartera-mora': 'Cartera en mora', otrosies: 'Otrosíes', oliv: 'Oliv' },
  solicitudes: { 'solicitudes-directas': 'Solicitudes directas', 'solicitudes-indirectas': 'Solicitudes indirectas' },
  hrsm: { 'mi-equipo': 'Mi equipo', 'mi-perfil': 'Mi perfil', 'mis-solicitudes': 'Mis solicitudes', organizacion: 'Organización' },
  bases: { areas: 'Áreas', catalogo: 'Catálogo', metodologia: 'Metodología' },
  siger: { 'mis-hallazgos': 'Mis hallazgos' },
  companion: { actas: 'Reuniones' },
  comercial: { documentacion: 'Documentación', tramites: 'Trámites' },
};

// `slugApp`: slug de la app, o null para el portal.
export function nombreModulo(slugApp, modulo) {
  if (!modulo) return 'Inicio';
  const propio = POR_APP[slugApp ?? 'portal']?.[modulo] ?? COMUNES[modulo];
  return propio ?? modulo.charAt(0).toUpperCase() + modulo.slice(1).replace(/[-_]+/g, ' ');
}
