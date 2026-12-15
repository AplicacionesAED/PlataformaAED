const express = require('express');
const validate = require('../../middlewares/validate');
const { requireAuth, requireAdmin } = require('../../middlewares/auth');
const { idParam, appIdParam, crearUsuarioSchema, actualizarUsuarioSchema } = require('./usuario.schema');
const controller = require('./usuario.controller');

const router = express.Router();
router.use(requireAuth, requireAdmin);

router.get('/', controller.listar);
router.get('/actividad', controller.actividad);
router.get('/uso', controller.usoApps);
router.get('/uso/apps/:appId/modulos', validate(appIdParam, 'params'), controller.usoPorModulo);
router.post('/', validate(crearUsuarioSchema), controller.crear);
router.patch('/:id', validate(idParam, 'params'), validate(actualizarUsuarioSchema), controller.actualizar);
router.get('/:id/visitas', validate(idParam, 'params'), controller.visitas);
router.post('/:id/reset-password', validate(idParam, 'params'), controller.resetearPassword);

module.exports = router;
