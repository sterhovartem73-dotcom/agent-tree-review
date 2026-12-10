const storagePrefix = 'agent-column-layout-v1:';
const pageSizes = [5, 10, 25, 50, 100];
export const recordGridKinds = new Set(['node', 'device', 'tag', 'area', 'bytes']);
export const recordGridPageSizes = [20, 50, 100];

function pageSizesFor(kind) {
  return recordGridKinds.has(kind) ? recordGridPageSizes : pageSizes;
}

export default function connectColumnDisplay(dialog, el, button) {
  const form = dialog.querySelector('form');
  const list = document.getElementById('column-display-list');
  const status = document.getElementById('column-display-status');
  const apply = document.getElementById('column-display-apply');
  const context = document.getElementById('column-display-context');
  const pageSize = document.getElementById('column-page-size');
  const treeFilter = document.getElementById('column-tree-filter');
  const preview = document.getElementById('column-preview-content');
  const memory = new Map();
  let editing;
  let draggedKey;
  let dropRow;

  function preferences(kind, columns, defaults, reset = false) {
    const keys = columns.map(({ key }) => key);
    const base = defaults.filter((key) => keys.includes(key));
    let saved;
    if (!reset) {
      saved = memory.get(kind);
      if (!saved) {
        try { saved = JSON.parse(localStorage.getItem(storagePrefix + kind)); }
        catch { /* Use the default layout when storage is unavailable. */ }
      }
    }
    const priorOrder = Array.isArray(saved?.order) ? saved.order.filter((key) => keys.includes(key)) : [];
    const priorVisible = Array.isArray(saved?.visible) ? saved.visible.filter((key) => keys.includes(key)) : base;
    const known = new Set([...priorOrder, ...priorVisible]);
    const order = [...new Set(priorOrder)];
    base.forEach((key, index) => {
      if (order.includes(key)) return;
      const previous = index ? order.indexOf(base[index - 1]) : -1;
      order.splice(previous + 1, 0, key);
    });
    const visible = priorVisible.length ? [...priorVisible, ...base.filter((key) => !known.has(key))] : base;
    // Older layouts outside tag tables saved false even when only the columns changed.
    const savedTreeSync = saved?.treeSyncEnabled ?? (kind === 'tag' ? saved?.filterTree : undefined);
    const sizes = pageSizesFor(kind);
    return {
      order: [...new Set([...order, ...keys])],
      visible: new Set(visible.length ? visible : keys.slice(0, 1)),
      pageSize: sizes.includes(saved?.pageSize) ? saved.pageSize : recordGridKinds.has(kind) ? recordGridPageSizes[0] : 25,
      filterTree: savedTreeSync !== false,
    };
  }

  function displayedColumns(columns, { order, visible: enabled }) {
    const byKey = new Map(columns.map((column) => [column.key, column]));
    return order.filter((key) => enabled.has(key)).map((key) => byKey.get(key));
  }

  function layout(kind, columns, defaults) {
    const saved = preferences(kind, columns, defaults);
    return { columns: displayedColumns(columns, saved), pageSize: saved.pageSize, filterTree: saved.filterTree };
  }

  function savePreferences(kind, draft) {
    memory.set(kind, {
      order: [...draft.order], visible: [...draft.visible], pageSize: draft.pageSize, treeSyncEnabled: draft.filterTree,
    });
    try { localStorage.setItem(storagePrefix + kind, JSON.stringify(memory.get(kind))); }
    catch { /* Keep the layout for this tab if storage is unavailable. */ }
  }

  function setPageSize(kind, columns, defaults, size) {
    if (!pageSizesFor(kind).includes(size)) return;
    const draft = preferences(kind, columns, defaults);
    draft.pageSize = size;
    savePreferences(kind, draft);
  }

  function updatePreview() {
    const count = editing.draft.visible.size;
    status.textContent = count ? `Видимых столбцов — ${count} из ${editing.columns.length}` : 'Выбери хотя бы один столбец.';
    status.classList.toggle('error', count === 0);
    apply.disabled = count === 0;
    const scrollLeft = preview.firstElementChild?.scrollLeft ?? 0;
    preview.replaceChildren();
    if (count) {
      const sample = editing.renderPreview(displayedColumns(editing.columns, editing.draft));
      preview.append(sample);
      sample.scrollLeft = scrollLeft;
    }
  }

  function clearDrop() {
    dropRow?.removeAttribute('data-drop');
    dropRow = undefined;
  }

  function move(key, position, focusDirection) {
    const order = editing.draft.order;
    const index = order.indexOf(key);
    if (index < 0 || position < 0 || position >= order.length || index === position) return;
    order.splice(index, 1);
    order.splice(position, 0, key);
    render();
    if (focusDirection) {
      const row = [...list.children].find((item) => item.dataset.columnKey === key);
      const control = row.querySelector(`[data-move="${focusDirection}"]:enabled`) ?? row.querySelector('input');
      control.focus();
    }
  }

  function render() {
    const scrollTop = list.scrollTop;
    const { columns, draft } = editing;
    const byKey = new Map(columns.map((column) => [column.key, column]));
    list.replaceChildren(...draft.order.map((key, index) => {
      const column = byKey.get(key);
      const row = el('li', 'column-display-item');
      row.dataset.columnKey = key;
      const grip = el('span', 'column-grip', '⠿');
      grip.title = 'Перетащить столбец';
      grip.draggable = true;
      grip.setAttribute('aria-hidden', 'true');
      const label = el('label', 'column-visibility');
      const checkbox = el('input');
      checkbox.type = 'checkbox';
      checkbox.checked = draft.visible.has(key);
      checkbox.addEventListener('change', () => {
        if (checkbox.checked) draft.visible.add(key);
        else draft.visible.delete(key);
        updatePreview();
      });
      const text = el('span', 'column-display-label', column.label);
      if (column.description) text.title = column.description;
      text.append(el(column.computed ? 'small' : 'code', '', column.computed ? 'Расчёт' : key));
      label.append(checkbox, text);

      const arrows = el('div', 'column-move');
      for (const [direction, symbol, offset, description] of [
        ['up', '↑', -1, 'Переместить выше'], ['down', '↓', 1, 'Переместить ниже'],
      ]) {
        const arrow = button('button', symbol);
        arrow.dataset.move = direction;
        arrow.setAttribute('aria-label', `${description} — ${column.label}`);
        arrow.disabled = index + offset < 0 || index + offset >= draft.order.length;
        arrow.addEventListener('click', () => move(key, index + offset, direction));
        arrows.append(arrow);
      }

      grip.addEventListener('dragstart', (event) => {
        draggedKey = key;
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', key);
      });
      grip.addEventListener('dragend', () => {
        draggedKey = undefined;
        clearDrop();
      });
      const dropPosition = (event) => {
        const rect = row.getBoundingClientRect();
        return event.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
      };
      row.addEventListener('dragover', (event) => {
        if (!draggedKey || draggedKey === key) { clearDrop(); return; }
        event.preventDefault();
        if (dropRow !== row) clearDrop();
        dropRow = row;
        row.dataset.drop = dropPosition(event);
      });
      row.addEventListener('dragleave', (event) => {
        if (dropRow === row && (!(event.relatedTarget instanceof Node) || !row.contains(event.relatedTarget))) clearDrop();
      });
      row.addEventListener('drop', (event) => {
        if (!draggedKey || draggedKey === key) return;
        event.preventDefault();
        const moving = draggedKey;
        const rest = draft.order.filter((candidate) => candidate !== moving);
        const position = rest.indexOf(key) + (dropPosition(event) === 'after' ? 1 : 0);
        draggedKey = undefined;
        clearDrop();
        move(moving, position);
      });
      row.append(grip, label, arrows);
      return row;
    }));
    list.scrollTop = scrollTop;
    pageSize.value = String(draft.pageSize);
    treeFilter.checked = draft.filterTree;
    updatePreview();
  }

  pageSize.addEventListener('change', () => { editing.draft.pageSize = Number(pageSize.value); });
  treeFilter.addEventListener('change', () => { editing.draft.filterTree = treeFilter.checked; });
  document.getElementById('column-display-reset').addEventListener('click', () => {
    const { kind, columns, defaults } = editing;
    editing.draft = preferences(kind, columns, defaults, true);
    render();
  });
  document.getElementById('column-display-cancel').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    editing = undefined;
    draggedKey = undefined;
    clearDrop();
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!editing?.draft.visible.size) return;
    const { kind, draft, onApply } = editing;
    savePreferences(kind, draft);
    dialog.close();
    onApply(draft.pageSize);
  });

  function open({ kind, caption, columns, defaults, renderPreview, onApply, allowTreeSync = true }) {
    context.textContent = caption;
    treeFilter.closest('label').hidden = !allowTreeSync;
    editing = { kind, columns, defaults, renderPreview, onApply, draft: preferences(kind, columns, defaults) };
    pageSize.replaceChildren(...pageSizesFor(kind).map((size) => new Option(String(size), String(size))));
    list.scrollTop = 0;
    preview.replaceChildren();
    render();
    dialog.showModal();
    list.querySelector('input')?.focus();
  }

  return { layout, open, setPageSize };
}
