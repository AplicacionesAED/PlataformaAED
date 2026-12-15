// Latido de actividad del portal AED. Lo carga el portal y cada app detras del gateway con:
//   <script src="/actividad.js" defer></script>
// Mide cuantos SEGUNDOS la persona usa de verdad la pagina: pestaña visible, ventana al frente (con el foco) y alguna
// interaccion (mouse, teclado, toques o scroll) en los ultimos INACTIVA_MS. Mientras la usa, avisa al portal cada ENVIO_MS
// con esos segundos; al cerrar, ocultar, pasar a otra ventana o dejar de usarla avisa que salio (asi el panel apaga el
// "En linea" al instante). Cada visita (una pestaña en un modulo de una app, p. ej. /cartera/negocios) lleva su clave: el
// panel muestra entrada, salida y tiempo de cada una.
// No toca la sesion: el portal identifica a la persona con su cookie de renovacion sin rotarla, y un error se ignora.
(function () {
  if (window.__latidoPortal) return; // por si una app lo incluye dos veces
  window.__latidoPortal = true;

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

  // App y modulo de la ruta (/cartera/negocios/12 -> "cartera/negocios"): si cambia sin recargar, empieza otra visita.
  function tramo(ruta) {
    var t = ruta.split('/').filter(Boolean);
    return (t[0] || '') + '/' + (t[1] && !/^\d+$/.test(t[1]) ? t[1] : '');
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
    var ruta = location.pathname;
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

  ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'scroll'].forEach(function (evento) {
    window.addEventListener(evento, interaccion, { passive: true, capture: true });
  });
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') ultimaInteraccion = Date.now();
    revisar();
  });
  window.addEventListener('focus', function () {
    ultimaInteraccion = Date.now();
    revisar();
  });
  window.addEventListener('blur', revisar);
  window.addEventListener('pagehide', function () {
    medir();
    avisar(true);
    visita = null;
  });
  setInterval(revisar, PASO_MS);
  revisar();
})();
