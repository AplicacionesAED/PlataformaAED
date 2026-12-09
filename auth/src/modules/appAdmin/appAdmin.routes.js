// /api/apps/:slug/admin/* -- administracion de usuarios y roles DENTRO de cada app (solo es_admin). Ver
// docs/ADMIN-CENTRALIZADA.md y appAdmin.service.js.
const express = require('express');
const { z } = require('zod');
const validate = require('../../middlewares/validate');
const asyncHandler = require('../../utils/asyncHandler');
const { ok } = require('../../utils/ApiResponse');
const { requireAuth, requireAdmin } = require('../../middlewares/auth');
const { ctx } = require('../usuario/usuario.controller');
const service = require('./appAdmin.service');

const nombreRol = z.string().trim().min(1).max(100);
const campos = z.record(z.string(), z.any());
const personaSchema = z.object({
  roles: z.array(nombreRol).max(20),
  campos: campos.optional(),
  funcionalidades_adicionales: z.array(z.string().min(1).max(100)).max(200).optional(),
  activo: z.boolean().optional(),
  darAcceso: z.boolean().optional(),
});
const correoSchema = z.object({ email: z.string().trim().toLowerCase().email().max(255) });
const rolSchema = z.object({ nombre: nombreRol, permisos: z.array(z.string().min(1).max(100)).max(200).default([]), campos: campos.optional() });
const rolCambioSchema = z.object({ nombre: nombreRol.optional(), permisos: z.array(z.string().min(1).max(100)).max(200).optional(), campos: campos.optional() });

const router = express.Router({ mergeParams: true });
router.use(requireAuth, requireAdmin);

const slug = (req) => String(req.params.slug ?? '').toLowerCase();
const h = (fn) => asyncHandler(async (req, res) => ok(res, (await fn(req)) ?? null));

router.get('/esquema', h((req) => service.esquema(slug(req))));
router.get('/usuarios', h((req) => service.usuarios(slug(req))));
router.get('/opciones/:campo', h((req) => service.opciones(slug(req), req.params.campo, String(req.query.q ?? '').slice(0, 100))));
router.put('/personas/:usuarioId', validate(personaSchema), h((req) => service.guardarPersona(slug(req), Number(req.params.usuarioId), req.body, ctx(req))));
router.post('/usuarios/desactivar', validate(correoSchema), h((req) => service.desactivar(slug(req), req.body.email, ctx(req))));
router.post('/usuarios/reactivar', validate(correoSchema), h((req) => service.reactivar(slug(req), req.body.email, ctx(req))));
router.post('/roles', validate(rolSchema), h((req) => service.crearRol(slug(req), req.body, ctx(req))));
router.put('/roles/:nombre', validate(rolCambioSchema), h((req) => service.actualizarRol(slug(req), req.params.nombre, req.body, ctx(req))));
router.delete('/roles/:nombre', h((req) => service.eliminarRol(slug(req), req.params.nombre, ctx(req))));

module.exports = router;
