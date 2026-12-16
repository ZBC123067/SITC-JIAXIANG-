import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { once } from "node:events";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import test from "node:test";
import { createIlogServer } from "../server/index.mjs";
import { DEFAULT_AGREEMENTS_FILE } from "../server/lib/agreement-engine.mjs";

test("Missing default agreement source never falls back to Git and still allows workbook imports", async t => {
  // Simulate a fresh checkout without touching the operator's private file.
  const readFile = fs.readFile;
  t.mock.method(fs, "readFile", async (file, ...args) => {
    if (file === DEFAULT_AGREEMENTS_FILE) throw Object.assign(new Error("private path"), { code: "ENOENT" });
    return readFile(file, ...args);
  });
  const originalExecFile = childProcess.execFile;
  const execFile = t.mock.fn(() => assert.fail("Unexpected child process"));
  childProcess.execFile = execFile;
  syncBuiltinESMExports();
  t.after(() => {
    childProcess.execFile = originalExecFile;
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  const server = createIlogServer({
    preview: true, live: { agreementsFile: DEFAULT_AGREEMENTS_FILE },
    requestProvider: async () => assert.fail("Unexpected external request")
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = "http://127.0.0.1:" + server.address().port + "/api/agreements";
  for (const path of ["", "/template-xlsx", "/lookup?code=DEMO001&origin=MYKCH&destination=CNSHA"]) {
    const response = await fetch(base + path);
    assert.equal(response.status, 503);
    const error = await response.json();
    assert.deepEqual(Object.keys(error), ["message"]);
    assert.doesNotMatch(error.message, /private path|agreements-table\.json|ENOENT/);
  }
  assert.equal(execFile.mock.callCount(), 0);

  const template = await fetch(base + "/template-xlsx?mode=template");
  assert.equal(template.status, 200);
  const base64 = Buffer.from(await template.arrayBuffer()).toString("base64");
  const upload = await fetch(base + "/preview", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ filename: "sample.xlsx", base64 })
  });
  assert.equal(upload.status, 200);
  assert.equal((await upload.json()).groups.length, 1);
});
