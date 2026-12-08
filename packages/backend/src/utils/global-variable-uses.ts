import { normalizeFlowData } from '../bot-engine/normalize-flow.js';

/**
 * Which global variables a flow names: {{global.x}} / global.x anywhere in its settings, and
 * Variable / List Membership nodes set to "global". A node whose name is built at run time
 * ({{...}} in it) cannot be resolved here: `dynamic` says the flow has one.
 */
export function globalVariableUses(flowData: string): { names: Set<string>; dynamic: boolean } {
  const names = new Set<string>();
  let dynamic = false;
  for (const m of flowData.matchAll(/global\.([\w-]+)/g)) names.add(m[1]);
  let nodes: any[] = [];
  try { nodes = normalizeFlowData(JSON.parse(flowData)).nodes; } catch { /* the engine cannot load it either */ }
  for (const n of nodes) {
    const d = n.data ?? {};
    if (d.scope !== 'global') continue;
    const name = n.type === 'variable' ? d.variableName : d.actionType === 'listMembership' ? d.listName : undefined;
    if (typeof name !== 'string' || !name) continue;
    if (name.includes('{{')) dynamic = true;
    else names.add(name);
  }
  return { names, dynamic };
}
