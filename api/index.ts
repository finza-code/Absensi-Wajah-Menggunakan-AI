import express from 'express';
import { apiRouter } from '../server/routes.js';

const app = express();

app.use('/api', apiRouter);

export default app;
