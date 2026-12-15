const express = require('express');
const validate = require('../../middlewares/validate');
const { requireAuth, requireAdmin, requireAdminDeApps } = require('../../middlewares/auth');
const { idParam } = require('../usuario/usuario.schema');
const { crearEquipoSchema, actualizarEquipoSchema, miembrosSchema } = require('./equipo.schema');
const controller = require('./equipo.controller');

const router = express.Router();
router.use(requireAuth);

// La lista la lee tambien la administracion delegada (solo los equipos que dan sus apps); cambiar equipos, solo el portal.
router.get('/', requireAdminDeApps, controller.listar);
router.use(requireAdmin);
router.post('/', validate(crearEquipoSchema), controller.crear);
router.patch('/:id', validate(idParam, 'params'), validate(actualizarEquipoSchema), controller.actualizar);
router.delete('/:id', validate(idParam, 'params'), controller.eliminar);
router.put('/:id/miembros', validate(idParam, 'params'), validate(miembrosSchema), controller.fijarMiembros);

module.exports = router;
