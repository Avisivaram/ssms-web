import express from 'express';
import mustBeAuthenticated from '../middleware/must-be-authenticated.js';
import wrap from '../lib/wrap.js';

const router = express.Router();
const id = (value) => typeof value === 'string' && value.length <= 255;
const optionalId = (value) => value === undefined || id(value);
const procedureEndpoint =
  /^\/api\/connections\/[\w.%~-]+\/databases\/[\w.%~!'()*-]+\/procedures\/[\w.%~!'()*-]+\/[\w.%~!'()*-]+$/;

function validTab(tab) {
  return (
    tab &&
    id(tab.id) &&
    tab.id !== '' &&
    optionalId(tab.queryId) &&
    optionalId(tab.batchId) &&
    id(tab.connectionId) &&
    typeof tab.showSchema === 'boolean' &&
    (tab.draft === undefined || typeof tab.draft === 'string') &&
    typeof tab.name === 'string' &&
    (!tab.procedure ||
      (typeof tab.procedure.endpoint === 'string' &&
        procedureEndpoint.test(tab.procedure.endpoint) &&
        id(tab.procedure.database) &&
        id(tab.procedure.revision)))
  );
}

router.get(
  '/api/editor-workspace',
  mustBeAuthenticated,
  wrap(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const key = req.session?.passport?.user?.key;
    if (!key) return res.utils.data({ enabled: false });
    const saved = await req.models.users.getEditorWorkspace(
      req.user.id,
      key,
      req.activeBrowserTab ?? null
    );
    return saved
      ? res.utils.data({ ...saved, enabled: true })
      : res.utils.unauthorized();
  })
);

router.put(
  '/api/editor-workspace',
  mustBeAuthenticated,
  wrap(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const key = req.session?.passport?.user?.key;
    const { ownerId, revision, workspace } = req.body;
    if (!key || ownerId !== req.user.id) return res.utils.forbidden();
    if (
      !Number.isInteger(revision) ||
      revision < 0 ||
      revision >= 2147483647 ||
      !Array.isArray(workspace?.tabs) ||
      !workspace.tabs.length ||
      !workspace.tabs.every(validTab) ||
      new Set(workspace.tabs.map((tab) => tab.id)).size !==
        workspace.tabs.length ||
      !workspace.tabs.some((tab) => tab.id === workspace.activeTabId)
    ) {
      return res.utils.error('Invalid editor workspace.');
    }
    const saved = await req.models.users.saveEditorWorkspace(
      req.user.id,
      key,
      req.activeBrowserTab ?? null,
      revision,
      workspace
    );
    if (!saved)
      return res.status(409).json({
        title: 'Workspace changed in another session. Reload to resume saving.',
      });
    return res.utils.data({ revision: revision + 1 });
  })
);

export default router;
