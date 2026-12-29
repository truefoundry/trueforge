import { z } from '@hono/zod-openapi';

/** Decision-model metadata for one classified `exec`. Extra fields can land here later. */
export const ExecApprovalDecisionSchema = z
  .object({
    confidence: z.number().min(0).max(1).describe('How likely the decision model thinks the pending command is safe.'),
  })
  .describe('Classifier score for one exec.')
  .openapi('ExecApprovalDecision');

export type ExecApprovalDecision = z.infer<typeof ExecApprovalDecisionSchema>;
