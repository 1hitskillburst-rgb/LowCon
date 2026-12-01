import type { NavigationTab } from './types';

export type WorkspaceOverlayKind = 'settings' | 'profile';
export type WorkspaceBaseTab = Exclude<NavigationTab, WorkspaceOverlayKind>;

export interface WorkspaceNavigationState {
  tab: WorkspaceBaseTab;
  overlay: WorkspaceOverlayKind | null;
}

export function isWorkspaceOverlayTab(tab: NavigationTab): tab is WorkspaceOverlayKind {
  return tab === 'settings' || tab === 'profile';
}

export function resolveNavigationTransition(
  current: WorkspaceNavigationState,
  targetTab: NavigationTab,
): WorkspaceNavigationState {
  if (isWorkspaceOverlayTab(targetTab)) {
    return {
      tab: current.tab,
      overlay: targetTab,
    };
  }
  return {
    tab: targetTab,
    overlay: null,
  };
}
