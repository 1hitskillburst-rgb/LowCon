/**
 * Reliable, multi-tier plain-text clipboard writer designed to work consistently across:
 * 1. Electron desktop windows (via native OS clipboard IPC when exposed on `window.lowconDesktop`)
 * 2. Modern browsers (via `navigator.clipboard.writeText`, re-focusing the parent window first
 *    in case a sandboxed HTML preview iframe recently held focus)
 * 3. Restricted iframes, HTTP loopback origins, and unfocused contexts (via a temporary offscreen
 *    `<textarea>` + `document.execCommand('copy')`, preserving and restoring the user's current
 *    text selection and active element so an existing selection—such as a user prompt—is never
 *    copied instead of the requested text).
 */

export interface ClipboardCopyDeps {
  win?: {
    focus?: () => void;
    getSelection?: () => Selection | null;
    lowconDesktop?: {
      writeClipboard?: (text: string) => Promise<boolean> | boolean;
    };
  };
  nav?: {
    clipboard?: {
      writeText?: (text: string) => Promise<void>;
    };
  };
  doc?: Document;
}

function copyViaExecCommand(text: string, doc: Document, win?: ClipboardCopyDeps['win']): boolean {
  if (!doc || !doc.body || typeof doc.createElement !== 'function') {
    return false;
  }

  const prevActive =
    doc.activeElement && typeof (doc.activeElement as HTMLElement).focus === 'function'
      ? (doc.activeElement as HTMLElement)
      : null;

  const selection =
    win && typeof win.getSelection === 'function'
      ? win.getSelection()
      : typeof window !== 'undefined' && typeof window.getSelection === 'function'
        ? window.getSelection()
        : null;

  const savedRanges: Range[] = [];
  if (selection && selection.rangeCount > 0) {
    for (let i = 0; i < selection.rangeCount; i++) {
      try {
        savedRanges.push(selection.getRangeAt(i).cloneRange());
      } catch {
        // Ignore non-cloneable ranges
      }
    }
  }

  const textarea = doc.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.setAttribute('aria-hidden', 'true');
  textarea.tabIndex = -1;
  textarea.style.position = 'fixed';
  textarea.style.top = '0';
  textarea.style.left = '-9999px';
  textarea.style.width = '2px';
  textarea.style.height = '2px';
  textarea.style.padding = '0';
  textarea.style.border = '0';
  textarea.style.opacity = '0';
  textarea.style.pointerEvents = 'none';

  doc.body.appendChild(textarea);

  try {
    try {
      textarea.focus({ preventScroll: true });
    } catch {
      textarea.focus();
    }
    textarea.select();
    if (typeof textarea.setSelectionRange === 'function') {
      textarea.setSelectionRange(0, text.length);
    }

    if (typeof doc.execCommand !== 'function') {
      return false;
    }
    return Boolean(doc.execCommand('copy'));
  } catch {
    return false;
  } finally {
    if (textarea.parentNode) {
      textarea.parentNode.removeChild(textarea);
    }
    if (selection) {
      try {
        selection.removeAllRanges();
        for (const range of savedRanges) {
          selection.addRange(range);
        }
      } catch {
        // Best-effort selection restore
      }
    }
    if (prevActive && doc.contains(prevActive)) {
      try {
        prevActive.focus({ preventScroll: true });
      } catch {
        // Ignore focus restore errors
      }
    }
  }
}

export async function copyTextToClipboard(
  rawText: string | null | undefined,
  deps?: ClipboardCopyDeps,
): Promise<boolean> {
  const text = typeof rawText === 'string' ? rawText : String(rawText ?? '');
  const targetWin =
    deps?.win !== undefined ? deps.win : typeof window !== 'undefined' ? window : undefined;
  const targetNav =
    deps?.nav !== undefined ? deps.nav : typeof navigator !== 'undefined' ? navigator : undefined;
  const targetDoc =
    deps?.doc !== undefined ? deps.doc : typeof document !== 'undefined' ? document : undefined;

  // Tier 1: Electron native OS clipboard IPC (immune to iframe focus / permission quirks)
  const nativeWrite = targetWin?.lowconDesktop?.writeClipboard;
  if (typeof nativeWrite === 'function') {
    try {
      const ok = await nativeWrite(text);
      if (ok !== false) {
        return true;
      }
    } catch {
      // Fall through to browser Clipboard API / execCommand fallback
    }
  }

  // Tier 2: Standard async Clipboard API (re-focus parent window first if an iframe had focus)
  const targetClipboard = targetNav?.clipboard;
  if (targetClipboard && typeof targetClipboard.writeText === 'function') {
    try {
      if (typeof targetWin?.focus === 'function') {
        targetWin.focus();
      }
      await targetClipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback
    }
  }

  // Tier 3: Synchronous DOM execCommand('copy') fallback with isolated offscreen textarea
  if (targetDoc) {
    return copyViaExecCommand(text, targetDoc, targetWin);
  }

  return false;
}
