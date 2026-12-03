import { convertFileSrc } from "@tauri-apps/api/core";

/**
 * Resolve local file paths via Tauri's zero-copy `asset://` protocol,
 * while passing through `https://`, `http://`, and `data:` URLs unchanged.
 */
export function resolveMediaSrc(pathOrUrl: string | null | undefined): string | null {
  if (!pathOrUrl) return null;
  const trimmed = pathOrUrl.trim();
  if (!trimmed) return null;
  if (
    trimmed.startsWith("https://") ||
    trimmed.startsWith("http://") ||
    trimmed.startsWith("data:")
  ) {
    return trimmed;
  }
  try {
    return convertFileSrc(trimmed);
  } catch {
    return null;
  }
}
