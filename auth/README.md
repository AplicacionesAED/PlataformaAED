# portal-auth

Servicio de login global del portal AED: autentica a las personas (Microsoft o correo y contraseña), decide a qué apps puede entrar cada una (por persona o por equipo) y emite la sesión que las apps verifican. Los permisos finos siguen dentro de cada app. Plan, decisiones y fases: [`../docs/PLAN-LOGIN-GLOBAL.md`](../docs/PLAN-LOGIN-GLOBAL.md).

Express + Sequelize + PostgreSQL (JavaScript plano), mismas convenciones que las demás apps (módulos `model/schema/service/controller/routes`, `ApiError`, contrato `{ success, data }`). Todo vive bajo `/api`; el gateway lo publica como `/portal/api/*`.

## Estado

Fase 1 (servicio) construida y probada en local. **No está desplegada**: el recurso `Portal Auth` existe en Coolify (proyecto `0. GATEWAY`) pero sin desplegar, y ninguna app ni el gateway lo usan todavía.

## Desarrollo

```
cp .env.example .env     # completar DATABASE_URL (base propia terminada en _dev) y DATABASE_URL_TEST
npm install
npm run db:migrate
npm run dev              # http://localhost:3060
npm test                 # exige DATABASE_URL_TEST con una base terminada en _test
```

Sin `PORTAL_JWT_PRIVATE_KEY_B64` en desarrollo se genera una llave efímera (las sesiones se pierden al reiniciar). En producción es obligatoria: PEM privado RSA en base64, en una sola línea.

## Rutas

| Ruta | Quién | Qué |
|---|---|---|
| `POST /api/auth/login` | público | correo + contraseña |
| `GET /api/auth/azure/login?next=` y `.../callback` | público | login con Microsoft (valida `state`; `next` solo acepta rutas del portal) |
| `POST /api/auth/refresh` | cookie de renovación | rota el token y vuelve a comprobar que la persona siga activa |
| `POST /api/auth/logout` | cualquiera | revoca la renovación y limpia cookies |
| `POST /api/auth/cambiar-password` | autenticado | cambio (obligatorio en el primer ingreso con temporal) |
| `POST /api/auth/suplantar` `{ usuarioId }` | solo `es_admin` (sin estar ya suplantando) | entra como otra persona activa que no sea administradora; cierra la sesión del administrador |
| `POST /api/auth/suplantar/fin` | cookie de renovación de una sesión suplantada | regresa a la cuenta del administrador (si sigue activo y administrador) |
| `POST /api/auth/actividad` `{ ruta, visita, segundos, salio }` | cookie de renovación (sin rotarla) | latido de `gateway/public/actividad.js`: marca la última actividad o la salida y suma los segundos de uso a la visita y a la app (204; 401 sin sesión, sin limpiar cookies) |
| `GET /api/me` | autenticado | persona, apps permitidas y equipos (`suplantadoPor` en una sesión suplantada) |
| `GET /api/.well-known/jwks.json` | público | llave pública para verificar sesiones |
| `/api/usuarios`, `/api/equipos`, `/api/apps`, `/api/accesos` (+ `/matriz`), `/api/auditoria` (filtros `accion`, `actorId`, `usuarioId` = todo lo que toca a una persona, `desde`/`hasta` en AAAA-MM-DD hora Colombia; `limit` hasta 1000 para exportar), `/api/auditoria/alertas?dias=7` (robos de sesión, bloqueos, fallidos y correos con 3+ fallos) | solo `es_admin` | administración |

## Sesión

