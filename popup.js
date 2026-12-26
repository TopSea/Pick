(() => {
  'use strict';

  const STORAGE_KEY = 'sd_state';
  const EYE_OPEN_SVG =
    '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor"' +
    ' stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M1.5 8s2.5-4 6.5-4 6.5 4 6.5 4-2.5 4-6.5 4-6.5-4-6.5-4Z"/>' +
    '<circle cx="8" cy="8" r="2"/></svg>';
  const EYE_OFF_SVG =
    '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor"' +
    ' stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M1.5 8s2.5-4 6.5-4 6.5 4 6.5 4-2.5 4-6.5 4-6.5-4-6.5-4Z"/>' +
    '<circle cx="8" cy="8" r="2"/><path d="M2 14 14 2"/></svg>';
  const input = document.getElementById('input');
  const saveBtn = document.getElementById('saveBtn');
  const cancelBtn = document.getElementById('cancelBtn');
  const editorTip = document.getElementById('editorTip');
  const toggleVisible = document.getElementById('toggleVisible');
  const resetPosBtn = document.getElementById('resetPosBtn');
  const diagnoseEl = document.getElementById('diagnose');
  const diagnoseText = document.getElementById('diagnoseText');
  const reloadBtn = document.getElementById('reloadBtn');
  const countEl = document.getElementById('count');
  const listEl = document.getElementById('list');

  let state = { snippets: [], visible: true, collapsed: false, position: null };
  let editingId = null;

  function makeId() {
    return 'sd_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
  }

  function normalizeState(raw) {
    const s = raw && typeof raw === 'object' ? raw : {};
    return {
      snippets: Array.isArray(s.snippets)
        ? s.snippets
            .filter(item => item && typeof item.text === 'string' && item.text.length > 0)
            .map(item => ({
              id: String(item.id || makeId()),
              text: item.text,
              hidden: item.hidden === true
            }))
        : [],
      visible: s.visible !== false,
      collapsed: s.collapsed === true,
      position: s.position || null
    };
  }

  async function readState() {
    const data = await chrome.storage.local.get(STORAGE_KEY);
    return normalizeState(data[STORAGE_KEY]);
  }

  async function updateState(mutator) {
    const current = await readState();
    mutator(current);
    await chrome.storage.local.set({ [STORAGE_KEY]: current });
    state = current;
    render();
  }

  function resetEditor() {
    editingId = null;
    input.value = '';
    saveBtn.textContent = '添加';
    cancelBtn.hidden = true;
    editorTip.textContent = '一行一条，可批量添加';
  }

  function render() {
    toggleVisible.checked = state.visible;
    const visibleCount = state.snippets.filter(item => !item.hidden).length;
    countEl.textContent = visibleCount === state.snippets.length
      ? String(state.snippets.length)
      : visibleCount + '/' + state.snippets.length;
    listEl.textContent = '';

    if (!state.snippets.length) {
      const empty = document.createElement('div');
      empty.className = 'empty';
      empty.textContent = '还没有字符串，在上方添加吧';
      listEl.appendChild(empty);
      return;
    }

    state.snippets.forEach((item, index) => {
      const row = document.createElement('div');
      row.className = 'item' + (item.hidden ? ' item-hidden' : '');

      const text = document.createElement('div');
      text.className = 'item-text';
      text.textContent = item.text;
      text.title = item.text;

      const ops = document.createElement('div');
      ops.className = 'item-ops';

      const actions = [
        {
          html: item.hidden ? EYE_OFF_SVG : EYE_OPEN_SVG,
          title: item.hidden ? '在悬浮窗中显示这条' : '在悬浮窗中隐藏这条',
          fn: () => toggleHidden(item.id)
        },
        { label: '↑', title: '上移', disabled: index === 0, fn: () => move(index, -1) },
        { label: '↓', title: '下移', disabled: index === state.snippets.length - 1, fn: () => move(index, 1) },
        { label: '✎', title: '编辑', fn: () => startEdit(item) },
        { label: '✕', title: '删除', danger: true, fn: () => remove(item.id) }
      ];

      for (const action of actions) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'op' + (action.danger ? ' op-danger' : '');
        if (action.html) btn.innerHTML = action.html;
        else btn.textContent = action.label;
        btn.title = action.title;
        if (action.disabled) btn.disabled = true;
        btn.addEventListener('click', action.fn);
        ops.appendChild(btn);
      }

      row.appendChild(text);
      row.appendChild(ops);
      listEl.appendChild(row);
    });
  }

  function startEdit(item) {
    editingId = item.id;
    input.value = item.text;
    saveBtn.textContent = '保存修改';
    cancelBtn.hidden = false;
    editorTip.textContent = '编辑中：可输入多行文本';
    input.focus();
  }

  function move(index, delta) {
    updateState(s => {
      const target = index + delta;
      if (target < 0 || target >= s.snippets.length) return;
      const [item] = s.snippets.splice(index, 1);
      s.snippets.splice(target, 0, item);
    });
  }

  function remove(id) {
    updateState(s => {
      s.snippets = s.snippets.filter(item => item.id !== id);
      if (editingId === id) resetEditor();
    });
  }

  function toggleHidden(id) {
    updateState(s => {
      const item = s.snippets.find(x => x.id === id);
      if (item) item.hidden = !item.hidden;
    });
  }

  async function save() {
    const raw = input.value.replace(/\r\n/g, '\n');

    if (editingId) {
      if (!raw.trim()) {
        input.focus();
        return;
      }
      const id = editingId;
      await updateState(s => {
        const item = s.snippets.find(x => x.id === id);
        if (item) item.text = raw;
      });
      resetEditor();
      return;
    }

    const lines = raw.split('\n').filter(line => line.trim().length > 0);
    if (!lines.length) {
      input.focus();
      return;
    }
    await updateState(s => {
      for (const line of lines) {
        s.snippets.push({ id: makeId(), text: line });
      }
    });
    input.value = '';
  }

  saveBtn.addEventListener('click', save);
  cancelBtn.addEventListener('click', resetEditor);
  input.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      save();
    }
  });

  toggleVisible.addEventListener('change', () => {
    updateState(s => { s.visible = toggleVisible.checked; });
  });

  resetPosBtn.addEventListener('click', () => {
    updateState(s => { s.position = null; });
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[STORAGE_KEY]) {
      state = normalizeState(changes[STORAGE_KEY].newValue);
      render();
    }
  });

  function checkInjection() {
    const standalone = new URLSearchParams(location.search).has('standalone');
    reloadBtn.hidden = standalone;
    reloadBtn.addEventListener('click', () => {
      chrome.tabs.reload();
      window.close();
    });

    try {
      chrome.runtime.sendMessage({ type: 'sd:status' }, res => {
        if (!res || !res.checked || res.injected > 0) return;
        diagnoseText.textContent =
          '未检测到悬浮窗：请刷新已打开的网页（加载扩展后不会自动注入旧标签页）。' +
          '本地 file:// 页面需在扩展详情开启「允许访问文件 URL」；无痕窗口需允许在无痕模式下运行。';
        diagnoseEl.hidden = false;
      });
    } catch (e) {
      // 诊断失败不影响主功能
    }
  }

  readState().then(s => {
    state = s;
    render();
  });
  checkInjection();
})();
