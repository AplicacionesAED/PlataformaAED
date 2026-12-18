const express = require('express');
const validate = require('../../middlewares/validate');
const { requireAuth, requireAdmin, requireAdminDeApps } = require('../../middlewares/auth');
const { idParam, appIdParam, crearUsuarioSchema, actualizarUsuarioSchema } = require('./usuario.schema');
const controller = require('./usuario.controller');

const router = express.Router();
router.use(requireAuth);

// Lectura que tambien usa la administracion delegada (filtrada a sus apps); lo demas, solo el administrador del portal.
router.get('/', requireAdminDeApps, controller.listar);
router.get('/actividad', requireAdminDeApps, controller.actividad);
router.get('/uso', requireAdminDeApps, controller.usoApps);
router.get('/uso/apps/:appId/modulos', requireAdminDeApps, validate(appIdParam, 'params'), controller.usoPorModulo);
router.use(requireAdmin);
router.post('/', validate(crearUsuarioSchema), controller.crear);
router.patch('/:id', validate(idParam, 'params'), validate(actualizarUsuarioSchema), controller.actualizar);
router.get('/:id/visitas', validate(idParam, 'params'), controller.visitas);
router.post('/:id/reset-password', validate(idParam, 'params'), controller.resetearPassword);
router.delete('/:id', validate(idParam, 'params'), controller.eliminar);

module.exports = router;