- Cookie `portal_session` (JWT `RS256`, 60 min) y `portal_refresh` (opaca, 7 días, rotativa; solo se guarda su hash). `HttpOnly`, `SameSite=Lax`, `Secure` en producción.
- Claims: `sub`, `email`, `nombre`, `apps` (slugs permitidos), `equipos`, `cpw` (debe cambiar contraseña; las apps no deben dejarla entrar), `iss=portal.aed-it.com`, `aud=aed-apps`.
- Las apps verifican con la llave pública del JWKS. Un token de renovación revocado que reaparece pasados 30 s se toma como robo y cierra todas las sesiones de esa persona.
- **Auditoría**: las modificaciones guardan lo nuevo y, en `detalle.antes`, lo que había (`auditoria.service.js#cambiosConAntes`, solo lo que cambió); los cambios de miembros guardan `usuarioIds` (lista final), `agregados` y `quitados`. El panel muestra las alertas de los últimos 7 días arriba de la auditoría (y su número en la pestaña) y exporta a Excel lo filtrado (máximo 20.000 filas).
- **Última actividad** (`usuarios.ultima_actividad`): se marca al entrar, al renovar, en `/me` y con el latido; fuera del login a lo sumo cada 30 s (salvo justo después de una salida), y nunca durante una suplantación. El portal y cada app (Solicitudes, Cartera, RR.HH., Bases, SIGER, Comercial y Companion) cargan `<script src="/actividad.js" defer>` en su `index.html` (lo sirve el gateway, sin caché). El script mide los **segundos** de uso real (pestaña visible, ventana con el foco e interacción en los últimos 2 min) y avisa cada minuto mientras se usa; al cerrar, ocultar, cambiar de ventana o quedar quieta avisa la salida (`sendBeacon`), que se guarda en `usuarios.ultima_salida` (cerrar sesión también). El script se actualiza solo: cada 15 min (con la pestaña visible) vuelve a pedir `/actividad.js` y, si cambió, avisa lo pendiente, se detiene y carga la versión nueva sin recargar la página. El panel marca "En línea" con actividad en los últimos 2 min sin una salida posterior y refresca con `GET /api/usuarios/actividad` cada 30 s.
- **Eliminar persona** (`DELETE /api/usuarios/:id`, 2026-12-18): la baja normal sigue siendo desactivar. Solo se elimina de verdad a quien no tiene ninguna app asignada (directa o por un equipo, activa o no), no administra ninguna app y no es administrador del portal (ni uno mismo); si no, 409. Sus sesiones, equipos, uso y visitas se borran en cascada; la auditoría conserva lo que hizo (`actor_id` nulo) y registra `usuario.eliminar` con su correo y nombre. En `/admin`, botón "Eliminar" en la ficha de la persona cuando no tiene apps.
- **Uso y visitas** (`uso/uso.service.js`): cada aviso trae la clave de su visita (una pestaña en un módulo, `/cartera/negocios` → Cartera, "negocios"); `visitas` guarda entrada, salida y segundos (se borran a los 90 días) y `uso_apps` suma los segundos por persona, app y día. El servidor nunca cuenta más que el tiempo transcurrido desde el aviso anterior de esa visita (+15 s; 90 s en el primero). Un script viejo en caché que manda solo la ruta cuenta 2 min por aviso, como antes. La ficha de la persona muestra las visitas de 7 días (`GET /api/usuarios/:id/visitas`), juntando las seguidas del mismo módulo. La página de cada app tiene la pestaña Uso con el tiempo por módulo (`GET /api/usuarios/uso/apps/:appId/modulos?dias=7|30|90`; nombres legibles en `gateway/src/admin/modulos.js`).
- **Accesos sin uso** (`uso.service.js#sinUso`, va en `GET /api/usuarios/uso`): personas activas con acceso efectivo (directo o por equipo) a una app activa que no la usaron en 30 días. La ventana empieza como mucho en el primer registro de uso de la app (una app sin registros no se evalúa) y un acceso más nuevo que la ventana no se marca. La página de la app lo muestra en "Qué atender" y como filtro.
- `PORTAL_REFRESH_COOKIE_PATH` es la ruta que ve el navegador: `/api/auth` en local, `/portal/api/auth` detrás del gateway.
- **Suplantación** ("entrar como"): la sesión queda a nombre de la persona y lleva el claim `act` = `{ sub, nombre }` del administrador (RFC 8693); `cpw` va en falso. Dura máximo 60 min (`SUPLANTACION_MINUTES`): renovarla no la extiende. Dentro de ella no se administra ni se cambia la contraseña. Cae si el administrador deja de ser administrador activo. La auditoría registra `sesion.suplantar` y `sesion.suplantar-fin` a nombre del administrador. Las apps hoy no leen `act`, así que lo que se haga en ellas queda a nombre de la persona.

## Reglas de identidad

- El correo en minúsculas es la llave de todos. Los dominios de `PORTAL_CORPORATE_DOMAINS` entran **solo con Microsoft** (su contraseña, si existiera, no sirve).
- Los correos de `PORTAL_ADMIN_EMAILS` quedan como administradores al entrar con Microsoft (se crean si no existen).
- Contraseñas temporales: las genera el servicio, se devuelven una sola vez y obligan a cambiarlas. Cinco intentos fallidos bloquean la cuenta 15 minutos.

## Importar las personas actuales de las apps

```
node scripts/importarUsuarios.js                        # simulacro
node scripts/importarUsuarios.js --aplicar              # escribe en la base del portal
node scripts/importarUsuarios.js --apps=hrsm --aplicar  # solo RR.HH.
```

Lee (solo lectura) cada base indicada en `IMPORT_DB_SOLICITUDES`, `IMPORT_DB_CARTERA`, `IMPORT_DB_HRSM`, `IMPORT_DB_BASES`, `IMPORT_DB_COMERCIAL`, `IMPORT_DB_SIGER`, `IMPORT_DB_COMPANION` (ponerlas en el shell, nunca en un archivo del repositorio). Crea a las personas activas y les da acceso directo a las apps donde ya estaban activas. Contraseñas: solo de RR.HH. (mismo bcrypt que el portal) se copia el hash y si debe cambiarla, a quien no sea de dominio corporativo y no tenga ya contraseña en el portal; así sus ~700 personas siguen entrando con la suya. Las demás apps no copian contraseñas: las personas fuera del dominio corporativo reciben una temporal con "Restablecer contraseña".

## API de servicio (`/api/servicio/:app`)

