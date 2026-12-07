function filterOptions(field) {
  return field.options ?? (field.type === 'boolean' ? [[true, 'Да'], [false, 'Нет']] : undefined);
}

function isRange(field) {
  return ['integer', 'number', 'array'].includes(field.type) || field.key === 'port';
}

function matchesFilter(value, rule) {
  if (rule.type === 'range') {
    if (value == null || value === '') return false;
    const number = Array.isArray(value) ? value.length : Number(value);
    return Number.isFinite(number) && (rule.min == null || number >= rule.min) && (rule.max == null || number <= rule.max);
  }
  const values = Array.isArray(value) ? value : [value];
  if (rule.type === 'choice') return values.some((entry) => String(entry) === rule.value);
  return values.some((entry) => String(entry ?? '').toLowerCase().includes(rule.query));
}

function describeFilter(field, rule) {
  if (rule.type === 'choice') return filterOptions(field).find(([value]) => String(value) === rule.value)?.[1];
  if (rule.type === 'text') return rule.text;
  if (rule.min === rule.max) return String(rule.min);
  if (rule.min == null) return `≤ ${rule.max}`;
  if (rule.max == null) return `≥ ${rule.min}`;
  return `${rule.min}–${rule.max}`;
}

export default function connectColumnFilters(dialog, el, button, icon) {
  const form = dialog.querySelector('form');
  const title = document.getElementById('column-filter-title');
  const controls = document.getElementById('column-filter-fields');
  const error = document.getElementById('column-filter-error');
  const clear = document.getElementById('column-filter-clear');
  let editing;

  function labeledControl(label, control) {
    const wrapper = el('label', '', label);
    wrapper.append(control);
    controls.append(wrapper);
  }

  function open(field, rule, onApply) {
    title.textContent = `Фильтр по полю «${field.label}»`;
    error.textContent = '';
    controls.replaceChildren();
    clear.hidden = !rule;
    const options = filterOptions(field);
    if (options) {
      const select = el('select', 'field-control');
      select.append(new Option('Все значения', ''), ...options.map(([value, label]) => new Option(label, String(value))));
      select.value = rule?.value ?? '';
      labeledControl('Значение', select);
      editing = { type: 'choice', inputs: [select], onApply };
    } else if (isRange(field)) {
      const inputs = [['От', rule?.min], ['До', rule?.max]].map(([label, value]) => {
        const input = el('input', 'field-control');
        input.type = 'number';
        input.step = field.type === 'number' ? 'any' : '1';
        input.value = value ?? '';
        labeledControl(field.unit ? `${label}, ${field.unit}` : label, input);
        return input;
      });
      editing = { type: 'range', inputs, onApply };
    } else {
      const input = el('input', 'field-control');
      input.type = 'text';
      input.maxLength = 200;
      input.value = rule?.text ?? '';
      labeledControl(field.lookup ? 'Имя или идентификатор содержит' : 'Содержит', input);
      editing = { type: 'text', inputs: [input], onApply };
    }
    dialog.showModal();
    editing.inputs[0].focus();
  }

  function commit(rule) {
    const { onApply } = editing;
    dialog.close();
    onApply(rule);
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!editing) return;
    const { type, inputs } = editing;
    const [input] = inputs;
    if (type === 'choice') {
      commit(input.value ? { type, value: input.value } : undefined);
    } else if (type === 'range') {
      const [min, max] = inputs.map((control) => control.value === '' ? undefined : control.valueAsNumber);
      if (min != null && max != null && min > max) {
        error.textContent = 'Значение «До» должно быть не меньше значения «От».';
        inputs[1].focus();
        return;
      }
      commit(min != null || max != null ? { type, min, max } : undefined);
    } else {
      const text = input.value.trim();
      commit(text ? { type, text, query: text.toLowerCase() } : undefined);
    }
  });
  controls.addEventListener('input', () => { error.textContent = ''; });
  clear.addEventListener('click', () => commit(undefined));
  document.getElementById('column-filter-cancel').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => { if (!dialog.open) editing = undefined; });

  return function bindColumnFilters(columns, settings, valueOf, onChange) {
    const rules = settings.filters ??= new Map();
    const bar = el('div', 'collection-filters');
    bar.setAttribute('role', 'group');
    bar.setAttribute('aria-label', 'Активные фильтры столбцов');
    const reset = button('button', 'Сбросить фильтры');
    const headerButtons = new Map();
    const chips = new Map();
    let active = [];

    function configure(field) {
      open(field, rules.get(field.key), (rule) => {
        if (rule) rules.set(field.key, rule);
        else rules.delete(field.key);
        update();
        onChange();
        const focus = headerButtons.get(field.key) ?? chips.get(field.key) ?? (bar.hidden ? headerButtons.values().next().value : reset);
        focus?.focus({ preventScroll: true });
      });
    }

    function update() {
      active = columns.filter(({ key }) => rules.has(key));
      chips.clear();
      for (const field of active) {
        const chip = button('button column-filter-chip', `${field.label} — ${describeFilter(field, rules.get(field.key))}`);
        chip.setAttribute('aria-haspopup', 'dialog');
        chip.addEventListener('click', () => configure(field));
        chips.set(field.key, chip);
      }
      for (const [key, control] of headerButtons) control.toggleAttribute('data-active', rules.has(key));
      bar.replaceChildren(...chips.values(), reset);
      bar.hidden = !active.length;
    }

    function control(field) {
      const trigger = button('column-filter-button', 'Фильтр');
      trigger.prepend(icon('filter'));
      trigger.setAttribute('aria-label', `Фильтр по полю ${field.label}`);
      trigger.setAttribute('aria-haspopup', 'dialog');
      trigger.setAttribute('aria-controls', dialog.id);
      trigger.toggleAttribute('data-active', rules.has(field.key));
      trigger.addEventListener('click', () => configure(field));
      headerButtons.set(field.key, trigger);
      return trigger;
    }

    reset.addEventListener('click', () => {
      rules.clear();
      update();
      onChange();
      headerButtons.values().next().value?.focus({ preventScroll: true });
    });
    update();

    function applyTo(items) {
      if (!active.length) return items;
      return items.filter((item) => active.every((field) => matchesFilter(valueOf(item, field), rules.get(field.key))));
    }

    return { bar, control, applyTo };
  };
}
