import { runRegexSearch } from './agent-search.js?v=e6bf1e61f14d8a7f';

function filterOptions(field) {
  return field.options ?? (field.type === 'boolean' ? [[true, 'Да'], [false, 'Нет']] : undefined);
}

function isRange(field) {
  return ['integer', 'number', 'array'].includes(field.type) || field.key === 'port';
}

function parseRange(text, allowDecimal) {
  const number = allowDecimal ? '[+-]?(?:\\d+(?:[.,]\\d+)?|[.,]\\d+)' : '[+-]?\\d+';
  const bounds = text.match(new RegExp('^(' + number + ')(?:\\s*[-–—]\\s*(' + number + '))?$'));
  const bound = text.match(new RegExp('^(>=|<=|≥|≤)\\s*(' + number + ')$'));
  const toNumber = (value) => Number(value.replace(',', '.'));
  if (bounds) {
    const min = toNumber(bounds[1]);
    const max = bounds[2] ? toNumber(bounds[2]) : min;
    if (!Number.isFinite(min) || !Number.isFinite(max)) return { error: 'Слишком большое число.' };
    if (min > max) return { error: 'Укажи меньшую границу первой.' };
    return { type: 'range', text, min, max };
  }
  if (bound) {
    const limit = toNumber(bound[2]);
    if (!Number.isFinite(limit)) return { error: 'Слишком большое число.' };
    if (bound[1] === '>=' || bound[1] === '≥') return { type: 'range', text, min: limit };
    return { type: 'range', text, max: limit };
  }
  return { error: 'Введи число или диапазон, например 1-3.' };
}

function matchesFilter(item, field, rule, valueOf) {
  if (rule.type === 'text') return rule.matches.has(item.key);
  const value = valueOf(item, field);
  if (rule.type === 'choice') {
    const values = Array.isArray(value) ? value : [value];
    return values.some((entry) => String(entry) === rule.value);
  }
  if (value == null || value === '') return false;
  const number = Array.isArray(value) ? value.length : Number(value);
  return Number.isFinite(number) && (rule.min == null || number >= rule.min) && (rule.max == null || number <= rule.max);
}

function describeFilter(field, rule) {
  if (rule.type !== 'choice') return rule.text;
  return filterOptions(field).find(([value]) => String(value) === rule.value)?.[1];
}

