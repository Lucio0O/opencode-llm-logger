import http from 'http';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';

const LOG_DIR = path.join(os.homedir(), '.local', 'share', 'opencode', 'llm-logs');
const PORT = process.env.PORT ? parseInt(process.env.PORT) : 0;
const __dirname = path.dirname(fileURLToPath(import.meta.url));

function safeJSON(str) {
  try { return JSON.parse(str); } catch { return null; }
}

function readJsonlLines(sessionID) {
  const filePath = path.join(LOG_DIR, `${sessionID}.jsonl`);
  if (!fs.existsSync(filePath)) return [];
  const content = fs.readFileSync(filePath, 'utf8');
  return content.trim().split('\n').filter(Boolean);
}

function getLastTurnTime(sessionID) {
  const lines = readJsonlLines(sessionID);
  if (!lines.length) return 0;
  const last = safeJSON(lines[lines.length - 1]);
  return last?.time || 0;
}

function getTurnSummary(line) {
  const t = safeJSON(line);
  if (!t) return null;
  const toolNames = [...new Set((t.tools || []).map(x => x.tool))];
  return {
    turn: t.turn,
    time: t.time,
    toolCount: t.tools?.length || 0,
    activeTools: toolNames,
    tokens: t.response?.tokens || null,
    cost: t.response?.cost || 0,
    finish: t.response?.finish || ''
  };
}

function getSessions() {
  if (!fs.existsSync(LOG_DIR)) return [];
  const files = fs.readdirSync(LOG_DIR);
  const sessions = [];

  for (const file of files) {
    if (file.endsWith('.meta.json')) {
      const data = safeJSON(fs.readFileSync(path.join(LOG_DIR, file), 'utf8'));
      if (data) {
        const sessionID = file.replace('.meta.json', '');
        const jsonlPath = path.join(LOG_DIR, `${sessionID}.jsonl`);
        const latestTurnTime = getLastTurnTime(sessionID);
        sessions.push({
          id: sessionID,
          title: data.title || sessionID,
          model: data.model,
          time: data.time,
          latestTurnTime,
          turnCount: readJsonlLines(sessionID).length,
          filePath: jsonlPath
        });
      }
    }
  }

  sessions.sort((a, b) => {
    const ta = a.latestTurnTime || a.time?.created || 0;
    const tb = b.latestTurnTime || b.time?.created || 0;
    return tb - ta;
  });
  return sessions;
}

function getTurnSummaries(sessionID) {
  const lines = readJsonlLines(sessionID);
  return lines.map(getTurnSummary).filter(Boolean);
}

function getTurn(sessionID, turnNum) {
  const lines = readJsonlLines(sessionID);
  for (const line of lines) {
    const t = safeJSON(line);
    if (t && t.turn === turnNum) return t;
  }
  return null;
}

function searchSessions(query) {
  const sessions = getSessions();
  if (!query) return sessions;
  const q = query.toLowerCase();
  const results = [];
  for (const s of sessions) {
    if (s.title.toLowerCase().includes(q) || s.id.toLowerCase().includes(q)) {
      results.push(s);
      continue;
    }
    const lines = readJsonlLines(s.id);
    for (const line of lines) {
      const t = safeJSON(line);
      if (t && JSON.stringify(t).toLowerCase().includes(q)) {
        results.push(s);
        break;
      }
    }
  }
  return results;
}

function serveFile(res, filePath, contentType) {
  try {
    const content = fs.readFileSync(filePath, 'utf8');
    res.writeHead(200, { 'Content-Type': contentType });
    res.end(content);
  } catch {
    res.writeHead(404);
    res.end('Not found');
  }
}

const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');

  const url = new URL(req.url, `http://localhost`);
  const route = url.pathname;

  if (route === '/') {
    serveFile(res, path.join(__dirname, 'index.html'), 'text/html; charset=utf-8');
    return;
  }

  if (route === '/api/sessions') {
    const query = url.searchParams.get('q') || '';
    const sessions = searchSessions(query);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(sessions));
    return;
  }

  if (route.startsWith('/api/sessions/')) {
    const parts = route.replace('/api/sessions/', '').split('/');
    const sessionID = parts[0].replace(/[^a-zA-Z0-9_-]/g, '');
    if (!sessionID) { res.writeHead(400); res.end('Bad request'); return; }

    if (url.searchParams.has('raw')) {
      const filePath = path.join(LOG_DIR, `${sessionID}.jsonl`);
      serveFile(res, filePath, 'text/plain; charset=utf-8');
      return;
    }

    if (parts.length === 1 && url.searchParams.has('defs')) {
      const defsPath = path.join(LOG_DIR, `${sessionID}.defs.json`);
      serveFile(res, defsPath, 'application/json');
      return;
    }

    if (parts.length === 1) {
      const turnSummaries = getTurnSummaries(sessionID);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(turnSummaries));
      return;
    }

    if (parts.length === 2 && parts[1] === 'all') {
      const lines = readJsonlLines(sessionID);
      const turns = lines.map(l => safeJSON(l)).filter(Boolean);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(turns));
      return;
    }

    if (parts.length === 2) {
      const turnNum = parseInt(parts[1], 10);
      if (isNaN(turnNum)) { res.writeHead(400); res.end('Invalid turn number'); return; }
      const turn = getTurn(sessionID, turnNum);
      if (!turn) { res.writeHead(404); res.end('Turn not found'); return; }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(turn));
      return;
    }

    res.writeHead(404);
    res.end('Not found');
    return;
  }

  res.writeHead(404);
  res.end('Not found');
});

server.listen(PORT, () => {
  const addr = server.address();
  const port = addr.port;
  const url = `http://localhost:${port}`;
  console.log(`LLM Log Viewer running at ${url}`);

  const platform = process.platform;
  const cmd = platform === 'win32'
    ? `start ${url}`
    : platform === 'darwin'
    ? `open ${url}`
    : `xdg-open ${url}`;

  if (platform === 'win32') {
    spawn('cmd', ['/c', 'start', url], { stdio: 'ignore', detached: true }).unref();
  } else if (platform === 'darwin') {
    spawn('open', [url], { stdio: 'ignore', detached: true }).unref();
  } else {
    spawn('xdg-open', [url], { stdio: 'ignore', detached: true }).unref();
  }
});
