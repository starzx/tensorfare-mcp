#!/usr/bin/env node
/**
 * Minimal GPU price sourcing agent for TensorFare's remote MCP server.
 *
 * Run (Node.js 22.6+ with type stripping, or Node 23+):
 *   node --experimental-strip-types examples/typescript-gpu-price-agent/agent.ts --gpu H100 --limit 3
 *   node examples/typescript-gpu-price-agent/agent.ts --gpu A100 --billing ondemand --max-price 2.5
 *
 * No external dependencies. Complete flow: requirement -> MCP tool call
 * (compare on-demand and Spot) -> cheapest options with provider, price, region,
 * timestamp and source link. This is a read-only data example, not a purchasing bot.
 */

const ENDPOINT = 'https://tensorfare.com/mcp';
const SOURCE_PAGE = 'https://tensorfare.com/gpu-list';
const METHODOLOGY = 'https://tensorfare.com/methodology';

interface Quote {
  provider?: string;
  provider_name?: string;
  gpu?: string;
  price_usd_per_gpu_hour?: number;
  billing?: string;
  region?: string;
  gpu_memory?: string;
  availability?: string;
  freshness?: string;
  updated_at?: string;
  source_url?: string;
}

interface SearchPayload {
  quotes?: Quote[];
  source_url?: string;
  methodology_url?: string;
  retrieved_at?: string;
}

interface Args {
  gpu: string;
  billing: 'both' | 'ondemand' | 'spot';
  provider?: string;
  region?: string;
  limit: number;
  maxPrice?: number;
  endpoint: string;
}

function parseArgs(argv: string[]): Args {
  const args: Args = { gpu: 'H100', billing: 'both', limit: 3, endpoint: ENDPOINT };
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i];
    const value = argv[i + 1];
    if (key === '--gpu' && value) { args.gpu = value; i++; }
    else if (key === '--billing' && (value === 'both' || value === 'ondemand' || value === 'spot')) { args.billing = value; i++; }
    else if (key === '--provider' && value) { args.provider = value; i++; }
    else if (key === '--region' && value) { args.region = value; i++; }
    else if (key === '--limit' && value) { args.limit = Number(value); i++; }
    else if (key === '--max-price' && value) { args.maxPrice = Number(value); i++; }
    else if (key === '--endpoint' && value) { args.endpoint = value; i++; }
    else if (key === '--help' || key === '-h') {
      console.log('Usage: node --experimental-strip-types agent.ts [--gpu H100] [--billing both|ondemand|spot] [--provider runpod] [--region US] [--limit 3] [--max-price 3.0]');
      process.exit(0);
    }
  }
  args.limit = Math.max(1, Math.min(10, Number.isFinite(args.limit) ? Math.trunc(args.limit) : 3));
  return args;
}

