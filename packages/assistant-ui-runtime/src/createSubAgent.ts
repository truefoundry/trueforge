import { SYSTEM_TOOL_NAME, isSystemToolInfoType, type ToolCall } from './server/index.js';

export function isCreateSubAgentToolCall(toolCall: Pick<ToolCall, 'toolInfo' | 'function'>): boolean {
  // Gateway may attach system toolInfo on persisted turns, but streamed
  // model.message tool calls often only carry function.name. Without the fallback,
  // foldPeerThreads never nests child threads under the spawning tool call.
  if (
    toolCall.toolInfo != null &&
    isSystemToolInfoType(toolCall.toolInfo.type) &&
    toolCall.toolInfo.name === SYSTEM_TOOL_NAME.CREATE_SUB_AGENT
  ) {
    return true;
  }
  return toolCall.function.name === SYSTEM_TOOL_NAME.CREATE_SUB_AGENT;
}
