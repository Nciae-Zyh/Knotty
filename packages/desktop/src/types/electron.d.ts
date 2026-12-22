import type { KnottyBridgeApi } from './bridge';

declare global {
  interface Window {
    knottyBridge?: KnottyBridgeApi;
  }
}

export type {
  DragEndResult,
  KnottyBridgeApi,
  KnottyEnvInfo,
  MainActionEvent,
  OpenWorkspaceWindowOptions,
  WorkspaceSubView,
} from './bridge';
