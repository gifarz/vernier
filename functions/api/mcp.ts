import { encodeAbiParameters, keccak256, parseAbiParameters, toHex } from "viem";
import { getAssetBySymbol, SUPPORTED_ASSETS, toE8 } from "../../src/lib/chains";
import { fetchCoinGeckoRegime, fetchHyperCoreBook } from "../../src/lib/market-data";
import { simulatePreTradeTca } from "../../src/lib/tca";

const MCP_TOOLS = [
  {
    name: "vernier_simulate_pretrade_tca",
    description:
      "Simulates HyperCore walk-the-book market sweep slippage vs Vernier depth-calibrated iceberg execution using live Hyperliquid public L2 ladders (pre-window feed prior to Elysium EL1Read ArbOS activation) and CoinGecko cross-venue liquidity.",
    inputSchema: {
      type: "object",
      properties: {
        symbol: { type: "string", enum: ["HYPE", "BTC", "ETH", "SOL"] },
        side: { type: "string", enum: ["buy", "sell"] },
        totalSize: { type: "number" },
        maxDepthParticipationBps: { type: "number", default: 2500 },
        maxDislocationBps: { type: "number", default: 28 }
      },
      required: ["symbol", "side", "totalSize"]
    }
  },
  {
    name: "vernier_get_cross_venue_regime",
    description:
      "Fetches live CoinGecko cross-venue global VWAP, 24h CEX+DEX volume, and OHLC realized volatility paired against live HyperCore order book mid and spread.",
    inputSchema: {
      type: "object",
      properties: {
        symbol: { type: "string", enum: ["HYPE", "BTC", "ETH", "SOL"] }
      },
      required: ["symbol"]
    }
  },
  {
    name: "vernier_prepare_sealed_commitment",
    description:
      "Computes an on-chain keccak256 sealed iceberg sizeCommitment hiding parent order size for VernierEngine.createMandate on Elysium L2.",
    inputSchema: {
      type: "object",
      properties: {
        totalSize: { type: "number" },
        saltHex: { type: "string" },
        scheduleSeedHex: { type: "string" }
      },
      required: ["totalSize"]
    }
  }
];

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type"
    }
  });
}

export const onRequestOptions = async () => jsonResponse({ ok: true });

export const onRequestGet = async () =>
  jsonResponse({
    protocol: "Vernier MCP Server (Pre-window Hyperliquid Public L2 + CoinGecko Market Intelligence)",
    version: "1.0.0",
    supportedAssets: SUPPORTED_ASSETS.map((a) => a.symbol),
    tools: MCP_TOOLS
  });

export const onRequestPost = async (context: { request: Request }) => {
  try {
    const body: any = await context.request.json();
    const id = body?.id ?? 1;
    const method = body?.method;

    if (method === "initialize") {
      return jsonResponse({
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: "2024-11-05",
          serverInfo: { name: "vernier-elysium-mcp", version: "1.0.0" },
          capabilities: { tools: {} }
        }
      });
    }

    if (method === "tools/list") {
      return jsonResponse({
        jsonrpc: "2.0",
        id,
        result: { tools: MCP_TOOLS }
      });
    }

    if (method === "tools/call") {
      const toolName = body?.params?.name;
      const args = body?.params?.arguments ?? {};

      if (toolName === "vernier_get_cross_venue_regime") {
        const asset = getAssetBySymbol(String(args.symbol ?? "HYPE"));
        const book = await fetchHyperCoreBook(asset.assetId, "normal", true);
        const regime = await fetchCoinGeckoRegime(asset.assetId, book);
        return jsonResponse({
          jsonrpc: "2.0",
          id,
          result: {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  { asset: asset.symbol, hyperCore: book, coinGeckoRegime: regime },
                  null,
                  2
                )
              }
            ]
          }
        });
      }

      if (toolName === "vernier_simulate_pretrade_tca") {
        const asset = getAssetBySymbol(String(args.symbol ?? "HYPE"));
        const isBuy = String(args.side ?? "buy").toLowerCase() !== "sell";
        const totalSize = Number(args.totalSize ?? asset.defaultMandateSize);
        const book = await fetchHyperCoreBook(asset.assetId, "normal", isBuy);
        const regime = await fetchCoinGeckoRegime(asset.assetId, book);
        const tca = simulatePreTradeTca({
          book,
          regime,
          isBuy,
          totalSize,
          maxSlippageBps: 45,
          maxDepthParticipationBps: Number(args.maxDepthParticipationBps ?? 2500),
          maxSpreadBps: 25,
          maxCrossVenueDislocationBps: Number(args.maxDislocationBps ?? 28)
        });
        return jsonResponse({
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: JSON.stringify(tca, null, 2) }]
          }
        });
      }

      if (toolName === "vernier_prepare_sealed_commitment") {
        const totalSizeE8 = toE8(Number(args.totalSize ?? 1000));
        const salt =
          (args.saltHex as `0x${string}` | undefined) ??
          keccak256(toHex(`vernier-salt-${Date.now()}-${Math.random()}`));
        const scheduleSeed =
          (args.scheduleSeedHex as `0x${string}` | undefined) ??
          keccak256(toHex(`vernier-seed-${Date.now()}-${Math.random()}`));
        const sizeCommitment = keccak256(
          encodeAbiParameters(parseAbiParameters("uint256, bytes32, bytes32"), [
            totalSizeE8,
            salt,
            scheduleSeed
          ])
        );

        return jsonResponse({
          jsonrpc: "2.0",
          id,
          result: {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  { totalSizeE8: totalSizeE8.toString(), salt, scheduleSeed, sizeCommitment },
                  null,
                  2
                )
              }
            ]
          }
        });
      }

      return jsonResponse({
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: `Unknown tool: ${toolName}` }
      });
    }

    return jsonResponse({
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Unsupported JSON-RPC method: ${method}` }
    });
  } catch (err: any) {
    return jsonResponse(
      { jsonrpc: "2.0", id: null, error: { code: -32603, message: err?.message ?? "Internal MCP error" } },
      500
    );
  }
};