Para que una app dé de alta a su propia gente sin pasar por TI (hoy RR.HH., donde cada empleado tiene cuenta). Se habilita por app con `PORTAL_SERVICE_KEY_<APP>` (p. ej. `PORTAL_SERVICE_KEY_HRSM`), que la app manda en la cabecera `X-Portal-Service-Key`; `X-Portal-Solicitado-Por` (opcional) guarda en la auditoría quién lo pidió dentro de la app.

| Ruta (`POST`) | Qué hace |
|---|---|
| `/personas` `{ email, nombre }` | Crea a la persona (sin contraseña) si no existe y le da acceso a la app |
| `/personas/quitar-acceso` `{ email }` | Quita el acceso directo a la app |
| `/personas/cambiar-correo` `{ anterior, nuevo, nombre }` | Renombra la cuenta (conserva la contraseña) si es solo de esta app; si no, da de alta el correo nuevo y quita la app al viejo |
| `/personas/password-temporal` `{ email }` | Contraseña temporal (una sola vez, obliga a cambiarla) |

Los accesos directos que crea quedan con `accesos.gestionado_por = <app>` (los ya existentes de RR.HH. se marcaron en la migración `20261124010000`); los que da un administrador quedan en `NULL`. El panel no ofrece limpiar los gestionados (la app los repondría al sincronizar) y avisa antes de quitarlos a mano.

Límites: solo toca el acceso a su propia app, nunca crea administradores, y nombre, correo o contraseña solo de personas que no son administradoras y no tienen acceso a otra app (ni directo ni por equipo). No reactiva a alguien que TI desactivó. Pruebas: `test/servicio.test.js`.

## Despliegue (Coolify)

Recurso Dockerfile, Base Directory `/auth`, puerto 3060, base Postgres propia. `npm start` migra y arranca. Variables: ver `.env.example`.

## Cliente para las apps (`cliente/portalAuth.js`)

Módulo que cada app copia **idéntico** en `backend/src/utils/portalAuth.js` para verificar la sesión del portal con la llave pública (JWKS, con caché y relectura al rotar la llave). Resuelve `ok`, `sin-acceso`, `cambiar-password` o `sin-sesion` y lee el modo de `PORTAL_AUTH` (`off|optional|required`). Pruebas: `test/cliente.test.js`. Si se cambia, volver a copiarlo a todas las apps.

## Administradores por app (administración delegada, 2026-12-15)

Un administrador del portal elige quién administra cada app (página de la app > Administradores; tabla `app_administradores`,
`POST/DELETE /api/apps/:id/administradores`, auditoría `app.administrador.agregar|quitar`). Esa persona ve `administra` en
`/api/me`, el enlace a la administración y una versión reducida a sus apps (Personas, Uso y Actividad de cada una).

- `middlewares/auth.js#requireAdminDeApps` deja pasar al administrador del portal (`req.alcance = null`) y a quien administra
  alguna app (`req.alcance` = sus ids); cada servicio filtra o rechaza con `req.alcance` (`exigirApp`). Mismas reglas que
  `requireAdmin` para la suplantación y la contraseña pendiente.
- Puede: leer `/usuarios` (todas las personas con lo básico; actividad y equipos solo de quien tiene sus apps), `/usuarios/actividad`,
  `/usuarios/uso` y el uso por módulo de sus apps, `/equipos` (solo los que dan sus apps), `/accesos/matriz` (sus apps, sin
  `administradores`), `/apps/conexiones`, `/auditoria?app=` (solo lo de sus apps, por `detalle.app`); dar acceso directo a sus apps;
  quitar accesos directos dados a mano; en `/apps/:slug/admin` leer, asignar roles existentes, desactivar y reactivar.
- No puede: crear, editar ni desactivar personas, contraseñas, equipos, apps, suplantar, alertas; dar una app a un equipo; quitar
  accesos por equipo, gestionados por otra app o de un administrador (del portal o de esa app); crear, editar o borrar roles; dar o
  quitar el rol `es_admin` de la app, cambiar funcionalidades por persona ni desactivar en la app a quien tiene el rol de
  administrador (`appAdmin.service.js#validarDelegado`, compara con lo que la persona tiene hoy en la app).
- Entrando como la persona (suplantación), el administrador ve su administración en **modo lectura**: `/me` trae `administra`,
  `requireAdminDeApps` deja pasar solo GET y el panel oculta las acciones. La administración completa sigue cerrada.
- Pruebas: `test/delegacion.test.js`.

## Administración de usuarios y roles de cada app (`/api/apps/:slug/admin`)

Solo `es_admin`. El panel crea, edita, activa o desactiva a las personas dentro de cada app y edita sus roles, llamando a la API `/portal-admin` de la app (router común `cliente/portalAdmin.routes.js`, copiado idéntico en cada app, más su adaptador). Quien pierde el acceso efectivo a una app queda desactivado en ella y quien lo recupera se reactiva (`src/modules/appAdmin/sincronizacion.js`). Todo queda en la auditoría (`app.usuario.*`, `app.rol.*`). Contrato, apps y despliegue: [`../docs/ADMIN-CENTRALIZADA.md`](../docs/ADMIN-CENTRALIZADA.md). Pruebas: `test/appAdmin.test.js`.
