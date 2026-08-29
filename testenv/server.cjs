const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const port = Number(process.argv[2] || 38742);
const root = __dirname;
const pages = {
  '/': 'index.html',
  '/job/customer-success-specialist': 'index.html',
  '/apply/customer-success-specialist': 'application.html',
  '/apply/customer-success-specialist/retry': 'failure.html',
  '/login': 'login.html',
  '/account/create': 'account-create.html',
};
const roles = {
  'customer-success-specialist': { title: 'Customer Success Specialist', company: 'Robins House' },
  'workforce-program-coordinator': { title: 'Workforce Program Coordinator', company: 'Community Pathways' },
};

const server = http.createServer((request, response) => {
  const requestedPath = request.url.split('?')[0];
  const fileName = pages[requestedPath] || (/^\/apply\/[a-z0-9-]+$/.test(requestedPath) ? 'application.html' : undefined);
  if (!fileName) {
    response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    response.end('Not found');
    return;
  }
  response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  let html = fs.readFileSync(path.join(root, fileName), 'utf8');
  const slug = requestedPath.split('/').pop();
  const role = roles[slug];
  if (role && fileName === 'application.html') {
    html = html.replaceAll('Customer Success Specialist', role.title).replaceAll('Robins House', role.company);
  }
  response.end(html);
});

server.listen(port, '127.0.0.1', () => {
  process.stdout.write(`READY ${server.address().port}\n`);
});

process.on('SIGTERM', () => server.close(() => process.exit(0)));
process.on('SIGINT', () => server.close(() => process.exit(0)));
