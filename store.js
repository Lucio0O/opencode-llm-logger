import fs from 'fs';
import path from 'path';
import os from 'os';

const BASE_DIR = path.join(os.homedir(), '.local', 'share', 'opencode', 'llm-logs');

function ensureDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

const FIELD_MAX = 50000
const TOTAL_MAX = 500000

function truncateFields(obj, maxLen = FIELD_MAX, depth = 0) {
  if (depth > 20) return { _error: 'Max depth exceeded' }
  if (typeof obj === 'string') {
    if (obj.length > maxLen) {
      return obj.substring(0, maxLen) + '...[TRUNCATED]'
    }
    return obj
  }
  if (Array.isArray(obj)) {
    const total = obj.length
    if (total > 200) {
      obj = obj.slice(0, 200)
      const result = obj.map(item => truncateFields(item, maxLen, depth + 1))
      result.push({ _truncated: true, _skipped: total - 200 })
      return result
    }
    return obj.map(item => truncateFields(item, maxLen, depth + 1))
  }
  if (obj && typeof obj === 'object') {
    const result = {}
    for (const key of Object.keys(obj)) {
      result[key] = truncateFields(obj[key], maxLen, depth + 1)
    }
    return result
  }
  return obj
}

function safeStringify(obj) {
  try {
    const truncated = truncateFields(obj)
    const str = JSON.stringify(truncated)
    if (str.length > TOTAL_MAX) {
      truncated._truncated = true
      truncated._totalSize = str.length
      return JSON.stringify(truncated)
    }
    return str
  } catch {
    return JSON.stringify({ _error: 'Failed to stringify' })
  }
}

function writeJSONL(filePath, obj) {
  ensureDir(path.dirname(filePath));
  const line = safeStringify(obj);
  fs.appendFileSync(filePath, line + '\n');
}

export class LogStore {
  constructor() {
    ensureDir(BASE_DIR);
  }

  getSessionPath(sessionID) {
    return path.join(BASE_DIR, `${sessionID}.jsonl`);
  }

  writeMeta(sessionID, meta) {
    const metaPath = path.join(BASE_DIR, `${sessionID}.meta.json`);
    ensureDir(BASE_DIR);
    fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2));
  }

  writeTurn(sessionID, turn) {
    const filePath = this.getSessionPath(sessionID);
    writeJSONL(filePath, turn);
  }

  writeDefs(sessionID, toolDefinitions) {
    const obj = {}
    for (const [key, val] of toolDefinitions) {
      obj[key] = val
    }
    const defsPath = path.join(BASE_DIR, `${sessionID}.defs.json`)
    ensureDir(BASE_DIR)
    fs.writeFileSync(defsPath, JSON.stringify(obj, null, 2))
  }

  writeMcpServers(sessionID, servers) {
    const mcpPath = path.join(BASE_DIR, `${sessionID}.mcp.json`)
    ensureDir(BASE_DIR)
    fs.writeFileSync(mcpPath, JSON.stringify([...servers], null, 2))
  }
}
