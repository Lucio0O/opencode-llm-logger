import { LogStore } from './store.js';

function deepClone(obj) {
  try {
    return JSON.parse(JSON.stringify(obj));
  } catch {
    return obj;
  }
}

function extractSessionID(messages) {
  for (const m of messages) {
    if (m.info && m.info.sessionID) return m.info.sessionID;
  }
  return null;
}

const TEXT_MAX = 100000

function truncateLong(val) {
  if (typeof val === 'string' && val.length > TEXT_MAX) {
    return val.substring(0, TEXT_MAX) + '...[TRUNCATED]'
  }
  return val
}

function sanitizePart(part) {
  if (!part) return part;
  const p = { ...part };
  if (p.text && p.text.length > TEXT_MAX) {
    p.text = p.text.substring(0, TEXT_MAX) + '...[TRUNCATED]';
  }
  if (p.state?.output && p.state.output.length > TEXT_MAX) {
    p.state = { ...p.state, output: p.state.output.substring(0, TEXT_MAX) + '...[TRUNCATED]' };
  }
  return p;
}

function sanitize(str) {
  return (str || '').toLowerCase().replace(/[^a-z0-9]/g, '_');
}

function detectToolSource(toolName, toolDefinitions, mcpServers) {
  if (toolName === 'task') return 'task'
  if (toolName === 'skill') return 'skill'
  if (toolDefinitions.has(toolName)) return 'builtin'
  const underscoreIdx = toolName.indexOf('_')
  if (underscoreIdx > 0) {
    const prefix = toolName.substring(0, underscoreIdx)
    if (mcpServers.has(prefix)) return 'mcp'
    return 'mcp'
  }
  return 'builtin'
}

