// Latido de actividad del portal AED. Lo carga el portal y cada app detras del gateway con:
//   <script src="/actividad.js" defer></script>
// Mide cuantos SEGUNDOS la persona usa de verdad la pagina: pestaña visible, ventana al frente (con el foco) y alguna
// interaccion (mouse, teclado, toques o scroll) en los ultimos INACTIVA_MS. Mientras la usa, avisa al portal cada ENVIO_MS
// con esos segundos; al cerrar, ocultar, pasar a otra ventana o dejar de usarla avisa que salio (asi el panel apaga el
// "En linea" al instante). Cada visita (una pestaña en un modulo de una app, p. ej. /cartera/negocios) lleva su clave: el
// panel muestra entrada, salida y tiempo de cada una.
// No toca la sesion: el portal identifica a la persona con su cookie de renovacion sin rotarla, y un error se ignora.
// Se actualiza solo: cada REVISAR_VERSION_MS vuelve a pedir este archivo y, si cambio, se detiene (avisando lo pendiente) y
// carga la version nueva sin recargar la pagina. Asi un cambio llega a todas las pestañas abiertas en minutos.
(function () {
  if (window.__latidoPortal) return; // por si una app lo incluye dos veces
  var yo = { detener: null };
  window.__latidoPortal = yo;
  var FUENTE = ((document.currentScript && document.currentScript.src) || '/actividad.js').split('?')[0];
  var REVISAR_VERSION_MS = 15 * 60 * 1000;

  var URL_AVISO = '/portal/api/auth/actividad';
  var PASO_MS = 5 * 1000; // cada cuanto se mide
  var ENVIO_MS = 60 * 1000; // cada cuanto se avisa mientras se usa
  var INACTIVA_MS = 2 * 60 * 1000; // sin interaccion por mas de esto, ya no se esta usando (leer cuenta hasta este limite)

  var ultimaInteraccion = Date.now();
  var ultimaMedida = Date.now();
  var usando = false; // si en la ultima medida la persona usaba la pagina
  var pendienteMs = 0; // uso medido y aun no avisado
  var ultimoEnvio = 0;
  var visita = null; // clave de la visita en curso (null = no la esta usando)
  var rutaVisita = null;
  var tramoVisita = null;

  function nuevaClave() {
    var bytes = new Uint8Array(12);
    (window.crypto || window.msCrypto).getRandomValues(bytes);
    var texto = 'v';
    for (var i = 0; i < bytes.length; i++) texto += ('0' + bytes[i].toString(16)).slice(-2);
    return texto;
  }

  // Pestaña o paso que la app refleja en la direccion (?vista=conciliacion, ?paso=valor): parte de la pagina. Solo se
  // mandan estos parametros y solo si son una palabra; el resto de la consulta (filtros, busquedas) nunca sale de aqui.
  var PARAMETROS_VISTA = ['vista', 'paso'];
  function vistas() {
    var p = new URLSearchParams(location.search);
    var lista = [];
    PARAMETROS_VISTA.forEach(function (n) {
      var v = (p.get(n) || '').toLowerCase();
      if (/^[a-z][a-z-]{0,39}$/.test(v)) lista.push([n, v]);
    });
    return lista;
  }

  // Direccion que se avisa: la ruta y, si hay, la vista (/cartera/negocios/12?vista=conciliacion).
  function rutaActual() {
    var v = vistas();
    return v.length ? location.pathname + '?' + new URLSearchParams(v).toString() : location.pathname;
  }

  // App y modulo de la direccion: la app y hasta cuatro tramos sin ids (un tramo con algun digito es un id), mas la vista,
  // como ubicar() en auth/src/modules/uso/uso.service.js. /cartera/oliv/negocios/12 -> "cartera/oliv/negocios";
  // /cartera/negocios/12?vista=conciliacion -> "cartera/negocios/conciliacion". Si cambia sin recargar, empieza otra visita.
  function tramo(ruta) {
    var partes = ruta.split('?');
    var t = partes[0]
      .toLowerCase()
      .split('/')
      .filter(function (x) {
        return x && !/\d/.test(x);
      });
    var app = t.shift();
    if (partes[1]) {
      new URLSearchParams(partes[1]).forEach(function (v) {
        t.push(v);
      });
    }
    return [app].concat(t.slice(0, 4)).join('/');
  }

  function enUso() {
    return document.visibilityState === 'visible' && document.hasFocus() && Date.now() - ultimaInteraccion <= INACTIVA_MS;
  }

  // Suma el tiempo desde la medida anterior si en ella la persona usaba la pagina. Tope de dos pasos: si el equipo se
  // suspendio o el navegador detuvo el temporizador, ese hueco no cuenta.
  function medir() {
    var ahora = Date.now();
    if (usando) pendienteMs += Math.min(ahora - ultimaMedida, 2 * PASO_MS);
    ultimaMedida = ahora;
    usando = enUso();
  }

  function avisar(salio) {
    if (!visita) return;
    var segundos = Math.floor(pendienteMs / 1000);
    pendienteMs -= segundos * 1000;
    ultimoEnvio = Date.now();
    var cuerpo = JSON.stringify({ ruta: rutaVisita, visita: visita, segundos: segundos, salio: Boolean(salio) });
    // Al salir la pagina puede estar cerrandose: sendBeacon llega aunque se cierre.
    if (salio && navigator.sendBeacon && navigator.sendBeacon(URL_AVISO, new Blob([cuerpo], { type: 'application/json' }))) return;
    fetch(URL_AVISO, {
      method: 'POST',
      credentials: 'same-origin',
      keepalive: true,
      headers: { 'Content-Type': 'application/json' },
      body: cuerpo,
    }).catch(function () {});
  }

  function revisar() {
    medir();
    var ruta = rutaActual();
    // Cambio de modulo dentro de la app (navegacion sin recargar): se cierra esa visita.
    if (visita && tramo(ruta) !== tramoVisita) {
      avisar(!usando);
      visita = null;
    }
    if (usando) {
      if (!visita) {
        visita = nuevaClave();
        rutaVisita = ruta;
        tramoVisita = tramo(ruta);
        avisar(false); // entro: el "En linea" aparece de inmediato
      } else if (Date.now() - ultimoEnvio >= ENVIO_MS) {
        avisar(false);
      }
    } else if (visita) {
      avisar(true);
      visita = null;
    }
  }

  function interaccion() {
    ultimaInteraccion = Date.now();
    if (!usando) revisar(); // volver a usarla tras un rato quieta abre la visita sin esperar la siguiente medida
  }

  function alCambiarVisibilidad() {
    if (document.visibilityState === 'visible') ultimaInteraccion = Date.now();
    revisar();
  }
  function alEnfocar() {
    ultimaInteraccion = Date.now();
    revisar();
  }
  function alSalir() {
    medir();
    avisar(true);
    visita = null;
  }

  var escuchas = [];
  function escuchar(blanco, evento, fn, opciones) {
    blanco.addEventListener(evento, fn, opciones);
    escuchas.push([blanco, evento, fn, opciones]);
  }
  ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'scroll'].forEach(function (evento) {
    escuchar(window, evento, interaccion, { passive: true, capture: true });
  });
  escuchar(document, 'visibilitychange', alCambiarVisibilidad);
  escuchar(window, 'focus', alEnfocar);
  escuchar(window, 'blur', revisar);
  escuchar(window, 'pagehide', alSalir);
  var temporizador = setInterval(revisar, PASO_MS);

  // Version nueva: lo medido hasta ahora se avisa en la visita en curso (sin marcar salida) y la nueva empieza la suya.
  yo.detener = function () {
    clearInterval(temporizador);
    clearInterval(revisionVersion);
    escuchas.forEach(function (e) {
      e[0].removeEventListener(e[1], e[2], e[3]);
    });
    medir();
    avisar(false);
    visita = null;
  };

  var textoActual = null;
  function leerFuente() {
    return fetch(FUENTE, { cache: 'no-cache', credentials: 'same-origin' }).then(function (r) {
      return r.ok ? r.text() : null;
    });
  }
  function revisarVersion() {
    if (document.visibilityState !== 'visible' || textoActual === null) return;
    leerFuente()
      .then(function (texto) {
        if (!texto || texto === textoActual || window.__latidoPortal !== yo) return;
        yo.detener();
        window.__latidoPortal = null;
        var nuevo = document.createElement('script');
        nuevo.src = FUENTE + '?v=' + Date.now();
        document.head.appendChild(nuevo);
      })
      .catch(function () {});
  }
  // El texto con el que arranco (de la cache del navegador: no cuesta una descarga) es la referencia para comparar.
  leerFuente()
    .then(function (texto) {
      textoActual = texto;
    })
    .catch(function () {});
  var revisionVersion = setInterval(revisarVersion, REVISAR_VERSION_MS);
  yo.revisarVersion = revisarVersion; // para probarlo a mano desde la consola

  revisar();
})();
