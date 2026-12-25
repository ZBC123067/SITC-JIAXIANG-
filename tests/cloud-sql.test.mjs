import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

const script = await readFile(new URL("../database/cloud.sql", import.meta.url), "utf8");
const ANNA = "11111111-1111-4111-8111-111111111111", BEN = "22222222-2222-4222-8222-222222222222", OTHER = "33333333-3333-4333-8333-333333333333";

// The parts of a Supabase project the script builds on, with its generous default permissions.
async function project() {
  const db = new PGlite();
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated;
    CREATE SCHEMA auth; GRANT USAGE ON SCHEMA auth, public TO anon, authenticated;
    CREATE TABLE auth.users (id uuid PRIMARY KEY, email text);
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('request.jwt.claims', true), '')::jsonb $$;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT (auth.jwt() ->> 'sub')::uuid $$;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated;
    INSERT INTO auth.users VALUES ('${ANNA}', 'anna@example.test'), ('${BEN}', 'ben@example.test'), ('${OTHER}', 'other@example.test');
  `);
  await db.exec(script);
  await db.exec(`INSERT INTO sitc_private.admins VALUES ('${ANNA}'), ('${BEN}')`);
  // Runs one statement the way PostgREST does for a visitor (no id) or a signed-in person.
  const as = (id, sql, values = []) => db.transaction(async tx => {
    const { rows: [user] } = await tx.query("SELECT email FROM auth.users WHERE id = $1", [id ?? null]);
    await tx.query("SELECT set_config('request.jwt.claims', $1, true)", [id ? JSON.stringify({ sub: id, ...user }) : ""]);
    await tx.exec("SET LOCAL ROLE " + (id ? "authenticated" : "anon"));
    return (await tx.query(sql, values)).rows;
  });
  const call = async (id, name, ...values) =>
    (await as(id, `SELECT public.${name}(${values.map((_, i) => "$" + (i + 1)).join(", ")}) AS result`, values))[0].result;
  return { db, as, call };
}
const data = note => ({ origin: "Shanghai", schedules: {}, note });

test("Visitors read what is published, administrators read the tables, nobody writes to them directly", async () => {
  const { db, as, call } = await project();
  await db.exec(script); // A second run keeps the data and the permissions.
  assert.equal(await call(null, "get_public_dataset"), null);
  const draft = await call(ANNA, "save_dataset", data("draft"), "first", null, false);
  assert.equal(await call(null, "get_public_dataset"), null, "a draft stays inside");
  const published = await call(ANNA, "save_dataset", data("live"), null, draft, true);
  const shown = await call(null, "get_public_dataset");
  assert.deepEqual([shown.version, shown.data.note], [published, "live"]);
  assert.ok(Math.abs(Date.now() - Date.parse(shown.published_at)) < 60000);

  assert.deepEqual([await call(ANNA, "is_admin"), await call(OTHER, "is_admin")], [true, false]);
  for (const table of ["dataset_snapshots", "customer_agreements", "audit_logs"]) {
    await assert.rejects(as(null, "SELECT * FROM public." + table), { code: "42501" });
    assert.deepEqual(await as(OTHER, "SELECT * FROM public." + table), []);
    await assert.rejects(as(ANNA, "DELETE FROM public." + table), { code: "42501" });
  }
  assert.equal((await as(ANNA, "SELECT * FROM public.dataset_snapshots")).length, 2);
  await assert.rejects(as(ANNA, "SELECT * FROM sitc_private.admins"), { code: "42501" });
  for (const id of [null, OTHER]) {
    await assert.rejects(call(id, "save_dataset", data("wrong"), "", published, true), { code: "42501" });
    await assert.rejects(call(id, "save_agreement", null, "DEMO-1", "Demo", true, null, null, {}, null, true), { code: "42501" });
  }
  assert.equal((await call(null, "get_public_dataset")).data.note, "live");
  // An empty record would leave the home page without schedules.
  await assert.rejects(call(ANNA, "save_dataset", {}, "", published, true), { code: "23514" });
});

test("A save on top of someone else's newer version is refused and says whose it is", async () => {
  const { as, call } = await project();
  const first = await call(ANNA, "save_dataset", data("one"), "", null, true);
  const annas = await call(ANNA, "save_dataset", data("two"), "", first, false);
  let conflict;
  await assert.rejects(call(BEN, "save_dataset", data("three"), "", first, false), error => { conflict = error; return error.code === "PT409"; });
  const other = JSON.parse(conflict.detail);
  assert.deepEqual([other.version, other.by, Number.isNaN(Date.parse(other.at))], [annas, "anna@example.test", false]);
  await assert.rejects(call(BEN, "save_dataset", data("three"), "", null, true), { code: "PT409" });
  assert.equal((await call(null, "get_public_dataset")).data.note, "one");

  // After seeing that version, Ben may publish on top of it. The draft is gone and Anna's text is still in the archive.
  const bens = await call(BEN, "save_dataset", data("three"), "", other.version, true);
  assert.deepEqual(await as(ANNA, "SELECT version, status, data ->> 'note' AS note, created_by FROM public.dataset_snapshots ORDER BY version"), [
    { version: first, status: "archived", note: "one", created_by: "anna@example.test" },
    { version: annas, status: "archived", note: "two", created_by: "anna@example.test" },
    { version: bens, status: "published", note: "three", created_by: "ben@example.test" }
  ]);
  assert.deepEqual((await as(BEN, "SELECT action, actor_email FROM public.audit_logs ORDER BY id")).map(row => Object.values(row).join(" ")),
    ["publish_dataset anna@example.test", "save_dataset_draft anna@example.test", "publish_dataset ben@example.test"]);
  // Two saves at the same moment: exactly one goes through.
  const results = await Promise.allSettled([call(ANNA, "save_dataset", data("a"), "", bens, false), call(BEN, "save_dataset", data("b"), "", bens, false)]);
  assert.deepEqual(results.map(result => result.status).sort(), ["fulfilled", "rejected"]);
});

test("Customers get an agreement as published, until it expires or is switched off", async () => {
  const { db, call } = await project();
  const save = (id, item, publish = false) => call(id, "save_agreement", item.id ?? null, item.code ?? "DEMO-1", item.customer_name ?? "Demo",
    item.active ?? true, item.valid_from ?? null, item.valid_to ?? null, item.draft_rates ?? { Nagoya: { rate20: 100 } }, item.version ?? null, publish);
  const draft = await save(ANNA, { valid_from: "2026-12-01" });
  assert.deepEqual([draft.version, draft.valid_from, draft.updated_by, draft.published], [1, "2026-12-01", "anna@example.test", null]);
  assert.deepEqual(await call(null, "lookup_agreement", "DEMO-1"), { valid: false });
  const live = await save(ANNA, draft, true);
  assert.deepEqual(await call(null, "lookup_agreement", " demo-1 "), { valid: true, code: "DEMO-1", customer: "Demo", active: true,
    valid_from: "2026-12-01", valid_to: null, rates: { Nagoya: { rate20: 100 } } });

  // A draft changes nothing for customers, whatever it changes.
  const changed = await save(BEN, { ...live, code: "DEMO-2", active: false, draft_rates: { Nagoya: { rate20: 900 } } });
  assert.equal((await call(null, "lookup_agreement", "DEMO-1")).rates.Nagoya.rate20, 100);
  assert.deepEqual(await call(null, "lookup_agreement", "DEMO-2"), { valid: false });
  await assert.rejects(save(ANNA, live, true), { code: "PT409" });
  await save(ANNA, { ...changed, code: "DEMO-1", active: false }, true);
  assert.deepEqual(await call(null, "lookup_agreement", "DEMO-1"), { valid: false });

  // The last day counts in China, whatever the time zone of the database.
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" }).format();
  const yesterday = new Date(Date.parse(today) - 864e5).toISOString().slice(0, 10);
  let dated = await save(ANNA, { code: "DATED", valid_to: today }, true);
  assert.equal((await call(null, "lookup_agreement", "DATED")).valid, true);
  dated = await save(ANNA, { ...dated, valid_to: yesterday }, true);
  assert.deepEqual(await call(null, "lookup_agreement", "DATED"), { valid: false });

  for (const [item, message] of [
    [{ code: "DATED" }, /协议号 DATED 已用于其他客户/], [{ code: "" }, /协议号只能使用/], [{ code: "A B" }, /协议号只能使用/],
    [{ code: "NEW", customer_name: " " }, /请填写客户名称/], [{ code: "NEW", valid_from: today, valid_to: yesterday }, /失效日期须等于或晚于生效日期/]
  ]) await assert.rejects(save(ANNA, item), message);
  // A number stays taken while customers can still use it, even if a draft has given it up.
  dated = await save(ANNA, { ...dated, valid_to: null }, true);
  await save(ANNA, { ...dated, code: "RENAMED" });
  await assert.rejects(save(ANNA, { code: "DATED" }, true), /协议号 DATED 已用于其他客户/);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM public.customer_agreements")).rows[0].n, 2);
});

test("Only the last 100 replaced versions are kept", async () => {
  const { db, call } = await project();
  let version = await call(ANNA, "save_dataset", data("live"), "", null, true);
  for (let i = 0; i < 104; i++) version = await call(ANNA, "save_dataset", data("draft " + i), "", version, false);
  const { rows } = await db.query("SELECT status, count(*)::int AS n FROM public.dataset_snapshots GROUP BY status ORDER BY status");
  assert.deepEqual(rows, [{ status: "archived", n: 99 }, { status: "draft", n: 1 }, { status: "published", n: 1 }]);
  assert.equal((await call(null, "get_public_dataset")).data.note, "live");
});
