import type { AttachedImageAttachment, StructuredChatMessage } from './types';

export const MAX_ATTACHED_IMAGES_PER_MESSAGE = 4;
export const MAX_RAW_IMAGE_FILE_BYTES = 15 * 1024 * 1024;
export const MAX_PROCESSED_IMAGE_DATA_URL_BYTES = 1.5 * 1024 * 1024;
export const MAX_IMAGE_EDGE_PX = 1568;
export const ESTIMATED_TOKENS_PER_IMAGE = 512;

export const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'image/bmp',
]);

export const IMAGE_FILE_UPLOAD_ACCEPT =
  'image/png,image/jpeg,image/webp,image/gif,image/bmp,.png,.jpg,.jpeg,.webp,.gif,.bmp';

const DATA_URL_IMAGE_RE = /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/;

export interface OpenAiContentTextPart {
  type: 'text';
  text: string;
}

export interface OpenAiContentImagePart {
  type: 'image_url';
  image_url: {
    url: string;
    detail?: 'auto' | 'low' | 'high';
  };
}

export type OpenAiMessageContentPart = OpenAiContentTextPart | OpenAiContentImagePart;

export function isValidImageDataUrl(url: unknown): url is string {
  return (
    typeof url === 'string' &&
    url.length <= MAX_PROCESSED_IMAGE_DATA_URL_BYTES * 1.45 &&
    DATA_URL_IMAGE_RE.test(url)
  );
}

export function isImageFileCandidate(file: Pick<File, 'type' | 'name'>): boolean {
  const mime = (file.type || '').trim().toLowerCase();
  if (mime) {
    return ALLOWED_IMAGE_MIME_TYPES.has(mime);
  }
  return /\.(?:png|jpe?g|webp|gif|bmp)$/i.test(file.name || '');
}

export interface ClipboardDataLike {
  items?: ArrayLike<{
    kind: string;
    type: string;
    getAsFile: () => File | null;
  }>;
  files?: ArrayLike<File>;
}

/**
 * Extracts deduplicated raster image files from a clipboard paste DataTransfer object.
 */
export function extractClipboardImageFiles(clipboardData: ClipboardDataLike | null | undefined): File[] {
  if (!clipboardData) return [];
  const imageFiles: File[] = [];
  const seenKeys = new Set<string>();

  if (clipboardData.items) {
    for (let i = 0; i < clipboardData.items.length; i++) {
      const item = clipboardData.items[i];
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const blob = item.getAsFile();
        if (blob && isImageFileCandidate(blob)) {
          const key = `${blob.name}:${blob.size}:${blob.type}`;
          if (!seenKeys.has(key)) {
            seenKeys.add(key);
            imageFiles.push(blob);
          }
        }
      }
    }
  }

  if (clipboardData.files && clipboardData.files.length > 0) {
    for (let i = 0; i < clipboardData.files.length; i++) {
      const f = clipboardData.files[i];
      if (isImageFileCandidate(f)) {
        const key = `${f.name}:${f.size}:${f.type}`;
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          imageFiles.push(f);
        }
      }
    }
  }

  return imageFiles;
}

export function inferClipboardImageFilename(mimeType: string, index = 1): string {
  const normalized = (mimeType || '').trim().toLowerCase();
  const ext =
    normalized === 'image/jpeg' || normalized === 'image/jpg'
      ? 'jpg'
      : normalized === 'image/webp'
        ? 'webp'
        : normalized === 'image/gif'
          ? 'gif'
          : 'png';
  return index > 1 ? `pasted-image-${index}.${ext}` : `pasted-image.${ext}`;
}

export function estimateImageTokensConservative(imageCount: number): number {
  if (!Number.isFinite(imageCount) || imageCount <= 0) return 0;
  return Math.floor(imageCount) * ESTIMATED_TOKENS_PER_IMAGE;
}

export function estimateDataUrlBinaryBytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx < 0) return dataUrl.length;
  const base64 = dataUrl.slice(commaIdx + 1);
  return Math.max(0, Math.floor((base64.length * 3) / 4));
}

