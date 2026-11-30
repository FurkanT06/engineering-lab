import { parseDataset, auditDataset, repairDataset } from '/engines/splittrace.mjs';
import { exploreWorkflow, replayTrace, policies } from '/engines/retryscope.mjs';

self.addEventListener('message', ({ data }) => {
  const { id, kind, payload } = data;
  try {
    let result;
    if (kind === 'audit') result = auditDataset(parseDataset(payload.text, payload.format), payload.config);
    else if (kind === 'repair') result = repairDataset(payload.records, payload.config);
    else if (kind === 'explore') result = exploreWorkflow(payload);
    else if (kind === 'compare') result = policies.map((policy) => exploreWorkflow({ ...payload, policy: typeof policy === 'string' ? policy : policy.id }));
    else if (kind === 'replay') result = replayTrace(payload.trace, payload.options);
    else throw new Error('Unknown workbench operation.');
    self.postMessage({ id, result });
  } catch (error) {
    self.postMessage({ id, error: { name: error?.name || 'Error', message: error?.message || String(error), code: error?.code } });
  }
});
