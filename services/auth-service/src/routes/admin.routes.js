import { Router } from 'express';
import { getAllUsers } from '../controllers/admin.controller.js';
import { authenticate } from '../middlewares/auth.middleware.js';
import { authorize } from '../middlewares/role.middleware.js';

const router = Router();
router.get('/users', authenticate, authorize('admin'), getAllUsers);
export default router;