export function toUpstreamOpenAiMessages(
  messages: StructuredChatMessage[],
): Array<Record<string, unknown>> {
  return messages.map((msg) => {
    const validUrls = (msg.imageUrls ?? []).filter((url) => isValidImageDataUrl(url));
    if (msg.role === 'user' && validUrls.length > 0) {
      const textBody = typeof msg.content === 'string' ? msg.content : '';
      const parts: OpenAiMessageContentPart[] = [
        ...(textBody.trim() ? [{ type: 'text' as const, text: textBody }] : []),
        ...validUrls.map((url) => ({
          type: 'image_url' as const,
          image_url: { url },
        })),
      ];
      return {
        role: 'user',
        content: parts,
      };
    }

    const out: Record<string, unknown> = {
      role: msg.role,
      content: msg.content,
    };
    if (msg.tool_calls && msg.tool_calls.length > 0) {
      out.tool_calls = msg.tool_calls;
    }
    if (msg.tool_call_id) {
      out.tool_call_id = msg.tool_call_id;
    }
    if (msg.name) {
      out.name = msg.name;
    }
    return out;
  });
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to read image data.'));
      }
    };
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new window.Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Invalid or corrupted image file.'));
    img.src = src;
  });
}

/**
 * Reads an uploaded or pasted image file, normalizes raster formats into a safe base64
 * data URL, and downscales oversized screenshots so they stay fast in local VLMs & storage.
 */
export async function processImageFileForAttachment(
  file: File,
  createId: () => string,
  options?: { clipboardIndex?: number },
): Promise<{ ok: true; image: AttachedImageAttachment } | { ok: false; error: string }> {
  if (!isImageFileCandidate(file)) {
    return {
      ok: false,
      error: `Unsupported image type '${file.type || file.name}'. Supported formats: PNG, JPEG, WebP, GIF, BMP.`,
    };
  }
  if (file.size > MAX_RAW_IMAGE_FILE_BYTES) {
    return {
      ok: false,
      error: `Image '${file.name || 'image'}' exceeds the ${Math.round(MAX_RAW_IMAGE_FILE_BYTES / (1024 * 1024))} MB upload limit.`,
    };
  }

  let dataUrl = await readFileAsDataUrl(file);
  const rawMime = (file.type || '').trim().toLowerCase() || 'image/png';
  let mimeType = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
  let width: number | undefined;
  let height: number | undefined;

  // Browser canvas inspection & adaptive downscaling (preserve GIF frames if small)
  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    try {
      const img = await loadImageElement(dataUrl);
      width = img.naturalWidth || img.width || undefined;
      height = img.naturalHeight || img.height || undefined;

      const isAnimatedCandidate = mimeType === 'image/gif';
      const needsResize =
        Boolean(width && height) &&
        (Math.max(width!, height!) > MAX_IMAGE_EDGE_PX ||
          mimeType === 'image/bmp' ||
          estimateDataUrlBinaryBytes(dataUrl) > 900 * 1024);

      if (!isAnimatedCandidate && needsResize && width && height) {
        const scale = Math.min(1, MAX_IMAGE_EDGE_PX / Math.max(width, height));
        const targetW = Math.max(1, Math.round(width * scale));
        const targetH = Math.max(1, Math.round(height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, targetW, targetH);
          const targetMime =
            mimeType === 'image/png' && estimateDataUrlBinaryBytes(dataUrl) <= 900 * 1024
              ? 'image/png'
              : 'image/webp';
          const reencoded = canvas.toDataURL(targetMime, 0.88);
          const candidateUrl =
            DATA_URL_IMAGE_RE.test(reencoded) ? reencoded : canvas.toDataURL('image/jpeg', 0.86);
          if (DATA_URL_IMAGE_RE.test(candidateUrl)) {
            dataUrl = candidateUrl;
            mimeType = candidateUrl.startsWith('data:image/png')
              ? 'image/png'
              : candidateUrl.startsWith('data:image/webp')
                ? 'image/webp'
                : 'image/jpeg';
            width = targetW;
            height = targetH;
          }
        }
      } else if (mimeType === 'image/bmp' && width && height) {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, width, height);
          const pngUrl = canvas.toDataURL('image/png');
          if (DATA_URL_IMAGE_RE.test(pngUrl)) {
            dataUrl = pngUrl;
            mimeType = 'image/png';
          }
        }
      }
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to decode image file.',
      };
    }
  }

  if (!isValidImageDataUrl(dataUrl)) {
    return {
      ok: false,
      error: `Image '${file.name || 'image'}' could not be encoded or exceeds ${Math.round(MAX_PROCESSED_IMAGE_DATA_URL_BYTES / 1024)} KB after compression.`,
    };
  }

  const sizeBytes = estimateDataUrlBinaryBytes(dataUrl);
  const rawName = (file.name || '').trim();
  const safeName =
    rawName && rawName.toLowerCase() !== 'image.png'
      ? rawName
      : inferClipboardImageFilename(mimeType, options?.clipboardIndex ?? 1);

  return {
    ok: true,
    image: {
      id: `img_${createId().slice(0, 8)}`,
      name: safeName,
      mimeType,
      dataUrl,
      ...(width ? { width } : {}),
      ...(height ? { height } : {}),
      sizeBytes,
    },
  };
}

