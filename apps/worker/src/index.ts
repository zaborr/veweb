// Jobs are added phase by phase (payment checks, email outbox, clean-up).
console.info('veweb worker started');

const stop = () => {
  console.info('veweb worker stopping');
  process.exit(0);
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);

// Keep the process alive until jobs register their own handles.
setInterval(() => undefined, 60_000);
