#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';

// This bridge is used only by the native menu after an explicit click.
// Keep the client connected while the user works in Snow Shot's editor.
async function capture(executable) {
  const child = spawn(executable, [], { stdio: ['pipe', 'pipe', 'ignore'] });
  const lines = createInterface({ input: child.stdout });
  let sequence = 0;
  let pending;
  const disconnected = () => pending?.reject(new Error('Snow Shot MCP disconnected'));
  child.once('error', disconnected);
  child.once('exit', disconnected);
  child.stdin.on('error', disconnected);
  lines.on('close', disconnected);
  lines.on('line', line => {
    let response;
    try { response = JSON.parse(line); } catch { return; }
    if (!pending || response?.id !== pending.id) return;
    if (response.error) pending.reject(new Error(response.error.message));
    else pending.resolve(response.result);
  });
  const send = (method, params, id) =>
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params, id }) + '\n');
  async function request(method, params, timeout = 3000) {
    let timer;
    try {
      return await new Promise((resolve, reject) => {
        const id = ++sequence;
        pending = { id, resolve, reject };
        timer = setTimeout(() => reject(new Error('Snow Shot MCP timed out')), timeout);
        send(method, params, id);
      });
    } finally {
      clearTimeout(timer);
      pending = undefined;
    }
  }
  async function tool(name, args, timeout) {
    const response = await request('tools/call', { name, arguments: args }, timeout);
    const data = response?.structuredContent;
    if (!data) throw new Error('Snow Shot MCP returned an invalid response');
    return data;
  }
  const stop = () => child.kill();
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
  try {
    try {
      await request('initialize', {
        protocolVersion: '2025-11-25',
        capabilities: {},
        clientInfo: { name: 'AIYOUcodex Screenshot', version: '1.0.0' },
      });
      send('notifications/initialized');
      const status = await tool('snow_shot_mcp_status', {});
      if (status.reachable === false || status.mcp_enabled === false || status.error) return 2;
    } catch {
      return 2;
    }

    const capture = await tool('snow_shot_screenshot_begin', { presentation: 'visible' }, 20000);
    if (capture.reachable === false) return 2;
    if (capture.ok !== true) return 1;
    const sessionId = capture.session_id ?? capture.result?.session_id;
    if (!sessionId) return 0;
    const deadline = Date.now() + 30 * 60_000;
    while (Date.now() < deadline && child.exitCode === null && !child.killed) {
      await delay(1500);
      try {
        const state = await tool('snow_shot_screenshot_state', { session_id: sessionId });
        if (state.ok !== true) break;
      } catch {
        // The editor may already have been closed by the user.
        break;
      }
    }
    return 0;
  } finally {
    lines.close();
    child.stdin.destroy();
    child.kill();
    process.off('SIGTERM', stop);
    process.off('SIGINT', stop);
  }
}

if (process.argv.length !== 3) process.exitCode = 64;
else process.exitCode = await capture(process.argv[2]).catch(() => 1);