const AVATAR_OUTPUT_SIZE_PX = 256;

export interface AvatarCropState {
  zoom: number;
  offsetX: number;
  offsetY: number;
}

export interface AvatarCoverGeometry {
  baseScale: number;
  renderedWidth: number;
  renderedHeight: number;
  maxOffsetX: number;
  maxOffsetY: number;
}

/**
 * Computes aspect-preserving cover geometry for framing an arbitrary image inside a square
 * crop viewport so the image is never squeezed or leaves uncovered corners.
 */
export function computeAvatarCoverGeometry(
  naturalWidth: number,
  naturalHeight: number,
  viewportSize: number,
  zoom: number,
): AvatarCoverGeometry {
  const safeW = Math.max(1, naturalWidth);
  const safeH = Math.max(1, naturalHeight);
  const safeZoom = Math.min(4, Math.max(1, Number.isFinite(zoom) ? zoom : 1));
  const baseScale = Math.max(viewportSize / safeW, viewportSize / safeH);
  const totalScale = baseScale * safeZoom;
  const renderedWidth = safeW * totalScale;
  const renderedHeight = safeH * totalScale;
  return {
    baseScale,
    renderedWidth,
    renderedHeight,
    maxOffsetX: Math.max(0, (renderedWidth - viewportSize) / 2),
    maxOffsetY: Math.max(0, (renderedHeight - viewportSize) / 2),
  };
}

export function clampAvatarCropOffset(
  naturalWidth: number,
  naturalHeight: number,
  viewportSize: number,
  crop: AvatarCropState,
): AvatarCropState {
  const safeZoom = Math.min(4, Math.max(1, Number.isFinite(crop.zoom) ? crop.zoom : 1));
  const geom = computeAvatarCoverGeometry(naturalWidth, naturalHeight, viewportSize, safeZoom);
  return {
    zoom: safeZoom,
    offsetX: Math.min(geom.maxOffsetX, Math.max(-geom.maxOffsetX, crop.offsetX || 0)),
    offsetY: Math.min(geom.maxOffsetY, Math.max(-geom.maxOffsetY, crop.offsetY || 0)),
  };
}

/**
 * Maps viewport pan & zoom into the exact 1:1 source pixel rectangle for lossless canvas crop.
 */
export function computeAvatarSourceCropRect(
  naturalWidth: number,
  naturalHeight: number,
  viewportSize: number,
  crop: AvatarCropState,
): { sx: number; sy: number; sWidth: number; sHeight: number } {
  const clamped = clampAvatarCropOffset(naturalWidth, naturalHeight, viewportSize, crop);
  const geom = computeAvatarCoverGeometry(naturalWidth, naturalHeight, viewportSize, clamped.zoom);
  const scale = geom.baseScale * clamped.zoom;
  const sSide = Math.min(naturalWidth, naturalHeight, viewportSize / scale);
  const leftInViewport = viewportSize / 2 + clamped.offsetX - geom.renderedWidth / 2;
  const topInViewport = viewportSize / 2 + clamped.offsetY - geom.renderedHeight / 2;
  const rawSx = -leftInViewport / scale;
  const rawSy = -topInViewport / scale;
  const sx = Math.min(Math.max(0, rawSx), Math.max(0, naturalWidth - sSide));
  const sy = Math.min(Math.max(0, rawSy), Math.max(0, naturalHeight - sSide));
  return {
    sx,
    sy,
    sWidth: sSide,
    sHeight: sSide,
  };
}

export async function readImageFileForAvatarCrop(
  file: File,
): Promise<{ ok: true; dataUrl: string; name: string } | { ok: false; error: string }> {
  if (!isImageFileCandidate(file)) {
    return {
      ok: false,
      error: `Unsupported image type '${file.type || file.name}'. Supported formats: PNG, JPEG, WebP, GIF, BMP.`,
    };
  }
  if (file.size > MAX_RAW_IMAGE_FILE_BYTES) {
    return {
      ok: false,
      error: `Profile photo '${file.name || 'image'}' exceeds the ${Math.round(MAX_RAW_IMAGE_FILE_BYTES / (1024 * 1024))} MB limit.`,
    };
  }
  try {
    const dataUrl = await readFileAsDataUrl(file);
    return { ok: true, dataUrl, name: file.name || 'avatar.png' };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to read selected image file.',
    };
  }
}