export const LlmLoggerPlugin = async () => {
  const store = new LogStore();
  const sessions = new Map();
  const toolDefinitions = new Map();
  const mcpServers = new Set();
  let defsWritten = new Set();

  function getSession(sessionID) {
    if (!sessions.has(sessionID)) {
      sessions.set(sessionID, {
        turn: 0,
        system: [],
        pending: null,
        meta: { sessionID, title: '', model: null, startTime: Date.now() }
      });
    }
    return sessions.get(sessionID);
  }

  function flushTurn(sessionID) {
    const s = sessions.get(sessionID);
    if (!s || !s.pending) return;
    const turn = s.pending;
    s.pending = null;
    store.writeTurn(sessionID, turn);
    if (!defsWritten.has(sessionID) && toolDefinitions.size > 0) {
      store.writeDefs(sessionID, toolDefinitions);
      store.writeMcpServers(sessionID, mcpServers);
      defsWritten.add(sessionID);
    }
  }

  let globalSystem = [];

  return {
    'experimental.chat.system.transform': async (input, output) => {
      const system = [...output.system];
      if (input.sessionID) {
        const s = getSession(input.sessionID);
        s.system = system;
        if (s.pending) s.pending.system = [...system];
      } else {
        globalSystem = system;
      }
    },

    'tool.definition': async (input, output) => {
      toolDefinitions.set(input.toolID, {
        description: output.description,
        parameters: output.parameters
      });
    },

    'chat.params': async (input, output) => {
      const s = sessions.get(input.sessionID);
      if (!s || !s.pending) return;
      s.pending.params = {
        temperature: output.temperature,
        topP: output.topP,
        topK: output.topK,
        maxOutputTokens: output.maxOutputTokens,
        options: deepClone(output.options),
        provider: input.provider?.info?.id,
        agent: input.agent,
        model: input.model
      };
    },

    'chat.headers': async (input, output) => {
      const s = sessions.get(input.sessionID);
      if (!s || !s.pending) return;
      s.pending.headers = { ...output.headers };
    },

    'experimental.session.compacting': async (input, output) => {
      const s = sessions.get(input.sessionID);
      if (!s) return;
      if (!s.pending) {
        s.turn = (s.turn || 0) + 1;
        s.pending = {
          type: 'turn',
          session: input.sessionID,
          turn: s.turn,
          time: Date.now(),
          system: s.system.length ? [...s.system] : [...globalSystem],
          request: { messages: [] },
          response: null,
          tools: [],
          params: null,
          headers: null,
          compaction: null
        };
      }
      s.pending.compaction = {
        context: [...output.context],
        prompt: output.prompt || null,
        autoContinue: null,
        overflow: null
      };
    },

    'experimental.compaction.autocontinue': async (input, output) => {
      const s = sessions.get(input.sessionID);
      if (!s || !s.pending) return;
      if (!s.pending.compaction) {
        s.pending.compaction = { context: [], prompt: null, autoContinue: null, overflow: null };
      }
      s.pending.compaction.autoContinue = output.enabled;
      s.pending.compaction.overflow = input.overflow;
      s.pending.compaction.agent = input.agent;
      s.pending.compaction.model = input.model;
    },

    'experimental.chat.messages.transform': async (_input, output) => {
      const sessionID = extractSessionID(output.messages);
      if (!sessionID) return;

      const s = getSession(sessionID);

      flushTurn(sessionID);

      s.turn++;
      const turn = s.turn;

      const messages = output.messages.map(m => ({
        info: {
          id: m.info?.id,
          role: m.info?.role,
          time: m.info?.time,
          modelID: m.info?.modelID,
          providerID: m.info?.providerID,
          cost: m.info?.cost,
          tokens: m.info?.tokens,
          finish: m.info?.finish,
          parentID: m.info?.parentID
        },
        parts: m.parts?.map(sanitizePart) || []
      }));

      s.pending = {
        type: 'turn',
        session: sessionID,
        turn,
        time: Date.now(),
        system: s.system.length ? [...s.system] : [...globalSystem],
        request: { messages },
        response: null,
        tools: [],
        params: null,
        headers: null,
        compaction: null
      };
    },

    event: async (input) => {
      const evt = input.event;

      if (evt.type === 'mcp.tools.changed') {
        const server = evt.properties?.server;
        if (server) mcpServers.add(sanitize(server));
        return;
      }

      if (evt.type === 'session.idle') {
        const sessionID = evt.properties?.sessionID;
        if (sessionID) flushTurn(sessionID);
        return;
      }

      if (evt.type === 'session.created') {
        const info = evt.properties?.info;
        if (info?.id) {
          const s = getSession(info.id);
          s.meta.title = info.title || '';
          s.meta.model = info.model || null;
          s.meta.startTime = info.time?.created || Date.now();
          store.writeMeta(info.id, {
            id: info.id,
            title: info.title || '',
            model: info.model,
            directory: info.directory,
            agent: info.agent,
            time: info.time
          });
        }
        return;
      }

      if (evt.type === 'message.updated') {
        const msg = evt.properties?.info;
        if (!msg || msg.role !== 'assistant') return;
        const s = sessions.get(msg.sessionID);
        if (!s || !s.pending) return;

        if (!s.pending.response) {
          s.pending.response = { messageID: msg.id, parts: [], finish: null, tokens: null, cost: 0 };
        }
        s.pending.response.finish = msg.finish || null;
        s.pending.response.tokens = msg.tokens || null;
        s.pending.response.cost = msg.cost || 0;
        s.pending.response.modelID = msg.modelID || null;
        s.pending.response.providerID = msg.providerID || null;
        return;
      }

      if (evt.type === 'message.part.updated') {
        const part = evt.properties?.part;
        if (!part) return;
        const sessionID = part.sessionID;
        const s = sessions.get(sessionID);
        if (!s || !s.pending) return;

        if (!s.pending.response) {
          s.pending.response = { messageID: part.messageID, parts: [], finish: null, tokens: null, cost: 0 };
        }
        const sanitized = sanitizePart(part);
        const existingIdx = s.pending.response.parts.findIndex(p => p.id === part.id);
        if (existingIdx >= 0) {
          s.pending.response.parts[existingIdx] = sanitized;
        } else {
          s.pending.response.parts.push(sanitized);
        }
        return;
      }

      if (evt.type === 'session.next.tool.called') {
        const props = evt.properties;
        if (!props) return;
        const s = sessions.get(props.sessionID);
        if (!s || !s.pending) return;
        const callID = props.callID || '';
        const existing = s.pending.tools.find(t => t.callID === callID);
        if (existing) {
          existing.llmInput = deepClone(props.input);
          existing.providerExecuted = props.provider?.executed;
        }
        return;
      }
    },

    'tool.execute.before': async (input, _output) => {
      const s = sessions.get(input.sessionID);
      if (!s || !s.pending) return;
      const source = detectToolSource(input.tool, toolDefinitions, mcpServers);
      const entry = {
        tool: input.tool,
        callID: input.callID,
        source,
        input: truncateLong(deepClone(_output.args)),
        output: null,
        title: null,
        metadata: null,
        error: null,
        llmInput: null,
        providerExecuted: null,
        time: { start: Date.now(), end: null }
      };
      if (input.tool === 'skill' && _output.args?.name) {
        entry.skillName = _output.args.name;
      }
      if (source === 'mcp') {
        const underscoreIdx = input.tool.indexOf('_');
        if (underscoreIdx > 0) entry.mcpServer = input.tool.substring(0, underscoreIdx);
      }
      s.pending.tools.push(entry);
    },

    'tool.execute.after': async (input, output) => {
      const s = sessions.get(input.sessionID);
      if (!s || !s.pending) return;
      const tool = s.pending.tools.find(t => t.callID === input.callID);
      if (tool) {
        tool.output = truncateLong(output.output || '');
        tool.title = truncateLong(output.title || '');
        tool.metadata = output.metadata || null;
        tool.error = null;
        tool.time.end = Date.now();
      }
    }
  };
};

export const server = LlmLoggerPlugin;
