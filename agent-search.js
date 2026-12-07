export default function connectSearch(container, getCandidates, onChange, settings = {}) {
  const input = container.querySelector('input[type="search"]');
  const clearButton = container.querySelector('.search-clear');
  const message = container.querySelector('.search-message');
  input.value = settings.query ?? '';
  let worker;
  let debounce;
  let watchdog;

  function stop() {
    clearTimeout(debounce);
    clearTimeout(watchdog);
    worker?.terminate();
    worker = undefined;
  }

  function showResult(matches, error = '') {
    stop();
    message.textContent = error || (matches ? (matches.length ? `Найдено ${matches.length}` : 'Совпадений нет') : '');
    message.classList.toggle('error', Boolean(error));
    if (error) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
    onChange(matches === null ? null : new Set(matches));
  }

  function searchRegex(pattern) {
    try { new RegExp(pattern, 'iu'); }
    catch { showResult(null, 'Некорректное регулярное выражение.'); return; }

    try { worker = new Worker(new URL('./agent-search-worker.js', import.meta.url)); }
    catch { showResult(null, 'Режим регулярных выражений недоступен.'); return; }

    const activeWorker = worker;
    watchdog = setTimeout(() => showResult(null, 'Не удалось запустить поиск.'), 4000);
    activeWorker.onerror = () => {
      if (worker === activeWorker) showResult(null, 'Не удалось выполнить поиск.');
    };
    activeWorker.onmessage = ({ data }) => {
      if (worker !== activeWorker) return;
      if (data.ready) {
        clearTimeout(watchdog);
        watchdog = setTimeout(() => showResult(null, 'Выражение выполняется слишком долго. Упрости шаблон.'), 400);
        activeWorker.postMessage({ pattern, candidates: getCandidates() });
      } else {
        showResult(data.matches);
      }
    };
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
    debounce = setTimeout(() => searchRegex(query), 130);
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
