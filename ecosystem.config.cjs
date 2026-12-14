module.exports = {
  apps: [
    {
      name: 'power-loop-realtime',
      script: 'app.js',
      instances: 1,
      exec_mode: 'fork',
      max_memory_restart: '200M',
      env: { NODE_ENV: 'production' },
    },
  ],
};
