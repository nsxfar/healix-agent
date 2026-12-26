// LangGraph workflow definition and routing rules between agent nodes.

import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { END, BaseCheckpointSaver, START, StateGraph } from '@langchain/langgraph';
import { AppConfig } from '../config.js';
import { BrowserSession } from '../browser/session.js';
import { AgentState, AgentStateAnnotation } from './state.js';
import { createInitNode } from './nodes/init.js';
import { createObserveNode } from './nodes/observe.js';
import { createReasonNode } from './nodes/reason.js';
import { createActNode } from './nodes/act.js';
import { createRecoverNode } from './nodes/recover.js';
import { createVerifyNode } from './nodes/verify.js';
import { createHitlNode } from './nodes/hitl.js';
import { createReportNode } from './nodes/report.js';
import { ConfiguredChatModel } from '../llm/factory.js';

export function routeAfterHitl(state: AgentState):
  'report' | 'observe' | 'reason' | 'verify' | 'act' {
  if (state.aborted) return 'report';
  if (state.humanGuidance !== undefined) return 'reason';
  if (state.currentDecision?.action === 'human_help') return 'reason';
  if (state.currentDecision?.action === 'finish_check') return 'verify';
  return 'act';
}

export function buildHealixGraph(params: {
  reasonerModels: ConfiguredChatModel[];
  recoveryModels: ConfiguredChatModel[];
  verifierModels: ConfiguredChatModel[];
  session: BrowserSession;
  config: AppConfig;
  checkpointer?: BaseCheckpointSaver;
}) {
  const { reasonerModels, recoveryModels, verifierModels, session, config } = params;
  const checkpointer = params.checkpointer;

  const graph = new StateGraph(AgentStateAnnotation)
    .addNode('init', createInitNode(session))
    .addNode('observe', createObserveNode(session))
    .addNode('reason', createReasonNode(reasonerModels, config))
    .addNode('act', createActNode(session, config.actionTimeoutMs))
    .addNode('recover', createRecoverNode(recoveryModels, session, config))
    .addNode('verify', createVerifyNode(verifierModels, session, config))
    .addNode('hitl', createHitlNode())
    .addNode('report', createReportNode(session, config))
    .addEdge(START, 'init')
    .addEdge('init', 'observe')
    .addEdge('observe', 'reason')
    .addConditionalEdges('reason', (state: AgentState) => {
      if (state.needsHitl) return 'hitl';
      if (state.blockedReason) return 'report';
      if (state.currentDecision?.action === 'finish_check') return 'verify';
      return 'act';
    })
    .addConditionalEdges('hitl', (state: AgentState) => {
      return routeAfterHitl(state);
    })
    .addConditionalEdges('act', (state: AgentState) => {
      if (state.lastOutcome?.success) return 'observe';
      if (
        state.retryCount <= config.maxRetriesPerAction &&
        state.recoveryCount < config.maxRecoveries
      ) {
        return 'recover';
      }
      return 'verify';
    })
    .addConditionalEdges('recover', (state: AgentState) => {
      if (state.needsHitl) return 'hitl';
      if (state.currentDecision?.action === 'finish_check') return 'verify';
      return 'act';
    })
    .addConditionalEdges('verify', (state: AgentState) => {
      if (state.verification?.overallStatus === 'pass') return 'report';
      if (
        state.verifyCount <= config.maxVerifyRetries &&
        state.stepCount < config.maxSteps
      ) {
        return 'observe';
      }
      return 'report';
    })
    .addEdge('report', END);

  return graph.compile({ checkpointer });
}
