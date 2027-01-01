import { getBasenameFromPath } from './projectTree';
import type { AgentProject, Session } from './types';

export const DEFAULT_PROJECT_VISIBLE_SESSIONS = 6;

/**
 * Normalizes a local folder path into a case-insensitive key suitable for
 * deduplicating projects across Windows/POSIX separators and trailing slashes.
 */
export function normalizeProjectPathKey(rawPath: string): string {
  const cleaned = rawPath.trim().replace(/\\/g, '/').replace(/\/+$/, '');
  return cleaned.toLowerCase();
}

/**
 * Derives a short display name for a project from its folder path.
 */
export function getProjectNameFromPath(rootDir: string): string {
  const base = getBasenameFromPath(rootDir);
  return base || rootDir.trim();
}

/**
 * Formats a timestamp as a compact relative age matching the sidebar Projects list
 * (e.g. "now", "12m", "3h", "11d", "1mo", "2y").
 */
export function formatCompactRelativeAge(timestampMs: number, nowMs = Date.now()): string {
  if (!Number.isFinite(timestampMs) || timestampMs <= 0) return '';
  const diffSec = Math.max(0, Math.floor((nowMs - timestampMs) / 1000));
  if (diffSec < 60) return 'now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 30) return `${diffDays}d`;
  const diffMonths = Math.floor(diffDays / 30);
  if (diffMonths < 12) return `${diffMonths}mo`;
  const diffYears = Math.floor(diffDays / 365);
  return `${Math.max(1, diffYears)}y`;
}

export interface AgentProjectGroup {
  id: string;
  name: string;
  rootDir: string;
  isUnassigned: boolean;
  project?: AgentProject;
  sessions: Session[];
  latestActivityAt: number;
}

function getSessionActivity(session: Session): number {
  return Math.max(session.updatedAt || 0, session.createdAt || 0);
}

function sortSessionsForProject(sessions: Session[]): Session[] {
  return [...sessions].sort((a, b) => {
    const pinDiff = Number(b.isPinned === true) - Number(a.isPinned === true);
    if (pinDiff !== 0) return pinDiff;
    return getSessionActivity(b) - getSessionActivity(a);
  });
}

function sessionMatchesQuery(session: Session, q: string): boolean {
  if (!q) return true;
  if (session.title.toLowerCase().includes(q)) return true;
  return session.messages.some((m) => m.content.toLowerCase().includes(q));
}

/**
 * Groups Agent sessions by their assigned project (plus a trailing "General"
 * group for unassigned/legacy Agent sessions), respecting optional search text.
 */
export function buildProjectSessionGroups(params: {
  projects: AgentProject[];
  agentSessions: Session[];
  searchQuery?: string;
}): AgentProjectGroup[] {
  const q = (params.searchQuery ?? '').trim().toLowerCase();
  const projectMap = new Map<string, AgentProject>();
  const buckets = new Map<string, Session[]>();

  for (const project of params.projects) {
    if (!project.id || !project.rootDir.trim()) continue;
    projectMap.set(project.id, project);
    buckets.set(project.id, []);
  }

  const unassigned: Session[] = [];

  for (const session of params.agentSessions) {
    const assignedProject = session.projectId ? projectMap.get(session.projectId) : undefined;
    const projectNameMatches = Boolean(
      q && assignedProject && assignedProject.name.toLowerCase().includes(q),
    );
    if (q && !projectNameMatches && !sessionMatchesQuery(session, q)) {
      continue;
    }
    if (assignedProject) {
      buckets.get(assignedProject.id)?.push(session);
    } else {
      unassigned.push(session);
    }
  }

  const projectGroups: AgentProjectGroup[] = [];
  for (const project of projectMap.values()) {
    const sessions = sortSessionsForProject(buckets.get(project.id) ?? []);
    if (q && sessions.length === 0 && !project.name.toLowerCase().includes(q)) {
      continue;
    }
    const latestSessionAt = sessions.reduce(
      (max, s) => Math.max(max, getSessionActivity(s)),
      0,
    );
    const latestActivityAt = Math.max(
      latestSessionAt,
      project.updatedAt || 0,
      project.createdAt || 0,
    );
    projectGroups.push({
      id: project.id,
      name: project.name || getProjectNameFromPath(project.rootDir),
      rootDir: project.rootDir,
      isUnassigned: false,
      project,
      sessions,
      latestActivityAt,
    });
  }

  projectGroups.sort((a, b) => b.latestActivityAt - a.latestActivityAt);

  if (unassigned.length > 0) {
    const sortedUnassigned = sortSessionsForProject(unassigned);
    const latestActivityAt = sortedUnassigned.reduce(
      (max, s) => Math.max(max, getSessionActivity(s)),
      0,
    );
    projectGroups.push({
      id: '__unassigned__',
      name: 'General',
      rootDir: '',
      isUnassigned: true,
      sessions: sortedUnassigned,
      latestActivityAt,
    });
  }

  return projectGroups;
}
