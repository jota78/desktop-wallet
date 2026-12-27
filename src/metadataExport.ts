// Saving the exported profile metadata as a file. In the desktop app the native command
// `save_metadata_export` (src-tauri/src/lib.rs) asks where to keep it and writes it, because a webview may
// drop a download, or put it in a folder nobody looks in, without a word. The browser preview has no such
// command and uses the browser's own download.
import { invoke, isTauri } from "@tauri-apps/api/core";

/** True once the file is written, false when the person cancelled. Throws with the reason when it could not be written. */
export async function saveMetadataExport(text: string): Promise<boolean> {
  if (isTauri()) {
    try { return await invoke<boolean>("save_metadata_export", { text }); }
    catch (reason) { throw reason instanceof Error ? reason : new Error(String(reason)); }
  }
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url; link.download = "iceroot-wallet-metadata.json"; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}
