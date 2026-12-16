# Plataforma AED — Gateway

Punto de entrada único para unificar las apps de AED bajo un solo dominio,
sin fusionar sus códigos ni sus despliegues. Decisión y contexto completo
discutidos con el usuario el 2026-09-30 (ver historial de esa conversación
si hace falta el razonamiento completo) — resumen:

- **Backends separados, siempre.** Cada app maneja datos de un dominio de
  negocio distinto (RR.HH., Cartera, contratos...) — no hay razón para
  mezclarlos en un solo backend/base de datos sin importar la estrategia de
  frontend.
- **Etapa 1 (esto, lo que hay hoy en este repo): gateway con ruteo por
  path.** Un solo dominio, cada app bajo su propio prefijo
  (`/hrsm`, `/cartera`, ...), reenviado tal cual al contenedor de esa app
  — CERO cambios al backend de cada app, solo 2 build-args nuevos en el
  frontend (`VITE_API_BASE_URL`, `VITE_BASE_PATH`) para que sepa que no
  vive en la raíz. Esto da un dominio unificado, pero **cruzar de una app a
  otra sigue recargando la página completa** — es una limitación real del
  navegador al cruzar de un "path" a otro solo si son apps servidas por
  separado (no hay problema de origen cruzado porque comparten dominio,
  pero cada una es un bundle de JS distinto).
- **Etapa 2 (a futuro, NO empezada todavía): shell compartido con
  micro-frontends** (tipo Module Federation) para navegación sin recargas
  entre apps + nav persistente. Deliberadamente fuera de alcance de esta
  etapa — se decidió no arrancar por ahí directo porque es mucho más
  grande/riesgoso, y esta etapa 1 ya entrega valor real (dominio único) sin
  ese costo.
- **SSO (login único vía Azure AD):** completamente independiente de
  todo esto — funciona igual de bien con o sin gateway. Ver el módulo
  `auth.azure.js` de Solicitudes de Contratación como referencia, ya tiene
  parte de esto armado.

## Landing (React + Vite)

