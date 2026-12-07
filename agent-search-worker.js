self.onmessage = ({ data: { pattern, candidates } }) => {
  const expression = new RegExp(pattern, 'iu');
  const matches = candidates.filter(([, values]) => values.some((value) => expression.test(value))).map(([key]) => key);
  self.postMessage({ matches });
};

self.postMessage({ ready: true });
