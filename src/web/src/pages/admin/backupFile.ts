// Helpers for Admin › Backup & Restore that don't need React.

export type BackupKind = "database" | "settings";

export type BackupFileInfo = { kind: BackupKind; createdAt: string; appVersion: string; encrypted: boolean };

const MAGIC = "KDBACKUP\n";
export const MIN_BACKUP_PASSPHRASE_LENGTH = 10;

// Reads the plaintext header at the start of a .kdbackup file, so the admin can see what a file
// is (and catch a settings file picked for a database restore) before typing the passphrase.
export function parseBackupHeader(bytes: Uint8Array): BackupFileInfo | null {
  const text = new TextDecoder().decode(bytes.subarray(0, 4096));
  if (!text.startsWith(MAGIC)) return null;
  const end = text.indexOf("\n", MAGIC.length);
  if (end < 0) return null;
  try {
    const header = JSON.parse(text.slice(MAGIC.length, end));
    if (header?.format !== "karaokedock-backup" || (header.kind !== "database" && header.kind !== "settings")) return null;
    return {
      kind: header.kind,
      createdAt: String(header.createdAt ?? ""),
      appVersion: String(header.appVersion ?? ""),
      encrypted: header.cipher?.name !== "none",
    };
  } catch {
    return null;
  }
}

// The restore request carries the passphrase in a header, base64-encoded so any characters work.
export function encodePassphraseHeader(passphrase: string): string {
  let binary = "";
  for (const byte of new TextEncoder().encode(passphrase)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function passphraseProblem(passphrase: string, confirmation: string): string | null {
  if (passphrase.length < MIN_BACKUP_PASSPHRASE_LENGTH) {
    return `Use a passphrase of at least ${MIN_BACKUP_PASSPHRASE_LENGTH} characters.`;
  }
  if (passphrase !== confirmation) return "The passphrases don't match.";
  return null;
}

export function filenameFromDisposition(header: string | null, fallback: string): string {
  const match = header?.match(/filename="([^"]+)"/);
  return match?.[1] || fallback;
}

type SaveFileHandle = { name: string; createWritable: () => Promise<{ write: (data: Blob) => Promise<void>; close: () => Promise<void> }> };
type SaveFilePicker = (options: { suggestedName?: string; types?: Array<{ description: string; accept: Record<string, string[]> }> }) => Promise<SaveFileHandle>;

// Chrome and Edge can ask where to save a file; other browsers save to their downloads folder.
export function canChooseSaveLocation(): boolean {
  return typeof window !== "undefined" && typeof (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker === "function";
}

// Asks where to save, before the file is fetched (the browser only allows the picker straight
// after a click). Returns null when the admin cancels.
export async function chooseSaveLocation(suggestedName: string, description: string, extension: string): Promise<SaveFileHandle | null> {
  const picker = (window as unknown as { showSaveFilePicker: SaveFilePicker }).showSaveFilePicker;
  try {
    return await picker({ suggestedName, types: [{ description, accept: { "application/octet-stream": [extension] } }] });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return null;
    throw error;
  }
}

// Hands a fetched file to the browser as a download (or writes it to the chosen location) and
// returns the name it was saved under.
export async function saveResponseAsDownload(response: Response, fallbackName: string, target?: SaveFileHandle | null): Promise<string> {
  const blob = await response.blob();
  if (target) {
    const writable = await target.createWritable();
    await writable.write(blob);
    await writable.close();
    return target.name;
  }
  const name = filenameFromDisposition(response.headers.get("content-disposition"), fallbackName);
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return name;
}
