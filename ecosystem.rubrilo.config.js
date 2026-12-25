const path = require('path');

// Second frontend for https://rubrilo.com (primary domain). Same build as the old domain:
// environment.prod.ts picks the backend by hostname. The proxy sends /api, /files and /uploads
// to the shared backend on port 5000 and everything else here. Start: pm2 start ecosystem.rubrilo.config.js
module.exports = {
  apps: [
    {
      name: 'Rubrilo_Frontend',
      script: 'npx',
      args: 'serve -s dist/rozna-comarker-fe/browser -l 4600',
      cwd: __dirname,
      instances: 1,
      exec_mode: 'fork',
      watch: false,
      max_memory_restart: '500M',
      env: {
        NODE_ENV: 'production',
        PORT: 4600
      },
      error_file: path.join(__dirname, 'logs', 'rubrilo-frontend-error.log'),
      out_file: path.join(__dirname, 'logs', 'rubrilo-frontend-out.log'),
      log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
      merge_logs: true,
      autorestart: true,
      max_restarts: 10,
      min_uptime: '10s'
    }
  ]
};
