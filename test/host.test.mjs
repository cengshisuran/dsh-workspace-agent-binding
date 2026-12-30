// Host half stub test: `npm test` (node --test test/). No dependencies needed.
import test from "node:test"
import assert from "node:assert/strict"
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { apply } from "../index.js"

const ROUTE = "/api/suranxl-workspace-agent-binding"

function harness(config) {
  const warns = []
  const selected = []
  const listeners = []
  const routes = []
  let disposed = 0
  const presets = {
    defaultId: "standard",
    list: async () => [{ id: "standard", name: "标准" }, { id: "ptc" }, { id: "chat" }, { id: "broken", broken: "boom" }],
    presetForSession: session => session.recorded ?? null,
    select: async (agent, id) => { selected.push(id) },
  }
  const agents = { turnBoundaryOf: () => ({ openTurnStartSeq: null, lastTurn: 0 }) }
  const ctx = {
    logger: { warn: message => warns.push(message) },
    get: name => (name === "agentPresets" ? presets : name === "agents" ? agents : undefined),
    on: (event, handler, options) => { listeners.push({ event, handler, options }); return () => { disposed += 1 } },
    webServer: { register: route => { routes.push(route); return () => { disposed += 1 } } },
  }
  const dispose = apply(ctx, config)
  async function call(body, method = "POST", url = ROUTE) {
    const req = {
      method,
      url,
      async *[Symbol.asyncIterator]() { yield Buffer.from(typeof body === "string" ? body : JSON.stringify(body)) },
    }
    const res = {
      headersSent: false,
      status: 0,
      headers: {},
      body: "",
      writeHead(status, headers) { this.status = status; this.headers = headers },
      end(text) { this.body = text },
    }
    await routes[0].handler(req, res)
    let parsed = null
    try { parsed = JSON.parse(res.body) } catch { parsed = null }
    return { status: res.status, value: parsed }
  }
  return { warns, selected, listeners, routes, call, dispose, get disposed() { return disposed } }
}

test("host half", async t => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wab-test-"))
  const file = path.join(dir, "bindings.json")
  const h = harness({
    bindingsFile: file,
    bindings: [{ cwd: "C:/inline", agentPreset: "chat" }],
    onlyWhenDefault: true,
  })

  await t.test("list reports the file, the presets and the inline rows", async () => {
    const r = await h.call({ action: "list" })
    assert.equal(r.status, 200)
    assert.equal(r.value.ok, true)
    assert.equal(r.value.file, file)
    assert.equal(r.value.presets.length, 4)
    assert.equal(r.value.defaultId, "standard")
    assert.equal(r.value.inlineRows.length, 1)
    assert.equal(r.value.rows.length, 0)
    assert.deepEqual(h.warns, [])
  })

  await t.test("save writes the file and keeps match only for prefix rows", async () => {
    const r = await h.call({ action: "save", rows: [{ cwd: "C:/work/novel", agentPreset: "ptc" }, { cwd: "C:/other", agentPreset: "chat", prefix: true }] })
    assert.equal(r.status, 200)
    assert.equal(r.value.ok, true)
    assert.equal(r.value.count, 2)
    assert.ok(existsSync(file))
    const written = JSON.parse(readFileSync(file, "utf8"))
    assert.deepEqual(written, [{ cwd: "C:/work/novel", agentPreset: "ptc" }, { cwd: "C:/other", agentPreset: "chat", match: "prefix" }])
  })

  await t.test("list reads the saved rows back", async () => {
    const r = await h.call({ action: "list" })
    assert.equal(r.value.rows.length, 2)
    assert.equal(r.value.rows[1].prefix, true)
  })

  await t.test("bad rows are refused", async () => {
    const unknown = await h.call({ action: "save", rows: [{ cwd: "C:/work/novel", agentPreset: "nope" }] })
    assert.ok(unknown.value.error.includes("nope"))
    const relative = await h.call({ action: "save", rows: [{ cwd: "work/novel", agentPreset: "ptc" }] })
    assert.ok(relative.value.error.includes("绝对路径"))
    const duplicate = await h.call({ action: "save", rows: [{ cwd: "C:/work/novel", agentPreset: "ptc" }, { cwd: "c:/WORK/novel", agentPreset: "chat" }] })
    assert.ok(duplicate.value.error.includes("重复"))
    const empty = await h.call({ action: "save", rows: [{ cwd: "", agentPreset: "ptc" }] })
    assert.ok(empty.value.error.includes("缺少工作区目录"))
    const notArray = await h.call({ action: "save", rows: "nope" })
    assert.ok(notArray.value.error !== undefined)
    const unknownAction = await h.call({ action: "frobnicate" })
    assert.ok(unknownAction.value.error !== undefined)
  })

  await t.test("a broken body falls back to list", async () => {
    const r = await h.call("not json")
    assert.equal(r.status, 200)
    assert.equal(r.value.ok, true)
  })

  await t.test("GET ping answers, other GETs are 405", async () => {
    const ping = await h.call(null, "GET", ROUTE + "/ping")
    assert.equal(ping.status, 200)
    assert.equal(ping.value.ok, true)
    const plain = await h.call({}, "GET")
    assert.equal(plain.status, 405)
  })

  await t.test("the listener is global on agent/created", () => {
    assert.equal(h.listeners.length, 1)
    assert.equal(h.listeners[0].event, "agent/created")
    assert.equal(h.listeners[0].options.global, true)
  })

  await t.test("matching rows switch a default session", async () => {
    const created = h.listeners[0].handler
    await created({ agent: { session: { header: { origin: "user", cwd: "C:/work/novel" }, recorded: "standard" } } })
    assert.deepEqual(h.selected, ["ptc"])
    await created({ agent: { session: { header: { origin: "user", cwd: "C:/work/novel/sub" }, recorded: "standard" } } })
    assert.deepEqual(h.selected, ["ptc"])
    await created({ agent: { session: { header: { origin: "user", cwd: "C:/other/deep" }, recorded: "standard" } } })
    assert.deepEqual(h.selected, ["ptc", "chat"])
  })

  await t.test("subagents, hand-picked presets and unbound directories are left alone", async () => {
    const created = h.listeners[0].handler
    await created({ agent: { session: { header: { origin: "subagent", cwd: "C:/work/novel" }, recorded: "standard" } } })
    await created({ agent: { session: { header: { origin: "user", cwd: "C:/work/novel" }, recorded: "chat" } } })
    await created({ agent: { session: { header: { origin: "user", cwd: "C:/nowhere" }, recorded: "standard" } } })
    assert.deepEqual(h.selected, ["ptc", "chat"])
  })

  await t.test("dispose releases the listener and the route", () => {
    h.dispose()
    assert.equal(h.disposed, 2)
  })

  rmSync(dir, { recursive: true, force: true })
})

test("bindingsFile defaults to the DSH profile directory", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wab-profile-"))
  const before = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = dir
  try {
    const h = harness({ bindings: [] })
    const r = await h.call({ action: "list" })
    assert.equal(r.value.file, path.join(dir, "workspace-agents.json"))
    h.dispose()
  } finally {
    if (before === undefined) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = before
    rmSync(dir, { recursive: true, force: true })
  }
})