`gateway/` es una app React + Vite (mismo stack que las demás apps de AED,
tokens, `Badge` y `Field` copiados de la plantilla de diseño compartida, ver `DESIGN.md`). El `Dockerfile` la compila y
sirve el resultado con nginx, que además hace el ruteo por path. El catálogo
de tarjetas vive en `gateway/src/apps.js`: para habilitar una app, cambiar su
`estado` a `'disponible'` y poner su `href`. Cada app tiene su `acento` (color hex) que tiñe su tarjeta y, si tiene `salud` (ruta de healthcheck por el
gateway, ej. `/siger/health`), la tarjeta muestra "En línea" o "Sin respuesta" consultándola cada 60 s. La landing
también guarda en `localStorage` las últimas apps abiertas ("Recientes"), enfoca la búsqueda con `/` y abre la primera
coincidencia con Enter. Fotos del hero y logos de proyectos: `gateway/public/proyectos/` (WebP optimizados; fotos de
https://www.aed.com.co/todos-los-proyectos/, logos de los assets de Comercial y Cartera). Desarrollo: `cd gateway && npm
install && npm run dev` (puerto 5190).

## Cómo se conecta una app nueva al gateway

1. En el `vite.config.js` del frontend de esa app, confirmar que lee
   `VITE_BASE_PATH` para `base` (copiar el patrón de HRMS si no lo tiene).
2. En su `main.jsx`, `<BrowserRouter basename={import.meta.env.BASE_URL}>`
   (mismo patrón que HRMS).
3. En su `Dockerfile`, agregar el `ARG`/`ENV` `VITE_BASE_PATH` junto al que
   ya tenga para `VITE_API_BASE_URL` (ver el Dockerfile de HRMS).
4. Acá en `gateway/nginx.conf.template`: agregar un bloque `location
   /esa-app/` nuevo (copiar el de `/hrsm/`, cambiar el nombre de la
   variable de upstream).
5. En `gateway/src/apps.js`, marcar su tarjeta como `disponible` con su `href`.
6. Pasarle a esa app, al buildear su imagen, `VITE_API_BASE_URL=/esa-app/api`
   y `VITE_BASE_PATH=/esa-app/`.

## Probar localmente

```
docker compose up --build
```

Requiere las variables de entorno reales de HRMS disponibles en el shell
(`PGHOST`, `PGPASSWORD`, etc. — las mismas de `3. SISTEMA DE GESTIÓN DE
RECURSOS HUMANOS/backend/.env`) para que el contenedor de HRMS pueda migrar
y conectar a la base. Después: `http://localhost:8080/` (landing) y
`http://localhost:8080/hrsm/` (HRMS real, funcionando bajo el prefijo).

## Producción (Coolify)

Desplegado como su propio recurso Docker en Coolify (Build Pack: Dockerfile,
Base Directory `/gateway`, Dockerfile Location `/Dockerfile`, Ports Exposes
`80`). Coolify usa Caddy como proxy de borde (no Traefik).

**`HRMS_UPSTREAM` en producción es el DOMINIO PÚBLICO de HRMS** (ej.
`xxxxx.tu-servidor.sslip.io`), NO `hrms:3000` como en local — descubierto
en vivo (2026-09-30): Coolify aísla cada "Project" en su propia red Docker,
y el gateway y HRMS quedaron en proyectos distintos, así que el nombre de
red interna ("hrms") nunca resuelve (`host not found in upstream`). Salir
por el dominio público de HRMS funciona sin importar en qué proyecto esté
cada app — el tráfico vuelve a entrar por el mismo Caddy del servidor, que
lo rutea al contenedor correcto por Host header (por eso
`proxy_set_header Host ${HRMS_UPSTREAM}` en vez de `$host` — ver el
comentario en `nginx.conf.template`). Si en algún momento se ponen todas
las apps bajo el mismo Project de Coolify, se podría volver a nombres de
red interna, pero no es necesario: el dominio público funciona igual de
bien y es más robusto a como esté organizado Coolify.

## Conectar Cartera (2026-10-06)

Cartera ya soporta el prefijo (`VITE_BASE_PATH`, `basename` del router y
cookies propias `cartera_*`), asi que el cambio fue solo del lado del gateway:
bloque `location /cartera/` en `nginx.conf.template` (con
`client_max_body_size 50m` y timeouts de 300 s, porque Cartera sube Excel de
hasta 50 MB y sincroniza con Zoho/HubSpot), tarjeta en `src/apps.js` y servicio
`cartera` en `docker-compose.yml` para probar en local.

**Orden de despliegue en Coolify (importante):**
1. Cartera: agregar los build-args `VITE_API_BASE_URL=/cartera/api` y
   `VITE_BASE_PATH=/cartera/` y redeployar (se incrustan al compilar). Mientras
   tanto, al mismo dominio propio de Cartera sigue sirviendo la app con esos
   valores, asi que conviene decidir si se mantiene su dominio directo o se
   deja solo bajo el gateway.
2. Gateway: definir la variable `CARTERA_UPSTREAM` (dominio publico de Cartera,
   sin `https://`) **antes** de redeployar el gateway. Sin ella, nginx no arranca
   (`${CARTERA_UPSTREAM}` queda vacio en el `proxy_pass`).
3. Cartera: `CORS_ORIGIN` ya no importa para el acceso por el gateway (mismo
   origen), pero mantenerlo en el dominio del gateway si se accede por ahi.

## Bases Presupuestales

Conectada igual que Cartera: ruta `/bases/` en `gateway/nginx.conf.template`, tarjeta `disponible` en `gateway/src/apps.js`. La app se compila con `VITE_BASE_PATH=/bases/` (su API queda en `/bases/api/v1`).

**Orden de despliegue en Coolify (importante):**
1. Desplegar Bases (build-arg `VITE_BASE_PATH=/bases/`) y copiar su dominio público.
2. Gateway: definir la variable `BASES_UPSTREAM` (dominio público de Bases, sin `https://`) **antes** de redeployar el gateway. Sin ella nginx no arranca y se cae todo el portal.
3. Redeployar el gateway y probar `https://portal.aed-it.com/bases/`.

## Contrataciones (ruta `/solicitudes/`)

Conectada igual que Cartera y Bases: ruta `/solicitudes/` en `gateway/nginx.conf.template` (con `client_max_body_size 20m` por las subidas) y tarjeta `disponible` en `gateway/src/apps.js`. La app se compila con `VITE_BASE_PATH=/solicitudes/`.

**Orden de despliegue en Coolify (importante):**
1. Solicitudes: build-arg `VITE_BASE_PATH=/solicitudes/` y variables `FRONTEND_URL=https://portal.aed-it.com/solicitudes`, `CORS_ORIGIN=https://portal.aed-it.com`, `AZURE_REDIRECT_URI=https://portal.aed-it.com/solicitudes/api/auth/azure/callback`; redeployar.
2. Azure: registrar ese `AZURE_REDIRECT_URI` como Redirect URI tipo "Web" en el App Registration (sin esto el login con Microsoft falla con `AADSTS50011`; el login por contraseña sigue funcionando).
3. Gateway: definir `SOLICITUDES_UPSTREAM` (dominio público de Solicitudes, sin `https://`) **antes** de redeployar el gateway.

## Centro de Aplicaciones Comerciales

Conectada igual que Cartera: ruta `/comercial/` en `gateway/nginx.conf.template` (con `client_max_body_size 20m` por los PDF y Word que se suben) y tarjeta en `gateway/src/apps.js`. Desde el 2026-11-23 la tarjeta está en "En desarrollo" (`estado: 'proximamente'`): no abre la app, pero la ruta `/comercial/` sigue activa entrando por URL; para volver a mostrarla como disponible, `estado: 'disponible'`. La app se compila con `VITE_BASE_PATH=/comercial/`. La app vieja (`cac.aed-it.com`) sigue funcionando por su cuenta, sin pasar por el gateway.

**Orden de despliegue en Coolify (importante):**
1. App nueva: build-arg `VITE_BASE_PATH=/comercial/` y variables `FRONTEND_URL=https://portal.aed-it.com/comercial`, `CORS_ORIGIN=https://portal.aed-it.com`, `HUBSPOT_REDIRECT_URI=https://portal.aed-it.com/comercial/api/auth/hubspot/callback`; desplegar.
2. HubSpot: registrar ese `HUBSPOT_REDIRECT_URI` como URL de redireccionamiento de la app (sin esto nadie puede entrar: el login con contraseña esta oculto).
3. Gateway: definir `COMERCIAL_UPSTREAM` (dominio publico de la app, sin `https://`) **antes** de redeployar el gateway. Sin ella nginx no arranca y se cae todo el portal.

## SIGER

Conectada igual que Cartera: ruta `/siger/` en `gateway/nginx.conf.template` (con `client_max_body_size 20m` por las fotos de evidencia) y tarjeta `disponible` en `gateway/src/apps.js`. La app se compila con `VITE_BASE_PATH=/siger/` y vive en el proyecto "9. SIGER" de Coolify (Dockerfile en la raíz del repo `9.Siger`, puerto 3001, con su propia base Postgres).

**Orden de despliegue en Coolify (importante):**
1. App: build-arg `VITE_BASE_PATH=/siger/` y variables `FRONTEND_URL=https://portal.aed-it.com/siger`, `CORS_ORIGIN=https://portal.aed-it.com`, `AZURE_REDIRECT_URI=https://portal.aed-it.com/siger/api/auth/azure/callback`; desplegar.
2. Azure: registrar ese `AZURE_REDIRECT_URI` como Redirect URI tipo "Web" en el App Registration.
3. Gateway: definir `SIGER_UPSTREAM` (dominio público de la app, sin `https://`) **antes** de redeployar el gateway. Sin ella nginx no arranca y se cae todo el portal.

## AED Companion

El bot de actas de Teams, ahora web app. Conectada igual que Cartera: ruta `/companion/` en `gateway/nginx.conf.template` (timeouts de 300 s porque regenerar o aprobar un acta llama a la IA y tarda 1-2 min) y tarjeta `disponible` en `gateway/src/apps.js` (healthcheck `/companion/health`). En el login global su slug es `companion` (migración `auth/src/db/migrations/20261203000000-app-companion.js`); reemplaza al viejo `actas`, que se quitó del catálogo el 2026-11-23.

**Orden de despliegue en Coolify (importante):**
1. App: desplegarla compilada para vivir bajo `/companion/` y comprobar `/health` en su dominio público.
2. Portal Auth: redeployar (corre la migración al arrancar y agrega `companion` al catálogo).
3. Gateway: definir `COMPANION_UPSTREAM` (dominio público de la app, sin `https://`) **antes** de redeployar el gateway. Sin ella nginx no arranca y se cae todo el portal.
4. Redeployar el gateway y probar `https://portal.aed-it.com/companion/`.
5. En `/admin`, dar acceso a `companion` a las personas o equipos que la usan (con login activo, la tarjeta solo se ve con ese acceso).

## Bitácora de Obra (en migración)

Se está migrando al stack de las demás apps en un ambiente aparte (proyecto de Coolify "5. BITACORA DE OBRA", repo `AplicacionesAED/BitacoraObra`); la versión vieja sigue en `bitacorabaiakristal.aed-it.com`. Ruta `/bitacora/` en `gateway/nginx.conf.template` hacia ese ambiente de prueba (hasta 100 MB por envío: una bitácora se crea con todas sus fotos), tarjeta todavía "en desarrollo" con `slug`, `salud` y `href` en `gateway/src/apps.js`, slug `bitacora` en el login global (migración `auth/src/db/migrations/20261216020000-app-bitacora.js`) y en el importador (`IMPORT_DB_BITACORA`, copia su bcrypt de `"Usuario"."passwordHash"`). La app está en `PORTAL_AUTH=required` (2026-12-16) y su API pasa por la segunda barrera (`auth_request`) como `/siger/`. Usuarios importados desde la base de producción de Bitácora (18 activos).

**Orden de despliegue:** igual que Companion: la app compilada para `/bitacora/` primero, luego definir `BITACORA_UPSTREAM` en el Gateway **antes** de su redeploy (sin ella nginx no arranca y se cae todo el portal), y después el push que redeploya Portal Auth y Gateway.

## Tarjetas bloqueadas y orden

El orden de las tarjetas en `gateway/src/apps.js` es el de los proyectos de Coolify (sin el número). Una app con `estado: 'disponible'` y `bloqueada: true` sigue en "Disponibles" pero su tarjeta no abre la app ("Acceso bloqueado", sin enlace). Es solo la tarjeta: la ruta del gateway (`/solicitudes/`, `/bases/`) sigue activa y se puede entrar escribiendo la URL. Hoy no hay ninguna bloqueada (Contrataciones se desbloqueó el 2026-11-18 y Bases Presupuestales el 2026-11-23). Para desbloquear una, borrar su línea `bloqueada: true`.

## Diseño de la landing

La landing usa la misma identidad que las apps (Solicitudes, Cartera, RR.HH., Bases): `gateway/src/tokens.css` es copia de la de las apps, Inter alojada (`@fontsource-variable/inter`, sin Google Fonts), barra azul marino con el logo en silueta blanca, tarjetas blancas con borde suave, campo de búsqueda de 44 px e insignias de estado. Si cambian los tokens de las apps, copiar de nuevo `tokens.css`.

## Cabeceras de seguridad (2026-10-27)

`gateway/security-headers.conf` define HSTS, CSP, X-Frame-Options, X-Content-Type-Options, Referrer-Policy y
Permissions-Policy para todo el portal (landing y apps). Las cabeceras equivalentes que mande una app se ocultan
(`proxy_hide_header`) para que mande solo la politica del gateway. CSP: todo `'self'` (las apps no cargan recursos externos),
`style-src 'unsafe-inline'` por los estilos en linea de React/ApexCharts, `img-src data: blob:`. Si una app necesita un
origen externo (CDN, iframe, Google Drive embebido), agregarlo ahi y redeployar el gateway.

## Login global (en construcción)

Ver `docs/PLAN-LOGIN-GLOBAL.md`. La landing ya trae el login, el cambio de contraseña y la administración de accesos (`gateway/src/auth`, `gateway/src/admin`), pero quedan **apagados** salvo que el build lleve `VITE_PORTAL_AUTH=true`: sin eso el portal es el de siempre. El servicio que los respalda vive en `auth/` (ver `auth/README.md`).

Probarlo en local: servicio de login en `auth/` (`npm run dev`, puerto 3060, con su base y `PORTAL_REFRESH_COOKIE_PATH=/portal/api/auth`) y en `gateway/` `VITE_PORTAL_AUTH=true npm run dev`; Vite reenvía `/portal/api` al servicio. Las pruebas del servicio se corren en serie (`npm test` en `auth/`) porque comparten la base de pruebas.

### Segunda barrera en el gateway (2026-12-15)

Antes de cada llamada a la API de una app (`/<app>/api/...`) el gateway pregunta a Portal Auth (`auth_request` a
`GET /api/auth/verificar?app=<slug>`, ver `auth/src/modules/auth/auth.verificar.js`) si la sesión sigue válida y si la
persona tiene **hoy** acceso a esa app. Quitar un acceso o desactivar a alguien corta al instante (15 s de caché), sin esperar
a que venza el token. La app sigue verificando la firma de la sesión como siempre (primera barrera).

- Apps: Contrataciones, Cartera, RR.HH., Bases, SIGER y Companion. **No** Comercial (aún no usa el login del portal).
- Quedan fuera: `/auth/*` y `/health` de cada app (sin ellos la app no sabría mandar al login del portal) y
  `/cartera/api/fiducia/upload` (carga diaria de n8n con `X-API-Key`). El HTML y los archivos de las apps no se revisan.
- Respuestas: 401 `No autenticado` (la app renueva o manda al login) y 403 `El portal no te da acceso a <App>. Pide acceso a TI.`
  (el mismo texto de la app: su pantalla de "sin acceso" lo reconoce). Llevan la cabecera `X-Gateway`.
- Si Portal Auth no responde o responde algo inesperado, el gateway deja pasar (la primera barrera sigue).
- Interruptor `GATEWAY_VALIDAR_SESION` (`on` la enciende; otro valor la apaga). **Obligatoria**: sin definirla nginx no arranca.
- Probado en local con nginx real y portal/app simulados (sesión válida, sin sesión, sin acceso, portal caído, rutas con `..`,
  subidas grandes, interruptor). Pendiente: `/hrsm/uploads/*` (archivos de RR.HH. servidos sin sesión fuera de `/api`).

### Despliegue del login global en Coolify

1. **Portal Auth** (recurso en el proyecto `0. GATEWAY`, Base Directory `/auth`): desplegarlo y comprobar `/health` y `/api/.well-known/jwks.json` en su dominio.
2. **Gateway:** definir `PORTAL_AUTH_UPSTREAM` (dominio público de Portal Auth, sin `https://`) **antes** de redeployar; sin ella nginx no arranca y se cae todo el portal. El gateway reenvía `/portal/` a ese servicio y sirve `index.html` para `/login`, `/cambiar-password` y `/admin`.
3. Con el login todavía apagado (sin build-arg), comprobar que `https://portal.aed-it.com/portal/api/.well-known/jwks.json` responde y que el portal sigue igual.
4. Importar las personas actuales (`auth/scripts/importarUsuarios.js`, simulacro primero).
5. Encender: build-arg `VITE_PORTAL_AUTH=true` en el gateway y redeploy. Para apagarlo, quitar el build-arg y redeployar.
