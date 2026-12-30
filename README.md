# 工作区智能体绑定（@suranxl/workspace-agent-binding）

让每个工作区目录有自己的智能体：在已绑定目录里新建会话时，会话会在第一轮开始前自动切到对应的预设（智能体）。绑定表可以直接在 DSH 的插件页里编辑。

这是个人自维护版本，按 DSH `0.4.0-rc.2` 的内部接口编写（见「兼容性与维护」）。

## 安装

1. 把本仓库放到本机任意目录：`git clone https://github.com/cengshisuran/dsh-workspace-agent-binding.git`
2. DSH → 插件 → 添加插件 → 本地目录，选中本目录（或让智能体执行 `plugin_manager install_bundle target=`，后面跟本目录的绝对路径）。
3. 刷新 DSH 页面：客户端模块是即时加载的，不刷新看不到编辑器。

## 绑定表

默认位置是 DSH profile 目录下的 `workspace-agents.json`：
`{DSH_PROFILE_DIR}/workspace-agents.json`（桌面版通常是 `C:/Users/{你的用户名}/.dsh/profiles/desktop/workspace-agents.json`）。
也可以在插件行的 config 里用 `bindingsFile` 指到别处。

两种写法，任选其一：

```json
[
  { "cwd": "D:/小说", "agentPreset": "cordis" },
  { "cwd": "D:/代码", "agentPreset": "standard", "match": "prefix" }
]
```

```json
{
  "D:/小说": "cordis",
  "D:/代码": { "agentPreset": "standard", "match": "prefix" }
}
```

- `agentPreset` 是预设 id：`standard` / `chat` / `ptc` / `minimal` / `cordis`，或你自己安装的预设。
- `match: "prefix"` 表示连子目录一起覆盖；不加只管这个目录本身。
- 匹配时取目录最长的那一行。
- 目录用正斜杠或反斜杠都行（JSON 里反斜杠要写成两个）。
- 表在每次新建会话时重新读，改文件即可，不用重装。

## 插件页编辑器

插件 → 「工作区智能体绑定」→ 配置（或 bundle 页）：增删行、选智能体、选「仅此目录 / 含子目录」、保存。

- 保存是原子写（先写临时文件再改名），不会留下半张表。
- 会拒绝：目录不是绝对路径、智能体不存在、目录与另一行重复（Windows 下不区分大小写）。
- 插件行 config 里的 `bindings` 只读展示（改它要重装）。
- 保存只影响之后新建的会话。

## 行为

- 切换发生在会话的智能体创建时、第一轮开始之前。
- `onlyWhenDefault: true`（默认）：你在模式按钮里手动选过智能体的会话不会被覆盖。
- 已经开跑的会话、子智能体会话、没有匹配行的目录都不动。
- 智能体 id 不存在或文件读不了：只记一次警告，不改任何会话。
- 关掉插件后所有会话回到默认智能体。

## 配置项（插件行 config）

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `onlyWhenDefault` | `true` | 只在会话仍是全局默认预设时才切换 |
| `bindingsFile` | `''` | 绑定表 JSON 路径；留空则用 profile 目录下的 `workspace-agents.json` |
| `bindings` | `[]` | 内联绑定表，与 `bindingsFile` 合并 |

## 开发与测试

```
npm test        # node --test test/，Host 半边的桩测试（不需要装依赖）
```

改动后怎么生效：

- 只改 `index.js` / `cordis.patch.yml`：在插件页把这一行关一次再开（或重装 bundle）。
- 改了 `client.js` 或 `package.json`：刷新 DSH 页面。
- 注意：bundle 一旦安装就不能从 profile 里删除（`not-removable`），只能停用。所以大改时建议换一个新的补丁 id 重新安装。

## 兼容性与维护

本插件依赖 DSH 的内部接口，不是官方稳定 API：

- `agentPresets` 注册表：`list` / `defaultId` / `presetForSession` / `select`
- `agents.turnBoundaryOf(session)`
- `ctx.on("agent/created", …, { global: true })`
- `ctx.webServer.register({ kind: "prefix", … })`，Host 路由 `/api/suranxl-workspace-agent-binding`
- 客户端插槽 `plugins.row.config` / `plugins.bundle.config`（由 `@deepseek-ai/dsh-client-ui-plugin-manager` 声明）

DSH 升级后如果插件加载失败、或编辑器报「读取失败」，先看插件页的报错，再对照上面这几项接口有没有变。升级 DSH 前建议先在本仓库打一个 tag。

## 目录结构

```
index.js            Host 半边：监听新会话、按表切换预设、提供 list/save 路由
client.js           插件页编辑器（React 插槽）
cordis.patch.yml    插件行声明与默认配置
locale/             插件页显示名与说明
icon.svg            插件图标
test/host.test.mjs  Host 半边桩测试
```
