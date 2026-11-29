export interface ProjectDirectoryEntry {
  path: string;
  type: 'file' | 'dir';
  sizeBytes?: number;
}

export interface ProjectTreeNode {
  name: string;
  path: string;
  type: 'dir' | 'file';
  sizeBytes?: number;
  children: ProjectTreeNode[];
}

export function getBasenameFromPath(rawPath: string): string {
  const cleaned = rawPath.trim().replace(/[\\/]+$/, '');
  if (!cleaned) return '';
  const parts = cleaned.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? cleaned;
}

export function buildProjectTree(entries: ProjectDirectoryEntry[]): ProjectTreeNode[] {
  const roots: ProjectTreeNode[] = [];
  const dirMap = new Map<string, ProjectTreeNode>();

  const ensureDir = (dirPath: string): ProjectTreeNode => {
    const existing = dirMap.get(dirPath);
    if (existing) return existing;

    const parts = dirPath.split('/');
    const name = parts[parts.length - 1] ?? dirPath;
    const node: ProjectTreeNode = {
      name,
      path: dirPath,
      type: 'dir',
      children: [],
    };
    dirMap.set(dirPath, node);

    if (parts.length <= 1) {
      roots.push(node);
    } else {
      const parentPath = parts.slice(0, -1).join('/');
      const parent = ensureDir(parentPath);
      parent.children.push(node);
    }
    return node;
  };

  for (const entry of entries) {
    const cleanPath = entry.path.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    if (!cleanPath) continue;

    if (entry.type === 'dir') {
      ensureDir(cleanPath);
      continue;
    }

    const parts = cleanPath.split('/');
    const fileName = parts[parts.length - 1] ?? cleanPath;
    const fileNode: ProjectTreeNode = {
      name: fileName,
      path: cleanPath,
      type: 'file',
      sizeBytes: entry.sizeBytes,
      children: [],
    };
    if (parts.length <= 1) {
      roots.push(fileNode);
    } else {
      const parent = ensureDir(parts.slice(0, -1).join('/'));
      parent.children.push(fileNode);
    }
  }

  const sortNodes = (nodes: ProjectTreeNode[]) => {
    nodes.sort((a, b) => {
      if (a.type !== b.type) return a.type === 'dir' ? -1 : 1;
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    });
    for (const node of nodes) {
      if (node.children.length > 0) {
        sortNodes(node.children);
      }
    }
  };
  sortNodes(roots);
  return roots;
}

export function filterProjectTree(nodes: ProjectTreeNode[], query: string): ProjectTreeNode[] {
  const q = query.trim().toLowerCase();
  if (!q) return nodes;

  const filtered: ProjectTreeNode[] = [];
  for (const node of nodes) {
    if (node.type === 'file') {
      if (node.name.toLowerCase().includes(q) || node.path.toLowerCase().includes(q)) {
        filtered.push(node);
      }
      continue;
    }

    const matchedChildren = filterProjectTree(node.children, q);
    if (matchedChildren.length > 0 || node.name.toLowerCase().includes(q)) {
      filtered.push({
        ...node,
        children: matchedChildren.length > 0 ? matchedChildren : node.children,
      });
    }
  }
  return filtered;
}