async function mcpCall(method: string, params: Record<string, unknown> = {}, endpoint = ENDPOINT): Promise<any> {
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      'User-Agent': 'TensorFare-MCP-Agent-Example/1.0',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: Date.now(), method, params }),
  });
  if (!res.ok) throw new Error(`MCP HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const contentType = res.headers.get('content-type') || '';
  let data: any = null;
  if (contentType.includes('text/event-stream')) {
    const raw = await res.text();
    for (const line of raw.split('\n')) {
      if (line.startsWith('data:')) {
        const candidate = line.slice(5).trim();
        if (candidate) data = JSON.parse(candidate);
      }
    }
  } else {
    data = await res.json();
  }
  if (!data) throw new Error('MCP returned no JSON payload');
  if (data.error) throw new Error(data.error.message || 'MCP error');
  return data.result;
}

function parseQuotes(result: any): { quotes: Quote[]; payload: SearchPayload } {
  if (result && typeof result.structuredContent === 'object' && result.structuredContent) {
    const payload = result.structuredContent as SearchPayload;
    return { quotes: payload.quotes || [], payload };
  }
  const text = (result?.content || []).find((c: any) => c?.type === 'text')?.text || '';
  const payload = text ? JSON.parse(text) as SearchPayload : {};
  return { quotes: payload.quotes || [], payload };
}

async function search(args: Args, mode: 'ondemand' | 'spot'): Promise<{ quotes: Quote[]; payload: SearchPayload }> {
  const toolArgs: Record<string, unknown> = { gpu: args.gpu, billing: mode, limit: args.limit };
  if (args.provider) toolArgs.provider = args.provider;
  if (args.region) toolArgs.region = args.region;
  const result = await mcpCall('tools/call', { name: 'search_gpu_prices', arguments: toolArgs }, args.endpoint);
  return parseQuotes(result);
}

function printRows(label: string, quotes: Quote[], maxPrice?: number): Quote[] {
  const rows = maxPrice === undefined
    ? quotes
    : quotes.filter((q) => Number(q.price_usd_per_gpu_hour) <= maxPrice);
  console.log(`\n${label} (${rows.length} match${rows.length === 1 ? '' : 'es'}):`);
  if (!rows.length) {
    console.log('  No matching quotes. Try raising --max-price or widening --region.');
    return [];
  }
  rows.forEach((q, i) => {
    const price = q.price_usd_per_gpu_hour;
    const priceText = price !== undefined ? `$${Number(price).toFixed(2)}/GPU-hr` : 'price n/a';
    const memory = q.gpu_memory ? ` · ${q.gpu_memory}` : '';
    console.log(`  ${i + 1}. ${q.provider_name || q.provider} — ${priceText} · ${q.region || 'region n/a'}${memory} · availability=${q.availability || 'unknown'} · freshness=${q.freshness || 'unknown'} · updated_at=${q.updated_at || 'n/a'}`);
    if (q.source_url) console.log(`     source: ${q.source_url}`);
  });
  return rows;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const modes: Array<'ondemand' | 'spot'> = args.billing === 'both' ? ['ondemand', 'spot'] : [args.billing];
  console.log(`Requirement: compare ${args.gpu} cloud GPU prices${args.region ? ` in ${args.region}` : ''}${args.provider ? ` from ${args.provider}` : ''}, up to ${args.limit} quotes per billing mode${args.maxPrice !== undefined ? `, max $${args.maxPrice.toFixed(2)}/GPU-hr` : ''}.`);

  const best: Partial<Record<'ondemand' | 'spot', Quote | null>> = {};
  const rowsByMode: Partial<Record<'ondemand' | 'spot', Quote[]>> = {};
  let meta: SearchPayload = {};
  for (const mode of modes) {
    const { quotes, payload } = await search(args, mode);
    meta = payload || meta;
    const rows = printRows(mode === 'ondemand' ? 'On-demand' : 'Spot (interruptible)', quotes, args.maxPrice);
    rowsByMode[mode] = rows;
    best[mode] = rows.length ? rows.reduce((a, b) => (Number(a.price_usd_per_gpu_hour) <= Number(b.price_usd_per_gpu_hour) ? a : b)) : null;
  }

  console.log('\nComparison:');
  for (const mode of modes) {
    const q = best[mode];
    console.log(q
      ? `  - ${mode}: $${Number(q.price_usd_per_gpu_hour).toFixed(2)}/GPU-hr at ${q.provider_name || q.provider} (${q.region || 'n/a'})`
      : `  - ${mode}: no matching quote`);
  }
  if (modes.length === 2) {
    let comparable: { spot: Quote; od: Quote } | null = null;
    for (const spot of rowsByMode.spot || []) {
      for (const od of rowsByMode.ondemand || []) {
        const same = spot.provider === od.provider
          && (spot.region || '') === (od.region || '')
          && (spot.gpu_memory || '') === (od.gpu_memory || '');
        if (same) { comparable = { spot, od }; break; }
      }
      if (comparable) break;
    }
    if (comparable) {
      const od = Number(comparable.od.price_usd_per_gpu_hour);
      const sp = Number(comparable.spot.price_usd_per_gpu_hour);
      if (od > 0) console.log(`  - Like-for-like at ${comparable.spot.provider_name || comparable.spot.provider} / ${comparable.spot.region || 'n/a'}: Spot is ${(((od - sp) / od) * 100).toFixed(1)}% below on-demand.`);
    } else {
      console.log('  - No like-for-like Spot/on-demand pair in the returned rows (same provider, region and GPU memory); compare those fields before choosing.');
    }
    console.log('  - Caution: Spot capacity is interruptible and may be reclaimed; it is not a guaranteed on-demand price.');
  }
  console.log('\nNotes: prices are public list prices normalized to USD per single GPU per hour; taxes, storage and egress are not included. Verify final price and availability with the provider before buying. Compare GPU memory, region and instance configuration — not just price.');
  console.log(`Source: TensorFare ${meta.source_url || SOURCE_PAGE} · Methodology: ${meta.methodology_url || METHODOLOGY}`);
  console.log(`Retrieved: ${meta.retrieved_at || 'n/a'}`);
}

main().catch((err) => {
  console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});