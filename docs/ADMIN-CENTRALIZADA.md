# Administración centralizada de usuarios y roles

Estado: **construido y probado en local, sin desplegar** (2026-12-09). Pasos de despliegue al final.

## Objetivo

Que TI administre **todo** desde el portal (`/admin` → Aplicaciones): quién entra a cada app, con qué rol, con qué datos propios de la app (área, funcionalidades adicionales, cargo...), y qué funcionalidades tiene cada rol. Las pantallas de Usuarios y Roles de cada app se retiran. Decisión del usuario el 2026-12-09; reemplaza la regla "no se crean usuarios solos" del [plan de login global](PLAN-LOGIN-GLOBAL.md) (sección 6, punto 2).

Decisiones:

| Tema | Decisión |
|---|---|
| Dónde viven los roles y usuarios de cada app | **En la base de cada app, como hoy.** Cada app sigue revisando permisos con su propia lógica. El portal no guarda roles: los lee y escribe por la API de administración de la app. |
| Qué se administra desde el portal | Usuarios (crear, editar, activar o desactivar), roles (crear, editar, borrar, funcionalidades) y los campos propios de cada app. |
| RR.HH. | Todo desde el portal, también las cuentas de empleados (vinculadas a su ficha de empleado). |
| Dar acceso a una app | Se elige el rol en ese momento y la persona queda creada en la app al instante. |
| Quitar el acceso (y ya no tenerlo por ningún equipo) | La persona queda desactivada en la app. Si lo recupera, se reactiva con sus roles de antes (si nunca existió en la app, hay que crearla eligiendo rol). |
| Pantallas viejas de Usuarios y Roles | Sus rutas muestran un aviso con enlace al portal; las escrituras de su API responden 410 con `PORTAL_AUTH=required`. Comercial las conserva hasta pasar al login del portal (fase 6). |

## Arquitectura

```
Panel /admin ──► portal-auth  /api/apps/:slug/admin/*   (es_admin, o quien administra esa app con permisos reducidos: ver auth/README.md "Administradores por app"; auditoría del portal)
                     │  X-Portal-Admin-Key + X-Portal-Actor
                     ▼
               app   /api/portal-admin/*   (router común + adaptador propio)
```

- **Router común** `auth/cliente/portalAdmin.routes.js`: se copia idéntico en cada app (`backend/src/modules/portalAdmin/portalAdmin.routes.js`). Valida la llave y los datos y delega en el adaptador.
- **Adaptador** `backend/src/modules/portalAdmin/portalAdmin.adapter.js`: propio de cada app; traduce su modelo (rol único o varios, campos, catálogo de funcionalidades) al contrato.
- **Llave**: la app la lee de `PORTAL_ADMIN_KEY`; el portal, de `PORTAL_APP_<SLUG>_KEY`. La URL base de la API de cada app, de `PORTAL_APP_<SLUG>_URL` (p. ej. `https://<dominio de Cartera>/api`). Sin llave en la app, la ruta responde 404.

## Contrato (versión 1)

Respuestas `{ success: true, data }`; errores con el `errorHandler` de cada app (`{ success: false, message }`).

| Ruta | Qué hace |
|---|---|
| `GET /esquema` | `{ contrato, rolMultiple, rolesEditables?, funcionalidades: [{ clave, nombre, descripcion?, grupo? }], rolCampos: [Campo], usuarioCampos: [Campo], funcionalidadesPorPersona, roles: [{ nombre, es_admin, protegido?, descripcion?, permisos, campos, total_usuarios }] }`. `protegido`: la app usa el rol por su nombre (no se edita ni se borra). `rolesEditables: false`: roles fijos (Companion). |
| `GET /usuarios` | `[{ email, nombre, activo, roles, campos, funcionalidades_adicionales }]` |
| `PUT /usuarios/:email` | Crea o actualiza `{ nombre, roles, activo?, campos?, funcionalidades_adicionales? }`. Si la app exige contraseña, se guarda una aleatoria que nadie conoce (el ingreso es por el portal). |
| `POST /usuarios/:email/desactivar` · `/reactivar` | Desactiva (nunca borra) o reactiva con sus roles de antes. Responden `{ desactivado | reactivado, existe }`. |
| `GET /opciones/:campo?q=` | Opciones de un campo de tipo `busqueda` (p. ej. el empleado de RR.HH.). |
| `POST /roles` · `PUT /roles/:nombre` · `DELETE /roles/:nombre` | `{ nombre, permisos, campos? }`. Renombrar actualiza a quienes lo tienen; borrar exige que nadie lo tenga; el rol administrador no se borra. |

