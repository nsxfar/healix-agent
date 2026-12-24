// Input contract and validation rules for scenario JSON files.

import { z } from 'zod';

export const TestScenarioSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string().default(''),
  startUrl: z.string().url(),
  goal: z.string().min(1),
  successCriteria: z.array(z.string().min(1)).min(1),
  testData: z.record(z.string(), z.unknown()).optional(),
  allowedOrigins: z.array(z.string().url()).optional(),
  tags: z.array(z.string()).optional(),
});

export type TestScenario = z.infer<typeof TestScenarioSchema>;
