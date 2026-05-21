import { Router, type Request, type Response } from 'express';
import { z } from 'zod';

import { mcpBridge } from '../mcp/antigravity-mcp-bridge';
import { ValidationError } from '../utils/errors';

export const mcpRouter: Router = Router();

mcpRouter.get('/tools', (_req: Request, res: Response) => {
  res.json({ tools: mcpBridge.listTools() });
});

const invokeSchema = z.object({
  tool: z.string().min(1),
  args: z.record(z.unknown()).default({}),
});

mcpRouter.post('/invoke', async (req: Request, res: Response) => {
  const parsed = invokeSchema.safeParse(req.body);
  if (!parsed.success) {
    throw new ValidationError('Invalid invoke body', parsed.error.flatten());
  }
  const result = await mcpBridge.invokeTool(parsed.data.tool, parsed.data.args);
  res.json({ ok: true, result });
});
