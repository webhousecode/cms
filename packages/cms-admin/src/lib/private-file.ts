/** Files holding login secrets (users, keys, tokens) are readable by the app's own user only. */
import { chmodSync, writeFileSync } from "node:fs";

export function writePrivateFile(filePath: string, data: string): void {
  writeFileSync(filePath, data, { mode: 0o600 });
  // `mode` applies to new files only; existing ones are tightened here.
  chmodSync(filePath, 0o600);
}
