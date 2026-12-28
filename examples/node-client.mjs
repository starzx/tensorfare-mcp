#!/usr/bin/env node
// Fetch live GPU cloud prices from TensorFare's remote MCP server (Node.js 18+).
const ENDPOINT = 'https://tensorfare.com/mcp';

async function call(method, params = {}) {
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Accept': 'application/json, text/event-stream',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: Date.now(), method, params }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  if (json.error) throw new Error(json.error.message || 'MCP error');
  return json.result;
}

const tools = await call('tools/list');
console.log('Available tools:', tools.tools.map((t) => t.name).join(', '));

const prices = await call('tools/call', {
  name: 'search_gpu_prices',
  arguments: { gpu: 'H100', billing: 'spot', limit: 5 },
});
console.log(JSON.stringify(prices, null, 2));