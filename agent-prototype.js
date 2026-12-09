import agentPrototypeModel from './agent-data.js?v=172744663c8a407f';
import connectSearch from './agent-search.js?v=172744663c8a407f';
import connectColumnDisplay, { recordGridKinds, recordGridPageSizes } from './agent-columns.js?v=172744663c8a407f';
import connectColumnFilters from './agent-column-filters.js?v=172744663c8a407f';

(() => {
  const { root, general, entries, parents, metadata, fields, schema, relationships, listColumns, nodeStatusColumns, createDefaults } = agentPrototypeModel;
  const records = [...entries.values()].filter((item) => item.data);
  const byId = new Map(records.map((item) => [item.data.id, item]));
  const recordTypes = Map.groupBy(records, (item) => item.type);
  const relationIndexes = new Map();
  const catalogs = root.children.filter((item) => item.catalog);
  const deviceCatalog = entries.get('endpoint-device');
  const tree = document.getElementById('tree');
  const generalLink = document.getElementById('general-link');
  const recordHeader = document.querySelector('#modbus-panel .record-header');
  const treeFilterStatus = document.getElementById('tree-table-filter-status');
  const content = document.getElementById('editor-content');
  const viewsNav = document.getElementById('record-views');
  const saveButton = document.getElementById('save-edit');
  const cancelButton = document.getElementById('cancel-edit');
  const saveMessage = document.getElementById('save-message');
  const columnDisplay = connectColumnDisplay(document.getElementById('column-display'), el, button);
  const bindColumnFilters = connectColumnFilters(el, button);
  const sectionSettings = document.getElementById('section-settings');
  const returnToPrimary = 'connectToDefaultAddressIfAvailable';
  const treeSettings = {
    nodes: {
      label: 'Настройки узлов', targetsLabel: 'Узлы',
      groups: [{ keys: ['autoStart', 'reconnectAttempts', 'disconnectEveryPoll', returnToPrimary] }],
    },
    [deviceCatalog.key]: {
      label: 'Настройки устройств', targetsLabel: 'Устройства',
      groups: [
        { label: 'Modbus', keys: ['orderBytesId', 'modbusReadFunction', 'blocksCreationAlgorithm', 'maxRegistersRequest', 'parallelClients'] },
        { label: 'Основные', keys: ['nodeId', 'name', 'comment', 'address', 'active', 'autoStart'] },
        { label: 'Опрос', keys: ['pollPeriod', 'pollPeriodMode', 'addressesBeforeDelay', 'pollDeactivatedTags'] },
        { label: 'Подключение', keys: ['reconnectInterval', 'reconnectTimeout', 'readTimeout', 'writeTimeout', 'retryError', 'retryWriteError'] },
      ],
    },
  };
  const settingOptionLabels = {
    modbusReadFunction: ['FC3 — стандартная', 'FC65 — расширенная'],
    pollPeriodMode: ['После цикла опроса', 'Через заданное число адресов', 'После каждого блока'],
    blocksCreationAlgorithm: ['По размеру блока', 'Без пропусков адресов'],
  };
  const storageKey = 'agent-prototype-v1';
  const createdPrefix = `${storageKey}:created:`;
  const initialOpen = ['all'];
  const createLabels = {
    node: { section: 'nodes', title: 'Новый узел', submit: 'Создать узел', saved: 'Узел добавлен' },
    device: { title: 'Новое устройство', saved: 'Устройство добавлено' },
    area: { section: 'areas', title: 'Новая область', add: 'Добавить область', saved: 'Область добавлена' },
    bytes: { section: 'schemes', title: 'Новая схема порядка байт', add: 'Добавить схему', saved: 'Схема добавлена' },
  };

  function restore() {
    try { return JSON.parse(localStorage.getItem(storageKey)) ?? {}; }
    catch { return {}; }
  }

  const restored = restore();
  const expanded = new Set(Array.isArray(restored.expanded) ? restored.expanded : initialOpen);
  restoreCreated();
  let saved = new Map();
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
  let selected = entries.get(restored.selected)?.key ?? general.children[0].key;
  let selectedInDeviceCatalog = Boolean(restored.selectedInDeviceCatalog) && isDeviceBranchItem(entries.get(selected));
  if (selected === deviceCatalog.key) expanded.add(deviceCatalog.key);
  let selectedView;
  let lastEndpointSelection;
  let binding = new Map();
  let searchMatches = null;
  const searchAncestors = new Set();
  const searchDisclosures = new Map();
  const searchPages = new Map();
  const treePages = new Map();
  const treeTagPageSizes = new Map(Object.entries(restored.treeTagPageSizes ?? {})
    .filter(([, size]) => recordGridPageSizes.includes(size)));
  const treePageSize = 100;
  const autoExpandedTagBranches = 10;
  let searchDeviceCount = 0;
  let tableTreeFilter;
  const tableSettings = new Map();
  const tableCollator = new Intl.Collator('ru', { numeric: true, sensitivity: 'base' });
  const pollingStatuses = {
    running: ['Опрос запущен', 'good'], stopped: ['Опрос остановлен', ''],
    connected: ['На связи', 'good'], disconnected: ['Не на связи', 'bad'],
  };
  let tableSearch;
  let refreshTable;
  let tableColumnFilters;
  let gridResizeObserver;

  function persist(recordsToSave = saved) {
    try {
      localStorage.setItem(storageKey, JSON.stringify({
        schemaVersion: 2, expanded: [...expanded], selected, selectedInDeviceCatalog, saved: Object.fromEntries(recordsToSave),
        treeTagPageSizes: Object.fromEntries(treeTagPageSizes),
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
    for (const kind of Object.keys(createDefaults)) {
      for (const record of restored) {
        if (record?.kind === kind) registerCreated(kind, record.data, record.reserveConnections);
      }
    }
  }

  function persistCreated(item, reserveConnections) {
    try {
      localStorage.setItem(`${createdPrefix}${item.data.id}`, JSON.stringify({ kind: item.type, data: item.data, reserveConnections }));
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
    chevron: '<path d="m9 6 6 6-6 6"/>',
    lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>',
    columns: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16m6-16v16"/>',
    settings: '<path d="M10 3h4l.6 2.5 2 .9 2.2-1.3 2 3.5-1.9 1.7v2.4l1.9 1.7-2 3.5-2.2-1.3-2 .9L14 20h-4l-.6-2.5-2-.9-2.2 1.3-2-3.5 1.9-1.7v-2.4L3.2 8.6l2-3.5 2.2 1.3 2-.9L10 3Z"/><circle cx="12" cy="11.5" r="3"/>',
    grip: '<path d="M9 5h.01M15 5h.01M9 12h.01M15 12h.01M9 19h.01M15 19h.01" stroke-width="3"/>',
    trash: '<path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5"/>',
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

  function registerRecord(item, parent) {
    entries.set(item.key, item);
    parents.set(item.key, parent.key);
    if (!recordTypes.has(item.type)) recordTypes.set(item.type, []);
    recordTypes.get(item.type).push(item);
    byId.set(item.data.id, item);
  }

  function registerCreated(kind, data, reserveConnections) {
    if (!schema[kind]?.createModel || typeof data?.id !== 'string' || byId.has(data.id)) return;
    const section = createLabels[kind]?.section;
    const parent = section ? entries.get(section) : byId.get(data.nodeId);
    if (!parent || (kind === 'device' && parent.type !== 'node')) return;

    const item = { key: data.id, type: kind, data, children: [], connected: false };
    registerRecord(item, parent);
    if (general.children.includes(parent)) parent.children.push(item);
    if (kind === 'node') {
      const reserves = {
        key: `reserves-${item.key}`, type: 'section', title: 'Резервные подключения',
        icon: 'folder', listType: 'reserve', children: [],
      };
      item.children.push(reserves);
      entries.set(reserves.key, reserves);
      parents.set(reserves.key, item.key);
      for (const reserve of Array.isArray(reserveConnections) ? reserveConnections : []) {
        if (typeof reserve?.id !== 'string' || byId.has(reserve.id)) continue;
        registerRecord({ key: reserve.id, type: 'reserve', data: { ...reserve, nodeId: data.id }, children: [] }, reserves);
      }
    }
    relationIndexes.clear();
    return item;
  }

  function createTitle(kind) {
    return createLabels[kind].title;
  }

  function openCreate(kind, owner) {
    const context = `${kind}:${owner?.key ?? 'nodes'}`;
    if (!pendingCreations.has(context)) {
      const id = crypto.randomUUID();
      pendingCreations.set(context, {
        key: id, type: kind, data: { id, ...createDefaults[kind](owner?.data?.id) },
        reserveConnections: kind === 'node' ? [] : undefined,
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
    const indexKey = `${kind}:${foreignKey}`;
    if (!relationIndexes.has(indexKey)) {
      relationIndexes.set(indexKey, Map.groupBy(recordTypes.get(kind) ?? [], (candidate) => state(candidate)[foreignKey]));
    }
    return relationIndexes.get(indexKey).get(item.data.id) ?? [];
  }

  function deviceIsConnected(item, nodeActive = state(parentOf(item)).active) {
    return Boolean(nodeActive && state(item).active && item.connected);
  }

  function nodeDeviceStatus(item, devices = related(item, 'devices')) {
    const nodeActive = state(item).active;
    const connectedDeviceCount = devices.filter((device) => deviceIsConnected(device, nodeActive)).length;
    return {
      connected: connectedDeviceCount > 0,
      workingDeviceCount: connectedDeviceCount,
      notWorkingDeviceCount: devices.length - connectedDeviceCount,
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
    if (item.key === 'nodes') return recordTypes.get('node') ?? [];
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
    return item.catalog ? recordTypes.get(item.listType) ?? [] : childrenOf(item);
  }

  function title(item, original = false) {
    if (item.type === 'membership') {
      const tag = byId.get((original ? item.data : state(item)).tagId);
      return tag ? title(tag, original) : 'Связь с тегом';
    }
    if (item.type === 'reserve') {
      const { address, port } = original ? item.data : state(item);
      const name = String(address ?? '');
      const host = name.includes(':') && !name.startsWith('[') ? `[${name}]` : name;
      return `${host}:${port}`;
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
      treePages.delete(key);
      searchPages.delete(key);
      tableTreeFilter?.pages.delete(key);
      tableTreeFilter?.disclosures.delete(key);
    }
  }

  function selectRecord(item, inDeviceCatalog = false, view) {
    if (generalSection(item) && !generalSection(entries.get(selected))) {
      lastEndpointSelection = { item: entries.get(selected), inDeviceCatalog: selectedInDeviceCatalog, view: selectedView };
    }
    creation = undefined;
    selected = item.key;
    selectedInDeviceCatalog = inDeviceCatalog && isDeviceBranchItem(item);
    selectedView = view;
    expandSelectedPath(item);
    persist();
    renderTree();
    renderRecord();
    if (document.activeElement?.tagName === 'BODY') {
      const current = generalSection(item) ? generalLink : tree.querySelector('[aria-current="true"]');
      current?.focus({ preventScroll: true });
    }
  }

  function generalSection(item) {
    return general.children.find((section) => section === item || section.key === parents.get(item.key));
  }

  function deviceAddressConflict(items, changes) {
    const selectedKeys = new Set(items.map(({ key }) => key));
    const addresses = new Map();
    for (const device of sectionItems(deviceCatalog)) {
      const current = state(device);
      const { nodeId, address } = selectedKeys.has(device.key) ? { ...current, ...changes } : current;
      const key = `${nodeId}:${address}`;
      const previous = addresses.get(key);
      if (previous && (selectedKeys.has(device.key) || selectedKeys.has(previous.key))) {
        const node = byId.get(nodeId);
        const location = node ? ` в узле «${title(node)}»` : '';
        return `Unit ID ${address}${location} совпадёт у устройств «${title(previous)}» и «${title(device)}».`;
      }
      addresses.set(key, device);
    }
    return '';
  }

  function dependentSetting(field, value, items) {
    if (field.key === returnToPrimary && value === true) {
      return { key: 'defaultAddressAvailableDelay', label: 'Задержка возврата', unit: 'мс', min: 0 };
    }
    if (field.key === 'pollPeriodMode' && value === 1) {
      return fields.device.find(({ key }) => key === 'addressesBeforeDelay');
    }
    if (field.key === 'modbusReadFunction' && value !== undefined) {
      const limit = fields.device.find(({ key }) => key === 'maxRegistersRequest');
      const max = limit.max({ modbusReadFunction: value });
      if (items.some((item) => state(item).maxRegistersRequest > max)) return { ...limit, max };
    }
    return undefined;
  }

  function openSectionSettings(section, settings) {
    const form = document.getElementById('section-settings-form');
    const setting = document.getElementById('section-settings-key');
    const valueField = document.getElementById('section-settings-value-field');
    const dependentField = document.getElementById('section-settings-dependent-field');
    const dependentLabel = document.getElementById('section-settings-dependent-label');
    const dependent = document.getElementById('section-settings-dependent-value');
    const hint = document.getElementById('section-settings-hint');
    const selectAll = document.getElementById('section-settings-select-all');
    const list = document.getElementById('section-settings-list');
    const status = document.getElementById('section-settings-status');
    const apply = document.getElementById('section-settings-apply');
    const items = sectionItems(section);
    const forDevices = section === deviceCatalog;
    const availableFields = new Map(fields[section.listType].map((field) => [field.key, field]));
    let control;
    let options;
    let extraField;

    form.reset();
    document.getElementById('section-settings-title').textContent = settings.label;
    document.getElementById('section-settings-targets-label').textContent = settings.targetsLabel;
    setting.replaceChildren(...settings.groups.flatMap(({ label, keys }) => {
      const fields = keys.map((key) => new Option(availableFields.get(key).label, key));
      if (!label) return fields;
      const group = el('optgroup');
      group.label = label;
      group.append(...fields);
      return group;
    }));
    const rows = items.map((item) => {
      const label = el('label');
      const checkbox = el('input');
      checkbox.type = 'checkbox';
      checkbox.value = item.key;
      const description = el('span', 'section-settings-target');
      const name = el('span', 'section-settings-target-name');
      const location = el('span', 'section-settings-target-meta');
      const reason = el('small', 'field-hint');
      description.append(name, ' ', location, ' ', reason);
      label.append(checkbox, description);
      return { item, checkbox, name, location, reason, label };
    });
    list.replaceChildren(...rows.map(({ label }) => label));

    function updateRow({ item, name, location }) {
      name.textContent = title(item);
      location.textContent = forDevices ? `${title(parentOf(item))} · ${note(item)}` : note(item);
    }
    rows.forEach(updateRow);

    function loadValueField() {
      const field = availableFields.get(setting.value);
      options = field.type === 'boolean' ? [[true, 'Включить'], [false, 'Выключить']] : choices(field);
      control = el(options ? 'select' : 'input', 'field-control');
      control.id = 'section-settings-value';
      control.required = Boolean(field.required || options || field.type === 'integer');
      control.setAttribute('aria-describedby', hint.id);
      if (options) {
        const names = settingOptionLabels[field.key];
        control.append(new Option('Выбери значение', ''), ...options.map(
          ([value, name]) => new Option(names?.[value] ?? name, String(value)),
        ));
      } else if (field.type === 'integer') {
        control.type = 'number';
        control.min = String(field.min ?? 0);
        control.step = '1';
      } else if (field.maxLength) {
        control.maxLength = field.maxLength;
      }
      const label = el('label', '', field.unit ? `Значение, ${field.unit}` : 'Значение');
      label.htmlFor = control.id;
      valueField.replaceChildren(label, control);
      dependent.value = '';
      for (const { item, checkbox, reason } of rows) {
        const noReserve = field.key === returnToPrimary && related(item, 'reserveConnections').length === 0;
        checkbox.disabled = noReserve || Boolean(field.when && !field.when(state(item)));
        if (checkbox.disabled) checkbox.checked = false;
        reason.hidden = !checkbox.disabled;
        reason.textContent = noReserve ? 'Без резервного подключения' : field.hint ?? '';
      }
    }

    const eligible = () => rows.filter(({ checkbox }) => !checkbox.disabled);
    const targets = () => eligible().filter(({ checkbox }) => checkbox.checked).map(({ item }) => item);
    const settingValue = () => options
      ? options.find(([value]) => String(value) === control.value)?.[0]
      : read(control, availableFields.get(setting.value));

    function updateDependentField(next) {
      if (extraField?.key !== next?.key) dependent.value = '';
      extraField = next;
      dependentField.hidden = dependent.disabled = !extraField;
      dependent.required = Boolean(extraField);
      if (!extraField) return;
      const { label, unit, min, max } = extraField;
      dependentLabel.textContent = unit ? `${label}, ${unit}` : label;
      dependent.min = String(min ?? 0);
      dependent.max = String(max ?? 2147483647);
    }

    function refresh() {
      const field = availableFields.get(setting.value);
      const selectedItems = targets();
      const eligibleCount = eligible().length;
      const count = selectedItems.length;
      selectAll.disabled = !eligibleCount;
      selectAll.checked = eligibleCount > 0 && count === eligibleCount;
      selectAll.indeterminate = count > 0 && count < eligibleCount;
      let guidance = '';
      if (typeof field.max === 'function') {
        const max = selectedItems.reduce((limit, item) => Math.min(limit, field.max(state(item))), 2147483647);
        control.max = String(max);
        if (count) guidance = `Максимум для выбранных устройств — ${max}.`;
      } else if (field.type === 'integer') {
        control.max = String(field.max ?? 2147483647);
        if (field.min > 0) guidance = `Минимум — ${field.min}${field.unit ? ` ${field.unit}` : ''}.`;
      }
      if (field.key === 'reconnectAttempts') guidance = '0 — без ограничения числа попыток.';
      if (field.key === 'comment') guidance = 'Пустое значение очищает комментарий.';
      hint.textContent = guidance;
      hint.hidden = !guidance;

      updateDependentField(dependentSetting(field, settingValue(), selectedItems));
      apply.disabled = !count || !control.validity.valid || (field.required && !control.value.trim())
        || (!dependent.disabled && !dependent.validity.valid);
      apply.textContent = `Назначить (${count})`;
      status.className = 'save-message';
      status.textContent = '';
      if (!eligibleCount) status.textContent = setting.value === returnToPrimary
        ? 'Нет узлов с резервным подключением.' : field.hint ?? 'В списке пока нет записей.';
    }

    form.oninput = (event) => {
      if (event.target === setting) loadValueField();
      if (event.target === selectAll) {
        for (const { checkbox } of eligible()) checkbox.checked = selectAll.checked;
      }
      refresh();
    };
    form.onsubmit = (event) => {
      event.preventDefault();
      if (apply.disabled) return;
      const selectedItems = targets();
      const value = settingValue();
      if (value === undefined) return;
      const changes = { [setting.value]: value };
      if (extraField) changes[extraField.key] = dependent.valueAsNumber;
      if (forDevices && ('nodeId' in changes || 'address' in changes)) {
        const conflict = deviceAddressConflict(selectedItems, changes);
        if (conflict) {
          status.className = 'save-message error';
          status.textContent = conflict;
          return;
        }
      }
      const recordsToSave = new Map(saved);
      for (const item of selectedItems) {
        recordsToSave.set(item.key, { ...state(item), ...changes });
      }
      if (!persist(recordsToSave)) {
        status.className = 'save-message error';
        status.textContent = 'Не удалось сохранить настройку в этом браузере.';
        return;
      }
      saved = recordsToSave;
      relationIndexes.clear();
      if (entries.get(selected).type === 'tag') tableTreeFilter = undefined;
      for (const item of selectedItems) {
        const draft = drafts.get(item.key);
        if (!draft) continue;
        const updated = { ...draft, ...changes };
        if (Object.keys(updated).some((key) => updated[key] !== state(item)[key])) drafts.set(item.key, updated);
        else drafts.delete(item.key);
      }
      if ('nodeId' in changes) expandSelectedPath(entries.get(selected));
      rows.forEach(updateRow);
      renderTree();
      renderRecord();
      search.refreshIfActive();
      refresh();
      status.className = 'save-message success';
      status.textContent = `Записей обновлено — ${selectedItems.length}`;
    };
    loadValueField();
    refresh();
    sectionSettings.showModal();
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
    searchPages.clear();
    for (const key of matches ?? []) {
      pathTo(entries.get(key)).slice(0, -1).forEach((item) => searchAncestors.add(item.key));
    }
    searchDeviceCount = [...searchAncestors].filter((key) => entries.get(key).type === 'device').length;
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

  function projectTableRows(scope, rows, filtering, sorting = false) {
    const previous = tableTreeFilter;
    let projection;
    if (filtering || sorting) {
      const sameScope = previous?.scope === scope && previous.inDeviceCatalog === selectedInDeviceCatalog;
      const order = sorting ? new Map(rows.map(({ key }, index) => [key, index])) : null;
      const matches = new Set(rows.map(({ key }) => key));
      if (sameScope && filtering === previous.filtering && sorting === Boolean(previous.order)
        && matches.size === previous.matches.size && rows.every(({ key }, index) => sorting
          ? previous.order.get(key) === index : previous.matches.has(key))) return;
      const paths = new Set(scope !== root ? root.children.map(({ key }) => key) : []);
      const ancestors = new Set();
      const tagDevices = new Set();
      const reveal = (path, inDeviceCatalog = false) => {
        path.forEach((item, index) => {
          paths.add(item.key);
          if (index < path.length - 1) ancestors.add(treeKey(item, inDeviceCatalog && isDeviceBranchItem(item)));
        });
      };
      if (filtering) {
        reveal(selectedPath(scope), selectedInDeviceCatalog);
        for (const item of rows) {
          const path = pathTo(item);
          reveal(path);
          if (item.type === 'tag') tagDevices.add(path.at(-2).key);
          if ((scope === deviceCatalog || selectedInDeviceCatalog) && isDeviceBranchItem(item)) reveal(deviceCatalogPath(item), true);
        }
      }
      projection = {
        scope, matches, paths, ancestors, order, filtering, inDeviceCatalog: selectedInDeviceCatalog,
        tagDeviceCount: tagDevices.size, pages: new Map(),
        disclosures: sameScope && previous.filtering === filtering ? previous.disclosures : new Map(),
      };
    }
    tableTreeFilter = projection;
    if (previous !== projection) renderTree();
  }

  function visibleInTableTree(item, inDeviceCatalog, projection) {
    return !projection?.filtering || projection.paths.has(item.key)
      || (inDeviceCatalog && projection.matches.has(deviceCatalog.key))
      || pathTo(item).some(({ key }) => projection.matches.has(key));
  }

  function treeEntry(item, inDeviceCatalog = false, projection) {
    const branchKey = treeKey(item, inDeviceCatalog);
    const catalogBranch = inDeviceCatalog || item === deviceCatalog;
    const allChildren = item === deviceCatalog ? sectionItems(item) : childrenOf(item);
    const children = allChildren.filter((child) => (catalogBranch && searchMatches?.has(deviceCatalog.key) || visibleInSearch(child))
      && visibleInTableTree(child, catalogBranch, projection));
    if (projection?.order && children.some(({ key }) => projection.order.has(key))) {
      const rank = ({ key }) => projection.order.get(key) ?? projection.order.size;
      children.sort((a, b) => rank(a) - rank(b));
    }
    const selectedHere = item.key === selected && inDeviceCatalog === selectedInDeviceCatalog;
    const li = el('li', item.key === 'all' ? 'tree-root' : item.type === 'section' ? 'tree-section' : '');
    const row = el('div', selectedHere ? 'tree-row selected' : 'tree-row');
    const disclosure = children.length ? button('tree-disclosure', '') : el('span', 'tree-disclosure');
    const choice = button('tree-item', '');
    const label = title(item);
    const choose = () => selectRecord(item, inDeviceCatalog);
    let countBadge;
    choice.append(icon(item.icon ?? metadata[item.type].icon), el('span', 'tree-label', label));
    if (selectedHere) choice.setAttribute('aria-current', 'true');
    if (item.type === 'section' && item.key !== 'all') {
      let count = children.length;
      if (item.catalog && item !== deviceCatalog) {
        const catalogItems = filterCollection(sectionItems(item), item);
        count = !projection?.filtering || projection.matches.has(item.key) ? catalogItems.length
          : catalogItems.filter((child) => visibleInTableTree(child, false, projection)).length;
      }
      choice.setAttribute('aria-label', `${label} ${count}`);
      countBadge = el('span', 'tree-count tree-section-count', count);
      countBadge.setAttribute('aria-hidden', 'true');
      countBadge.addEventListener('click', choose);
    } else {
      const details = note(item);
      if (details) choice.append(el('span', 'tree-meta', details));
    }
    if (item.type === 'node' || item.type === 'device') {
      const connected = item.type === 'node'
        ? nodeDeviceStatus(item, allChildren.filter((child) => child.type === 'device')).connected
        : deviceIsConnected(item);
      const [status] = pollingStatuses[connected ? 'connected' : 'disconnected'];
      const dot = el('span', `tree-connection-state${connected ? ' connected' : ''}`);
      dot.title = status;
      dot.setAttribute('role', 'img');
      dot.setAttribute('aria-label', status);
      choice.append(dot);
    }
    if (drafts.has(item.key)) {
      const dot = el('span', 'tree-draft');
      dot.title = 'Есть несохранённые изменения';
      dot.setAttribute('aria-label', dot.title);
      choice.append(dot);
    }
    choice.addEventListener('click', choose);
    row.append(disclosure, choice);
    if (Object.hasOwn(treeSettings, item.key)) {
      const config = treeSettings[item.key];
      const settings = button('tree-settings', 'Настройки');
      settings.title = config.label;
      settings.setAttribute('aria-label', settings.title);
      settings.setAttribute('aria-haspopup', 'dialog');
      settings.setAttribute('aria-controls', sectionSettings.id);
      settings.prepend(icon('settings'));
      settings.addEventListener('click', () => openSectionSettings(item, config));
      row.append(settings);
    }
    if (countBadge) row.append(countBadge);
    li.append(row);
    if (children.length) {
      const list = el('ul');
      list.id = `branch-${branchKey}`;
      disclosure.append(icon('chevron'));
      disclosure.setAttribute('aria-controls', list.id);
      const canAutoExpand = item.type !== 'device'
        || Math.max(searchDeviceCount, projection?.tagDeviceCount ?? 0) <= autoExpandedTagBranches;
      const isExpanded = () => projection?.disclosures.get(branchKey)
        ?? (searchDisclosures.get(branchKey) ?? (expanded.has(branchKey)
          || canAutoExpand && (projection?.ancestors.has(branchKey) || searchAncestors.has(item.key))));
      let pager;
      const applyExpanded = () => {
        const open = isExpanded();
        disclosure.setAttribute('aria-expanded', String(open));
        disclosure.setAttribute('aria-label', `${open ? 'Свернуть' : 'Раскрыть'} ${label}`);
        list.hidden = !open;
        if (!open) {
          list.replaceChildren();
          pager?.element.remove();
          pager = undefined;
          return;
        }
        const draw = (page) => list.replaceChildren(...page.map((child) => treeEntry(child, catalogBranch, projection)));
        const isTagBranch = item.type === 'device';
        const minimumPageSize = isTagBranch ? recordGridPageSizes[0] : treePageSize;
        if (children.length <= minimumPageSize) {
          draw(children);
          return;
        }
        const pageSize = (isTagBranch ? treeTagPageSizes.get(branchKey) : undefined) ?? minimumPageSize;
        const pages = projection?.pages ?? (searchMatches ? searchPages : treePages);
        if (!pages.has(branchKey)) {
          const index = children.findIndex(({ key }) => key === selected);
          pages.set(branchKey, { page: index < 0 ? 1 : Math.floor(index / pageSize) + 1 });
        }
        const settings = pages.get(branchKey);
        if (isTagBranch) {
          pager = treeTagPager(pageSize, settings, draw, label, (size) => {
            treeTagPageSizes.set(branchKey, size);
            persist();
          });
          list.after(pager.element);
        } else {
          pager = tablePager(pageSize, settings, draw, `Страницы ветки ${label}`);
          pager.element.classList.add('tree-pager');
          li.insertBefore(pager.element, list);
        }
        pager.setRows(children);
      };
      disclosure.addEventListener('click', () => {
        if (projection?.filtering) projection.disclosures.set(branchKey, !isExpanded());
        else if (searchMatches) searchDisclosures.set(branchKey, !isExpanded());
        else {
          if (expanded.has(branchKey)) expanded.delete(branchKey);
          else expanded.add(branchKey);
          persist();
        }
        applyExpanded();
      });
      li.append(list);
      applyExpanded();
    }
    return li;
  }

  function renderTree() {
    if (generalSection(entries.get(selected))) generalLink.setAttribute('aria-current', 'page');
    else generalLink.removeAttribute('aria-current');
    const projection = tableTreeFilter;
    treeFilterStatus.hidden = !projection;
    treeFilterStatus.textContent = projection?.filtering
      ? `По фильтрам таблицы · ${projection.matches.size}${projection.order ? ' · с сортировкой' : ''}`
      : projection?.order ? 'По сортировке таблицы' : '';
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

  function paginate(pageSize, settings, draw, renderControls) {
    let rows = [];
    function update() {
      const pages = Math.max(1, Math.ceil(rows.length / pageSize));
      settings.page = Math.min(pages, Math.max(1, settings.page));
      const start = (settings.page - 1) * pageSize;
      const end = Math.min(start + pageSize, rows.length);
      renderControls({ page: settings.page, pages, start, end, count: rows.length });
      draw(rows.slice(start, end));
    }

    function goTo(page) {
      if (Number.isFinite(page)) settings.page = Math.trunc(page);
      update();
    }

    function setRows(items) {
      rows = items;
      update();
    }

    function setPageSize(size) {
      pageSize = size;
      goTo(1);
    }

    return { goTo, setRows, setPageSize };
  }

  function bindPageNumber(number, goTo) {
    number.type = 'number';
    number.min = '1';
    number.step = '1';
    number.setAttribute('aria-label', 'Номер страницы');
    number.addEventListener('change', () => goTo(number.valueAsNumber));
    number.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      goTo(number.valueAsNumber);
    });
  }

  function tablePager(pageSize, settings, draw, label = 'Страницы таблицы') {
    const element = el('nav', 'table-pager');
    element.setAttribute('aria-label', label);
    const range = el('span', 'table-caption');
    range.setAttribute('role', 'status');
    const controls = el('div', 'table-page-controls');
    const previous = button('button', 'Назад');
    const next = button('button', 'Дальше');
    const number = el('input', 'field-control');
    const total = el('span');
    controls.append(previous, el('span', '', 'Страница'), number, total, next);
    element.append(range, controls);

    const { goTo, setRows } = paginate(pageSize, settings, draw, ({ page, pages, start, end, count }) => {
      range.textContent = count ? `${start + 1}–${end} из ${count}` : '';
      number.max = String(pages);
      number.value = String(page);
      total.textContent = `из ${pages}`;
      previous.disabled = page === 1;
      next.disabled = page === pages;
      element.hidden = pages === 1;
    });
    previous.addEventListener('click', () => goTo(settings.page - 1));
    next.addEventListener('click', () => goTo(settings.page + 1));
    bindPageNumber(number, goTo);
    return { element, setRows };
  }

  function pageSizeSelect(pageSize, label) {
    const size = el('select', 'field-control grid-page-size');
    size.setAttribute('aria-label', label);
    size.append(...recordGridPageSizes.map((option) => new Option(String(option), String(option))));
    size.value = String(pageSize);
    return size;
  }

  function treeTagPager(pageSize, settings, draw, label, onPageSize) {
    const element = el('nav', 'tree-tag-pager');
    element.setAttribute('aria-label', `Страницы тегов ${label}`);
    const previous = button('grid-page-button', '‹');
    previous.setAttribute('aria-label', 'Предыдущая страница тегов');
    const number = el('span', 'tree-tag-page-number');
    number.setAttribute('role', 'status');
    const next = button('grid-page-button', '›');
    next.setAttribute('aria-label', 'Следующая страница тегов');
    const size = pageSizeSelect(pageSize, 'Тегов на странице');
    element.append(previous, number, next, size);

    const pager = paginate(pageSize, settings, draw, ({ page, pages }) => {
      number.textContent = `${page} / ${pages}`;
      previous.disabled = page === 1;
      next.disabled = page === pages;
    });
    previous.addEventListener('click', () => pager.goTo(settings.page - 1));
    next.addEventListener('click', () => pager.goTo(settings.page + 1));
    size.addEventListener('change', () => {
      const value = Number(size.value);
      if (!recordGridPageSizes.includes(value)) return;
      onPageSize(value);
      pager.setPageSize(value);
    });
    return { element, setRows: pager.setRows };
  }

  function recordGridPager(pageSize, settings, draw, onPageSize) {
    const element = el('nav', 'grid-pager');
    element.setAttribute('aria-label', 'Страницы таблицы');
    const range = el('span', 'grid-page-range');
    range.setAttribute('role', 'status');
    const actions = el('div', 'grid-pager-actions');
    const size = pageSizeSelect(pageSize, 'Строк на странице');
    const sizeLabel = el('label', 'grid-page-size-label', 'Строк на странице');
    sizeLabel.append(size);
    const controls = el('div', 'grid-page-controls');
    const numbers = el('div', 'grid-page-numbers');
    const format = new Intl.NumberFormat('ru');
    let pageCount = 1;

    function pageButton(symbol, label, destination) {
      const control = button('grid-page-button', symbol);
      control.setAttribute('aria-label', label);
      control.title = label;
      control.addEventListener('click', () => pager.goTo(destination()));
      return control;
    }

    const first = pageButton('«', 'Первая страница', () => 1);
    const previous = pageButton('‹', 'Предыдущая страница', () => settings.page - 1);
    const next = pageButton('›', 'Следующая страница', () => settings.page + 1);
    const last = pageButton('»', 'Последняя страница', () => pageCount);
    controls.append(first, previous, numbers, next, last);
    actions.append(sizeLabel, controls);
    element.append(range, actions);

    const pager = paginate(pageSize, settings, draw, ({ page, pages, start, end, count }) => {
      pageCount = pages;
      range.textContent = count ? `${format.format(start + 1)}–${format.format(end)} из ${format.format(count)}` : '0 из 0';
      const focus = numbers.contains(document.activeElement);
      first.disabled = previous.disabled = page === 1;
      next.disabled = last.disabled = page === pages;
      const current = el('input', 'field-control grid-page-number');
      bindPageNumber(current, pager.goTo);
      current.value = String(page);
      current.max = String(pages);
      current.readOnly = pages === 1;
      current.style.width = `max(1.9rem, ${String(page).length + 1.5}ch)`;
      current.setAttribute('aria-current', 'page');
      current.title = 'Введите номер страницы';

      const begin = Math.max(1, Math.min(page - 2, pages - 4));
      const pageWindow = Array.from({ length: Math.min(5, pages) }, (_, index) => begin + index);
      const visible = [...new Set([1, ...pageWindow, pages])];
      numbers.replaceChildren();
      visible.forEach((value, index) => {
        if (index && value - visible[index - 1] > 1) numbers.append(el('span', 'grid-page-gap', '…'));
        numbers.append(value === page ? current : pageButton(String(value), `Страница ${value}`, () => value));
      });
      if (focus) current.focus({ preventScroll: true });
    });

    size.addEventListener('change', () => {
      const value = Number(size.value);
      if (!recordGridPageSizes.includes(value)) return;
      onPageSize(value);
      pager.setPageSize(value);
    });
    return { element, setRows: pager.setRows };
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

  function addFilterRow(table, columns, filters) {
    const row = table.tHead.insertRow();
    row.className = 'column-filter-row';
    for (const field of columns) row.insertCell().append(filters.control(field));
  }

  function plainCollection(kind, caption, columns, items, readValue, onSelect, onApply) {
    const defaults = columns.map(({ key }) => key);
    const { columns: ordered, pageSize, filterTree } = columnDisplay.layout(kind, columns, defaults);
    const settings = tableState(kind);
    const filters = bindColumnFilters(columns, settings, items, (item, { key }) => readValue(item, key), () => {
      settings.page = 1;
      renderRows();
    });
    tableColumnFilters = filters;
    const pane = el('div', 'collection');
    const toolbar = el('div', 'table-toolbar');
    const count = el('span', 'table-caption');
    toolbar.append(count, columnSettingsButton({
      kind, caption, columns, defaults,
      renderPreview: (visible) => tablePreview(visible, filters.applyTo(items),
        (cell, item, { key }) => cell.append(String(readValue(item, key)))),
      onApply: (newPageSize) => {
        if (newPageSize !== pageSize) settings.page = 1;
        onApply();
      },
    }));
    pane.append(toolbar, filters.bar);
    const list = table(ordered.map(({ label }) => [label]), 'list-table collection-table');
    addFilterRow(list, ordered, filters);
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
          const value = String(readValue(item, key));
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
      projectTableRows(entries.get(selected), rows, filterTree && settings.filters.size > 0);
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
      if (!event.target.closest('button, details')) selectRecord(item, inDeviceCatalog);
    });
    const linkColumn = ordered.findIndex((field) => field.type !== 'endpoint-list');
    ordered.forEach((field, index) => {
      const cell = row.insertCell();
      let destination = cell;
      if (index === linkColumn) {
        const entry = link(item, inDeviceCatalog);
        entry.textContent = '';
        entry.setAttribute('aria-label', `Открыть ${title(item)}`);
        cell.append(entry);
        destination = entry;
      } else if (linkColumn === -1) {
        cell.append(link(item, inDeviceCatalog), ' ');
      }
      fillCollectionCell(destination, item, field, showReferenceNames);
    });
  }

  function endpointList(addresses) {
    const [first, ...others] = addresses;
    const address = el('span', 'table-endpoint', first ?? '—');
    if (!others.length) return address;

    const details = el('details', 'table-endpoints');
    const summary = el('summary');
    const count = el('span', 'tree-count table-endpoint-count', `+${others.length}`);
    summary.setAttribute('aria-label', `${first}. Резервных подключений — ${addresses.length}.`);
    summary.append(address, count);
    const list = el('ul');
    list.append(...others.map((endpoint) => el('li', 'table-endpoint', endpoint)));
    details.append(summary, list);
    return details;
  }

  function fillCollectionCell(destination, item, field, showReferenceNames) {
    const value = fieldValue(item, field);
    if (field.type === 'endpoint-list') {
      destination.append(endpointList(value));
      return;
    }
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
    if (field.type === 'endpoint-list') return value[0];
    if (Array.isArray(value)) return value.length;
    if (field.options || (showReferenceNames && field.lookup)) return formatted(field, value);
    if (typeof value === 'boolean') return Number(value);
    return value;
  }

  function compareValues(left, right, descending) {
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
    const inGeneral = Boolean(generalSection(scope));
    const inDeviceCatalog = scope === deviceCatalog || (selectedInDeviceCatalog && kind === 'tag');
    const isGrid = recordGridKinds.has(kind);
    let columns = fields[kind];
    if (kind === 'node') {
      const statuses = new Map(items.map((item) => [item.key, nodeDeviceStatus(item)]));
      columns = [
        ...columns.map((field) => {
          if (field.key === 'devices') return { ...field, label: 'Всего устройств' };
          if (field.key === 'reserveConnections') return {
            ...field, type: 'endpoint-list', description: 'Сортировка по первому резервному адресу.',
            readValue: (item) => [...related(item, field.key)]
              .sort((a, b) => state(a).orderNumber - state(b).orderNumber)
              .map((connection) => title(connection)),
          };
          return field;
        }),
        ...nodeStatusColumns.map((field) => ({ ...field, readValue: (item) => statuses.get(item.key)[field.key] })),
      ];
    }
    const defaults = listColumns[kind];
    const { columns: ordered, pageSize: initialPageSize, filterTree } = columnDisplay.layout(kind, columns, defaults);
    let pageSize = initialPageSize;
    const filters = bindColumnFilters(columns, settings, items, filterValue, () => refreshTable(true));
    tableColumnFilters = filters;
    const toolbar = el('div', 'table-toolbar');
    const caption = el('span', 'table-caption');
    toolbar.append(caption);
    const actions = el('div', 'table-actions');
    actions.append(columnSettingsButton({
      kind, caption: schema[kind].viewModel, columns, defaults, allowTreeSync: !inGeneral,
      renderPreview: (visible) => tablePreview(visible, sortedRows(visible),
        (cell, item, field) => fillCollectionCell(cell, item, field, scope.catalog), true),
      onApply: (newPageSize) => {
        if (newPageSize !== pageSize) settings.page = 1;
        refreshColumnLayout();
      },
    }));
    if (general.children.includes(scope) || kind === 'node' || (kind === 'device' && (scope.type === 'node' || scope.catalog))) {
      const add = button('button primary create-record', createLabels[kind].add ?? createTitle(kind));
      add.prepend(icon('plus'));
      add.addEventListener('click', () => openCreate(kind, kind === 'device' ? scope : undefined));
      actions.append(add);
    }
    toolbar.append(actions);
    const pane = el('div', 'collection');
    if (isGrid) pane.classList.add('record-grid');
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
      cell.replaceChildren(control);
      control.addEventListener('click', () => {
        settings.descending = settings.sortKey === field.key && !settings.descending;
        settings.sortKey = field.key;
        renderRows(true);
      });
      return { cell, marker, field };
    });
    addFilterRow(list, ordered, filters);
    const body = list.createTBody();
    const scroll = el('div', 'collection-scroll');
    const draw = (page) => {
      body.replaceChildren();
      page.forEach((item) => collectionRow(body, item, ordered, scope.catalog, inDeviceCatalog));
      if (isGrid) scroll.scrollTop = 0;
    };
    scroll.append(list);
    const empty = el('p', 'empty', items.length ? 'В этой таблице совпадений нет.' : 'В этом разделе пока пусто.');
    const pager = isGrid ? recordGridPager(pageSize, settings, draw, (size) => {
      pageSize = size;
      columnDisplay.setPageSize(kind, columns, defaults, size);
    }) : tablePager(pageSize, settings, draw);
    let emptyNotice = empty;
    if (isGrid) {
      const frame = el('div', 'record-grid-frame');
      list.classList.add('record-grid-table');
      scroll.setAttribute('role', 'region');
      scroll.setAttribute('aria-label', 'Данные таблицы');
      scroll.tabIndex = 0;
      const tableFoot = list.createTFoot();
      emptyNotice = tableFoot.insertRow();
      const message = emptyNotice.insertCell();
      message.colSpan = ordered.length;
      message.append(empty);
      const filler = tableFoot.insertRow();
      filler.className = 'record-grid-fill';
      filler.setAttribute('aria-hidden', 'true');
      ordered.forEach(() => filler.insertCell());
      const measured = [list.tHead, body, emptyNotice];
      gridResizeObserver = new ResizeObserver(() => {
        const used = measured.reduce((height, part) => height + part.getBoundingClientRect().height, 0);
        const height = Math.max(0, Math.floor(scroll.clientHeight - used));
        filler.style.height = `${height}px`;
      });
      [scroll, ...measured].forEach((part) => gridResizeObserver.observe(part));
      frame.append(scroll, pager.element);
      pane.append(frame);
    } else pane.append(pager.element, scroll, empty);

    let matches = null;
    let appliedQuery = settings.query ?? '';
    const filteredItems = () => {
      const filterScope = inDeviceCatalog && searchMatches?.has(deviceCatalog.key) ? deviceCatalog : scope;
      return filters.applyTo(inGeneral ? items : filterCollection(items, filterScope));
    };
    const candidates = () => filteredItems().map((item) => [item.key, columns.flatMap((field) => {
      const value = fieldValue(item, field);
      if (field.type === 'endpoint-list') return value;
      const display = formatted(field, value);
      if (value == null || Array.isArray(value)) return [display];
      return [display, String(value)];
    })]);

    function sortedRows(visible) {
      const rows = filteredItems().filter((item) => !matches || matches.has(item.key));
      const sortField = visible.find((field) => field.key === settings.sortKey);
      if (sortField) {
        const keys = new Map(rows.map((item) => [item.key, sortValue(item, sortField, scope.catalog)]));
        rows.sort((a, b) => compareValues(keys.get(a.key), keys.get(b.key), settings.descending));
      }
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
      emptyNotice.hidden = Boolean(rows.length);
      if (!inGeneral) {
        projectTableRows(scope, rows, filterTree && (settings.filters.size > 0 || matches !== null),
          filterTree && ordered.some(({ key }) => key === settings.sortKey));
      }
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
      return (recordTypes.get(field.lookup) ?? []).map((item) => [item.data.id, referenceLabel(item)]);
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

  function reserveDraft(reserves) {
    const section = el('section', 'reserve-draft');
    const heading = el('div', 'table-toolbar reserve-draft-heading');
    const title = el('h2', '', 'Резервные подключения');
    const count = el('span', 'tree-count');
    count.setAttribute('role', 'status');
    count.setAttribute('aria-label', 'Количество резервных подключений');
    title.append(count);
    const label = el('div');
    label.append(title, el('p', 'field-hint', 'По желанию'));
    const add = button('button', 'Добавить подключение');
    add.prepend(icon('plus'));
    heading.append(label, add);

    const reserveFields = fields.reserve.filter(({ key }) => key === 'address' || key === 'port');
    const list = table([['Порядок'], ...reserveFields.map(({ label }) => [label]), ['']], 'reserve-draft-table');
    const body = list.createTBody();
    section.append(heading, list);
    let dragged;
    let dropRow;

    function clearDrop() {
      dropRow?.removeAttribute('data-drop');
      dropRow = undefined;
    }

    function move(from, to) {
      if (from === to || to < 0 || to >= reserves.length) return;
      const [reserve] = reserves.splice(from, 1);
      reserves.splice(to, 0, reserve);
      render();
      const row = body.rows[to];
      const grip = row.querySelector('.reserve-draft-grip');
      (grip.offsetParent ? grip : row.querySelector('.reserve-draft-step:not(:disabled)'))?.focus();
    }

    function render() {
      count.textContent = String(reserves.length);
      list.hidden = reserves.length === 0;
      body.replaceChildren();
      reserves.forEach((reserve, index) => {
        const order = index + 1;
        const row = body.insertRow();
        const position = el('div', 'reserve-draft-order');
        const grip = button('reserve-draft-action reserve-draft-grip', '');
        grip.append(icon('grip'));
        grip.draggable = true;
        grip.title = 'Перетащи или используй Alt + ↑/↓';
        grip.setAttribute('aria-label', `Переместить подключение ${order}`);
        grip.setAttribute('aria-keyshortcuts', 'Alt+ArrowUp Alt+ArrowDown');
        grip.addEventListener('keydown', (event) => {
          if (!event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
          event.preventDefault();
          move(index, index + (event.key === 'ArrowUp' ? -1 : 1));
        });
        grip.addEventListener('dragstart', (event) => {
          dragged = reserve;
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData('text/plain', reserve.id);
        });
        grip.addEventListener('dragend', () => {
          dragged = undefined;
          clearDrop();
        });
        const dropAfter = (event) => {
          const rect = row.getBoundingClientRect();
          return event.clientY > rect.top + rect.height / 2;
        };
        row.addEventListener('dragover', (event) => {
          if (!dragged || dragged === reserve) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = 'move';
          if (dropRow !== row) clearDrop();
          dropRow = row;
          row.dataset.drop = dropAfter(event) ? 'after' : 'before';
        });
        row.addEventListener('dragleave', (event) => {
          if (row === dropRow && (!(event.relatedTarget instanceof Node) || !row.contains(event.relatedTarget))) clearDrop();
        });
        row.addEventListener('drop', (event) => {
          if (!dragged || dragged === reserve) return;
          event.preventDefault();
          const from = reserves.indexOf(dragged);
          const to = index + Number(dropAfter(event)) - Number(from < index);
          dragged = undefined;
          clearDrop();
          move(from, to);
        });

        position.append(grip, el('span', '', order));
        for (const [direction, arrow, action] of [[-1, '↑', 'выше'], [1, '↓', 'ниже']]) {
          const step = button('reserve-draft-action reserve-draft-step', arrow);
          step.setAttribute('aria-label', `Переместить подключение ${order} ${action}`);
          step.disabled = index + direction < 0 || index + direction >= reserves.length;
          step.addEventListener('click', () => move(index, index + direction));
          position.append(step);
        }
        row.insertCell().append(position);

        for (const { key, label, min, max } of reserveFields) {
          const control = el('input', 'field-control');
          const error = el('p', 'field-error');
          const isPort = key === 'port';
          error.id = `reserve-${reserve.id}-${key}-error`;
          error.hidden = true;
          control.type = isPort ? 'number' : 'text';
          control.value = reserve[key];
          control.required = true;
          control.setAttribute('aria-label', `${label} подключения ${order}`);
          control.setAttribute('aria-describedby', error.id);
          if (isPort) {
            control.min = String(min);
            control.max = String(max);
          } else {
            control.pattern = '.*\\S.*';
            control.placeholder = 'IP или имя';
          }
          control.addEventListener('input', () => {
            reserve[key] = control.value;
            control.removeAttribute('aria-invalid');
            error.hidden = true;
          });
          control.addEventListener('invalid', () => {
            control.setAttribute('aria-invalid', 'true');
            error.textContent = isPort ? `Введите целый порт от ${min} до ${max}.` : 'Введите адрес подключения.';
            error.hidden = false;
          });
          row.insertCell().append(control, error);
        }

        const remove = button('reserve-draft-action reserve-draft-remove', '');
        remove.append(icon('trash'));
        remove.title = `Удалить подключение ${order}`;
        remove.setAttribute('aria-label', remove.title);
        remove.addEventListener('click', () => {
          reserves.splice(index, 1);
          render();
          (body.rows[Math.min(index, reserves.length - 1)]?.querySelector('.reserve-draft-remove') ?? add).focus();
        });
        row.insertCell().append(remove);
      });
    }

    add.addEventListener('click', () => {
      reserves.push({ id: crypto.randomUUID(), address: '', port: createDefaults.node().port });
      render();
      body.lastElementChild.querySelector('input').focus();
    });
    render();
    return section;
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
    const connected = item.type === 'node' ? nodeDeviceStatus(item).connected : deviceIsConnected(item);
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
    if (creating && item.type === 'node') pane.append(reserveDraft(item.reserveConnections));
    return pane;
  }

  function renderDetail(item, revealKey) {
    if (item.type === 'section') {
      const isGeneral = general.children.includes(item);
      viewsNav.hidden = !isGeneral;
      viewsNav.replaceChildren(...(isGeneral ? general.children.map((section) => {
        const tab = button('view-button', title(section));
        tab.setAttribute('aria-pressed', String(section === item));
        tab.addEventListener('click', () => {
          selectRecord(section);
          viewsNav.querySelector('[aria-pressed="true"]')?.focus();
        });
        return tab;
      }) : []));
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
    gridResizeObserver?.disconnect();
    gridResizeObserver = undefined;
    tableSearch?.dispose();
    tableSearch = undefined;
    tableColumnFilters?.dispose();
    tableColumnFilters = undefined;
    refreshTable = undefined;
    const previousTreeFilter = tableTreeFilter;
    const origin = entries.get(selected);
    const item = creation?.item ?? origin;
    const currentGeneralSection = generalSection(origin);
    const onGeneralTable = currentGeneralSection === item;
    if (item.type !== 'tag' || !tableTreeFilter?.matches.has(item.key)) tableTreeFilter = undefined;
    const crumbs = document.getElementById('breadcrumbs');
    const statuses = document.getElementById('record-statuses');
    const path = selectedPath(origin);
    recordHeader.classList.toggle('agent-panel-header', Boolean(currentGeneralSection));
    viewsNav.classList.toggle('general-views', onGeneralTable);
    crumbs.replaceChildren();
    if (currentGeneralSection) crumbs.append(el('span', '', 'Modbus TCP'));
    if (!onGeneralTable) {
      (path.length > 1 ? path.slice(1) : path).forEach((part, index, list) => {
        if (index || currentGeneralSection) crumbs.append(el('span', '', '/'));
        crumbs.append(part === list.at(-1) ? el('span', '', title(part)) : link(part, selectedInDeviceCatalog));
      });
    }
    if (creation) {
      crumbs.append(el('span', '', '/'), el('span', '', createTitle(item.type)));
      viewsNav.hidden = true;
      viewsNav.replaceChildren();
    }
    document.getElementById('record-title').textContent = creation ? createTitle(item.type) : title(onGeneralTable ? general : item);
    document.getElementById('record-kind').textContent = creation || item.type === 'section' ? '' : metadata[item.type].label;
    statuses.replaceChildren(...(!creation && ['node', 'device'].includes(item.type) ? badges(item) : []));
    if (currentGeneralSection) {
      const close = button('button', 'Закрыть');
      close.addEventListener('click', () => {
        const previous = lastEndpointSelection;
        selectRecord(previous?.item ?? entries.get('nodes'), previous?.inDeviceCatalog, previous?.view);
      });
      statuses.append(close);
    }
    binding = new Map();
    content.replaceChildren(creation ? renderFields(item, true) : renderDetail(item, revealKey));
    if (previousTreeFilter && !tableTreeFilter) renderTree();
    content.scrollTop = 0;
    const editable = Boolean(creation) || (item.type !== 'section' && selectedView === 'fields');
    document.getElementById('editor-footer').hidden = !editable;
    saveButton.textContent = creation ? createLabels[item.type].submit ?? 'Создать' : 'Сохранить';
    if (editable) refreshEditor(item);
  }

  function validateDraft(item) {
    let firstInvalid;
    for (const [key, { field, control, error }] of binding) {
      if (control.disabled) continue;
      const value = values(item)[key];
      const duplicateCode = key === 'code' && (recordTypes.get(item.type) ?? []).some(
        (record) => record !== item && state(record).code === value,
      );
      if (!duplicateCode && control.validity.valid && !(field.required && !String(value ?? '').trim())) continue;
      const message = duplicateCode ? 'Этот код уже используется'
        : control.validity.rangeUnderflow ? `Минимальное значение — ${control.min}`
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
      const invalidReserves = content.querySelectorAll('.reserve-draft input:invalid');
      if (invalidReserves.length) {
        invalidReserves.forEach((control) => control.checkValidity());
        invalidReserves[0].focus();
        return;
      }
      const reserveConnections = item.reserveConnections?.map(({ id, address, port }, index) => ({
        id, address: address.trim(), port: String(Number(port)), nodeId: item.key, orderNumber: index + 1,
      }));
      const created = registerCreated(item.type, values(item), reserveConnections);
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
      const retained = persistCreated(created, reserveConnections);
      persist();
      if (!generalSection(created)) search.clear();
      renderTree();
      renderRecord(created.key);
      const message = createLabels[created.type].saved;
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
    relationIndexes.clear();
    if (item.type === 'tag') tableTreeFilter = undefined;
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

  generalLink.addEventListener('click', () => {
    selectRecord(generalSection(entries.get(selected)) ?? general.children[0]);
  });
  const agentChoices = document.querySelectorAll('#agent-switcher [data-agent]');
  const modbusNavigation = document.getElementById('modbus-navigation');
  const modbusPanel = document.getElementById('modbus-panel');
  const opcuaPanel = document.getElementById('opcua-panel');
  for (const choice of agentChoices) {
    choice.addEventListener('click', () => {
      for (const option of agentChoices) option.setAttribute('aria-pressed', String(option === choice));
      const isModbus = choice.dataset.agent === 'modbus';
      modbusNavigation.hidden = modbusPanel.hidden = !isModbus;
      opcuaPanel.hidden = isModbus;
    });
  }

  document.querySelectorAll('[data-icon]').forEach((node) => drawIcon(node, node.dataset.icon));
  const search = connectSearch(document.getElementById('tree-search'), searchCandidates, applySearch);
  renderTree();
  renderRecord();
})();
