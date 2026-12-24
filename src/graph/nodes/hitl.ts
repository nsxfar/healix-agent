// Implements LangGraph human approval, guidance, and abort interrupts.

import { interrupt } from '@langchain/langgraph';
import { AgentState } from '../state.js';

export interface HitlInterruptPayload {
  type: 'human_help_required';
  runId: string;
  url: string;
  pageTitle: string;
  goal: string;
  proposedAction?: string;
  proposedTargetRef?: string;
  confidence?: number;
  reasoning?: string;
  availableElements: Array<{ ref: string; tag: string; name: string }>;
}

export interface HitlResumeResponse {
  action?: 'approve' | 'guide' | 'abort';
  guidance?: string;
}

export function createHitlNode() {
  return async (state: AgentState): Promise<Partial<AgentState>> => {
    const start = Date.now();
    const obs = state.observation;
    const dec = state.currentDecision;

    const payload: HitlInterruptPayload = {
      type: 'human_help_required',
      runId: state.runId,
      url: obs?.url ?? state.scenario.startUrl,
      pageTitle: obs?.title ?? '',
      goal: state.scenario.goal,
      proposedAction: dec?.action,
      proposedTargetRef: dec?.targetRef,
      confidence: dec?.confidence,
      reasoning: dec?.reasoning,
      availableElements: (obs?.elements ?? []).slice(0, 15).map((e) => ({
        ref: e.ref,
        tag: e.tag,
        name: e.name,
      })),
    };

    const response = interrupt(payload) as HitlResumeResponse | string | undefined;

    let guidance: string | undefined;
    let aborted = false;

    if (typeof response === 'string') {
      if (response.trim().toLowerCase() === 'abort') {
        aborted = true;
      } else if (response.trim().length > 0) {
        guidance = response.trim();
      }
    } else if (response && typeof response === 'object') {
      if (response.action === 'abort') {
        aborted = true;
      } else if (response.guidance) {
        guidance = response.guidance;
      }
    }

    return {
      needsHitl: false,
      aborted,
      humanGuidance: guidance,
      finalStatus: aborted ? 'interrupted' : state.finalStatus,
      summary: aborted ? 'Test aborted by human during HITL pause.' : state.summary,
      steps: [
        {
          stepNumber: state.stepCount,
          timestamp: new Date().toISOString(),
          phase: 'hitl',
          url: obs?.url ?? '',
          pageTitle: obs?.title ?? '',
          action: aborted ? 'abort' : 'human_guidance',
          value: guidance,
          reasoning: aborted ? 'Human aborted execution' : `Human guidance: ${guidance ?? 'approved'}`,
          success: !aborted,
          durationMs: Date.now() - start,
        },
      ],
    };
  };
}
