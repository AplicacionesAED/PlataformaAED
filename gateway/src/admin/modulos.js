// Nombre legible de un modulo de una app para las visitas y el uso por modulo. El modulo son hasta tres tramos de la ruta
// despues de la app, sin ids (/cartera/oliv/negocios/12 -> "oliv/negocios"; en el portal, desde el primero: /admin/personas
// -> "admin/personas"); sin modulo es la pagina de inicio. Cada tramo se nombra por separado y se unen con " › ". Lo que no
// esta aqui se muestra con la primera letra en mayuscula y los guiones como espacios.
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
  nuevo: 'Nuevo',
  nueva: 'Nueva',
  editar: 'Editar',
  exportar: 'Exportar',
  importar: 'Importar',
  'importar-historico': 'Importar histórico',
  historial: 'Historial',
  auditoria: 'Auditoría',
  sincronizacion: 'Sincronización',
  organizacion: 'Organización',
  catalogo: 'Catálogo',
  metodologia: 'Metodología',
  areas: 'Áreas',
  parametros: 'Parámetros',
  formacion: 'Formación',
  dotacion: 'Dotación',
  informacion: 'Información',
  otrosi: 'Otrosí',
  otrosies: 'Otrosíes',
};

const POR_APP = {
  portal: { admin: 'Administración', aplicaciones: 'Aplicaciones', personas: 'Personas', equipos: 'Equipos' },
  cartera: {
    baia: 'Baía Kristal',
    'cartera-mora': 'Cartera en mora',
    oliv: 'Oliv',
    hojas: 'Hojas',
    apartamento: 'Apartamento',
    frentes: 'Frentes',
    // Pestañas (?vista=)
    conciliacion: 'Conciliación',
    contraentrega: 'Saldo contraentrega',
    cotizaciones: 'Cotizaciones y pagos',
    documentos: 'Documentos y negociación',
    graficas: 'Gráfica',
  },
  solicitudes: {
    'solicitudes-directas': 'Solicitudes directas',
    'solicitudes-indirectas': 'Solicitudes indirectas',
    solicitudes: 'Solicitud',
    'orden-servicio': 'Orden de servicio',
    'otrosi-tiempo': 'Otrosí de tiempo',
    'otrosi-tiempo-cantidad': 'Otrosí de tiempo y cantidad',
    cuadro: 'Cuadro',
    tablero: 'Tablero',
    imprimir: 'Imprimir',
    // Pestañas del detalle (?vista=) y pasos del formulario (?paso=)
    cronograma: 'Cronograma',
    documentos: 'Documentos',
    historial: 'Historial de seguimiento',
    quien: 'Quién y dónde',
    que: 'Qué se contrata',
    valor: 'Valor y soporte',
    otrosis: 'Otrosís históricos',
    revisar: 'Revisar y enviar',
    mensual: 'Informe mensual',
    pdf: 'PDF',
    historico: 'Base histórica',
  },
  hrsm: {
    'mi-equipo': 'Mi equipo',
    'mi-perfil': 'Mi perfil',
    'mis-solicitudes': 'Mis solicitudes',
    bancaria: 'Información bancaria',
    'cambios-direccion': 'Cambios de dirección',
    'cambios-entidad': 'Cambios de entidad',
    'restricciones-medicas': 'Restricciones médicas',
    'retiro-cesantias': 'Retiro de cesantías',
    'seguridad-social': 'Seguridad social',
    'importar-masivo': 'Importación masiva',
    'mi-espacio': 'Mi espacio',
  },
  bases: { apus: 'APU', especificaciones: 'Especificaciones', documentacion: 'Documentación', indicadores: 'Indicadores históricos', comparativo: 'Comparativo de fases' },
  siger: { 'mis-hallazgos': 'Mis hallazgos', 'mis-asignaciones': 'Mis asignaciones' },
  companion: { actas: 'Reuniones', monitoreados: 'Monitoreados' },
  comercial: { documentacion: 'Documentación', tramites: 'Trámites' },
};

function nombreTramo(slugApp, tramo) {
  const propio = POR_APP[slugApp ?? 'portal']?.[tramo] ?? COMUNES[tramo];
  return propio ?? tramo.charAt(0).toUpperCase() + tramo.slice(1).replace(/[-_]+/g, ' ');
}

// `slugApp`: slug de la app, o null para el portal. "oliv/negocios" -> "Oliv › Negocios".
export function nombreModulo(slugApp, modulo) {
  if (!modulo) return 'Inicio';
  return modulo
    .split('/')
    .map((t) => nombreTramo(slugApp, t))
    .join(' › ');
}

// Nombre de una parte dentro de su seccion: "oliv/negocios" -> "Negocios"; la seccion sola -> "Página principal".
export function nombreParte(slugApp, modulo) {
  const resto = modulo.split('/').slice(1);
  return resto.length ? resto.map((t) => nombreTramo(slugApp, t)).join(' › ') : 'Página principal';
}
