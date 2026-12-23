import { getAssetById } from "../../src/lib/chains";
import {
  type AnomalyScenario,
  fetchCoinGeckoRegime,
  fetchHyperCoreBook
} from "../../src/lib/market-data";
import { simulatePreTradeTca } from "../../src/lib/tca";

export const onRequestGet = async (context: { request: Request; env?: Record<string, string> }) => {
  try {
    const url = new URL(context.request.url);
    const sp = url.searchParams;
    const assetId = Number(sp.get("assetId") ?? "0");
    const asset = getAssetById(assetId);
    const isBuy = (sp.get("isBuy") ?? "true") !== "false";
    const totalSize = Math.max(0.0001, Number(sp.get("size") ?? asset.defaultMandateSize));
    const maxSlippageBps = Math.max(5, Number(sp.get("maxSlippageBps") ?? "45"));
    const maxDepthParticipationBps = Math.max(100, Number(sp.get("maxDepthParticipationBps") ?? "2500"));
    const maxSpreadBps = Math.max(2, Number(sp.get("maxSpreadBps") ?? "25"));
    const maxCrossVenueDislocationBps = Math.max(5, Number(sp.get("maxDislocationBps") ?? "28"));
    const scenario = (sp.get("scenario") ?? "normal") as AnomalyScenario;

    const book = await fetchHyperCoreBook(asset.assetId, scenario, isBuy);
    const regime = await fetchCoinGeckoRegime(asset.assetId, book);
    const tca = simulatePreTradeTca({
      book,
      regime,
      isBuy,
      totalSize,
      maxSlippageBps,
      maxDepthParticipationBps,
      maxSpreadBps,
      maxCrossVenueDislocationBps
    });

    return new Response(
      JSON.stringify({
        asset,
        book,
        regime,
        tca,
        timestampMs: Date.now()
      }),
      {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
          "Access-Control-Allow-Origin": "*"
        }
      }
    );
  } catch (err: any) {
    return new Response(
      JSON.stringify({ error: err?.message ?? "Failed to compute market and TCA feed" }),
      {
        status: 500,
        headers: { "Content-Type": "application/json" }
      }
    );
  }
};
