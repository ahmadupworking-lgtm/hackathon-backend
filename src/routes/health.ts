import { Router } from 'express';
import { config } from '../config/env';
import { antigravityClient } from '../services/antigravity-client';
import { getStateStore } from '../services/state-store';

export const healthRouter: Router = Router();

healthRouter.get('/', (_req, res) => {
  res.json({
    ok: true,
    service: 'content-to-action-backend',
    nodeEnv: config.nodeEnv,
    antigravity: { mode: antigravityClient.mode, primary: config.vertex.primary },
    stateStore: { mode: getStateStore().mode },
    time: new Date().toISOString(),
  });
});
