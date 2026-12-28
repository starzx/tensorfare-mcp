# TensorFare MCP — live GPU cloud prices for AI agents

A remote, read-only MCP server that lets AI agents look up current public cloud GPU prices from [TensorFare](https://tensorfare.com).

- **MCP endpoint:** `https://tensorfare.com/mcp`
- **Transport:** Streamable HTTP (JSON-RPC 2.0)
- **Authentication:** none
- **Pricing unit:** USD per single GPU per hour
- **Registry name:** `com.tensorfare/gpu-prices`

This repository holds connection examples and documentation for the hosted endpoint. The hosted service runs on TensorFare infrastructure; there is no local server executable here.

## Tools

| Tool | What it does |
| --- | --- |
| `search_gpu_prices` | Search live listings by GPU model, provider, region and billing mode (`ondemand` or `spot`). Returns up to 10 quotes, cheapest first. |
| `get_price_index_summary` | Get a live snapshot: quote coverage, on-demand and Spot medians, Spot median discount, and per-model stats. |
| `get_methodology` | Explain how prices are collected, normalized and summarized, plus citation guidance. |

Every response includes source and timestamp fields. Listings are public list prices and may change; verify the final rate and terms with the provider before buying.

## Quick start

### Cursor / Windsurf / Cline (remote URL clients)

Add to your MCP configuration:

```json
{
  "mcpServers": {
    "tensorfare": {
      "url": "https://tensorfare.com/mcp"
    }
  }
}
```

### Claude Desktop or other stdio-only clients

Use `mcp-remote` as a bridge:

```json
{
  "mcpServers": {
    "tensorfare": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://tensorfare.com/mcp"]
    }
  }
}
```

### Test with curl

List tools:

```bash
curl -s https://tensorfare.com/mcp \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
```

Search for the cheapest H100 Spot listings:

```bash
curl -s https://tensorfare.com/mcp \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"search_gpu_prices","arguments":{"gpu":"H100","billing":"spot","limit":5}}}'
```

### Node.js example

See [`examples/node-client.mjs`](examples/node-client.mjs). No dependencies are required.

### Python example

See [`examples/python-client.py`](examples/python-client.py). Uses only the standard library.

## Links

- **Connection page:** https://tensorfare.com/mcp
- **Live price comparison:** https://tensorfare.com/gpu-list
- **Methodology:** https://tensorfare.com/methodology
- **Public API docs:** https://tensorfare.com/api-docs
- **Public dataset:** https://github.com/starzx/tensorfare-gpu-price-index
- **Official MCP Registry:** https://registry.modelcontextprotocol.io/v0/servers?search=com.tensorfare%2Fgpu-prices
- **Glama connector:** https://glama.ai/mcp/connectors/com.tensorfare/gpu-prices

## Data and attribution

Prices are public list rates collected from cloud GPU providers and marketplaces and normalized to USD per GPU-hour. Storage, taxes and egress fees are not included unless stated in the source listing. When you use the data, cite TensorFare and link to https://tensorfare.com.

## License

The documentation and examples in this repository are available under the MIT License. See [LICENSE](LICENSE).