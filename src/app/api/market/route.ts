import { NextRequest, NextResponse } from "next/server";
import { getAssetById } from "@/lib/chains";
import { AnomalyScenario, fetchCoinGeckoRegime, fetchHyperCoreBook } from "@/lib/market-data";
import { simulatePreTradeTca } from "@/lib/tca";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const sp = req.nextUrl.searchParams;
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

    return NextResponse.json({
      asset,
      book,
      regime,
      tca,
      timestampMs: Date.now()
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message ?? "Failed to compute market and TCA feed" },
      { status: 500 }
    );
  }
}
