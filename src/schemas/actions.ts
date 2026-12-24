// Structured schemas for browser decisions, recovery plans, and verification results.

import { z } from 'zod';

export const BrowserActionTypeSchema = z.enum([
  'click',
  'fill',
  'select',
  'check',
  'uncheck',
  'hover',
  'press',
  'scroll',
  'navigate',
  'wait',
]);

export const AgentControlActionSchema = z.enum([
  'finish_check',
  'human_help',
]);

export const ActionTypeSchema = z.union([BrowserActionTypeSchema, AgentControlActionSchema]);

export type BrowserActionType = z.infer<typeof BrowserActionTypeSchema>;
export type ActionType = z.infer<typeof ActionTypeSchema>;

export const AgentActionStepSchema = z.object({
  action: BrowserActionTypeSchema,
  targetRef: z.string().optional(),
  fallbackLocator: z.string().optional(),
  value: z.string().optional(),
});

export type AgentActionStep = z.infer<typeof AgentActionStepSchema>;

export const AgentDecisionSchema = z.object({
  action: ActionTypeSchema.describe('Next action to perform or control signal'),
  targetRef: z
    .string()
    .optional()
    .describe('Element reference ID from the observation (e.g., e12). Required for element actions.'),
  fallbackLocator: z
    .string()
    .optional()
    .describe('Optional Playwright locator fallback if targetRef cannot be resolved'),
  value: z
    .string()
    .optional()
    .describe('Input text for fill, option for select, key for press, URL for navigate, or ms for wait'),
  confidence: z.number().min(0).max(1).describe('Confidence in this decision from 0.0 to 1.0'),
  reasoning: z.string().min(1).describe('Concise explanation of why this action advances the goal'),
  actionPlan: z.array(AgentActionStepSchema)
    .min(2)
    .max(8)
    .optional()
    .describe('Optional sequential browser actions for the same page. Use for safe fill/check/hover/scroll sequences; stop before navigation, submit, or modal-changing actions.'),
});

export type AgentDecision = z.infer<typeof AgentDecisionSchema>;

export const RecoveryDecisionSchema = z.object({
  strategy: z.enum(['retry_with_new_target', 'close_overlay_or_wait', 'abort_step', 'human_help']),
  newTargetRef: z.string().optional().describe('Updated element ref from the fresh observation'),
  newAction: BrowserActionTypeSchema.optional().describe('Optionally adjusted browser action'),
  value: z.string().optional(),
  rootCause: z.string().min(1).describe('Why the previous attempt failed'),
  reasoning: z.string().min(1).describe('Why this recovery strategy should resolve the failure'),
  confidence: z.number().min(0).max(1),
});

export type RecoveryDecision = z.infer<typeof RecoveryDecisionSchema>;

export const CriterionVerdictSchema = z.object({
  criterion: z.string(),
  status: z.enum(['pass', 'fail', 'unknown']),
  evidence: z.array(z.string()).default([]),
  reasoning: z.string(),
});

export type CriterionVerdict = z.infer<typeof CriterionVerdictSchema>;

export const VerificationResultSchema = z.object({
  overallStatus: z.enum(['pass', 'fail']),
  confidence: z.number().min(0).max(1),
  summary: z.string(),
  criteriaVerdicts: z.array(CriterionVerdictSchema),
  missingOrFailed: z.array(z.string()).default([]),
}).superRefine((result, ctx) => {
  if (result.overallStatus === 'pass') {
    const invalid = result.criteriaVerdicts.filter((v) => v.status !== 'pass');
    if (invalid.length > 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'A pass verdict cannot contain fail or unknown criteria.',
        path: ['criteriaVerdicts'],
      });
    }
  }
  if (result.overallStatus === 'fail' && result.missingOrFailed.length === 0) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'A fail verdict must identify missing or failed criteria.',
      path: ['missingOrFailed'],
    });
  }
});

export type VerificationResult = z.infer<typeof VerificationResultSchema>;
