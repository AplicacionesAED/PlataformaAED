// Administracion de usuarios y roles desde el portal AED (fuente unica: Plataforma AED/auth/cliente/portalAdmin.routes.js).
// Se copia IDENTICO en cada app como backend/src/modules/portalAdmin/portalAdmin.routes.js y se monta en su router de la API
// como `router.use('/portal-admin', require('../modules/portalAdmin/portalAdmin.routes'))`. Lo propio de cada app vive en
// ./portalAdmin.adapter.js (ver el contrato en Plataforma AED/docs/ADMIN-CENTRALIZADA.md).
//
// Solo lo llama el servicio del portal (de servidor a servidor) con la llave PORTAL_ADMIN_KEY en la cabecera
// X-Portal-Admin-Key. Sin esa variable la ruta no existe (404). X-Portal-Actor lleva el correo del administrador del portal
// que hizo el cambio, para la auditoria propia de la app.
const crypto = require('crypto');
const express = require('express');
const { z } = require('zod');
const ApiError = require('../../utils/ApiError');
const adapter = require('./portalAdmin.adapter');

const CONTRATO = 1;
const router = express.Router();

const huella = (v) => crypto.createHash('sha256').update(String(v)).digest();

router.use((req, res, next) => {
  const esperada = process.env.PORTAL_ADMIN_KEY;
  if (!esperada) return next(new ApiError(404, 'Ruta no encontrada'));
  const recibida = req.get('x-portal-admin-key');
  if (!recibida || !crypto.timingSafeEqual(huella(esperada), huella(recibida))) return next(new ApiError(401, 'Llave de administración inválida'));
  const email = String(req.get('x-portal-actor') ?? '').trim().toLowerCase().slice(0, 255);
  req.portalActor = { email: email || null };
  return next();
});

const correo = z.string().trim().toLowerCase().email().max(255);
const nombreRol = z.string().trim().min(1).max(100);
const campos = z.record(z.string(), z.any());
const usuarioSchema = z.object({
  nombre: z.string().trim().min(1).max(200),
  roles: z.array(nombreRol).max(20),
  activo: z.boolean().optional(),
  campos: campos.optional(),
  funcionalidades_adicionales: z.array(z.string().min(1).max(100)).max(200).optional(),
});
const rolSchema = z.object({ nombre: nombreRol, permisos: z.array(z.string().min(1).max(100)).max(200).default([]), campos: campos.optional() });
const rolCambioSchema = z.object({ nombre: nombreRol.optional(), permisos: z.array(z.string().min(1).max(100)).max(200).optional(), campos: campos.optional() });

const leer = (schema, valor) => {
  const r = schema.safeParse(valor);
  if (!r.success) throw new ApiError(400, 'Datos inválidos', r.error.issues);
  return r.data;
};
const responder = (fn) => async (req, res, next) => {
  try {
    res.json({ success: true, data: (await fn(req)) ?? null });
  } catch (err) {
    next(err);
  }
};

router.get('/esquema', responder(async () => ({ contrato: CONTRATO, ...(await adapter.esquema()) })));
router.get('/usuarios', responder(() => adapter.listarUsuarios()));
router.put('/usuarios/:email', responder((req) => adapter.guardarUsuario(leer(correo, req.params.email), leer(usuarioSchema, req.body), req.portalActor)));
router.post('/usuarios/:email/desactivar', responder((req) => adapter.desactivarUsuario(leer(correo, req.params.email), req.portalActor)));
router.post('/usuarios/:email/reactivar', responder((req) => adapter.reactivarUsuario(leer(correo, req.params.email), req.portalActor)));
router.get('/opciones/:campo', responder(async (req) => {
  if (!adapter.opciones) throw new ApiError(404, 'Campo sin opciones');
  return adapter.opciones(String(req.params.campo), String(req.query.q ?? '').trim().slice(0, 100));
}));
router.post('/roles', responder((req) => adapter.crearRol(leer(rolSchema, req.body), req.portalActor)));
router.put('/roles/:nombre', responder((req) => adapter.actualizarRol(leer(nombreRol, req.params.nombre), leer(rolCambioSchema, req.body), req.portalActor)));
router.delete('/roles/:nombre', responder((req) => adapter.eliminarRol(leer(nombreRol, req.params.nombre), req.portalActor)));

module.exports = router;
