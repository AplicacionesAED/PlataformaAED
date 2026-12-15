const express = require('express');
const validate = require('../../middlewares/validate');
const { requireAuth, requireAdminDeApps } = require('../../middlewares/auth');
const { idParam } = require('../usuario/usuario.schema');
const { concederSchema } = require('./acceso.schema');
const controller = require('./acceso.controller');

const router = express.Router();
// Tambien la administracion delegada: cada operacion se limita a sus apps (acceso.controller/service).
router.use(requireAuth, requireAdminDeApps);

router.get('/matriz', controller.matriz);
router.post('/', validate(concederSchema), controller.conceder);
router.delete('/:id', validate(idParam, 'params'), controller.revocar);

module.exports = router;
