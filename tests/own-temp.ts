// Every test run gets a temp folder of its own, removed at the end. Check mode uses the system's temp folder as it is,
// so a bug there must never reach the developer's real one.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export default () => {
  const dir = mkdtempSync(join(tmpdir(), "tbound-tests-"));
  process.env.TMPDIR = process.env.TEMP = process.env.TMP = dir; // the test processes inherit it
  return () => rmSync(dir, { recursive: true, force: true });
};
