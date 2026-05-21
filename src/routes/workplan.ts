import fs from 'fs/promises';
import path from 'path';
import { Router, type Request, type Response } from 'express';
import { logger } from '../utils/logger';

export const workplanRouter: Router = Router();

const AGENTS_ROOT = path.resolve(__dirname, '../../../.agents');

interface WorkplanResponse {
  agentsConfig: Record<string, unknown>;
  pipelineSpec: { format: 'markdown'; content: string };
  toolCatalog: Record<string, unknown>;
  meta: { loadedAt: string; rootPath: string };
}

const readJson = async (relPath: string): Promise<Record<string, unknown>> => {
  const full = path.join(AGENTS_ROOT, relPath);
  const raw = await fs.readFile(full, 'utf-8');
  return JSON.parse(raw) as Record<string, unknown>;
};

const readText = async (relPath: string): Promise<string> => {
  const full = path.join(AGENTS_ROOT, relPath);
  return fs.readFile(full, 'utf-8');
};

/**
 * GET /agent-workplan
 *
 * Returns the live contents of the .agents/ workspace so the Flutter client
 * can render the Antigravity Workplan inside the app (rather than only in
 * the README). Refreshed on every request so edits to .agents/ show up
 * immediately during a demo.
 */
workplanRouter.get('/', async (_req: Request, res: Response) => {
  try {
    const [agentsConfig, toolCatalog, pipelineSpec] = await Promise.all([
      readJson('agents.config.json'),
      readJson('tools/mcp-tools.json'),
      readText('workflows/sdd-pipeline.md'),
    ]);

    const payload: WorkplanResponse = {
      agentsConfig,
      pipelineSpec: { format: 'markdown', content: pipelineSpec },
      toolCatalog,
      meta: {
        loadedAt: new Date().toISOString(),
        rootPath: AGENTS_ROOT,
      },
    };
    res.json(payload);
  } catch (err) {
    logger.error({ err }, 'failed to load Antigravity workplan');
    res.status(500).json({
      error: 'WORKPLAN_LOAD_FAILED',
      message: err instanceof Error ? err.message : String(err),
    });
  }
});
