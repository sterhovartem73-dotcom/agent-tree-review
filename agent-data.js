import schema from './agent-schema.js?v=e6bf1e61f14d8a7f';

const agentPrototypeModel = (() => {
  let serial = 0;
  const section = (key, title, icon, children, listType) => ({ key, title, icon, type: 'section', children, listType });
  const catalog = (key, title, icon, listType) => ({ ...section(key, title, icon, [], listType), catalog: true });
  const record = (key, type, data, children = [], connected = false) => ({
    key, type, data: { id: `30000000-0000-4000-8000-${String(++serial).padStart(12, '0')}`, ...data }, children, connected,
  });

  const scheme = record('bytes-default', 'bytes', {
    name: '1_0_3_2', comment: 'Стандартная схема стенда', code: 1,
    uint16: '1_0', uint32: '1_0_3_2', float: '1_0_3_2', double: '1_0_3_2_5_4_7_6', string: '0_1',
  });
  const area = record('area1', 'area', { name: 'area1', description: 'Демонстрационная область', code: 1 });

  function tag(key, name, address, data = {}) {
    return record(key, 'tag', {
      name, comment: '', active: true, address, type: 6, publishName: name,
      useDeviceOrderBytes: true, orderBytesId: scheme.data.id, areaInfoId: area.data.id,
      recalc: false, factor: 1, offset: 0, convertBeforeRecalcForRead: true, convertBeforeRecalcForWrite: false,
      hasWriteRegister: false, writeRegisterAddress: 0, readAfterWrite: false,
      isBit: false, bitIndex: 0, useOutputType: false, outputType: 6, roundingAccuracy: 2,
      badConnectionDefaultValue: 0, ...data,
    });
  }

  function deviceData(name, address, comment = '') {
    return {
      name, comment, active: true, autoStart: true, address,
      orderBytesId: scheme.data.id, modbusReadFunction: 0, maxRegistersRequest: 123,
      pollPeriod: 1000, pollPeriodMode: 0, addressesBeforeDelay: 0, blocksCreationAlgorithm: 0,
      parallelClients: 1, pollDeactivatedTags: false, reconnectInterval: 1000, reconnectTimeout: 5000,
      readTimeout: 2000, writeTimeout: 2000, retryError: 3, retryWriteError: 3,
    };
  }

  function device(key, address, comment, tags, connected = false) {
    return record(key, 'device', deviceData(key, address, comment), tags, connected);
  }

  function nodeData(name, address) {
    return {
      name, comment: '', active: true, address, port: '502',
      autoStart: true, disconnectEveryPoll: false, reconnectAttempts: 3,
      connectToDefaultAddressIfAvailable: false, defaultAddressAvailableDelay: 0,
    };
  }

  const sampleTagNames = ['xAlarm1', 'xKSV1', 'xKSV2'];
  const sampleTag = (key, name, address) => tag(key, name, address, { type: 1, outputType: 1 });
  const device01Tags = sampleTagNames.map((name, index) => sampleTag(name, name, 10 + index));
  const device01 = device('device01', 246, 'Счётчик насосной станции', device01Tags);
  const device02 = device('device02', 2, 'Контроллер насоса', [sampleTag('device02-xAlarm1', 'xAlarm1', 30)]);
  const device03 = device('device03', 1, 'Демонстрационный контроллер', [sampleTag('device03-xAlarm1', 'xAlarm1', 41)], true);
  const reserve = record('reserve4', 'reserve', { address: '198.51.100.14', port: '502', orderNumber: 1 });
  const nodeEntries = [4, 1, 2, 3, 5, 6, 7, 8].map((number) => {
    const children = number === 4 ? [device01, device02] : [];
    if (number === 1) children.push(device03);
    children.push(section(`reserves${number}`, 'Резервные подключения', 'folder', number === 4 ? [reserve] : [], 'reserve'));
    return record(`node${number}`, 'node', nodeData(`node${number}`, `192.0.2.${10 + number}`), children);
  });
  const group = record('group-pump', 'group', { name: 'Датчики станции', routingKey: 'demo.station', pollPeriod: 1000 });
  group.children.push(...device01Tags.slice(0, 2).map((item) => record(`group-${item.key}`, 'membership', {
    tagId: item.data.id, groupQueryId: group.data.id,
  })));
  for (const [item, firstAddress] of [[device02, 30], [device03, 41]]) {
    item.children.push(...sampleTagNames.slice(1).map((name, index) => sampleTag(`${item.key}-${name}`, name, firstAddress + index + 1)));
  }
  const sequentialBytes = record('bytes-sequential', 'bytes', {
    name: '0_1_2_3', comment: 'Демонстрационная схема без перестановки байтов', code: 2,
    uint16: '0_1', uint32: '0_1_2_3', float: '0_1_2_3', double: '0_1_2_3_4_5_6_7', string: '0_1',
  });
  for (const [node, address, port, orderNumber] of [
    [4, '198.51.100.114', '502', 2],
    [4, '203.0.113.14', '1502', 3],
    [5, '203.0.113.15', '502', 1],
  ]) {
    const owner = nodeEntries.find((item) => item.key === `node${node}`);
    const reserves = owner.children.find((item) => item.listType === 'reserve');
    reserves.children.push(record(`reserve${node}-${orderNumber}`, 'reserve', { address, port, orderNumber }));
  }
  const root = section('all', 'Возможные эндпоинты', 'tree', [
    section('nodes', 'Узлы', 'folder', nodeEntries, 'node'),
    catalog('endpoint-device', 'Устройства', 'device', 'device'),
    catalog('endpoint-tag', 'Теги', 'tag', 'tag'),
    section('groups', 'Группы тегов', 'folder', [group], 'group'),
  ]);
  const general = section('general', 'Общие настройки', undefined, [
    section('areas', 'Области', 'area', [area], 'area'),
    section('schemes', 'Порядок байт', 'layers', [scheme, sequentialBytes], 'bytes'),
    section('page-sizes', 'Строк на странице', 'settings', []),
  ]);

  for (let number = 1; number <= 100; number++) {
    const name = `demoTag${String(number).padStart(3, '0')}`;
    device01.children.push(sampleTag(name, name, 1000 + number));
  }

  const entries = new Map();
  const parents = new Map();
  function index(item, parent) {
    entries.set(item.key, item);
    if (parent) parents.set(item.key, parent.key);
    if (parent?.type === 'node' && item.type === 'device') item.data.nodeId = parent.data.id;
    if (parent?.type === 'device' && item.type === 'tag') item.data.deviceId = parent.data.id;
    if (item.type === 'reserve') item.data.nodeId = entries.get(parents.get(parent.key)).data.id;
    item.children.forEach((child) => index(child, item));
  }
  index(root);
  index(general);

  const labels = {
    id: 'Идентификатор', name: 'Название', comment: 'Комментарий', description: 'Описание', active: 'Активен',
    address: 'Адрес', port: 'Порт', disconnectEveryPoll: 'Отключаться после каждого опроса', autoStart: 'Автозапуск',
    devices: 'Устройства', reserveConnections: 'Резервные подключения', reconnectAttempts: 'Попыток переподключения',
    connectToDefaultAddressIfAvailable: 'Возвращаться к основному адресу', defaultAddressAvailableDelay: 'Задержка возврата к основному адресу',
    nodeId: 'Узел', deviceId: 'Устройство', reconnectInterval: 'Интервал переподключения', reconnectTimeout: 'Таймаут переподключения',
    readTimeout: 'Таймаут чтения', writeTimeout: 'Таймаут записи', retryError: 'Повторов при ошибке чтения',
    retryWriteError: 'Повторов при ошибке записи', pollPeriod: 'Период опроса', pollPeriodMode: 'Режим паузы',
    addressesBeforeDelay: 'Адресов до паузы', maxRegistersRequest: 'Макс. регистров за запрос', orderBytesId: 'Порядок байт',
    pollDeactivatedTags: 'Опрашивать неактивные теги', tags: 'Теги', blocksCreationAlgorithm: 'Алгоритм формирования блоков',
    parallelClients: 'Параллельных клиентов', modbusReadFunction: 'Функция чтения регистров', type: 'Тип данных',
    publishName: 'Имя для публикации', recalc: 'Пересчёт', factor: 'Коэффициент', offset: 'Смещение',
    useDeviceOrderBytes: 'Использовать порядок байт устройства', hasWriteRegister: 'Отдельный регистр записи',
    writeRegisterAddress: 'Адрес регистра записи', isBit: 'Обрабатывать как бит', bitIndex: 'Индекс бита',
    readAfterWrite: 'Читать после записи', areaInfoId: 'Область', outputType: 'Тип вывода', useOutputType: 'Использовать тип вывода',
    roundingAccuracy: 'Точность округления', convertBeforeRecalcForRead: 'Конвертировать перед пересчётом при чтении',
    convertBeforeRecalcForWrite: 'Конвертировать перед пересчётом при записи', badConnectionDefaultValue: 'При обрыве связи',
    uint16: 'UInt16', uint32: 'UInt32', float: 'Float', double: 'Double', string: 'String', code: 'Код',
    orderNumber: 'Порядок', routingKey: 'Ключ маршрутизации', tagsInGroupQueries: 'Связи с тегами',
    tagId: 'Тег', groupQueryId: 'Группа тегов', tagName: 'Название тега',
  };
  const lookup = {
    nodeId: 'node', deviceId: 'device', orderBytesId: 'bytes', areaInfoId: 'area', tagId: 'tag', groupQueryId: 'group',
  };
  const relationships = {
    node: { devices: ['device', 'nodeId'], reserveConnections: ['reserve', 'nodeId'] },
    device: { tags: ['tag', 'deviceId'] },
    bytes: { tags: ['tag', 'orderBytesId'], devices: ['device', 'orderBytesId'] },
    area: { tags: ['tag', 'areaInfoId'] },
    group: { tagsInGroupQueries: ['membership', 'groupQueryId'] },
  };
  const nodeStatusColumns = [
    { key: 'connected', label: 'Связь узла', type: 'boolean', options: [[true, 'На связи'], [false, 'Не на связи']],
      description: 'Узел активен и хотя бы одно его устройство на связи.' },
    { key: 'workingDeviceCount', label: 'На связи', type: 'integer', computed: true,
      description: 'Устройства, которые сейчас на связи.' },
    { key: 'notWorkingDeviceCount', label: 'Не на связи', type: 'integer', computed: true,
      description: 'Устройства без связи и устройства с выключенным опросом.' },
  ];
  const listColumns = {
    node: ['name', 'address', 'port', 'active', 'connected', 'devices', 'workingDeviceCount', 'notWorkingDeviceCount', 'reserveConnections', 'id'],
    device: ['name', 'address', 'active', 'tags', 'pollPeriod', 'id', 'nodeId'],
    tag: ['name', 'publishName', 'address', 'type', 'active', 'deviceId', 'id'],
    reserve: ['address', 'port', 'orderNumber', 'nodeId', 'id'],
    bytes: ['name', 'code', 'uint16', 'uint32', 'float', 'double', 'string', 'id'],
    area: ['name', 'code', 'description'],
    group: ['name', 'routingKey', 'pollPeriod', 'tagsInGroupQueries', 'id'],
    membership: ['tagName', 'tagId', 'groupQueryId', 'id'],
  };
  const durationFields = ['defaultAddressAvailableDelay', 'reconnectInterval', 'reconnectTimeout', 'readTimeout', 'writeTimeout', 'pollPeriod'];
  const constraints = {
    name: { required: true, maxLength: 255 },
    port: { min: 1, max: 65535 },
    reconnectInterval: { min: 100 },
    reconnectTimeout: { min: 100 },
    readTimeout: { min: 100 },
    writeTimeout: { min: 100 },
    addressesBeforeDelay: { min: 1, when: (d) => d.pollPeriodMode === 1, hint: 'Доступно в режиме AfterXAddresses' },
    maxRegistersRequest: { min: 1, max: (d) => d.modbusReadFunction === 1 ? 712 : 123 },
    parallelClients: { min: 1, max: 100 },
    factor: { when: (d) => d.recalc },
    offset: { when: (d) => d.recalc },
    writeRegisterAddress: { when: (d) => d.hasWriteRegister },
    bitIndex: { max: 63, when: (d) => d.isBit },
    outputType: { when: (d) => d.useOutputType },
    roundingAccuracy: { max: 7 },
    orderNumber: { min: 1 },
    publishName: { pattern: '[^:]*', hint: 'Символ «:» запрещён' },
  };
  const overrides = {
    node: { address: { label: 'Адрес узла', required: true } },
    device: { address: { label: 'Modbus Unit ID', min: 1, max: 255 }, name: { maxLength: 30 } },
    tag: {
      address: { label: 'Адрес регистра' },
      orderBytesId: { when: (d) => !d.useDeviceOrderBytes, hint: 'Используется порядок байт устройства' },
    },
    reserve: { address: { required: true } },
  };
  const metadata = {
    section: { label: 'Раздел' },
    membership: { label: 'Тег группы', icon: 'tag' },
    node: { label: 'Узел', icon: 'node' },
    device: { label: 'Устройство', icon: 'device' },
    tag: { label: 'Тег', icon: 'tag' },
    reserve: { label: 'Резервное подключение', icon: 'node' },
    bytes: { label: 'Порядок байт', icon: 'layers' },
    area: { label: 'Область', icon: 'area' },
    group: { label: 'Группа тегов', icon: 'folder' },
  };
  const fields = Object.fromEntries(Object.entries(schema).map(([kind, contract]) => [kind, contract.fields.map((field) => {
    const { key, type } = field;
    return {
      ...field,
      label: labels[key],
      writable: contract.writable.includes(key),
      lookup: lookup[key],
      unit: durationFields.includes(key) ? 'мс' : undefined,
      min: type === 'integer' && key !== 'code' ? 0 : undefined,
      ...constraints[key],
      ...overrides[kind]?.[key],
    };
  })]));

  const createDefaults = {
    node: () => nodeData('', ''),
    device: (nodeId = '') => ({ ...deviceData('', 1), nodeId }),
    area: () => ({ name: '', description: '', code: null }),
    bytes: () => ({
      name: '', comment: '', code: null, uint16: '0_1', uint32: '0_1_2_3',
      float: '0_1_2_3', double: '0_1_2_3_4_5_6_7', string: '0_1',
    }),
  };

  return { root, general, entries, parents, metadata, fields, schema, relationships, listColumns, nodeStatusColumns, createDefaults };
})();

export default agentPrototypeModel;
