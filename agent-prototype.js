import agentPrototypeModel from './agent-data.js';
import connectSearch from './agent-search.js';
import connectColumnDisplay from './agent-columns.js';
import connectColumnFilters from './agent-column-filters.js';

(() => {
  const { root, entries, parents, metadata, fields, schema, relationships, listColumns, nodeStatusColumns, createDefaults } = agentPrototypeModel;
  const records = [...entries.values()].filter((item) => item.data);
  const byId = new Map(records.map((item) => [item.data.id, item]));
  const catalogs = root.children.filter((item) => item.catalog);
  const deviceCatalog = entries.get('endpoint-device');
  const tree = document.getElementById('tree');
  const treeFilterStatus = document.getElementById('tree-table-filter-status');
  const diagnostics = document.getElementById('diagnostics');
  const content = document.getElementById('editor-content');
  const viewsNav = document.getElementById('record-views');
  const saveButton = document.getElementById('save-edit');
  const cancelButton = document.getElementById('cancel-edit');
  const saveMessage = document.getElementById('save-message');
  const columnDisplay = connectColumnDisplay(document.getElementById('column-display'), el, button);
  const bindColumnFilters = connectColumnFilters(document.getElementById('column-filter'), el, button, icon);
  const storageKey = 'agent-prototype-v1';
  const createdPrefix = `${storageKey}:created:`;
  const initialOpen = ['all', 'nodes', 'node4', 'device01', 'node1', 'schemes', 'areas'];

  function restore() {
    try { return JSON.parse(localStorage.getItem(storageKey)) ?? {}; }
    catch { return {}; }
  }

  const restored = restore();
  const expanded = new Set(Array.isArray(restored.expanded) ? restored.expanded : initialOpen);
  restoreCreated();
  const saved = new Map();
  for (const [key, record] of Object.entries(restored.saved ?? {})) {
    const item = entries.get(key);
    if (!item?.data || !record || typeof record !== 'object') continue;
    const values = { ...item.data };
    for (const field of fields[item.type]) {
      if (!field.writable || !Object.hasOwn(record, field.key)) continue;
      if (restored.schemaVersion !== 2 && key === 'device01' && field.key === 'address' && record.address === 1) continue;
      values[field.key] = field.options ? Number(record[field.key]) : record[field.key];
    }
    saved.set(key, values);
  }
  const drafts = new Map();
  const pendingCreations = new Map();
  let creation;
  let selected = entries.get(restored.selected)?.key ?? 'nodes';
  let selectedInDeviceCatalog = Boolean(restored.selectedInDeviceCatalog) && isDeviceBranchItem(entries.get(selected));
  if (selected === deviceCatalog.key) expanded.add(deviceCatalog.key);
  let selectedView;
  let binding = new Map();
  let searchMatches = null;
  const searchAncestors = new Set();
  const searchDisclosures = new Map();
  let tableTreeFilter;
  let diagnosticsTreeFilter;
  const tableSettings = new Map();
  const tableCollator = new Intl.Collator('ru', { numeric: true, sensitivity: 'base' });
  const pollingStatuses = {
    running: ['Опрос запущен', 'good'], stopped: ['Опрос остановлен', ''],
    connected: ['Подключено', 'good'], disconnected: ['Нет связи', 'bad'],
  };
  let tableSearch;
  let refreshTable;

  function persist() {
    try {
      localStorage.setItem(storageKey, JSON.stringify({
        schemaVersion: 2, expanded: [...expanded], selected, selectedInDeviceCatalog, saved: Object.fromEntries(saved),
      }));
      return true;
    } catch { return false; }
  }

  function restoreCreated() {
    let keys;
    try { keys = Object.keys(localStorage).filter((key) => key.startsWith(createdPrefix)); }
    catch { return; }

    const restored = [];
    for (const key of keys) {
      try { restored.push(JSON.parse(localStorage.getItem(key))); }
      catch { /* Skip records that cannot be read. */ }
    }
    for (const kind of ['node', 'device']) {
      for (const record of restored) {
        if (record?.kind === kind) registerCreated(kind, record.data);
      }
    }
  }

  function persistCreated(item) {
    try {
      localStorage.setItem(`${createdPrefix}${item.data.id}`, JSON.stringify({ kind: item.type, data: item.data }));
      return true;
    } catch { return false; }
  }

  const icons = {
    tree: '<rect x="9" y="2" width="6" height="5" rx="1"/><rect x="3" y="16" width="6" height="5" rx="1"/><rect x="15" y="16" width="6" height="5" rx="1"/><path d="M12 7v5m-6 4v-4h12v4"/>',
    folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
    node: '<rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01m7-9h3m-3 9h3"/>',
    device: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M12 17v4m-4 0h8"/>',
    tag: '<path d="M3 4h8l10 10-7 7L3 10V4Z"/><circle cx="7.5" cy="8" r=".75"/>',
    layers: '<path d="m12 3 10 5-10 5L2 8l10-5Zm10 9-10 5-10-5m20 4-10 5-10-5"/>',
    area: '<path d="m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3V6Zm6-3v15m6-12v15"/>',
    activity: '<path d="M2 12h5l3-7 4 14 3-7h5"/>',
    chevron: '<path d="m9 6 6 6-6 6"/>',
    lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>',
    columns: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16m6-16v16"/>',
    filter: '<path d="M4 5h16l-6 7v5l-4 2v-7z"/>',
  };

  function el(tag, className = '', value = '') {
    const node = document.createElement(tag);
    node.className = className;
    node.textContent = value;
    return node;
  }

  function drawIcon(node, name) {
    node.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]}</svg>`;
  }

  function icon(name) {
    const node = el('span');
    node.dataset.icon = name;
    drawIcon(node, name);
    return node;
  }

  function button(className, title) {
    const node = el('button', className, title);
    node.type = 'button';
    return node;
  }

  function state(item) {
    return saved.get(item.key) ?? item.data;
  }

  function registerCreated(kind, data) {
    if (!schema[kind]?.createModel || typeof data?.id !== 'string' || byId.has(data.id)) return;
    const parent = kind === 'node' ? entries.get('nodes') : byId.get(data.nodeId);
    if (!parent || (kind === 'device' && parent.type !== 'node')) return;

    const item = { key: data.id, type: kind, data, children: [], connected: false };
    if (kind === 'node') {
      const reserves = {
        key: `reserves-${item.key}`, type: 'section', title: 'Резервные подключения',
        icon: 'folder', listType: 'reserve', children: [],
      };
      item.children.push(reserves);
      entries.set(reserves.key, reserves);
      parents.set(reserves.key, item.key);
    }
    entries.set(item.key, item);
    parents.set(item.key, parent.key);
    records.push(item);
    byId.set(data.id, item);
    return item;
  }

  function createTitle(kind) {
    return kind === 'node' ? 'Новый узел' : 'Новое устройство';
  }

  function openCreate(kind, owner) {
    const context = `${kind}:${owner?.key ?? 'nodes'}`;
    if (!pendingCreations.has(context)) {
      const id = crypto.randomUUID();
      pendingCreations.set(context, {
        key: id, type: kind, data: { id, ...createDefaults[kind](owner?.data?.id) },
      });
    }
    creation = { context, item: pendingCreations.get(context) };
    renderRecord();
    content.querySelector('[aria-labelledby="label-name"]')?.focus();
  }

  function closeCreate() {
    drafts.delete(creation.item.key);
    pendingCreations.delete(creation.context);
    creation = undefined;
  }

  function related(item, key) {
    const [kind, foreignKey] = relationships[item.type][key];
    return records.filter((candidate) => candidate.type === kind && state(candidate)[foreignKey] === item.data.id);
  }

  function deviceIsWorking(item, nodeActive = state(parentOf(item)).active) {
    return Boolean(nodeActive && state(item).active && item.connected);
  }

  function nodeDeviceStatus(item, devices = related(item, 'devices')) {
    const nodeActive = state(item).active;
    const activeDeviceCount = devices.filter((device) => state(device).active).length;
    const workingDeviceCount = devices.filter((device) => deviceIsWorking(device, nodeActive)).length;
    return {
      connected: workingDeviceCount > 0,
      activeDeviceCount,
      workingDeviceCount,
      notWorkingDeviceCount: devices.length - workingDeviceCount,
    };
  }

  function parentOf(item) {
    const stored = state(item);
    const initialParent = entries.get(parents.get(item.key));
    if (item.type === 'device') return byId.get(stored.nodeId) ?? initialParent;
    if (item.type === 'tag') return byId.get(stored.deviceId) ?? initialParent;
    if (item.type === 'membership') return byId.get(stored.groupQueryId) ?? initialParent;
    if (item.type === 'reserve') {
      const owner = byId.get(stored.nodeId);
      return owner?.children.find((child) => child.listType === 'reserve') ?? initialParent;
    }
    return initialParent;
  }

  function childrenOf(item) {
    if (item.catalog) return [];
    if (item.key === 'nodes') return records.filter((candidate) => candidate.type === 'node');
    if (item.type === 'node') return [
      ...related(item, 'devices'),
      ...item.children.filter((child) => child.listType === 'reserve' && childrenOf(child).length),
    ];
    if (item.type === 'device') return related(item, 'tags');
    if (item.type === 'group') return related(item, 'tagsInGroupQueries');
    if (item.listType === 'reserve') return related(parentOf(item), 'reserveConnections');
    return item.children;
  }

  function sectionItems(item) {
    return item.catalog ? records.filter((candidate) => candidate.type === item.listType) : childrenOf(item);
  }

  function title(item, original = false) {
    if (item.type === 'membership') {
      const tag = byId.get((original ? item.data : state(item)).tagId);
      return tag ? title(tag, original) : 'Связь с тегом';
    }
    if (item.type === 'reserve') {
      const { address, port } = original ? item.data : state(item);
      return `${address}:${port}`;
    }
    return (original ? item.data : state(item))?.name ?? item.title;
  }

  function pathTo(item) {
    const path = [];
    for (let ancestor = item; ancestor; ancestor = parentOf(ancestor)) path.unshift(ancestor);
    return path;
  }

  function isDeviceBranchItem(item) {
    return item.type === 'device' || item.type === 'tag';
  }

  function treeKey(item, inDeviceCatalog) {
    return inDeviceCatalog ? `${deviceCatalog.key}--${item.key}` : item.key;
  }

  function deviceCatalogPath(item) {
    return item.type === 'tag' ? [root, deviceCatalog, parentOf(item), item] : [root, deviceCatalog, item];
  }

  function selectedPath(item) {
    return selectedInDeviceCatalog ? deviceCatalogPath(item) : pathTo(item);
  }

  function expandSelectedPath(item) {
    const branch = selectedPath(item).slice(0, -1);
    if (item === deviceCatalog || (item.type === 'device' && childrenOf(item).length)) branch.push(item);
    for (const part of branch) {
      const key = treeKey(part, selectedInDeviceCatalog && isDeviceBranchItem(part));
      expanded.add(key);
      searchDisclosures.delete(key);
    }
  }

  function selectRecord(item, inDeviceCatalog = false) {
    creation = undefined;
    selected = item.key;
    selectedInDeviceCatalog = inDeviceCatalog && isDeviceBranchItem(item);
    selectedView = undefined;
    expandSelectedPath(item);
    persist();
    renderTree();
    renderRecord();
    if (document.activeElement?.tagName === 'BODY') tree.querySelector('[aria-current="true"]')?.focus({ preventScroll: true });
  }

  function note(item) {
    if (item.type === 'node') return `${state(item).address}:${state(item).port}`;
    if (item.type === 'device') return `Unit ID ${state(item).address}`;
    if (item.type === 'tag') return formatted(fields.tag.find((field) => field.key === 'type'), state(item).type);
    if (item.type === 'area') return `Код ${state(item).code}`;
    return '';
  }

  function searchCandidates() {
    const candidates = [];
    function collect(item) {
      const current = state(item);
      const values = [title(item), current?.publishName, current?.id, current?.address, note(item)];
      candidates.push([item.key, values.filter((value) => value != null && value !== '').map(String)]);
      childrenOf(item).forEach(collect);
    }
    collect(root);
    return candidates;
  }

  function applySearch(matches) {
    searchMatches = matches;
    searchAncestors.clear();
    searchDisclosures.clear();
    for (const key of matches ?? []) {
      pathTo(entries.get(key)).slice(0, -1).forEach((item) => searchAncestors.add(item.key));
    }
    if (matches) {
      for (const catalog of catalogs) {
        if (sectionItems(catalog).some(visibleInSearch)) searchAncestors.add(catalog.key);
      }
    }
    renderTree();
    if (refreshTable) refreshTable(true);
    else if (!creation && !['fields', 'json'].includes(selectedView)) {
      if (selected === root.key) tableState('sections').page = 1;
      renderRecord();
    }
  }

  function matchesBranch(item) {
    return pathTo(item).some(({ key }) => searchMatches.has(key));
  }

  function visibleInSearch(item) {
    return !searchMatches || searchAncestors.has(item.key) || matchesBranch(item);
  }

  function filterCollection(items, owner) {
    return !searchMatches || matchesBranch(owner) ? items : items.filter(visibleInSearch);
  }

  function activeTreeFilter() {
    return (diagnostics.open && diagnosticsTreeFilter) || tableTreeFilter;
  }

  function projectTableRows(scope, rows, enabled, source) {
    const active = activeTreeFilter();
    const previous = source === 'diagnostics' ? diagnosticsTreeFilter : tableTreeFilter;
    let projection;
    if (enabled) {
      const matches = new Set(rows.map(({ key }) => key));
      if (previous?.scope === scope && matches.size === previous.matches.size && [...matches].every((key) => previous.matches.has(key))) return;
      const keepEndpoints = scope !== root || source === 'diagnostics';
      const paths = new Set(keepEndpoints ? root.children.map(({ key }) => key) : []);
      const ancestors = new Set();
      const reveal = (path, inDeviceCatalog = false) => {
        path.forEach((item, index) => {
          paths.add(item.key);
          if (index < path.length - 1) ancestors.add(treeKey(item, inDeviceCatalog && isDeviceBranchItem(item)));
        });
      };
      reveal(selectedPath(scope), selectedInDeviceCatalog);
      for (const item of rows) {
        reveal(pathTo(item));
        if ((scope === deviceCatalog || selectedInDeviceCatalog) && isDeviceBranchItem(item)) reveal(deviceCatalogPath(item), true);
      }
      projection = { scope, matches, paths, ancestors, disclosures: new Map() };
    }
    if (source === 'diagnostics') diagnosticsTreeFilter = projection;
    else tableTreeFilter = projection;
    if (active !== activeTreeFilter()) renderTree();
  }

  function visibleInTableTree(item, inDeviceCatalog, projection) {
    return !projection || projection.paths.has(item.key)
      || (inDeviceCatalog && projection.matches.has(deviceCatalog.key))
      || pathTo(item).some(({ key }) => projection.matches.has(key));
  }

  function treeEntry(item, inDeviceCatalog = false, projection) {
    const branchKey = treeKey(item, inDeviceCatalog);
    const catalogBranch = inDeviceCatalog || item === deviceCatalog;
    const allChildren = item === deviceCatalog ? sectionItems(item) : childrenOf(item);
    const candidates = catalogBranch ? filterCollection(allChildren, deviceCatalog) : allChildren.filter(visibleInSearch);
    const children = projection ? candidates.filter((child) => visibleInTableTree(child, catalogBranch, projection)) : candidates;
    const selectedHere = item.key === selected && inDeviceCatalog === selectedInDeviceCatalog;
    const li = el('li', item.key === 'all' ? 'tree-root' : item.type === 'section' ? 'tree-section' : '');
    const row = el('div', selectedHere ? 'tree-row selected' : 'tree-row');
    const disclosure = children.length ? button('tree-disclosure', '') : el('span', 'tree-disclosure');
    const choice = button('tree-item', '');
    const label = title(item);
    choice.append(icon(item.icon ?? metadata[item.type].icon), el('span', 'tree-label', label));
    if (selectedHere) choice.setAttribute('aria-current', 'true');
    if (item.type === 'section' && item.key !== 'all') {
      let count = children.length;
      if (item.catalog && item !== deviceCatalog) {
        const catalogItems = filterCollection(sectionItems(item), item);
        count = projection?.matches.has(item.key) ? catalogItems.length
          : catalogItems.filter((child) => visibleInTableTree(child, false, projection)).length;
      }
      choice.append(el('span', 'tree-count', count));
    }
    else if (note(item)) choice.append(el('span', 'tree-meta', note(item)));
    if (item.type === 'node') {
      const { connected } = nodeDeviceStatus(item, allChildren.filter((child) => child.type === 'device'));
      const dot = el('span', `tree-node-state${connected ? ' connected' : ''}`);
      dot.setAttribute('aria-label', connected ? 'Подключено' : 'Нет связи');
      choice.append(dot);
    }
    if (drafts.has(item.key)) {
      const dot = el('span', 'tree-draft');
      dot.title = 'Есть несохранённые изменения';
      dot.setAttribute('aria-label', dot.title);
      choice.append(dot);
    }
    choice.addEventListener('click', () => selectRecord(item, inDeviceCatalog));
    row.append(disclosure, choice);
    li.append(row);
    if (children.length) {
      const list = el('ul');
      list.id = `branch-${branchKey}`;
      disclosure.append(icon('chevron'));
      disclosure.setAttribute('aria-controls', list.id);
      const isExpanded = () => projection?.disclosures.get(branchKey)
        ?? (projection?.ancestors.has(branchKey) || (searchDisclosures.get(branchKey) ?? (searchAncestors.has(item.key) || expanded.has(branchKey))));
      const applyExpanded = () => {
        const open = isExpanded();
        disclosure.setAttribute('aria-expanded', String(open));
        disclosure.setAttribute('aria-label', `${open ? 'Свернуть' : 'Раскрыть'} ${label}`);
        list.hidden = !open;
      };
      disclosure.addEventListener('click', () => {
        if (projection) projection.disclosures.set(branchKey, !isExpanded());
        else if (searchMatches) searchDisclosures.set(branchKey, !isExpanded());
        else {
          if (expanded.has(branchKey)) expanded.delete(branchKey);
          else expanded.add(branchKey);
          persist();
        }
        applyExpanded();
      });
      list.append(...children.map((child) => treeEntry(child, catalogBranch, projection)));
      applyExpanded();
      li.append(list);
    }
    return li;
  }

  function renderTree() {
    const projection = activeTreeFilter();
    treeFilterStatus.hidden = !projection;
    treeFilterStatus.textContent = projection ? `По фильтрам таблицы · ${projection.matches.size}` : '';
    tree.replaceChildren(treeEntry(root, false, projection));
  }

  function link(item, inDeviceCatalog = false) {
    const node = button('link-button', title(item));
    node.addEventListener('click', () => selectRecord(item, inDeviceCatalog));
    return node;
  }

  function table(columns, className = '') {
    const result = el('table', `table ${className}`);
    const heading = result.createTHead().insertRow();
    for (const [label, className] of columns) {
      const cell = el('th', className, label);
      cell.scope = 'col';
      heading.append(cell);
    }
    return result;
  }

  function columnSettingsButton(options) {
    const control = button('button columns-config', 'Настройка отображения');
    control.prepend(icon('columns'));
    control.setAttribute('aria-haspopup', 'dialog');
    control.setAttribute('aria-controls', 'column-display');
    control.addEventListener('click', () => columnDisplay.open(options));
    return control;
  }

  function tableState(key) {
    if (!tableSettings.has(key)) tableSettings.set(key, { page: 1 });
    return tableSettings.get(key);
  }

  function tablePager(pageSize, settings, draw) {
    const element = el('nav', 'table-pager');
    element.setAttribute('aria-label', 'Страницы таблицы');
    const range = el('span', 'table-caption');
    range.setAttribute('role', 'status');
    const controls = el('div', 'table-page-controls');
    const previous = button('button', 'Назад');
    const next = button('button', 'Дальше');
    const number = el('input', 'field-control');
    number.type = 'number';
    number.min = '1';
    number.step = '1';
    number.setAttribute('aria-label', 'Номер страницы');
    const total = el('span');
    controls.append(previous, el('span', '', 'Страница'), number, total, next);
    element.append(range, controls);

    let rows = [];
    function update() {
      const pages = Math.max(1, Math.ceil(rows.length / pageSize));
      settings.page = Math.min(pages, Math.max(1, settings.page));
      const start = (settings.page - 1) * pageSize;
      const end = Math.min(start + pageSize, rows.length);
      range.textContent = rows.length ? `${start + 1}–${end} из ${rows.length}` : '';
      number.max = String(pages);
      number.value = String(settings.page);
      total.textContent = `из ${pages}`;
      previous.disabled = settings.page === 1;
      next.disabled = settings.page === pages;
      element.hidden = pages === 1;
      draw(rows.slice(start, end));
    }

    function goTo(page) {
      settings.page = Number.isFinite(page) ? Math.trunc(page) : settings.page;
      update();
    }
    previous.addEventListener('click', () => goTo(settings.page - 1));
    next.addEventListener('click', () => goTo(settings.page + 1));
    number.addEventListener('change', () => goTo(number.valueAsNumber));
    number.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      goTo(number.valueAsNumber);
    });

    function setRows(items) {
      rows = items;
      update();
    }
    return { element, setRows };
  }

  function tablePreview(columns, rows, fillCell, showKeys = false) {
    const preview = el('div', 'collection-scroll');
    const list = table(columns.map(({ label }) => [label]), 'list-table collection-table');
    if (showKeys) {
      columns.forEach(({ key, computed }, index) => {
        list.tHead.rows[0].cells[index].append(el(computed ? 'span' : 'code', 'column-key', computed ? 'Расчёт' : key));
      });
    }
    const body = list.createTBody();
    for (const item of rows.slice(0, 3)) {
      const row = body.insertRow();
      columns.forEach((column) => fillCell(row.insertCell(), item, column));
    }
    preview.append(list);
    if (!rows.length) preview.append(el('p', 'empty', 'Нет строк для предпросмотра.'));
    return preview;
  }

  function refreshColumnLayout() {
    renderRecord();
    content.querySelector('.columns-config')?.focus();
  }

  function plainCollection(kind, caption, columns, items, readValue, onSelect, onApply, formatValue = String) {
    const defaults = columns.map(({ key }) => key);
    const { columns: ordered, pageSize, filterTree } = columnDisplay.layout(kind, columns, defaults);
    const settings = tableState(kind);
    const filters = bindColumnFilters(columns, settings, (item, { key }) => readValue(item, key), () => {
      settings.page = 1;
      renderRows();
    });
    const pane = el('div', 'collection');
    const toolbar = el('div', 'table-toolbar');
    const count = el('span', 'table-caption');
    toolbar.append(count, columnSettingsButton({
      kind, caption, columns, defaults,
      renderPreview: (visible) => tablePreview(visible, filters.applyTo(items),
        (cell, item, { key }) => cell.append(formatValue(readValue(item, key), key))),
      onApply: (newPageSize) => {
        if (newPageSize !== pageSize) settings.page = 1;
        onApply();
      },
    }));
    pane.append(toolbar, filters.bar);
    const list = table(ordered.map(({ label }) => [label]), 'list-table collection-table');
    ordered.forEach((field, index) => {
      list.tHead.rows[0].cells[index].replaceChildren(el('div', 'column-label', field.label), filters.control(field));
    });
    const body = list.createTBody();
    const pager = tablePager(pageSize, settings, (page) => {
      body.replaceChildren();
      for (const item of page) {
        const row = body.insertRow();
        row.addEventListener('click', (event) => {
          if (!event.target.closest('button')) onSelect(item);
        });
        ordered.forEach(({ key }, index) => {
          const cell = row.insertCell();
          const value = formatValue(readValue(item, key), key);
          if (index === 0) {
            const entry = button('link-button', '');
            entry.setAttribute('aria-label', `Открыть ${title(item)}`);
            entry.append(value);
            entry.addEventListener('click', () => onSelect(item));
            cell.append(entry);
          } else cell.append(value);
        });
      }
    });
    const scroll = el('div', 'collection-scroll');
    scroll.append(list);
    const empty = el('p', 'empty', items.length ? 'В этой таблице совпадений нет.' : 'В этом разделе пока пусто.');
    pane.append(pager.element, scroll, empty);

    function renderRows() {
      const rows = filters.applyTo(items);
      count.textContent = rows.length === items.length ? String(items.length) : `${rows.length} из ${items.length}`;
      pager.setRows(rows);
      empty.hidden = Boolean(rows.length);
      projectTableRows(entries.get(selected), rows, filterTree && settings.filters.size > 0, kind);
    }
    renderRows();
    return pane;
  }

  function renderList(children) {
    const columns = [{ key: 'name', label: 'Имя' }, { key: 'type', label: 'Тип' }, { key: 'count', label: 'Записей', type: 'integer' }];
    return plainCollection('sections', title(root), columns, children, (child, key) => {
      if (key === 'name') return title(child);
      if (key === 'type') return metadata[child.type].label;
      return sectionItems(child).length;
    }, selectRecord, refreshColumnLayout);
  }

  function values(item) { return drafts.get(item.key) ?? state(item); }

  function fieldValue(item, field, data = state(item)) {
    if (field.readValue) return field.readValue(item);
    if (field.type === 'array') return related(item, field.key);
    if (field.key === 'tagName') {
      const tag = byId.get(data.tagId);
      return tag ? title(tag) : null;
    }
    return data[field.key];
  }

  function filterValue(item, field) {
    const value = fieldValue(item, field);
    const reference = field.lookup && byId.get(value);
    if (reference && reference.type === field.lookup) return [value, referenceLabel(reference)];
    return value;
  }

  function apiRecord(item, data = state(item)) {
    return Object.fromEntries(fields[item.type].map((field) => {
      const value = fieldValue(item, field, data);
      return [field.key, Array.isArray(value) ? value.map((child) => apiRecord(child)) : value ?? null];
    }));
  }

  function currentTableKey() {
    return `${selected}/${selectedView ?? 'list'}`;
  }

  function collectionSearchBox() {
    const area = el('div', 'collection-search');
    area.setAttribute('role', 'search');
    area.setAttribute('aria-label', 'Поиск в текущей таблице');
    const box = el('div', 'search-box');
    const input = el('input');
    input.type = 'search';
    input.id = 'table-search';
    input.placeholder = 'Например, ^xKSV[12]$';
    input.maxLength = 200;
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.setAttribute('aria-label', 'Поиск по столбцам таблицы');
    input.setAttribute('aria-controls', 'collection-grid');
    input.setAttribute('aria-describedby', 'table-search-message');
    const clear = button('search-clear', '×');
    clear.hidden = true;
    clear.setAttribute('aria-label', 'Очистить поиск в таблице');
    box.append(icon('search'), input, clear);
    const message = el('p', 'search-message');
    message.id = 'table-search-message';
    message.setAttribute('role', 'status');
    area.append(box, message);
    return area;
  }

  function collectionRow(body, item, ordered, showReferenceNames, inDeviceCatalog) {
    const row = body.insertRow();
    row.dataset.recordKey = item.key;
    row.addEventListener('click', (event) => {
      if (!event.target.closest('button')) selectRecord(item, inDeviceCatalog);
    });
    ordered.forEach((field, index) => {
      const cell = row.insertCell();
      let destination = cell;
      if (index === 0) {
        const entry = link(item, inDeviceCatalog);
        entry.textContent = '';
        entry.setAttribute('aria-label', `Открыть ${title(item)}`);
        cell.append(entry);
        destination = entry;
      }
      fillCollectionCell(destination, item, field, showReferenceNames);
    });
  }

  function fillCollectionCell(destination, item, field, showReferenceNames) {
    const value = fieldValue(item, field);
    const display = formatted(field, value);
    if (field.type === 'uuid') {
      if (showReferenceNames && field.lookup && display !== '—') {
        destination.append(el('span', 'table-reference-name', display));
      }
      destination.append(el('code', 'table-uuid', String(value ?? '—')));
    } else if (field.key === 'active') {
      destination.append(chip(display, value ? 'good' : ''));
    } else if (field.key === 'connected') {
      destination.append(chip(display, value ? 'good' : 'bad'));
    } else {
      destination.textContent = display;
    }
  }

  function sortValue(item, field, showReferenceNames) {
    const value = fieldValue(item, field);
    if (Array.isArray(value)) return value.length;
    if (field.options || (showReferenceNames && field.lookup)) return formatted(field, value);
    if (typeof value === 'boolean') return Number(value);
    return value;
  }

  function compareRows(a, b, field, descending, showReferenceNames) {
    const left = sortValue(a, field, showReferenceNames);
    const right = sortValue(b, field, showReferenceNames);
    const leftEmpty = left == null || left === '';
    const rightEmpty = right == null || right === '';
    if (leftEmpty || rightEmpty) return Number(leftEmpty) - Number(rightEmpty);
    const comparison = typeof left === 'number' && typeof right === 'number'
      ? left - right : tableCollator.compare(String(left), String(right));
    return descending ? -comparison : comparison;
  }

  function renderCollection(kind, items, owner, revealKey) {
    const settings = tableState(currentTableKey());
    const scope = owner ?? entries.get(selected);
    const inDeviceCatalog = scope === deviceCatalog || (selectedInDeviceCatalog && kind === 'tag');
    let columns = fields[kind];
    if (kind === 'node') {
      const statuses = new Map(items.map((item) => [item.key, nodeDeviceStatus(item)]));
      columns = [
        ...columns.map((field) => field.key === 'devices' ? { ...field, label: 'Всего устройств' } : field),
        ...nodeStatusColumns.map((field) => ({ ...field, readValue: (item) => statuses.get(item.key)[field.key] })),
      ];
    }
    const defaults = listColumns[kind];
    const { columns: ordered, pageSize, filterTree } = columnDisplay.layout(kind, columns, defaults);
    const filters = bindColumnFilters(columns, settings, filterValue, () => refreshTable(true));
    const toolbar = el('div', 'table-toolbar');
    const caption = el('span', 'table-caption');
    toolbar.append(caption);
    const actions = el('div', 'table-actions');
    actions.append(columnSettingsButton({
      kind, caption: schema[kind].viewModel, columns, defaults,
      renderPreview: (visible) => tablePreview(visible, sortedRows(visible),
        (cell, item, field) => fillCollectionCell(cell, item, field, scope.catalog), true),
      onApply: (newPageSize) => {
        if (newPageSize !== pageSize) settings.page = 1;
        refreshColumnLayout();
      },
    }));
    if (kind === 'node' || (kind === 'device' && (scope.type === 'node' || scope.catalog))) {
      const add = button('button primary create-record', createTitle(kind));
      add.prepend(icon('plus'));
      add.addEventListener('click', () => openCreate(kind, kind === 'device' ? scope : undefined));
      actions.append(add);
    }
    toolbar.append(actions);
    const pane = el('div', 'collection');
    const searchBox = collectionSearchBox();
    pane.append(toolbar, searchBox, filters.bar);
    const list = table(ordered.map((field) => [field.label]), 'list-table collection-table');
    if (kind === 'node') list.classList.add('node-table');
    list.id = 'collection-grid';
    const headers = [...list.tHead.rows[0].cells].map((cell, index) => {
      const field = ordered[index];
      const control = button('column-sort', '');
      control.setAttribute('aria-label', `Сортировать по полю ${field.label}`);
      if (field.description) control.title = field.description;
      const marker = el('span', 'sort-marker');
      marker.setAttribute('aria-hidden', 'true');
      const keyLabel = el(field.computed ? 'span' : 'code', 'column-key', field.computed ? 'Расчёт' : field.key);
      control.append(el('span', 'column-label', field.label), keyLabel, marker);
      cell.replaceChildren(control, filters.control(field));
      control.addEventListener('click', () => {
        settings.descending = settings.sortKey === field.key && !settings.descending;
        settings.sortKey = field.key;
        renderRows(true);
      });
      return { cell, marker, field };
    });
    const body = list.createTBody();
    const pager = tablePager(pageSize, settings, (page) => {
      body.replaceChildren();
      page.forEach((item) => collectionRow(body, item, ordered, scope.catalog, inDeviceCatalog));
    });
    const scroll = el('div', 'collection-scroll');
    scroll.append(list);
    const empty = el('p', 'empty', items.length ? 'В этой таблице совпадений нет.' : 'В этом разделе пока пусто.');
    pane.append(pager.element, scroll, empty);

    let matches = null;
    let appliedQuery = settings.query ?? '';
    const filteredItems = () => {
      const filterScope = inDeviceCatalog && searchMatches?.has(deviceCatalog.key) ? deviceCatalog : scope;
      return filters.applyTo(filterCollection(items, filterScope));
    };
    const candidates = () => filteredItems().map((item) => [item.key, columns.flatMap((field) => {
      const value = fieldValue(item, field);
      const display = formatted(field, value);
      if (value == null || Array.isArray(value)) return [display];
      return [display, String(value)];
    })]);

    function sortedRows(visible) {
      const rows = filteredItems().filter((item) => !matches || matches.has(item.key));
      const sortField = visible.find((field) => field.key === settings.sortKey);
      if (sortField) rows.sort((a, b) => compareRows(a, b, sortField, settings.descending, scope.catalog));
      return rows;
    }

    function renderRows(resetPage = false) {
      const rows = sortedRows(ordered);
      if (resetPage) settings.page = 1;
      if (revealKey) {
        const index = rows.findIndex(({ key }) => key === revealKey);
        if (index >= 0) settings.page = Math.floor(index / pageSize) + 1;
        revealKey = undefined;
      }
      for (const { cell, marker, field } of headers) {
        const sorted = field.key === settings.sortKey;
        if (sorted) cell.setAttribute('aria-sort', settings.descending ? 'descending' : 'ascending');
        else cell.removeAttribute('aria-sort');
        marker.textContent = sorted ? (settings.descending ? '↓' : '↑') : '↕';
      }
      const count = rows.length === items.length ? items.length : `${rows.length} из ${items.length}`;
      caption.textContent = `${count} · ${schema[kind].viewModel}`;
      pager.setRows(rows);
      empty.hidden = Boolean(rows.length);
      projectTableRows(scope, rows, filterTree && (settings.filters.size > 0 || matches !== null));
    }

    tableSearch = connectSearch(searchBox, candidates, (result) => {
      matches = result;
      const query = settings.query ?? '';
      const changed = query !== appliedQuery;
      appliedQuery = query;
      renderRows(changed);
    }, settings);
    refreshTable = (resetPage = false) => {
      renderRows(resetPage);
      tableSearch.refreshIfActive();
    };
    refreshTable();
    return pane;
  }

  function referenceLabel(item) {
    return item.type === 'tag' ? `${title(item)} · ${title(parentOf(item))}` : title(item);
  }

  function choices(field) {
    if (field.lookup) {
      return records.filter((item) => item.type === field.lookup).map((item) => [item.data.id, referenceLabel(item)]);
    }
    return field.options;
  }

  function formatted(field, value) {
    if (field.type === 'boolean' && !field.options) return value ? 'Да' : 'Нет';
    if (field.type === 'array') return String(value.length);
    if (field.options || field.lookup) return choices(field).find(([key]) => key === value)?.[1] ?? '—';
    return value == null || value === '' ? '—' : `${value}${field.unit ? ` ${field.unit}` : ''}`;
  }

  function read(control, field) {
    if (field.type === 'boolean') return control.checked;
    if (field.options) return Number(control.value);
    if (field.type === 'number' || field.type === 'integer') return control.value === '' ? null : control.valueAsNumber;
    return control.value;
  }

  function editField(item, field, row, cell, cellId) {
    const holder = el('div', 'field-editor');
    const select = Boolean(field.options || field.lookup);
    const control = el(select ? 'select' : 'input', field.type === 'boolean' ? '' : 'field-control');
    const current = values(item)[field.key];
    const hint = el('span', 'field-hint');
    const previous = el('span', 'previous');
    const error = el('p', 'field-error');
    error.id = `error-${field.key}`;
    control.setAttribute('aria-labelledby', cellId);
    control.setAttribute('aria-describedby', error.id);

    let toggleText;
    if (select) {
      if (field.lookup && !current) {
        const prompt = new Option(field.key === 'nodeId' ? 'Выбери узел' : 'Выбери запись', '');
        prompt.disabled = true;
        control.append(prompt);
      }
      control.append(...choices(field).map(([key, title]) => new Option(title, key)));
      control.value = current ?? '';
      holder.append(control);
    } else if (field.type === 'boolean') {
      control.type = 'checkbox';
      control.checked = current;
      toggleText = el('span');
      const label = el('label', 'field-toggle');
      label.append(control, toggleText);
      holder.append(label);
    } else {
      control.type = ['number', 'integer'].includes(field.type) || field.key === 'port' ? 'number' : 'text';
      control.value = current ?? '';
      if (field.maxLength) control.maxLength = field.maxLength;
      if (field.pattern) control.pattern = field.pattern;
      if (control.type === 'number') control.step = field.type === 'number' ? 'any' : '1';
      holder.append(control);
    }
    cell.append(holder, error);
    holder.append(hint, previous);
    const relationKey = field.lookup ? el('code', 'field-reference') : null;
    if (relationKey) cell.append(relationKey);
    binding.set(field.key, { field, row, control, hint, previous, error, toggleText, relationKey });
    control.addEventListener('input', () => {
      const draft = { ...values(item), [field.key]: read(control, field) };
      if (Object.keys(draft).some((key) => draft[key] !== state(item)[key])) drafts.set(item.key, draft);
      else drafts.delete(item.key);
      refreshEditor(item);
    });
  }

  function editorTable(item, creating = false) {
    const result = table([['Поле'], ['Значение'], ['Ключ API', 'field-key']], 'fields-table');
    const body = result.createTBody();
    const formFields = creating ? fields[item.type].filter((field) => field.key === 'id' || field.writable) : fields[item.type];
    for (const field of formFields) {
      const row = body.insertRow();
      const label = el('th', 'field-name', field.label);
      label.scope = 'row';
      label.id = `label-${field.key}`;
      const cell = el('td', 'field-value');
      row.append(label, cell, el('td', 'field-key', field.key));
      if (field.writable) editField(item, field, row, cell, label.id);
      else {
        const value = el('div', field.type === 'uuid' ? 'field-id' : 'field-readonly');
        value.append(icon('lock'), document.createTextNode(formatted(field, fieldValue(item, field, values(item)))));
        value.title = 'Только просмотр';
        if (field.type === 'array') {
          const open = button('link-button', 'Открыть таблицу');
          open.addEventListener('click', () => chooseView(field.key));
          value.append(open);
        }
        cell.append(value);
      }
    }
    return result;
  }

  function editorStatus(message = '', className = '') {
    saveMessage.className = `save-message ${className}`;
    saveMessage.textContent = message;
  }

  function refreshEditor(item) {
    const current = values(item);
    const original = state(item);
    let changed = 0;
    for (const [key, { field, row, control, hint, previous, error, toggleText, relationKey }] of binding) {
      const differs = current[key] !== original[key];
      if (differs) changed++;
      control.disabled = Boolean(field.when && !field.when(current));
      control.required = Boolean(field.required || (control.type === 'number' && !field.nullable) || field.lookup);
      if (control.type === 'number') {
        const max = typeof field.max === 'function' ? field.max(current) : field.max;
        control.min = field.min ?? '';
        control.max = max ?? '';
      }
      row.classList.toggle('changed', differs);
      previous.textContent = differs ? `Было ${formatted(field, original[key])}` : '';
      hint.textContent = control.disabled ? field.hint ?? 'Зависит от другой настройки' : field.unit ?? '';
      if (relationKey) relationKey.textContent = current[key];
      if (toggleText) toggleText.textContent = formatted(field, current[key]);
      error.textContent = '';
      control.removeAttribute('aria-invalid');
    }
    saveButton.disabled = cancelButton.disabled = !creation && changed === 0;
    editorStatus(changed ? `Несохранённых изменений: ${changed}` : '', changed ? 'dirty' : '');
  }

  function chip(label, variant) {
    const result = el('span', `status ${variant}`);
    result.append(el('span', 'status-dot'), document.createTextNode(label));
    return result;
  }

  function pollingState(item) {
    const active = state(item).active;
    const connected = item.type === 'node' ? nodeDeviceStatus(item).connected : deviceIsWorking(item);
    return [active ? 'running' : 'stopped', connected ? 'connected' : 'disconnected'];
  }

  function badges(item) {
    return pollingState(item).map((key) => chip(...pollingStatuses[key]));
  }

  function chooseView(key) {
    selectedView = key;
    renderRecord();
    [...viewsNav.children].find((item) => item.dataset.view === key)?.focus();
  }

  function recordViews(item) {
    const collections = Object.entries(relationships[item.type] ?? {}).map(([key, [kind]]) => ({
      key, kind, label: fields[item.type].find((field) => field.key === key).label,
    }));
    const edit = { key: 'fields', label: item.type === 'node' ? 'Поля узла' : item.type === 'device' ? 'Поля устройства' : 'Поля' };
    const json = { key: 'json', label: 'JSON ответа' };
    return ['node', 'device', 'group'].includes(item.type) ? [...collections, edit, json] : [edit, ...collections, json];
  }

  function renderFields(item, creating = false) {
    const pane = el('div', 'fields-pane');
    const contract = schema[item.type];
    const caption = creating ? contract.createModel : `${contract.viewModel} · редактирование по ${contract.updateModel}`;
    pane.append(el('p', 'table-caption', caption), editorTable(item, creating));
    return pane;
  }

  function renderDetail(item, revealKey) {
    if (item.type === 'section') {
      viewsNav.hidden = true;
      viewsNav.replaceChildren();
      const children = sectionItems(item);
      return item.listType ? renderCollection(item.listType, children, item, revealKey) : renderList(filterCollection(children, item));
    }
    const views = recordViews(item);
    const view = views.find(({ key }) => key === selectedView) ?? views[0];
    selectedView = view.key;
    viewsNav.hidden = false;
    viewsNav.replaceChildren(...views.map(({ key, kind, label }) => {
      const tab = button('view-button', label);
      if (kind) tab.append(el('span', 'view-count', related(item, key).length));
      tab.dataset.view = key;
      tab.setAttribute('aria-pressed', String(key === view.key));
      tab.addEventListener('click', () => chooseView(key));
      return tab;
    }));
    if (view.kind) return renderCollection(view.kind, related(item, view.key), item, revealKey);
    if (view.key === 'fields') return renderFields(item);

    const pane = el('div', 'json-pane');
    pane.append(el('p', 'table-caption', schema[item.type].viewModel),
      el('pre', 'json-output', JSON.stringify(apiRecord(item, values(item)), null, 2)));
    return pane;
  }

  function renderRecord(revealKey) {
    tableSearch?.dispose();
    tableSearch = undefined;
    refreshTable = undefined;
    const previousTreeFilter = tableTreeFilter;
    tableTreeFilter = undefined;
    const origin = entries.get(selected);
    const item = creation?.item ?? origin;
    const crumbs = document.getElementById('breadcrumbs');
    const statuses = document.getElementById('record-statuses');
    const path = selectedPath(origin);
    crumbs.replaceChildren();
    (path.length > 1 ? path.slice(1) : path).forEach((part, index, list) => {
      if (index) crumbs.append(el('span', '', '/'));
      crumbs.append(part === list.at(-1) ? el('span', '', title(part)) : link(part, selectedInDeviceCatalog));
    });
    if (creation) {
      crumbs.append(el('span', '', '/'), el('span', '', createTitle(item.type)));
      viewsNav.hidden = true;
      viewsNav.replaceChildren();
    }
    document.getElementById('record-title').textContent = creation ? createTitle(item.type) : title(item);
    document.getElementById('record-kind').textContent = creation || item.type === 'section' ? '' : metadata[item.type].label;
    statuses.replaceChildren(...(!creation && ['node', 'device'].includes(item.type) ? badges(item) : []));
    binding = new Map();
    content.replaceChildren(creation ? renderFields(item, true) : renderDetail(item, revealKey));
    if (previousTreeFilter && !activeTreeFilter()) renderTree();
    content.scrollTop = 0;
    const editable = Boolean(creation) || (item.type !== 'section' && selectedView === 'fields');
    document.getElementById('editor-footer').hidden = !editable;
    saveButton.textContent = creation ? 'Создать' : 'Сохранить';
    if (editable) refreshEditor(item);
  }

  function validateDraft(item) {
    let firstInvalid;
    for (const [key, { field, control, error }] of binding) {
      if (control.disabled) continue;
      const value = values(item)[key];
      if (control.validity.valid && !(field.required && !String(value ?? '').trim())) continue;
      const message = control.validity.rangeUnderflow ? `Минимальное значение — ${control.min}`
        : control.validity.rangeOverflow ? `Максимальное значение — ${control.max}`
        : control.validity.stepMismatch ? 'Введите целое число'
        : control.validity.patternMismatch && field.hint ? field.hint : 'Проверьте значение поля';
      control.setAttribute('aria-invalid', 'true');
      error.textContent = message;
      firstInvalid ??= control;
    }
    firstInvalid?.focus();
    return !firstInvalid;
  }

  document.getElementById('editor').addEventListener('submit', (event) => {
    event.preventDefault();
    if (creation) {
      const item = creation.item;
      if (!validateDraft(item)) return;
      const created = registerCreated(item.type, values(item));
      if (!created) {
        editorStatus('Проверьте данные для создания.', 'error');
        return;
      }
      const fromCatalog = entries.get(selected).catalog;
      closeCreate();
      if (!fromCatalog) selected = parentOf(created).key;
      selectedView = created.type === 'device' && !fromCatalog ? 'devices' : undefined;
      const targetTable = tableSettings.get(currentTableKey());
      if (targetTable) targetTable.query = '';
      pathTo(created).slice(0, -1).forEach(({ key }) => expanded.add(key));
      const retained = persistCreated(created);
      persist();
      search.clear();
      renderTree();
      renderRecord(created.key);
      const message = created.type === 'node' ? 'Узел добавлен' : 'Устройство добавлено';
      const createdRow = content.querySelector(`[data-record-key="${created.key}"] button`);
      const storageNote = retained ? message : `${message} до закрытия страницы`;
      const notice = el('p', `save-message create-notice ${retained ? 'success' : 'dirty'}`,
        createdRow ? storageNote : `${storageNote}. Сбрось фильтры, чтобы увидеть запись.`);
      notice.setAttribute('role', 'status');
      content.prepend(notice);
      createdRow?.focus();
      return;
    }
    const item = entries.get(selected);
    const draft = drafts.get(selected);
    if (!draft || !validateDraft(item)) return;
    saved.set(selected, draft);
    drafts.delete(selected);
    expandSelectedPath(item);
    const retained = persist();
    renderTree();
    renderRecord();
    editorStatus(retained ? 'Изменения сохранены в этом браузере' : 'Изменения сохранены до закрытия страницы', 'success');
    search.refreshIfActive();
  });

  cancelButton.addEventListener('click', () => {
    if (creation) {
      closeCreate();
      renderRecord();
      content.querySelector('.create-record')?.focus();
      return;
    }
    drafts.delete(selected);
    renderTree();
    renderRecord();
    editorStatus('Изменения отменены');
  });

  const diagnosticsContent = document.getElementById('diagnostics-content');

  function renderDiagnostics() {
    const columns = [
      { key: 'device', label: 'Устройство' }, { key: 'node', label: 'Узел' },
      { key: 'state', label: 'Состояние', options: Object.entries(pollingStatuses).map(([key, [label]]) => [key, label]) },
    ];
    const devices = [...entries.values()].filter((item) => item.type === 'device');
    const summary = plainCollection('diagnostics', 'Диагностика опроса', columns, devices, (item, key) => {
      if (key === 'device') return title(item);
      if (key === 'node') return title(parentOf(item));
      return pollingState(item);
    }, (item) => {
      diagnostics.close();
      selectRecord(item);
    }, () => {
      renderDiagnostics();
      diagnosticsContent.querySelector('.columns-config')?.focus();
    }, (value, key) => {
      if (key !== 'state') return value;
      const state = el('span', 'record-statuses');
      state.append(...value.map((status) => chip(...pollingStatuses[status])));
      return state;
    });
    diagnosticsContent.replaceChildren(summary);
  }

  document.getElementById('open-diagnostics').addEventListener('click', () => {
    renderDiagnostics();
    diagnostics.showModal();
    if (diagnosticsTreeFilter) renderTree();
  });
  diagnostics.addEventListener('close', () => {
    if (diagnostics.open || !diagnosticsTreeFilter) return;
    diagnosticsTreeFilter = undefined;
    renderTree();
  });

  document.querySelectorAll('[data-icon]').forEach((node) => drawIcon(node, node.dataset.icon));
  const search = connectSearch(document.getElementById('tree-search'), searchCandidates, applySearch);
  renderTree();
  renderRecord();
})();
