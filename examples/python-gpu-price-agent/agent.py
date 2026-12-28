#!/usr/bin/env python3
"""A minimal GPU price sourcing agent for TensorFare's remote MCP server.

Example:
    python3 agent.py --gpu H100 --limit 3
    python3 agent.py --gpu A100 --billing ondemand --region US --max-price 2.5

No external dependencies. Shows the complete flow: requirement -> MCP tool call
(compare on-demand and Spot) -> cheapest options with provider, price, region,
timestamp and source link. This is a read-only data example, not a purchasing bot.
"""
from __future__ import annotations

import argparse
import json
import sys
import urllib.error
import urllib.request

ENDPOINT = "https://tensorfare.com/mcp"
SOURCE_PAGE = "https://tensorfare.com/gpu-list"
METHODOLOGY = "https://tensorfare.com/methodology"


def mcp_call(method: str, params: dict | None = None, endpoint: str = ENDPOINT) -> dict:
    payload = json.dumps({
        "jsonrpc": "2.0",
        "id": 1,
        "method": method,
        "params": params or {},
    }).encode("utf-8")
    req = urllib.request.Request(
        endpoint,
        data=payload,
        headers={
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
            "User-Agent": "TensorFare-MCP-Agent-Example/1.0",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            raw = resp.read().decode("utf-8")
            content_type = resp.headers.get("Content-Type", "")
    except urllib.error.HTTPError as exc:
        raise RuntimeError(f"MCP HTTP {exc.code}: {exc.read().decode('utf-8', 'replace')[:200]}") from exc
    except urllib.error.URLError as exc:
        raise RuntimeError(f"MCP request failed: {exc.reason}") from exc

    # Streamable HTTP may return a normal JSON object or an SSE stream ("data: {...}").
    data = None
    if "text/event-stream" in content_type:
        for line in raw.splitlines():
            if line.startswith("data:"):
                candidate = line[5:].strip()
                if candidate:
                    data = json.loads(candidate)
    else:
        data = json.loads(raw)
    if data is None:
        raise RuntimeError("MCP returned no JSON payload")
    if "error" in data:
        raise RuntimeError(data["error"].get("message", "MCP error"))
    return data["result"]


def parse_quotes(result: dict) -> tuple[list[dict], dict]:
    if isinstance(result.get("structuredContent"), dict):
        payload = result["structuredContent"]
    else:
        text = ""
        for item in result.get("content", []):
            if item.get("type") == "text":
                text = item.get("text", "")
                break
        payload = json.loads(text) if text else {}
    return list(payload.get("quotes") or []), payload


def search(gpu: str, billing: str, limit: int, provider: str | None, region: str | None, endpoint: str) -> tuple[list[dict], dict]:
    arguments = {"gpu": gpu, "billing": billing, "limit": limit}
    if provider:
        arguments["provider"] = provider
    if region:
        arguments["region"] = region
    result = mcp_call("tools/call", {"name": "search_gpu_prices", "arguments": arguments}, endpoint)
    return parse_quotes(result)


def print_rows(label: str, quotes: list[dict], max_price: float | None) -> list[dict]:
    rows = quotes
    if max_price is not None:
        rows = [q for q in quotes if float(q.get("price_usd_per_gpu_hour") or 0) <= max_price]
    print(f"\n{label} ({len(rows)} match{'es' if len(rows) != 1 else ''}):")
    if not rows:
        print("  No matching quotes. Try raising --max-price or widening --region.")
        return []
    for i, q in enumerate(rows, 1):
        price = q.get("price_usd_per_gpu_hour")
        price_text = f"${float(price):.2f}/GPU-hr" if price is not None else "price n/a"
        memory = f" · {q['gpu_memory']}" if q.get("gpu_memory") else ""
        print(
            f"  {i}. {q.get('provider_name') or q.get('provider')} — {price_text}"
            f" · {q.get('region') or 'region n/a'}{memory}"
            f" · availability={q.get('availability') or 'unknown'} · freshness={q.get('freshness') or 'unknown'}"
            f" · updated_at={q.get('updated_at') or 'n/a'}"
        )
        if q.get("source_url"):
            print(f"     source: {q['source_url']}")
    return rows


def main() -> int:
    parser = argparse.ArgumentParser(description="Compare GPU cloud prices via TensorFare MCP")
    parser.add_argument("--gpu", default="H100", help="GPU model, e.g. H100, H200, A100, RTX 4090")
    parser.add_argument("--billing", choices=["both", "ondemand", "spot"], default="both")
    parser.add_argument("--provider", help="Optional provider slug, e.g. runpod")
    parser.add_argument("--region", help="Optional region label, e.g. US")
    parser.add_argument("--limit", type=int, default=3, help="Quotes per billing mode (1-10)")
    parser.add_argument("--max-price", type=float, help="Client-side max USD/GPU-hr filter")
    parser.add_argument("--endpoint", default=ENDPOINT, help="MCP endpoint URL")
    args = parser.parse_args()

    limit = max(1, min(10, args.limit))
    modes = ["ondemand", "spot"] if args.billing == "both" else [args.billing]
    print(f"Requirement: compare {args.gpu} cloud GPU prices"
          + (f" in {args.region}" if args.region else "")
          + (f" from {args.provider}" if args.provider else "")
          + f", up to {limit} quotes per billing mode"
          + (f", max ${args.max_price:.2f}/GPU-hr" if args.max_price is not None else "")
          + ".")

    best: dict[str, dict | None] = {}
    rows_by_mode: dict[str, list[dict]] = {}
    meta: dict = {}
    for mode in modes:
        quotes, payload = search(args.gpu, mode, limit, args.provider, args.region, args.endpoint)
        meta = payload or meta
        label = "On-demand" if mode == "ondemand" else "Spot (interruptible)"
        rows = print_rows(label, quotes, args.max_price)
        rows_by_mode[mode] = rows
        best[mode] = min(rows, key=lambda q: float(q.get("price_usd_per_gpu_hour") or 1e99)) if rows else None

    print("\nComparison:")
    for mode in modes:
        q = best.get(mode)
        if q:
            print(f"  - {mode}: ${float(q['price_usd_per_gpu_hour']):.2f}/GPU-hr at {q.get('provider_name') or q.get('provider')} ({q.get('region') or 'n/a'})")
        else:
            print(f"  - {mode}: no matching quote")
    if len(modes) == 2:
        comparable = None
        for spot in rows_by_mode.get("spot", []):
            for od in rows_by_mode.get("ondemand", []):
                same = (
                    spot.get("provider") == od.get("provider")
                    and (spot.get("region") or "") == (od.get("region") or "")
                    and (spot.get("gpu_memory") or "") == (od.get("gpu_memory") or "")
                )
                if same:
                    comparable = (spot, od)
                    break
            if comparable:
                break
        if comparable:
            spot, od = comparable
            od_price = float(od["price_usd_per_gpu_hour"])
            sp_price = float(spot["price_usd_per_gpu_hour"])
            if od_price > 0:
                print(f"  - Like-for-like at {spot.get('provider_name') or spot.get('provider')} / {spot.get('region') or 'n/a'}: Spot is {((od_price - sp_price) / od_price) * 100:.1f}% below on-demand.")
        else:
            print("  - No like-for-like Spot/on-demand pair in the returned rows (same provider, region and GPU memory); compare those fields before choosing.")
        print("  - Caution: Spot capacity is interruptible and may be reclaimed; it is not a guaranteed on-demand price.")

    print("\nNotes: prices are public list prices normalized to USD per single GPU per hour; taxes, storage and egress are not included. Verify final price and availability with the provider before buying. Compare GPU memory, region and instance configuration — not just price.")
    print(f"Source: TensorFare {meta.get('source_url') or SOURCE_PAGE} · Methodology: {meta.get('methodology_url') or METHODOLOGY}")
    print(f"Retrieved: {meta.get('retrieved_at') or 'n/a'}")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as exc:
        print(f"Error: {exc}", file=sys.stderr)
        sys.exit(1)