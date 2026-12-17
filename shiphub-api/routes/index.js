import express from 'express';
import authRouter from './auth.route.js';
import carrierHookRouter from './carrier-webhook.route.js'
import sellerDashboardRouter from './seller-dashboard.route.js'
import sellerSearchRouter from './seller-search.route.js'
import { authorize } from '../middleware/authorization.js';
import { authenticate } from '../middleware/authenticate.js';

const app = express();

app.use(express.json());

app.use('/auth', authRouter);

app.use('/webhooks', carrierHookRouter);

app.use('/dashboard', 
    authenticate, 
    authorize('SELLER'), 
    sellerDashboardRouter
);

// for project submission, search endpoint required, point to same set of handlers as /dashboard
app.use('/search', 
    authenticate, 
    authorize('SELLER'), 
    sellerSearchRouter
);



export default app;