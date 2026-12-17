import { Router } from 'express';
import * as authController from '../controllers/auth.controller.js';
import { authenticate } from '../middlewares/auth.middleware.js';
import { rateLimit } from '../middlewares/rate-limit.middleware.js';

const router = Router();

router.post('/register', rateLimit({ name: 'register', windowSeconds: 3600, maxRequests: 5 }), authController.register);
router.post('/login', rateLimit({ name: 'login', windowSeconds: 900, maxRequests: 10 }), authController.login);
router.get('/get-me', authenticate, authController.getMe);
router.post('/refresh-token', rateLimit({ name: 'refresh', windowSeconds: 900, maxRequests: 30 }), authController.refreshToken);
router.post('/logout', authController.logout);
router.post('/logout-all', authController.logoutAll);
router.post('/forgot-password', rateLimit({ name: 'forgot-password', windowSeconds: 3600, maxRequests: 5 }), authController.forgotPassword);
router.post('/verify-otp', rateLimit({ name: 'verify-otp', windowSeconds: 300, maxRequests: 10 }), authController.verifyOtp);
router.post('/reset-password', authController.resetPassword);

export default router;
