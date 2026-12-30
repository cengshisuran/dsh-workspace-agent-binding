import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/** Host half: binds a workspace directory to an agent preset, and serves the editor on the Plugins page.
 *  Personal fork: @suranxl/workspace-agent-binding. */
export const inject = ['webServer']

const ROUTE = '/api/suranxl-workspace-agent-binding'
const MAX_ROWS = 200

/** Normalize a directory for comparison: absolute, and case-insensitive on Windows. */
function normalizeDir(value) {
  const resolved = path.resolve(String(value).trim())
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

/** Accept `[{ cwd, agentPreset, match? }]` or `{ 'C:/dir': 'preset' | { agentPreset, match } }`. */
function toRows(raw) {
  if (Array.isArray(raw)) {
    return raw
      .filter(row => row && typeof row === 'object')
      .map(row => ({
        cwd: typeof row.cwd === 'string' ? row.cwd : '',
        agentPreset: typeof row.agentPreset === 'string' ? row.agentPreset : '',
        prefix: row.match === 'prefix',
      }))
  }
  if (raw && typeof raw === 'object') {
    return Object.entries(raw).map(([cwd, value]) => {
      if (typeof value === 'string') return { cwd, agentPreset: value, prefix: false }
      const row = value && typeof value === 'object' ? value : {}
      return {
        cwd,
        agentPreset: typeof row.agentPreset === 'string' ? row.agentPreset : '',
        prefix: row.match === 'prefix',
      }
    })
  }
  return []
}

/** The table file when the plugin row config names none: one JSON file in the DSH profile directory. */
function defaultBindingsFile() {
  const profileDir = process.env.DSH_PROFILE_DIR
  if (typeof profileDir === 'string' && profileDir.trim() !== '') {
    return path.join(profileDir.trim(), 'workspace-agents.json')
  }
  const profile = process.env.DSH_PROFILE
  if (typeof profile === 'string' && profile.trim() !== '') {
    return path.join(os.homedir(), '.dsh', 'profiles', profile.trim(), 'workspace-agents.json')
  }
  return path.join(os.homedir(), '.dsh', 'workspace-agents.json')
}

function bindingsFileOf(config) {
  const file = typeof config.bindingsFile === 'string' ? config.bindingsFile.trim() : ''
  return file === '' ? defaultBindingsFile() : file
}

/** The table in the JSON file; a missing file is empty, a broken one is reported once. */
function fileRows(file, warn) {
  if (file === '') return []
  try {
    return toRows(JSON.parse(readFileSync(file, 'utf8')))
  } catch (error) {
    if (!error || error.code !== 'ENOENT') warn('cannot read bindingsFile "' + file + '": ' + String(error))
    return []
  }
}

/** The configured tables merged: the inline rows plus the file rows. */
function readRows(config, warn) {
  return [...toRows(config.bindings), ...fileRows(bindingsFileOf(config), warn)]
    .filter(row => row.cwd !== '' && row.agentPreset !== '')
    .map(row => ({ ...row, dir: normalizeDir(row.cwd) }))
}

/** The preset bound to a session directory: the longest matching row wins. */
function matchPreset(rows, cwd) {
  const dir = normalizeDir(cwd)
  let best
  for (const row of rows) {
    const hit = row.prefix ? dir === row.dir || dir.startsWith(row.dir + path.sep) : dir === row.dir
    if (hit && (best === undefined || row.dir.length > best.dir.length)) best = row
  }
  return best?.agentPreset
}

/** Whether a session can still change its preset: no turn running and none started. */
function isBlank(ctx, session) {
  const agents = ctx.get('agents')
  if (agents === undefined) return false
  try {
    const boundary = agents.turnBoundaryOf(session)
    return boundary.openTurnStartSeq === null && boundary.lastTurn === 0
  } catch {
    return false
  }
}

/** Check the rows the editor sends before they reach the file. */
function validateRows(raw, presets) {
  if (!Array.isArray(raw)) return { error: 'rows 必须是数组' }
  if (raw.length > MAX_ROWS) return { error: '最多 ' + MAX_ROWS + ' 行' }
  const ids = new Set(presets.map(row => row.id))
  const seen = new Map()
  const rows = []
  for (let index = 0; index < raw.length; index += 1) {
    const at = '第 ' + (index + 1) + ' 行'
    const row = raw[index]
    if (!row || typeof row !== 'object') return { error: at + '不是对象' }
    const cwd = typeof row.cwd === 'string' ? row.cwd.trim() : ''
    const agentPreset = typeof row.agentPreset === 'string' ? row.agentPreset.trim() : ''
    if (cwd === '') return { error: at + '缺少工作区目录' }
    if (!path.isAbsolute(cwd)) return { error: at + '的目录不是绝对路径：' + cwd }
    if (agentPreset === '') return { error: at + '缺少智能体' }
    if (ids.size > 0 && !ids.has(agentPreset)) {
      return { error: at + '的智能体不存在：' + agentPreset + '（可用：' + [...ids].join('、') + '）' }
    }
    const dir = normalizeDir(cwd)
    if (seen.has(dir)) return { error: at + '的目录与第 ' + seen.get(dir) + ' 行重复：' + cwd }
    seen.set(dir, index + 1)
    rows.push(row.prefix ? { cwd, agentPreset, match: 'prefix' } : { cwd, agentPreset })
  }
  return { rows }
}

/** Replace the file in one step, so a failed write never leaves half a table behind. */
function writeRows(file, rows) {
  mkdirSync(path.dirname(file), { recursive: true })
  const temp = file + '.tmp'
  writeFileSync(temp, JSON.stringify(rows, null, 2) + '\n', 'utf8')
  renameSync(temp, file)
}

export function apply(ctx, config = {}) {
  const onlyWhenDefault = config.onlyWhenDefault !== false
  let reported = false
  const warn = message => {
    if (reported) return
    reported = true
    ctx.logger.warn('workspace-agent-binding: ' + message)
  }

  const disposeListener = ctx.on('agent/created', async ({ agent }) => {
    const presets = ctx.get('agentPresets')
    if (presets === undefined) return
    const session = agent.session
    if (session.header.origin === 'subagent') return
    const cwd = session.header.cwd
    if (typeof cwd !== 'string' || cwd === '') return
    const target = matchPreset(readRows(config, warn), cwd)
    if (target === undefined) return
    const recorded = presets.presetForSession(session)
    if (recorded === target) return
    if (recorded !== null && onlyWhenDefault && recorded !== presets.defaultId) return
    if (!isBlank(ctx, session)) return
    try {
      await presets.select(agent, target)
    } catch (error) {
      ctx.logger.warn('workspace-agent-binding: cannot switch "' + cwd + '" to "' + target + '": ' + String(error))
    }
  }, { global: true })

  /** What the editor page asks for: the table, the presets to choose from, and the save. */
  async function act(body) {
    const action = typeof body.action === 'string' ? body.action : 'list'
    const presets = ctx.get('agentPresets')
    let available = []
    if (presets !== undefined) {
      try {
        available = await presets.list()
      } catch (error) {
        warn('cannot list agent presets: ' + String(error))
      }
    }
    const file = bindingsFileOf(config)
    if (action === 'list') {
      return {
        ok: true,
        file,
        rows: fileRows(file, warn),
        inlineRows: toRows(config.bindings),
        presets: available,
        defaultId: presets === undefined ? null : presets.defaultId ?? null,
        onlyWhenDefault,
      }
    }
    if (action === 'save') {
      const checked = validateRows(body.rows, available)
      if (checked.error !== undefined) return { error: checked.error }
      try {
        writeRows(file, checked.rows)
      } catch (error) {
        return { error: '写入失败：' + String(error) }
      }
      return { ok: true, file, rows: checked.rows, count: checked.rows.length }
    }
    return { error: '未知动作：' + action }
  }

  let disposeRoute
  try {
    disposeRoute = ctx.webServer.register({
      kind: 'prefix',
      path: ROUTE,
      auth: 'required',
      // The editor POSTs JSON, so this must be a raw handler route: resource routes answer GET and HEAD only.
      handler: async (req, res) => {
        const headers = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
        const json = (status, value, extra = {}) => {
          res.writeHead(status, { ...headers, ...extra })
          res.end(JSON.stringify(value))
        }
        try {
          const target = new URL(req.url || '/', 'http://x')
          if (req.method === 'GET' && (target.pathname.endsWith('/ping') || target.searchParams.has('ping'))) {
            return json(200, { ok: true, route: ROUTE })
          }
          if (req.method !== 'POST') return json(405, { error: 'POST only' }, { allow: 'GET, HEAD, POST' })
          const chunks = []
          for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
          let body = {}
          try {
            body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
          } catch {
            body = {}
          }
          return json(200, await act(body || {}))
        } catch (error) {
          if (!res.headersSent) return json(500, { error: String(error && error.message ? error.message : error) })
          try { res.end() } catch { /* ignore */ }
        }
      },
    })
  } catch (error) {
    ctx.logger.warn('workspace-agent-binding: cannot register ' + ROUTE + ': ' + String(error))
  }

  return () => {
    try { if (typeof disposeListener === 'function') disposeListener() } catch { /* ignore */ }
    try { if (typeof disposeRoute === 'function') disposeRoute() } catch { /* ignore */ }
  }
}