export default function connectColumnFilters(el, button) {
  return function bindColumnFilters(columns, settings, items, valueOf, onChange) {
    const rules = settings.filters ??= new Map();
    const bar = el('div', 'collection-filters');
    bar.setAttribute('role', 'group');
    bar.setAttribute('aria-label', 'Активные фильтры столбцов');
    const reset = button('button', 'Сбросить фильтры');
    const controls = new Map();
    const jobs = new Map();
    let active = [];

    function setError(key, message) {
      const field = controls.get(key);
      if (!field) return;
      field.error.textContent = message;
      field.error.hidden = !message;
      if (message) field.input.setAttribute('aria-invalid', 'true');
      else field.input.removeAttribute('aria-invalid');
    }

    function cancel(key) {
      const job = jobs.get(key);
      if (!job) return;
      clearTimeout(job.timer);
      job.stop?.();
      jobs.delete(key);
    }

    function dispose() {
      for (const key of jobs.keys()) cancel(key);
    }

    function update() {
      active = columns.filter(({ key }) => rules.has(key));
      const chips = active.map((field) => {
        const description = field.label + ' — ' + describeFilter(field, rules.get(field.key));
        const chip = button('button column-filter-chip', description + ' ×');
        chip.setAttribute('aria-label', 'Снять фильтр ' + description);
        chip.addEventListener('click', () => {
          clear(field.key);
          commit(field.key);
          const focus = controls.get(field.key)?.input ?? bar.querySelector('button') ?? controls.values().next().value?.input;
          focus?.focus({ preventScroll: true });
        });
        return chip;
      });
      for (const [key, { input }] of controls) input.toggleAttribute('data-active', rules.has(key));
      bar.replaceChildren(...chips, reset);
      bar.hidden = !active.length;
    }

    function clear(key) {
      cancel(key);
      const input = controls.get(key)?.input;
      if (input) input.value = '';
      setError(key, '');
    }

    function commit(key, rule) {
      if (rule) rules.set(key, rule);
      else if (!rules.delete(key)) return;
      update();
      onChange();
    }

    function search(field, text) {
      const job = {};
      jobs.set(field.key, job);
      job.timer = setTimeout(() => {
        job.stop = runRegexSearch(text, () => items.map((item) => {
          const value = valueOf(item, field);
          const values = Array.isArray(value) ? value : [value];
          return [item.key, values.map((entry) => String(entry ?? ''))];
        }), (matches, error = '') => {
          if (jobs.get(field.key) !== job) return;
          jobs.delete(field.key);
          setError(field.key, error);
          if (!error) commit(field.key, { type: 'text', text, matches: new Set(matches) });
        });
      }, 130);
    }

    function applyInput(field, input, options, numeric) {
      const key = field.key;
      const text = input.value.trim();
      cancel(key);
      setError(key, '');
      if (!text) {
        commit(key);
      } else if (options) {
        commit(key, { type: 'choice', value: text });
      } else if (numeric) {
        const result = parseRange(text, field.type === 'number');
        if (result.error) setError(key, result.error);
        else commit(key, result);
      } else {
        search(field, text);
      }
    }

    function control(field) {
      const options = filterOptions(field);
      const numeric = isRange(field);
      const input = el(options ? 'select' : 'input', 'field-control column-filter-control');
      const wrapper = el('div', 'column-filter');
      const error = el('p', 'column-filter-error');
      error.hidden = true;
      error.id = 'column-filter-error-' + field.key;
      error.setAttribute('role', 'status');
      input.setAttribute('aria-label', 'Фильтр по полю ' + field.label);
      input.setAttribute('aria-describedby', error.id);
      if (options) {
        input.append(new Option('Все', ''), ...options.map(([value, label]) => new Option(label, String(value))));
        input.addEventListener('change', () => applyInput(field, input, options, numeric));
      } else {
        input.type = 'search';
        input.size = 1;
        input.maxLength = 200;
        input.autocomplete = 'off';
        input.spellcheck = false;
        if (field.key === 'port') input.placeholder = '502';
        else if (numeric) input.placeholder = '1-3';
        else if (field.key === 'address') input.placeholder = 'IP или имя';
        else if (field.type === 'endpoint-list') input.placeholder = 'Адрес или порт';
        else input.placeholder = 'Рег. выражение';
        input.title = numeric ? 'Число или диапазон, например 1-3' : 'Регулярное выражение';
        input.addEventListener('input', () => applyInput(field, input, options, numeric));
        input.addEventListener('keydown', (event) => {
          if (event.key === 'Enter') event.preventDefault();
          if (event.key === 'Escape' && input.value) {
            event.preventDefault();
            event.stopPropagation();
            clear(field.key);
            commit(field.key);
          }
        });
      }
      const rule = rules.get(field.key);
      input.value = rule?.type === 'choice' ? rule.value : rule?.text ?? '';
      input.toggleAttribute('data-active', Boolean(rule));
      controls.set(field.key, { input, error });
      wrapper.append(input, error);
      return wrapper;
    }

    reset.addEventListener('click', () => {
      dispose();
      for (const key of controls.keys()) clear(key);
      rules.clear();
      update();
      onChange();
      controls.values().next().value?.input.focus({ preventScroll: true });
    });
    update();

    for (const field of active) {
      const rule = rules.get(field.key);
      if (rule.type === 'text') search(field, rule.text);
    }

    function applyTo(rows) {
      if (!active.length) return rows;
      return rows.filter((item) => active.every((field) => matchesFilter(item, field, rules.get(field.key), valueOf)));
    }

    return { bar, control, applyTo, dispose };
  };
}
