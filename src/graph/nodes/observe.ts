// Builds the current page snapshot and drains newly collected browser errors.

import { BrowserSession } from '../../browser/session.js';
import { SnapshotObserver } from '../../browser/observer.js';
import { AgentState } from '../state.js';

export function createObserveNode(session: BrowserSession) {
  return async (state: AgentState): Promise<Partial<AgentState>> => {
    const page = session.getPage();
    const observer = new SnapshotObserver(page);
    const observation = await observer.observe();
    const errors = session.drainErrors();

    return {
      observation,
      consoleErrors: errors.consoleErrors,
      networkErrors: errors.networkErrors,
      needsHitl: false,
    };
  };
}