export async function renderCroppedAvatarDataUrl(
  sourceDataUrl: string,
  viewportSize: number,
  crop: AvatarCropState,
  outputSizePx = AVATAR_OUTPUT_SIZE_PX,
): Promise<{ ok: true; dataUrl: string } | { ok: false; error: string }> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return isValidImageDataUrl(sourceDataUrl)
      ? { ok: true, dataUrl: sourceDataUrl }
      : { ok: false, error: 'Canvas cropping is unavailable outside the browser.' };
  }
  try {
    const img = await loadImageElement(sourceDataUrl);
    const natW = img.naturalWidth || img.width;
    const natH = img.naturalHeight || img.height;
    if (!natW || !natH) {
      return { ok: false, error: 'Image dimensions are invalid.' };
    }
    const { sx, sy, sWidth, sHeight } = computeAvatarSourceCropRect(
      natW,
      natH,
      viewportSize,
      crop,
    );
    const target = Math.min(outputSizePx, Math.max(64, Math.round(Math.min(natW, natH))));
    const canvas = document.createElement('canvas');
    canvas.width = target;
    canvas.height = target;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return { ok: false, error: 'Failed to create crop canvas context.' };
    }
    ctx.drawImage(img, sx, sy, sWidth, sHeight, 0, 0, target, target);
    const pngUrl = canvas.toDataURL('image/png');
    const finalUrl =
      DATA_URL_IMAGE_RE.test(pngUrl) && estimateDataUrlBinaryBytes(pngUrl) <= 450 * 1024
        ? pngUrl
        : canvas.toDataURL('image/webp', 0.9);
    const safeUrl = DATA_URL_IMAGE_RE.test(finalUrl)
      ? finalUrl
      : canvas.toDataURL('image/jpeg', 0.88);
    if (!isValidImageDataUrl(safeUrl)) {
      return { ok: false, error: 'Cropped image exceeded allowed storage size.' };
    }
    return { ok: true, dataUrl: safeUrl };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to crop profile image.',
    };
  }
}

/**
 * Validates and center-crops an uploaded image into a compact 256x256 data URL suitable
 * for storing in the local workspace profile / encrypted vault.
 */
export async function processAvatarImageFile(
  file: File,
): Promise<{ ok: true; dataUrl: string } | { ok: false; error: string }> {
  if (!isImageFileCandidate(file)) {
    return {
      ok: false,
      error: `Unsupported image type '${file.type || file.name}'. Supported formats: PNG, JPEG, WebP, GIF, BMP.`,
    };
  }
  if (file.size > MAX_RAW_IMAGE_FILE_BYTES) {
    return {
      ok: false,
      error: `Profile photo '${file.name || 'image'}' exceeds the ${Math.round(MAX_RAW_IMAGE_FILE_BYTES / (1024 * 1024))} MB limit.`,
    };
  }

  let dataUrl = await readFileAsDataUrl(file);
  const rawMime = (file.type || '').trim().toLowerCase() || 'image/png';
  const mimeType = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;

  if (typeof window !== 'undefined' && typeof document !== 'undefined' && mimeType !== 'image/gif') {
    try {
      const img = await loadImageElement(dataUrl);
      const natW = img.naturalWidth || img.width;
      const natH = img.naturalHeight || img.height;
      if (natW > 0 && natH > 0) {
        const target = Math.min(AVATAR_OUTPUT_SIZE_PX, Math.max(natW, natH));
        const side = Math.min(natW, natH);
        const sx = Math.max(0, Math.floor((natW - side) / 2));
        const sy = Math.max(0, Math.floor((natH - side) / 2));
        const canvas = document.createElement('canvas');
        canvas.width = target;
        canvas.height = target;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, sx, sy, side, side, 0, 0, target, target);
          const candidateUrl =
            mimeType === 'image/png'
              ? canvas.toDataURL('image/png')
              : canvas.toDataURL('image/webp', 0.9);
          const safeCandidate = DATA_URL_IMAGE_RE.test(candidateUrl)
            ? candidateUrl
            : canvas.toDataURL('image/jpeg', 0.88);
          if (DATA_URL_IMAGE_RE.test(safeCandidate)) {
            dataUrl = safeCandidate;
          }
        }
      }
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to decode profile image.',
      };
    }
  }

  if (!isValidImageDataUrl(dataUrl)) {
    return {
      ok: false,
      error: `Profile photo '${file.name || 'image'}' could not be encoded or exceeds size limits.`,
    };
  }

  return { ok: true, dataUrl };
}
