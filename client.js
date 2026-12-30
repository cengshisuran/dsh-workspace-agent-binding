/* @suranxl/workspace-agent-binding — Plugins page editor (Client half) */
window.__ModuleLoader__.load({
  id: '@suranxl/workspace-agent-binding',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useCallback } = React;

    const API = '/api/suranxl-workspace-agent-binding';
    const COLORS = {
      green: 'var(--dsw-alias-status-success, #1a9e5c)',
      amber: 'var(--dsw-alias-status-warning, #c98a00)',
      red: 'var(--dsw-alias-status-error, #d64545)',
      grey: 'var(--dsw-alias-text-secondary, #8a8f98)',
      accent: 'var(--dsw-alias-brand-primary, #3b7ddd)',
    };
    const BORDER = '1px solid var(--dsw-alias-border-color, rgba(127,127,127,.28))';
    const BTN = { padding: '4px 10px', borderRadius: 6, border: BORDER, background: 'transparent', color: 'inherit', cursor: 'pointer', fontSize: 12, lineHeight: 1.5 };
    const BTN_PRIMARY = { ...BTN, background: COLORS.accent, borderColor: COLORS.accent, color: '#fff' };
    const INPUT = { padding: '4px 8px', border: BORDER, borderRadius: 6, background: 'transparent', color: 'inherit', fontSize: 12 };

    async function api(payload) {
      const r = await fetch(API, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload || {}) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j && j.error ? j.error : 'HTTP ' + r.status);
      if (j && j.error) throw new Error(j.error);
      return j;
    }

    function presetOptions(presets, current, defaultId) {
      const list = (presets || []).map(p => ({
        value: p.id,
        label: (p.name ? p.name + '（' + p.id + '）' : p.id) + (p.id === defaultId ? ' — 默认' : '') + (p.broken ? ' — 加载失败' : ''),
      }));
      if (current && !list.some(option => option.value === current)) {
        list.unshift({ value: current, label: current + '（表里有，但当前不可用）' });
      }
      return list;
    }

    function BindingEditor(props) {
      const view = props && props.view;
      const [data, setData] = useState(null);
      const [rows, setRows] = useState([]);
      const [error, setError] = useState('');
      const [msg, setMsg] = useState('');
      const [busy, setBusy] = useState(false);
      const [dirty, setDirty] = useState(false);

      const load = useCallback(async () => {
        setBusy(true);
        try {
          const d = await api({ action: 'list' });
          setData(d);
          setRows((d.rows || []).map(r => ({ cwd: r.cwd || '', agentPreset: r.agentPreset || '', prefix: !!r.prefix })));
          setDirty(false);
          setError('');
        } catch (e) {
          setError('读取失败（Host 半边可能没加载）：' + (e && e.message ? e.message : e));
        } finally {
          setBusy(false);
        }
      }, []);

      useEffect(() => { if (view !== 'summary') load(); }, [view, load]);

      if (view === 'summary') return h('span', null, '按工作区目录自动切换智能体；打开这一行可编辑绑定表。');

      const update = (index, patch) => {
        setRows(list => list.map((row, i) => (i === index ? { ...row, ...patch } : row)));
        setDirty(true);
        setMsg('');
      };
      const addRow = () => {
        const presets = data && data.presets ? data.presets : [];
        const first = presets.length ? presets[0].id : '';
        setRows(list => [...list, { cwd: '', agentPreset: first, prefix: false }]);
        setDirty(true);
        setMsg('');
      };
      const removeRow = index => {
        setRows(list => list.filter((_, i) => i !== index));
        setDirty(true);
        setMsg('');
      };
      const save = async () => {
        setBusy(true);
        try {
          const r = await api({ action: 'save', rows });
          setRows((r.rows || []).map(x => ({ cwd: x.cwd, agentPreset: x.agentPreset, prefix: x.match === 'prefix' })));
          setDirty(false);
          setError('');
          setMsg('已保存 ' + (r.count || 0) + ' 条绑定；之后新建的会话生效。');
        } catch (e) {
          setError('保存失败：' + (e && e.message ? e.message : e));
          setMsg('');
        } finally {
          setBusy(false);
        }
      };

      const presets = data && data.presets ? data.presets : [];
      const defaultId = data ? data.defaultId : null;
      const inlineRows = data && data.inlineRows ? data.inlineRows : [];
      const head = h('div', { style: { display: 'flex', gap: 6, fontSize: 11, color: COLORS.grey, marginBottom: 4 } },
        h('span', { style: { flex: 1 } }, '工作区目录（绝对路径）'),
        h('span', { style: { width: 200 } }, '智能体'),
        h('span', { style: { width: 110 } }, '匹配'),
        h('span', { style: { width: 48 } }, ''));
      const body = rows.length === 0
        ? h('div', { style: { fontSize: 12, color: COLORS.grey, padding: '8px 0' } }, '还没有绑定。点“添加一行”，填目录、选智能体，然后保存。')
        : rows.map((row, index) => h('div', { key: index, style: { display: 'flex', gap: 6, alignItems: 'center', marginBottom: 6 } },
            h('input', {
              value: row.cwd,
              placeholder: 'C:\\work\\novel',
              onChange: e => update(index, { cwd: e.target.value }),
              style: { ...INPUT, flex: 1, fontFamily: 'monospace' },
            }),
            h('select', {
              value: row.agentPreset,
              onChange: e => update(index, { agentPreset: e.target.value }),
              style: { ...INPUT, width: 200 },
            }, presetOptions(presets, row.agentPreset, defaultId).map(option => h('option', { key: option.value, value: option.value }, option.label))),
            h('select', {
              value: row.prefix ? 'prefix' : 'exact',
              onChange: e => update(index, { prefix: e.target.value === 'prefix' }),
              style: { ...INPUT, width: 110 },
            }, h('option', { value: 'exact' }, '仅此目录'), h('option', { value: 'prefix' }, '含子目录')),
            h('button', { style: { ...BTN, width: 48, color: COLORS.red }, onClick: () => removeRow(index), title: '删除这一行' }, '删除')));
      const actions = h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', marginTop: 10, flexWrap: 'wrap' } },
        h('button', { style: BTN, disabled: busy, onClick: addRow }, '添加一行'),
        h('button', { style: BTN_PRIMARY, disabled: busy || !dirty, onClick: save }, busy ? '处理中…' : '保存'),
        h('button', { style: BTN, disabled: busy, onClick: load }, '重新载入'),
        dirty ? h('span', { style: { fontSize: 11, color: COLORS.amber } }, '有未保存的修改') : null);
      const notes = h('div', { style: { marginTop: 12, fontSize: 11, color: COLORS.grey, lineHeight: 1.7 } },
        h('div', null, '· 只影响之后新建的会话；已经开跑的会话不会被改。'),
        h('div', null, '· 同一目录只能出现一次；匹配时取最长的那条，“含子目录”会连它的下级目录一起覆盖。'),
        h('div', null, data && data.onlyWhenDefault
          ? '· 你在模式按钮里手动选过智能体的会话不会被覆盖（onlyWhenDefault 已开）。'
          : '· onlyWhenDefault 已关：只要目录匹配就切换，哪怕你手动选过智能体。'),
        inlineRows.length
          ? h('div', null, '· 插件配置里另有 ' + inlineRows.length + ' 条固定绑定（bindings），不在这里编辑：' + inlineRows.map(r => r.cwd + ' → ' + r.agentPreset).join('；'))
          : null);

      return h('div', { style: { fontSize: 13, lineHeight: 1.6 } },
        h('div', { style: { marginBottom: 10 } },
          h('div', { style: { fontSize: 14, fontWeight: 600 } }, '工作区 → 智能体 绑定表'),
          h('div', { style: { fontSize: 11, color: COLORS.grey, marginTop: 2 } }, '保存到：' + ((data && data.file) || '（插件没有配置 bindingsFile，无法保存）'))),
        error ? h('div', { style: { color: COLORS.red, fontSize: 12, marginBottom: 8 } }, error) : null,
        msg ? h('div', { style: { color: COLORS.green, fontSize: 12, marginBottom: 8 } }, msg) : null,
        head,
        body,
        actions,
        notes);
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
          name: 'plugins.row.config',
          key: '@suranxl/workspace-agent-binding#suranxl-workspace-agent-binding',
        }, BindingEditor));
        ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
          name: 'plugins.bundle.config',
          key: '@suranxl/workspace-agent-binding',
        }, BindingEditor));
      },
    };
  },
});
