import { NextRequest, NextResponse } from "next/server";
import { toE8 } from "@/lib/chains";
import { getSharedVernierRuntime } from "@/lib/evm/vernier-vm";
import {
  type AnomalyScenario,
  fetchCoinGeckoRegime,
  fetchHyperCoreBook
} from "@/lib/market-data";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const sp = req.nextUrl.searchParams;
    const assetId = Number(sp.get("assetId") ?? "0");
    const scenario = (sp.get("scenario") ?? "normal") as AnomalyScenario;
    const isBuy = (sp.get("isBuy") ?? "true") !== "false";

    const rt = await getSharedVernierRuntime();
    const currentMandate = rt.activeMandateId ? await rt.getMandateView(rt.activeMandateId) : null;
    const effectiveAssetId = currentMandate && currentMandate.status === "ACTIVE" ? currentMandate.assetId : assetId;
    const effectiveIsBuy = currentMandate && currentMandate.status === "ACTIVE" ? currentMandate.isBuy : isBuy;

    const book = await fetchHyperCoreBook(effectiveAssetId, scenario, effectiveIsBuy);
    await rt.syncOrderBookToEL1Read(book);
    const regime = await fetchCoinGeckoRegime(
      effectiveAssetId,
      book,
      currentMandate?.arrivalMidUsd
    );

    const snapshot = await rt.buildStateSnapshot(book, regime, scenario);
    return NextResponse.json(snapshot);
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message ?? "Failed to read Vernier devnet state" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const action = String(body?.action ?? "");
    const scenario = (body?.scenario ?? "normal") as AnomalyScenario;
    const rt = await getSharedVernierRuntime();

    const currentMandate = rt.activeMandateId ? await rt.getMandateView(rt.activeMandateId) : null;
    const assetId = Number(body?.assetId ?? currentMandate?.assetId ?? 0);
    const isBuy =
      typeof body?.isBuy === "boolean" ? body.isBuy : (currentMandate?.isBuy ?? true);

    const book = await fetchHyperCoreBook(
      action === "create_mandate" ? assetId : (currentMandate?.assetId ?? assetId),
      action === "create_mandate" ? "normal" : scenario,
      action === "create_mandate" ? isBuy : (currentMandate?.isBuy ?? isBuy)
    );
    await rt.syncOrderBookToEL1Read(book);

    const regime = await fetchCoinGeckoRegime(
      book.assetId,
      book,
      currentMandate?.arrivalMidUsd
    );

    let message = "";

    if (action === "bind_agent") {
      await rt.bindTradeAgent();
      message = "Simulated trade only agent bound inside local devnet EVM.";
    } else if (action === "create_mandate") {
      const maxSlice = Number(body.maxSliceSize ?? 1000);
      const { mandateId } = await rt.createMandate({
        assetId,
        isBuy,
        sizeCommitment: body.sizeCommitment,
        maxSlippageBps: Number(body.maxSlippageBps ?? 45),
        maxDepthParticipationBps: Number(body.maxDepthParticipationBps ?? 2500),
        maxSpreadBps: Number(body.maxSpreadBps ?? 25),
        maxCrossVenueDislocationBps: Number(body.maxCrossVenueDislocationBps ?? 28),
        minSliceSizeE8: toE8(Number(body.minSliceSize ?? 1)),
        maxSliceSizeE8: toE8(maxSlice),
        maxCumulativeSizeE8: toE8(Number(body.maxCumulativeSize ?? maxSlice * 5)),
        hcBlockNumber: book.hcBlockNumber
      });
      message = `Committed sealed mandate #${mandateId} in local devnet EVM under a public cumulative hard cap.`;
    } else if (action === "sample_depth") {
      const mandateId = Number(body.mandateId ?? rt.activeMandateId);
      await rt.sampleBookDepth(mandateId, book.hcBlockNumber);
      message = "Sampled Hyperliquid public L2 ladder into simulated EL1Read 3 block depth ring.";
    } else if (action === "execute_slice") {
      const mandateId = Number(body.mandateId ?? rt.activeMandateId);
      const requestedCapE8 = toE8(Number(body.requestedSliceCap ?? 0));
      const settleImmediately = scenario !== "callback_delay";

      const res = await rt.executeSliceWithRegime({
        mandateId,
        keeperRequestedCapE8: requestedCapE8,
        regimeFeed: regime,
        book,
        settleCallbackImmediately: settleImmediately
      });

      if (res.pausedReason) {
        message = `On chain safeguard tripped: SlicePaused(${res.pausedReason}). Toxic execution avoided and logged on chain.`;
      } else if (!settleImmediately) {
        message =
          "Emitted IOC child intent via ElysiumCoreWriter and simulated dropped keeper callback. Mandate is now locked IN_FLIGHT.";
      } else {
        message = "Executed depth calibrated IOC child slice via ElysiumCoreWriter and reconciled callback fill.";
      }
    } else if (action === "auto_execute") {
      const mandateId = Number(body.mandateId ?? rt.activeMandateId);
      const targetTotal = Number(body.targetTotalSize ?? 0);
      let safetyCounter = 0;

      while (safetyCounter < 18) {
        safetyCounter++;
        const view = await rt.getMandateView(mandateId);
        if (!view || view.status !== "ACTIVE") break;
        const remaining = targetTotal - view.executedSize;
        if (remaining <= 1e-6) break;

        const freshBook = await fetchHyperCoreBook(view.assetId, "normal", view.isBuy);
        await rt.syncOrderBookToEL1Read(freshBook);
        const freshRegime = await fetchCoinGeckoRegime(view.assetId, freshBook, view.arrivalMidUsd);

        const stepRes = await rt.executeSliceWithRegime({
          mandateId,
          keeperRequestedCapE8: toE8(remaining),
          regimeFeed: freshRegime,
          book: freshBook,
          settleCallbackImmediately: true
        });
        if (stepRes.pausedReason) break;
      }
      message = "Completed calibrated depth slices. Ready to reveal commitment and mint TCA receipt.";
    } else if (action === "self_heal_timeout") {
      const mandateId = Number(body.mandateId ?? rt.activeMandateId);
      await rt.selfHealStuckIntent(mandateId, true);
      message =
        "Self healed stuck IN_FLIGHT mandate in local devnet using simulated EL1Read position delta.";
    } else if (action === "reveal_mandate") {
      const mandateId = Number(body.mandateId ?? rt.activeMandateId);
      await rt.revealAndCompleteMandate({
        mandateId,
        totalSizeE8: toE8(Number(body.totalSize)),
        salt: body.salt,
        scheduleSeed: body.scheduleSeed
      });
      message = "Commitment verified in local devnet EVM. Simulated TCA execution receipt generated.";
    } else if (action === "cancel_mandate") {
      const mandateId = Number(body.mandateId ?? rt.activeMandateId);
      await rt.cancelMandate(mandateId);
      message = `Mandate #${mandateId} cancelled in local devnet EVM.`;
    } else {
      return NextResponse.json({ error: `Unsupported action: ${action}` }, { status: 400 });
    }

    const latestBook = await fetchHyperCoreBook(book.assetId, scenario, isBuy);
    await rt.syncOrderBookToEL1Read(latestBook);
    const latestRegime = await fetchCoinGeckoRegime(
      latestBook.assetId,
      latestBook,
      currentMandate?.arrivalMidUsd
    );

    const state = await rt.buildStateSnapshot(latestBook, latestRegime, scenario);
    return NextResponse.json({ message, state });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message ?? "Vernier EVM execution failed" },
      { status: 400 }
    );
  }
}
