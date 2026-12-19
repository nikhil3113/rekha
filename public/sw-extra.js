self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || data.type !== 'rekha:sw-ping') return;
  const port = event.ports && event.ports[0];
  if (port) port.postMessage({ type: 'rekha:sw-pong', version: 1 });
});