`Campo` = `{ clave, etiqueta, tipo: 'texto' | 'opcion' | 'multiple' | 'busqueda', opciones?: [{ valor, etiqueta }], requerido?, ayuda? }`. Para `busqueda`, `GET /usuarios` puede traer `campos.<clave>_etiqueta` con el texto a mostrar. Los roles se identifican siempre por **nombre**; con `rolMultiple: false` la lista `roles` lleva exactamente uno.

## Cada app

| App (slug) | Rol | Funcionalidades | Campos propios | Reglas que conserva |
|---|---|---|---|---|
| Cartera (`cartera`) | varios | módulos del menú (Baía Kristal, Oliv, Accesos) | — | renombrar actualiza cuentas; no se borra un rol en uso ni el administrador |
| Siger (`siger`) | varios | `utils/catalogoPermisos.js` (por módulo) + adicionales por persona | cargo, teléfono | Superadmin, Administrador e Inspector protegidos; borrado lógico (volver a crear restaura) |
| Contrataciones (`solicitudes`) | varios | `FUNCIONALIDADES_DISPONIBLES` + adicionales por persona | cargo, teléfono; por rol: qué solicitudes ve | renombrar actualiza aprobadores por frente y desvíos de workflow; no se borra un rol en uso ahí |
| Comercial (`comercial`) | varios | secciones del menú | proyectos del asesor (múltiple), cargo, teléfono | **sigue con su login propio**: las cuentas que crea el portal no tienen contraseña conocida (entran con Microsoft o con "regenerar contraseña" en Comercial) |
| Bases (`bases`) | uno | `FUNCIONALIDADES_DISPONIBLES` | área de revisión (obligatoria si el rol revisa APUs y ETs) | el administrador no cambia funcionalidades |
| Companion (`companion`) | uno, fijo (`admin`, `usuario`) | — | — | roles no editables |
| RR.HH. (`hrsm`) | varios | `PERMISOS_DISPONIBLES` | ficha de empleado (búsqueda; obligatoria con EMPLEADO) | ADMIN y EMPLEADO protegidos; una ficha, una cuenta; el nombre de una cuenta vinculada sale de la ficha. El adaptador no llama a la API de servicio del portal (evita el ciclo); el alta automática al registrar un empleado sigue igual |

## Pruebas hechas (2026-12-09, local, bases nuevas; nada de producción)

- Portal: `npm test` 95 pruebas (9 nuevas en `test/appAdmin.test.js`: llamadas con llave y actor, rechazo sin dar acceso, errores 502, auditoría de roles, desactivación y reactivación automáticas por acceso directo, equipo, borrado de equipo y desactivación de la persona).
- Cada app real contra una base nueva con sus migraciones: esquema, crear y renombrar rol, permiso inválido, crear persona con campos, rol inexistente, desactivar, reactivar, borrar rol en uso, y sus reglas propias (área de Bases, ficha de empleado de RR.HH., roles protegidos, alcance de Contrataciones).
- Navegador (portal + las 7 apps): dar acceso eligiendo rol, crear y asignar rol en lote, crear rol con funcionalidades, roles protegidos en solo lectura, roles fijos de Companion, proyectos de Comercial, búsqueda de empleado en RR.HH.
- Con `PORTAL_AUTH=required`, las escrituras viejas de usuarios y roles responden 410 y `/portal-admin` sigue funcionando.
- No probado: producción, y los frontends de las apps compilados con Vite (solo se revisó la sintaxis del `App.jsx` cambiado).

## Despliegue (en orden)

1. **Llaves**: generar una llave larga por app (p. ej. `openssl rand -base64 48`).
2. **Cada app** (Coolify): variable `PORTAL_ADMIN_KEY` = su llave, y desplegar. Sin la variable la ruta no existe (404), así que se puede desplegar antes que el portal.
3. **Portal Auth**: por cada app `PORTAL_APP_<SLUG>_URL` (dominio público de la app + su prefijo de API: `/api`, o `/api/v1` en Bases) y `PORTAL_APP_<SLUG>_KEY` (la misma llave). Slugs: `CARTERA`, `SIGER`, `SOLICITUDES`, `COMERCIAL`, `BASES`, `COMPANION`, `HRSM`. Desplegar.
4. **Gateway**: desplegar (panel nuevo y bloqueo de `/…/api/portal-admin` por el gateway).
5. Verificar en `/admin` → Aplicaciones → cada app: pestañas Personas y Roles cargan; dar acceso a alguien de prueba eligiendo rol; quitárselo y ver que queda inactivo en la app.

Reversa: quitar `PORTAL_APP_<SLUG>_*` en Portal Auth deja esa app "sin conectar" (el panel vuelve a solo dar acceso). Las pantallas viejas de cada app se recuperan revirtiendo su `App.jsx` y sus rutas de usuarios y roles.
