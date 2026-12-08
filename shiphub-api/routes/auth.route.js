
import { Router } from 'express';

import {
  loginController,
  refreshController,
  logoutController,
  getCurrentUser,
} from '../controllers/auth.controller.js';
import { authenticate } from '../middleware/authenticate.js';

const authRouter = Router();

authRouter.get('/me', authenticate, getCurrentUser);

authRouter.post('/login', loginController);
authRouter.post('/refresh', refreshController);
authRouter.post('/logout', logoutController);

export default authRouter;
