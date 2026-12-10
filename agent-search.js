export function runRegexSearch(pattern, getCandidates, onResult) {
  let worker;
  let watchdog;

  function stop() {
    clearTimeout(watchdog);
    worker?.terminate();
    worker = undefined;
  }

  function finish(matches, error) {
    stop();
    onResult(matches, error);
  }

  try { new RegExp(pattern, 'iu'); }
  catch { finish(null, 'Некорректное регулярное выражение.'); return stop; }

  try { worker = new Worker(new URL('./agent-search-worker.js?v=a10a78de79f622f8', import.meta.url)); }
  catch { finish(null, 'Режим регулярных выражений недоступен.'); return stop; }

  watchdog = setTimeout(() => finish(null, 'Не удалось запустить поиск.'), 4000);
  worker.onerror = () => {
    if (worker) finish(null, 'Не удалось выполнить поиск.');
  };
  worker.onmessage = ({ data }) => {
    if (!worker) return;
    if (data.ready) {
      clearTimeout(watchdog);
      watchdog = setTimeout(() => finish(null, 'Выражение выполняется слишком долго. Упрости шаблон.'), 400);
      worker.postMessage({ pattern, candidates: getCandidates() });
    } else {
      finish(data.matches);
    }
  };
  return stop;
}

export default function connectSearch(container, getCandidates, onChange, settings = {}) {
  const input = container.querySelector('input[type="search"]');
  const clearButton = container.querySelector('.search-clear');
  const message = container.querySelector('.search-message');
  input.value = settings.query ?? '';
  let cancelSearch;
  let debounce;

  function stop() {
    clearTimeout(debounce);
    cancelSearch?.();
    cancelSearch = undefined;
  }

  function showResult(matches, error = '') {
    stop();
    message.textContent = error || (matches ? (matches.length ? `Найдено ${matches.length}` : 'Совпадений нет') : '');
    message.classList.toggle('error', Boolean(error));
    if (error) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
    onChange(matches === null ? null : new Set(matches));
  }

  function refresh() {
    stop();
    const query = input.value;
    settings.query = query;
    clearButton.hidden = !query;
    if (!query) { showResult(null); return; }
    input.removeAttribute('aria-invalid');
    message.classList.remove('error');
    message.textContent = 'Поиск…';
    debounce = setTimeout(() => { cancelSearch = runRegexSearch(query, getCandidates, showResult); }, 130);
  }

  function clear() {
    if (!input.value) return;
    input.value = '';
    refresh();
  }

  input.addEventListener('input', refresh);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && input.value) {
      event.preventDefault();
      clear();
    }
  });
  clearButton.addEventListener('click', () => {
    clear();
    input.focus();
  });
  return { clear, dispose: stop, refreshIfActive: () => { if (input.value) refresh(); } };
}
