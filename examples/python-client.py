#!/usr/bin/env python3
"""Fetch live GPU cloud prices from TensorFare's remote MCP server (Python 3.8+)."""
import json
import urllib.request

ENDPOINT = "https://tensorfare.com/mcp"


def call(method, params=None):
    payload = json.dumps({
        "jsonrpc": "2.0",
        "id": 1,
        "method": method,
        "params": params or {},
    }).encode()
    req = urllib.request.Request(
        ENDPOINT,
        data=payload,
        headers={
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
            "User-Agent": "TensorFare-MCP-Example/1.0",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        data = json.load(resp)
    if "error" in data:
        raise RuntimeError(data["error"].get("message", "MCP error"))
    return data["result"]


if __name__ == "__main__":
    tools = call("tools/list")
    print("Available tools:", ", ".join(t["name"] for t in tools["tools"]))
    result = call("tools/call", {
        "name": "search_gpu_prices",
        "arguments": {"gpu": "H100", "billing": "spot", "limit": 5},
    })
    print(json.dumps(result, indent=2))