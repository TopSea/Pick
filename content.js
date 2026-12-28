(() => {
  'use strict';

  if (window.__snippetDockMounted) return;
  const protocol = location.protocol;
  if (
    protocol === 'chrome:' || protocol === 'chrome-extension:' ||
    protocol === 'edge:' || protocol === 'moz-extension:' ||
    protocol === 'about:' || protocol === 'data:'
  ) return;
  window.__snippetDockMounted = true;

  const STORAGE_KEY = 'sd_state';

  const defaultState = () => ({
    snippets: [],
    visible: true,
    collapsed: false,
    position: null
  });

  function makeId() {
    return 'sd_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
  }

  function normalizeState(raw) {
    const s = raw && typeof raw === 'object' ? raw : {};
    const snippets = Array.isArray(s.snippets)
      ? s.snippets
          .filter(item => item && typeof item.text === 'string' && item.text.length > 0)
          .map(item => ({
            id: String(item.id || makeId()),
            text: item.text,
            hidden: item.hidden === true
          }))
      : [];
    const pos = s.position && typeof s.position.x === 'number' && typeof s.position.y === 'number'
      ? { x: s.position.x, y: s.position.y }
      : null;
    return {
      snippets,
      visible: s.visible !== false,
      collapsed: s.collapsed === true,
      position: pos
    };
  }

  const DEFAULT_HINT = '按住文字直接拖到输入框 · 单击全选';
  const EYE_OPEN_SVG =
    '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor"' +
    ' stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M1.5 8s2.5-4 6.5-4 6.5 4 6.5 4-2.5 4-6.5 4-6.5-4-6.5-4Z"/>' +
    '<circle cx="8" cy="8" r="2"/></svg>';

  let state = defaultState();
  let root = null;
  let listEl = null;
  let countEl = null;
  let collapseBtn = null;
  let hintEl = null;
  let formatBtn = null;
  let pickMode = false;
  let hintTimer = null;
  let hoveredTarget = null;
  let renderedSignature = '';

  async function readState() {
    try {
      const data = await chrome.storage.local.get(STORAGE_KEY);
      return normalizeState(data[STORAGE_KEY]);
    } catch (e) {
      return defaultState();
    }
  }

  async function patchState(patch) {
    try {
      const current = await readState();
      const updated = typeof patch === 'function'
        ? patch(current)
        : Object.assign({}, current, patch);
      const next = updated || current;
      await chrome.storage.local.set({ [STORAGE_KEY]: next });
      state = next;
      render();
    } catch (e) {
      console.warn('[Pick] 保存状态失败:', e);
    }
  }

  function getRootSize() {
    return {
      width: root && root.offsetWidth > 0 ? root.offsetWidth : 243,
      height: root && root.offsetHeight > 0 ? root.offsetHeight : 160
    };
  }

  function clampPosition(x, y) {
    const { width, height } = getRootSize();
    const margin = 4;
    const maxX = Math.max(margin, window.innerWidth - width - margin);
    const maxY = Math.max(margin, window.innerHeight - height - margin);
    return {
      x: Math.max(margin, Math.min(x, maxX)),
      y: Math.max(margin, Math.min(y, maxY))
    };
  }

  function defaultPosition() {
    const { width, height } = getRootSize();
    return clampPosition(
      Math.round((window.innerWidth - width) / 2),
      Math.round((window.innerHeight - height) / 2)
    );
  }

  // 必须带 !important：防止宿主页面或自身样式表覆盖内联坐标
  function setPos(x, y) {
    root.style.setProperty('left', x + 'px', 'important');
    root.style.setProperty('top', y + 'px', 'important');
  }

  function applyPosition() {
    if (!root) return;
    const pos = state.position
      ? clampPosition(state.position.x, state.position.y)
      : defaultPosition();
    setPos(pos.x, pos.y);
  }

  // 若页面样式加载延迟导致初始尺寸异常，兜底把浮窗夹回可见区域（不跳到中央）
  function ensureVisible() {
    if (!root) return;
    const rect = root.getBoundingClientRect();
    const visibleW = Math.min(rect.right, window.innerWidth) - Math.max(rect.left, 0);
    const visibleH = Math.min(rect.bottom, window.innerHeight) - Math.max(rect.top, 0);
    if (visibleW < 40 || visibleH < 40) {
      const pos = clampPosition(rect.left, rect.top);
      setPos(pos.x, pos.y);
    }
  }

  function selectAllText(textEl) {
    const sel = window.getSelection();
    if (!sel) return;
    const range = document.createRange();
    range.selectNodeContents(textEl);
    sel.removeAllRanges();
    sel.addRange(range);
  }

  function render() {
    if (!root) return;

    root.classList.toggle('sd-hidden', !state.visible);
    root.classList.toggle('sd-collapsed', state.collapsed);
    collapseBtn.textContent = state.collapsed ? '+' : '−';
    collapseBtn.title = state.collapsed ? '展开' : '折叠';
    const visibleItems = state.snippets.filter(item => !item.hidden);
    countEl.textContent = String(visibleItems.length);

    // 数据未变化时保留 DOM，避免打断用户正在进行的选中/拖动
    const signature = JSON.stringify(state.snippets);
    if (signature === renderedSignature) {
      applyPosition();
      return;
    }
    renderedSignature = signature;

    listEl.textContent = '';
    const empty = root.querySelector('.sd-empty');
    const hasVisible = visibleItems.length > 0;
    empty.style.display = hasVisible ? 'none' : 'block';
    if (!hasVisible) {
      empty.innerHTML = state.snippets.length
        ? '全部条目已隐藏<br>点击 ⚙ 恢复显示'
        : '暂无字符串<br>点击 ⚙ 添加';
    }
    if (!pickMode) {
      hintEl.style.display = hasVisible ? 'block' : 'none';
      if (!hintTimer) hintEl.textContent = DEFAULT_HINT;
    }

    for (const item of visibleItems) {
      const row = document.createElement('div');
      row.className = 'sd-item';
      row.dataset.id = item.id;

      const textEl = document.createElement('div');
      textEl.className = 'sd-text';
      textEl.textContent = item.text;
      textEl.title = item.text;
      // 一次按下即可拖动纯文字，无需先点一下全选
      textEl.draggable = true;

      textEl.addEventListener('dragstart', e => {
        e.dataTransfer.setData('text/plain', item.text);
        e.dataTransfer.effectAllowed = 'copy';
        row.classList.add('sd-dragging-item');
        selectAllText(textEl);
        try {
          const ghost = document.createElement('div');
          const preview = item.text.replace(/\s+/g, ' ').trim();
          ghost.textContent = preview.length > 50 ? preview.slice(0, 50) + '…' : preview;
          ghost.style.cssText =
            'position:fixed;left:-9999px;top:-9999px;max-width:260px;padding:5px 9px;' +
            'border-radius:6px;background:#2563eb;color:#fff;' +
            'font:12px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif;' +
            'white-space:nowrap;overflow:hidden;text-overflow:ellipsis;' +
            'box-shadow:0 6px 20px rgba(0,0,0,.35);';
          document.body.appendChild(ghost);
          e.dataTransfer.setDragImage(ghost, 10, 10);
          setTimeout(() => ghost.remove(), 100);
        } catch (_) {}
      });

      textEl.addEventListener('dragend', () => {
        row.classList.remove('sd-dragging-item');
      });

      // 单击（未拖动）时兜底全选，方便 Ctrl+C
      textEl.addEventListener('mouseup', e => {
        if (e.button !== 0) return;
        const sel = window.getSelection();
        if (sel && sel.toString() === item.text) return;
        selectAllText(textEl);
      });

      const eyeBtn = document.createElement('button');
      eyeBtn.type = 'button';
      eyeBtn.className = 'sd-eye';
      eyeBtn.title = '隐藏这一条（在 ⚙ 管理窗可恢复）';
      eyeBtn.innerHTML = EYE_OPEN_SVG;
      eyeBtn.addEventListener('click', () => {
        patchState(s => {
          const target = s.snippets.find(x => x.id === item.id);
          if (target) target.hidden = true;
          return s;
        });
      });

      row.appendChild(textEl);
      row.appendChild(eyeBtn);
      listEl.appendChild(row);
    }
    applyPosition();
  }

  // 使用 Pointer Events，鼠标与触屏均可拖动；仅限制在视口内，避免拖出屏幕后找不回
  // onTap 用于处理未发生移动的点击（如最小化角标点击恢复）
  function bindDrag(handle, onTap) {
    if (!handle) return;
    let dragging = false;
    let pointerId = null;
    let startX = 0;
    let startY = 0;
    let originX = 0;
    let originY = 0;
    let moved = false;

    const onMove = e => {
      if (!dragging || e.pointerId !== pointerId) return;
      e.preventDefault();
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (Math.abs(dx) + Math.abs(dy) > 3) moved = true;
      const pos = clampPosition(originX + dx, originY + dy);
      setPos(pos.x, pos.y);
    };

    const onUp = e => {
      if (!dragging || (e.pointerId !== undefined && e.pointerId !== pointerId)) return;
      dragging = false;
      pointerId = null;
      root.classList.remove('sd-dragging');
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onUp, true);
      if (moved) {
        const rect = root.getBoundingClientRect();
        patchState({ position: { x: rect.left, y: rect.top } });
      } else if (onTap) {
        onTap();
      }
    };

    handle.addEventListener('pointerdown', e => {
      if (e.button !== 0 || (e.target.closest && e.target.closest('button'))) return;
      e.preventDefault();
      dragging = true;
      moved = false;
      pointerId = e.pointerId;
      const rect = root.getBoundingClientRect();
      startX = e.clientX;
      startY = e.clientY;
      originX = rect.left;
      originY = rect.top;
      root.classList.add('sd-dragging');
      window.addEventListener('pointermove', onMove, true);
      window.addEventListener('pointerup', onUp, true);
      window.addEventListener('pointercancel', onUp, true);
    });
  }

  function showHint(text, autoRestoreMs) {
    if (!hintEl) return;
    clearTimeout(hintTimer);
    hintEl.textContent = text;
    hintEl.style.display = 'block';
    if (autoRestoreMs) {
      hintTimer = setTimeout(() => {
        hintTimer = null;
        hintEl.textContent = DEFAULT_HINT;
        hintEl.style.display = state.snippets.some(item => !item.hidden) ? 'block' : 'none';
      }, autoRestoreMs);
    }
  }

  function formatText(text) {
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    return text
      .split(/\r\n|\r|\n/)
      .map(line => line.replace(/[ \t]+/g, ' ').replace(/^ +| +$/g, ''))
      .filter(line => line.length > 0)
      .join(eol);
  }

  function isEditable(el) {
    if (!el || !el.tagName) return false;
    if (el.isContentEditable) return true;
    const tag = el.tagName;
    if (tag === 'TEXTAREA') return !el.disabled && !el.readOnly;
    if (tag === 'INPUT') {
      const type = (el.type || 'text').toLowerCase();
      const ok = ['text', 'search', 'url', 'tel', 'email', 'password'].includes(type);
      return ok && !el.disabled && !el.readOnly;
    }
    return false;
  }

  function findEditable(el) {
    let cur = el;
    while (cur && cur !== document.documentElement) {
      if (isEditable(cur)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  function writeEditable(el, value) {
    if (el.isContentEditable) {
      el.innerText = value;
    } else {
      const proto = el.tagName === 'TEXTAREA'
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
      const desc = Object.getOwnPropertyDescriptor(proto, 'value');
      if (desc && desc.set) desc.set.call(el, value);
      else el.value = value;
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function ensurePickerStyle() {
    if (document.getElementById('snippetdock-picker-style')) return;
    const style = document.createElement('style');
    style.id = 'snippetdock-picker-style';
    style.textContent = [
      'html.sd-pick-mode textarea,',
      'html.sd-pick-mode input[type="text"],',
      'html.sd-pick-mode input[type="search"],',
      'html.sd-pick-mode input[type="url"],',
      'html.sd-pick-mode input[type="tel"],',
      'html.sd-pick-mode input[type="email"],',
      'html.sd-pick-mode input[type="password"],',
      'html.sd-pick-mode [contenteditable]:not([contenteditable="false"]) {',
      '  outline: 2px dashed #3b82f6 !important;',
      '  outline-offset: 1px !important;',
      '  cursor: crosshair !important;',
      '}',
      'html.sd-pick-mode .sd-pick-hover {',
      '  outline: 3px solid #2563eb !important;',
      '  box-shadow: 0 0 0 4px rgba(37, 99, 235, 0.2) !important;',
      '}'
    ].join('\n');
    (document.head || document.documentElement).appendChild(style);
  }

  function onPickHover(e) {
    if (root.contains(e.target)) return;
    const target = findEditable(e.target);
    if (hoveredTarget && hoveredTarget !== target) hoveredTarget.classList.remove('sd-pick-hover');
    hoveredTarget = target;
    if (hoveredTarget) hoveredTarget.classList.add('sd-pick-hover');
  }

  function onPickContextMenu(e) {
    if (!pickMode) return;
    e.preventDefault();
    e.stopPropagation();
    setPickMode(false);
  }

  function onPickKey(e) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setPickMode(false);
    }
  }

  function onPickClick(e) {
    if (root.contains(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    const target = findEditable(e.target);
    setPickMode(false);
    if (target) {
      const raw = target.isContentEditable ? target.innerText : target.value;
      if (typeof raw === 'string') {
        writeEditable(target, formatText(raw));
        showHint('已格式化输入框内容', 1600);
      }
    }
  }

  function setPickMode(on) {
    pickMode = on;
    document.documentElement.classList.toggle('sd-pick-mode', on);
    if (formatBtn) {
      formatBtn.classList.toggle('sd-btn-active', on);
      formatBtn.title = on
        ? '拾取模式已开启：点击输入框格式化（右击任意处、再点此按钮或按 Esc 取消）'
        : '格式化输入框：去空行、去首尾空格、合并连续空格';
    }
    if (hoveredTarget) {
      hoveredTarget.classList.remove('sd-pick-hover');
      hoveredTarget = null;
    }
    if (on) {
      ensurePickerStyle();
      if (!state.collapsed) showHint('点击要格式化的输入框 · 右击或 Esc 取消');
      document.addEventListener('click', onPickClick, true);
      document.addEventListener('mouseover', onPickHover, true);
      document.addEventListener('keydown', onPickKey, true);
      document.addEventListener('contextmenu', onPickContextMenu, true);
    } else {
      clearTimeout(hintTimer);
      hintTimer = null;
      hintEl.textContent = DEFAULT_HINT;
      hintEl.style.display = state.snippets.some(item => !item.hidden) ? 'block' : 'none';
      document.removeEventListener('click', onPickClick, true);
      document.removeEventListener('mouseover', onPickHover, true);
      document.removeEventListener('keydown', onPickKey, true);
      document.removeEventListener('contextmenu', onPickContextMenu, true);
    }
  }

  function buildRoot() {
    const iconUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAYAAABXAvmHAAAPpUlEQVR4nNVZCXRV1bn+9t5nuENubuaQAAEkCAQRBBQEMQwVRBzqcLGPKtVnFaWuZcenPn2G2Pa1WpXlXKVFtKg1t2pRkKEiOIA+FBCQSZAHQkIIme7Nnc6w935rnxuKCE+C06r/ys45KznD//3/90/7AN+C1NTU0OrqlZo64rsnNZ9TWhJ8VyQSqWPqeP7Ev5w5uXrh7ZMm/XnI1w2C4huQmhpJhw9/Qo9Gp/FxI+de2RZL3cBleqPVjtu/N3LuQO+aYzzzLyHKskesO+nc+eNHDHlk/toXnYu3bZFPTzlv/pRzRzxW81nvfFU5aStkX1xDs8fPUkGdE6nWlHHPXn7++L89mEyLaxs2bvtFaC/G79nIZ0RumeJPJhyDECAa3SK/svYAvjIXFRVqMdtTPDKprqAtlXmgo8PelpuXs/gPj19pJzMoyjiJWDBFY1pFoOMXV817MC9I7l/4+r9vzgZ4rfiWAEiCmtnke2/0nUXd/ApqdDSU5vnnP73w0vYaSPph9fzcpKvPTbbbc15edK3c+jH+uyOTGg3TNDizhBEwNxg+efd/Tp+7I1xg3us3fNctevPjVnSC/0YplKULkdVLy6Y73Opxxaz+LyXS6YO769sem3ru82NrQUTSlnPq6/c9/MLz15Zs34I16STG2TaMZCwlEzFJEx1keMbWFj729k1DG/Y035fkmTuV9SNVUV09X60vUye65IEI6lgU0/io05/4/WWTBr864dyzF4t8rFqzfcdd0cfenRkKFxv7D+xas3nDLSveWMz3Jh1bcCqFDbDcboz07kGgMcH3xQka20EuOdesmDD4sV+Gy41Hly+/ftfRb1OxNJt0lVpaVy6KQgWcJDb+lOrBcvLMXWLN3gLruVt+3H/vqO79b1+07KPuj98/FW+84rzKQSClkJwTraA7w9mlLvzrUyC5jFUONN2NxUG2eIN7S/PulgW5+X3vnzKhbjVhNCyp1kThrF+8jLytUKjKXVJySFZVRWRtLRFfzQOROqZy+oQx8+ZxIR5Ytea63Zuexc0p1/03l8hSTuE6RPQkmoGUnZJSI8RmwFlDKLotPAhLArS7D3oBldaIXCzZJ5s0yz39199/pjLcLVdoJrPaDyTDZj6pDuQZfQSce99457qtR2txOMudpAcOK3/emD9fGk/bh96bN7Np/Ty+zvSxAcLR4HIBLZfC5hasTEZoBqW2kNACBP60A7vNBi33gTJAcBCWsKRm+Eub02LVHetnLck4ohenPJhfpG/rGcTz1/d8IBPuWXjXpOqXP9B1I0aItX/4aHdFbS2xOw0uT9IDkowa9YBP58F5uaaY9ZsZ17/MmFbd3JGwaVDTKkYwUhDgcA2CPZ+CHNjDAQNIS4kRIyjKX2tAuh1gPfzwlemIDQ1i4S5XStNPjJAOrkqfqigaoOtAXj5qF4x89D5W2e98R3ec+p0tFYEccibXk3e9+eZNe7P6H/EE7Ur2Cenhsa2pxLpFd9401KRadSyRdAljRuWZhFbsaSH+VS0k76MOcnolR2E5A3eyrt25lyAztRtCZwQQ6GVAnB7E+mYJ16VEOJZIxZNuuiPBU8kE99OUG6IprmuouWjNddOfv3LSirunT/3VE6/NCDOfeFmm2fRsbMxmJx3EROr9U7bz4adNmEIkBBwgpy9DYWsH0qvjoP2CcOIc5t4UynuGcLCBgGlAvEXgLcFQfmoRKBX4dB/HoQ4BzUfACaEEoIRRnFOuYVCzA+YIkcpxxFoX9y7o2/LX/E1mn0BzTlVra+u+vGBevdKlpGTQURTqUt4l0HTdYGmXII9LUMGlilcg7UJ6LlW/JYQtQYnM8lICTAcyCYHtW2xs2u6gtZ2DKfupoAbgcIkBxRSD32uH/fdDsDcmac7amDwn3xfOq/JP7DUt5/t/nb98viaDE/oOKoqqyq3i8aQBUCLicFDkM7CHEUiqQyb2c2T6hKCXaxAxB5QLsO4Gmg4SKNOqpCGcLFsNncBvUOiaep1KJp0gNKCny+GsjwE+ZGMnxaURg+wbCvQenHfNvp1rG24Ol+b/+sknL04dV7cvUryqs+GSrlgXMn3DyrvjNduVBIRQNyGwaxtD+sJyaOMKIEeHsbPNh8YdwlNe81HkFFIE84inqGNLgAMaIaDoBMkB26BeFuNJF8IWAJeACWIABwaVD740EDSfWb582q5sPB5b3LqQhWqoxGw5YeSf/lifbvx93U9uncO5dkncSXEuCKM5FL5iBssSSBwSyOnJUNGfooC5MB0B6EDaZGiwgZ0NLmJJARIk4IzAkRKFRRRTpAP/6hhEjg5tUFBu7RMkjUE24M7BD80o6FY0f/Hr0zur9bF14IQUikQGEQIizYD+IhOBiyqK9ad0xSMuPY5LWyBRbyPdJNBtkIYRA1z0WNcC47UW4I120LfiCL0Xx6AWC5NPZajspUE4ElRKaIyguU1gqW5gxyWl2DM+j79/ai7ZZpO6a8kdcT3XKMsqr1qL4zd8JwQQjUY8ToRyAjtzTF+BLZBUXvZE9ZEqj3OgoJKhKt8CX9CE5M4MXCHAmYRLBKyMi8SuNNj7CYzJEajyQGRfbjCCQ60uXm9w5dI2Qjc12Mlh+fQ/ygZ2n6n5zOcjkShVRvz/9OuCB6JUoY+1x6a2J9u3Ozb6UHUXJdLLP1xCzyXoV+GC/60ZUlnWT0A7m2SP8ZSAmgS2y5HenMCwoERpgQpyCfUUBcIPiQDViObKRCP2NekBNrAEvk0q62Qzz/Hn6C55IBKpy8lk3JEzLxj9ekOL/auk5SrLU+UC15EoPZXCty4GJ+OC+Ug2EKVUPx6grJskFHAvB+5LY0BxNhVREAhOoJ5oc4vTgFna7vS8+sC25nsO2fTxydULrqmTqlYrcxwLokuVONEUv6o1kVp21VnjJvsNo59lpzkB8e6VFMgNSvBP0ypbgae55xXPOx5tlZUPZwsCqoI3yVEMidwgg+MKlOQzTCzTcUE+pf0DDmIHMw8sSd6xb/KwXrPjmUz44RFPzT1//BN9jwfiBFlIkkgk6mvZH/vj2DGVt06tOOsdCXZK2nWkJISq/kUpUDyAoX+5DbYjDWIJiJQAT7iq2oKFdRCTAQbJLuUhA6D9/FjeQuHqwGTJ4f+fBJDDQPvrfP+QfLY0nr76knnMkKOMM2/9y5JXd689cFFpn9DPo9Et1mfTKT2R9TNN1uXtsczqn40eNz4UCPR1uCUYJTQbvAJMJ2jaKbBhlw87K4qw5/RitFQXQ1xYAv/QIKTDIRSdvP0K4i3PNIp+BBgQJNCWtCLRZCFjucjstmWPNGTvXL1yTxtPtjLc+PCjU/ZbacdFEuGs8ke8QL+oiNVUr9Qsbk8cP+zUf9Q3p2tsbkumE0JYls9eNyMATSfoaHCw9wMLO961seFdjne3EOwqD0M/Jw9EiqyvFQj1cEZgMYKUK+HjHDztgPgooDFwr8cAApbDyy/zb2j24bxJw568zF+o7Y++Nq0xEol0xsMXAFDWr0Wt2ObfNyVmJTb/dvqk4aGQv7+LtNA0UI0BlEkwDwQgRbYmaKaEbgCMStgdHFtWZ7AdBozTghAZ7sWLUNcGGFokQzIucEhn8J8WADpsiDSHGWCkIwDimv43L448XvpfM5/5YU443LTqrR/foywfjUb5CbvRqqpsC8H0wAWDB4YfaUykFwjCpG4SwgWBGvCkm80yKl2qiz2aqHFS0UMxlBGYPoJdmxzkj/ajpDiDTNwBDWpAiYEdhyQ0Amw/yBE+uwB9evskE8SxTss31ifd1Zed8vMPzxg4+OnS0h4/fe6liXu7PJGpbUE1g942a9nIxuZU09wbLu7blsbQppYY10zKiMKvluIyF0d4kU1KR/jupQBVw4GPtrsYOyiE4K4kWE8fNrqQBw65gpqEOo7EW/UutpaFSEGRbrTF3aZLi7QLB5QNvE0Y8imlfKSqxohu9SYynBDA1q1RL0AKwv7L84q1v7e4qXukZkg9QMBdgLjC4yhRAemVuKP3ar3Tww2nSp8MiLdyvPcJQ+UpYTTGHbmnmZHCoiCzBIerZfulZEq2IYFXxhRpt44Z8sTV/oIgW7HyR690jrTHVf4YAFIlR0L4S/M/6Btv0eQPzh8Q5tw4p6U5JjQfYfAAEE8p4ihzKzopTxxx7mE8yjeqiCk6MY2g+SDHgRZXGLkBqvtEY2EJ7jLCbG06yYgbBDmwqanjvikvhh4s8NcEwzmt/3j7qlvVPlFt7dH9/xd7IOoFNe9WXnhlcZnzDtfFT4guuJZDIW0CYkvPC+oqwgiIAqSUV3eJzhojVRxkJ5bDQBQ4RqUw/SYhmtx39jnmiMl9HjmjqFu3H9i261JKoZkIh08pzmhUPrdo6bR31N1ftJ1yXABkGuFSykD9Jx16Qb7Wwlx9qnQJmAUhmJRUI0QxUSnMnc6xin9meWbPBgAhh3N/lkogVBqGQc8YTS+Z3Of+8WW9yybmhkL3uprIqHf37p3XMmfO6LQ6V1uVarfvRMof64GsZLr3Dd0DwM20ZM4TErNzi4JjMh0WrITDNUoZ1FjIsgA8Dyhaqe0Fle5VH6SOXlh0jl5S8mBeLmN+/HaQ+dO2kWOHXbFs1Q8jn3+x4rvKgF2x/D+N3pWLkofSNzKw+0WGBmJtCVc6YMIhhNvKEwBXzRgn4GrCcgBXAmq4UmxzpBDMH6BCk1sqJu8ZfsOotxb4AtptS1deszsSqVMzrkrKxx1WvjSAzmCWsk4yRFQ2JMJut88ULplratqQlsaE6jy5dClzPRBZ5dVyHAUGUBOkw6UUlAniM8iYSdrAswc/OqOoNLR50YofvXB4wwxfUY5biZXy3nEa4Ur5lStXakae8X6HbB9rudZsf56WLCzLY9QnOTOF1PwSugmonQrdq8YSpk6g64QXFQZYjzLtZ1W9f1eZXxAOKOWrq2u0r0P5k/o+IKWkCow6t1o7Bktp3GcwY1K8NYNUwuLCIUwqKikKuYDtgvv8ISaoeP3GX86f6Td99/Qr0GfsB+wsbY7eIvyy0uX9eKW8opaUUjMLQpt9heZkF87NZogeKCkPM80PSX2Caz4J3SdlMKgR3efEfIYzqzAvVFtSmFs7Jzot3dmmfC3Kf2lR3lBg1HmqNdXLbndf6mjMyHSjkAe2xPj+D+NW4n+lzDTIK2ZdtezO22atuPrr/LD3tYn0Rr2s2HH73GSztSpWn5LSlrKj3nr0obvXXfbI7zb8Qf2/pmZll7Yxv3XppNU/qZhozVzIU85D295tG7fkhf1Py4+lWVfnWf5f+wu9zNLKA7KyZqX2yZbEszs/Slce7nDxXRApJVHWTjbLHok2a6j3t++K8seTw4H+nRP5ubj4JuX/AINf0VBe53VEAAAAAElFTkSuQmCC'; // 与 icons/icon48.png 保持一致，内联避免网页 CSP 拦截
    root = document.createElement('div');
    root.id = 'snippetdock-root';
    root.innerHTML = [
      '<div class="sd-restore" title="点击展开 · 按住拖动"><img class="sd-restore-icon" draggable="false" src="' + iconUrl + '" alt="Pick"></div>',
      '<div class="sd-header" title="按住拖动悬浮窗 · 双击回到页面中央">',
      '  <img class="sd-mark" draggable="false" src="' + iconUrl + '" alt="Pick">',
      '  <span class="sd-title">Pick</span>',
      '  <span class="sd-count">0</span>',
      '  <div class="sd-actions">',
      '    <button type="button" class="sd-btn sd-btn-collapse" title="折叠">−</button>',
      '    <button type="button" class="sd-btn sd-btn-format" title="格式化输入框：去空行、去首尾空格、合并连续空格">',
      '      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M2 4h12M2 8h8M2 12h10"/></svg>',
      '    </button>',
      '    <button type="button" class="sd-btn sd-btn-manage" title="管理字符串">⚙</button>',
      '    <button type="button" class="sd-btn sd-btn-hide" title="最小化">×</button>',
      '  </div>',
      '</div>',
      '<div class="sd-body">',
      '  <div class="sd-list"></div>',
      '  <div class="sd-empty" title="按住此处也可拖动">暂无字符串<br>点击 ⚙ 添加</div>',
      '  <div class="sd-hint" title="按住此处也可拖动">' + DEFAULT_HINT + '</div>',
      '</div>'
    ].join('');

    listEl = root.querySelector('.sd-list');
    countEl = root.querySelector('.sd-count');
    hintEl = root.querySelector('.sd-hint');
    collapseBtn = root.querySelector('.sd-btn-collapse');
    formatBtn = root.querySelector('.sd-btn-format');

    root.querySelector('.sd-btn-hide').addEventListener('click', () => patchState({ visible: false }));
    collapseBtn.addEventListener('click', () => patchState({ collapsed: !state.collapsed }));
    formatBtn.addEventListener('click', () => setPickMode(!pickMode));
    root.querySelector('.sd-header').addEventListener('dblclick', e => {
      if (e.target.closest('button')) return;
      patchState({ position: null });
    });
    root.querySelector('.sd-btn-manage').addEventListener('click', () => {
      try {
        chrome.runtime.sendMessage({ type: 'sd:open-settings' });
      } catch (e) {
        console.warn('[Pick] 无法打开管理页:', e);
      }
    });

    bindDrag(root.querySelector('.sd-header'));
    bindDrag(root.querySelector('.sd-empty'));
    bindDrag(root.querySelector('.sd-hint'));
    bindDrag(root.querySelector('.sd-restore'), () => patchState({ visible: true }));
    // 先隐藏，挂载后同步定位到最终坐标再显示，避免出现在 (0,0) 或中央闪一下
    root.style.setProperty('visibility', 'hidden', 'important');
    document.body.appendChild(root);
    applyPosition();
    root.style.removeProperty('visibility');
    requestAnimationFrame(applyPosition);
    setTimeout(ensureVisible, 250);
    setTimeout(ensureVisible, 1000);
  }

  function init() {
    if (!document.body) {
      document.addEventListener('DOMContentLoaded', init, { once: true });
      return;
    }

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes[STORAGE_KEY]) {
        state = normalizeState(changes[STORAGE_KEY].newValue);
        render();
      }
    });

    chrome.runtime.onMessage.addListener((msg, sender, respond) => {
      if (msg && msg.type === 'sd:probe') respond({ ok: true });
    });

    // 先读取已保存的位置和状态，再挂载浮窗，避免默认中央位置先闪现
    readState().then(s => {
      state = s;
      buildRoot();
      render();
    });

    let resizeTimer = null;
    window.addEventListener('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(applyPosition, 80);
    });
  }

  init();
})();
