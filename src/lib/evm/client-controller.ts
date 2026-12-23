import { toE8 } from "../chains";
import {
  type AnomalyScenario,
  type CoinGeckoRegimeFeed,
  type HyperCoreBookFeed,
  applyScenarioToBook,
  fetchCoinGeckoRegime,
  fetchHyperCoreBook
} from "../market-data";
import type { DevnetStateResponse } from "./types";
import { VernierEvmRuntime } from "./vernier-vm";

let browserRuntimePromise: Promise<VernierEvmRuntime> | null = null;

function getBrowserRuntime(): Promise<VernierEvmRuntime> {
  if (!browserRuntimePromise) {
    browserRuntimePromise = VernierEvmRuntime.create();
  }
  return browserRuntimePromise;
}

async function loadMarketFeeds(
  assetId: number,
  scenario: AnomalyScenario,
  isBuy: boolean,
  arrivalMidOverride?: number
): Promise<{ book: HyperCoreBookFeed; regime: CoinGeckoRegimeFeed }> {
  try {
    const res = await fetch(
      `/api/market?assetId=${assetId}&isBuy=${isBuy}&scenario=${scenario}`,
      { cache: "no-store" }
    );
    if (res.ok) {
      const json = await res.json();
      if (json?.book && json?.regime) {
        let regime: CoinGeckoRegimeFeed = json.regime;
        if (scenario === "hypercore_squeeze" && arrivalMidOverride) {
          const globalVwapUsd = arrivalMidOverride;
          const dislocationBps = Math.round(
            ((json.book.midPrice - globalVwapUsd) / globalVwapUsd) * 10_000
          );
          regime = {
            ...regime,
            globalVwapUsd,
            dislocationVsHyperCoreBps: dislocationBps
          };
        }
        return { book: json.book, regime };
      }
    }
  } catch {
    // Fallback to direct client fetch / calibrated mirror below
  }

  const baseBook = await fetchHyperCoreBook(assetId, "normal", isBuy);
  const book = applyScenarioToBook(baseBook, scenario, isBuy);
  const regime = await fetchCoinGeckoRegime(assetId, book, arrivalMidOverride);
  return { book, regime };
}

export async function readClientEvmState(params: {
  assetId: number;
  scenario: AnomalyScenario;
  isBuy: boolean;
}): Promise<DevnetStateResponse> {
  const rt = await getBrowserRuntime();
  const currentMandate = rt.activeMandateId ? await rt.getMandateView(rt.activeMandateId) : null;
  const effectiveAssetId =
    currentMandate && currentMandate.status === "ACTIVE" ? currentMandate.assetId : params.assetId;
  const effectiveIsBuy =
    currentMandate && currentMandate.status === "ACTIVE" ? currentMandate.isBuy : params.isBuy;

  const { book, regime } = await loadMarketFeeds(
    effectiveAssetId,
    params.scenario,
    effectiveIsBuy,
    currentMandate?.arrivalMidUsd
  );
  await rt.syncOrderBookToEL1Read(book);
  return rt.buildStateSnapshot(book, regime, params.scenario);
}

export async function executeClientEvmAction(
  action: string,
  body: Record<string, any>
): Promise<{ message: string; state: DevnetStateResponse }> {
  const scenario = (body?.scenario ?? "normal") as AnomalyScenario;
  const rt = await getBrowserRuntime();
  const currentMandate = rt.activeMandateId ? await rt.getMandateView(rt.activeMandateId) : null;
  const assetId = Number(body?.assetId ?? currentMandate?.assetId ?? 0);
  const isBuy =
    typeof body?.isBuy === "boolean" ? body.isBuy : (currentMandate?.isBuy ?? true);

  const { book, regime } = await loadMarketFeeds(
    action === "create_mandate" ? assetId : (currentMandate?.assetId ?? assetId),
    action === "create_mandate" ? "normal" : scenario,
    action === "create_mandate" ? isBuy : (currentMandate?.isBuy ?? isBuy),
    currentMandate?.arrivalMidUsd
  );
  await rt.syncOrderBookToEL1Read(book);

  let message = "";

  if (action === "bind_agent") {
    await rt.bindTradeAgent();
    message = "Trade only HyperCore agent bound on VernierEngine.";
  } else if (action === "create_mandate") {
    const { mandateId } = await rt.createMandate({
      assetId,
      isBuy,
      sizeCommitment: body.sizeCommitment,
      maxSlippageBps: Number(body.maxSlippageBps ?? 45),
      maxDepthParticipationBps: Number(body.maxDepthParticipationBps ?? 2500),
      maxSpreadBps: Number(body.maxSpreadBps ?? 25),
      maxCrossVenueDislocationBps: Number(body.maxCrossVenueDislocationBps ?? 28),
      minSliceSizeE8: toE8(Number(body.minSliceSize ?? 1)),
      maxSliceSizeE8: toE8(Number(body.maxSliceSize ?? 1000)),
      hcBlockNumber: book.hcBlockNumber
    });
    message = `Committed sealed mandate #${mandateId} on VernierEngine. Parent order size hidden behind keccak256 commitment.`;
  } else if (action === "sample_depth") {
    const mandateId = Number(body.mandateId ?? rt.activeMandateId);
    await rt.sampleBookDepth(mandateId, book.hcBlockNumber);
    message = "Sampled live EL1Read L2 ladder into 100 ms Orbit anti spoofing depth ring.";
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

      const fresh = await loadMarketFeeds(view.assetId, "normal", view.isBuy, view.arrivalMidUsd);
      await rt.syncOrderBookToEL1Read(fresh.book);

      const stepRes = await rt.executeSliceWithRegime({
        mandateId,
        keeperRequestedCapE8: toE8(remaining),
        regimeFeed: fresh.regime,
        book: fresh.book,
        settleCallbackImmediately: true
      });
      if (stepRes.pausedReason) break;
    }
    message = "Completed calibrated depth slices. Ready to reveal commitment and mint TCA receipt.";
  } else if (action === "self_heal_timeout") {
    const mandateId = Number(body.mandateId ?? rt.activeMandateId);
    await rt.selfHealStuckIntent(mandateId, true);
    message =
      "Self healed stuck IN_FLIGHT mandate by reading settled HyperCore position delta directly via EL1Read.";
  } else if (action === "reveal_mandate") {
    const mandateId = Number(body.mandateId ?? rt.activeMandateId);
    await rt.revealAndCompleteMandate({
      mandateId,
      totalSizeE8: toE8(Number(body.totalSize)),
      salt: body.salt,
      scheduleSeed: body.scheduleSeed
    });
    message = "Commitment verified on chain. Permanent TCA execution receipt minted.";
  } else if (action === "cancel_mandate") {
    const mandateId = Number(body.mandateId ?? rt.activeMandateId);
    await rt.cancelMandate(mandateId);
    message = `Mandate #${mandateId} cancelled on chain.`;
  } else {
    throw new Error(`Unsupported action: ${action}`);
  }

  const latest = await loadMarketFeeds(
    book.assetId,
    scenario,
    isBuy,
    currentMandate?.arrivalMidUsd
  );
  await rt.syncOrderBookToEL1Read(latest.book);
  const state = await rt.buildStateSnapshot(latest.book, latest.regime, scenario);
  return { message, state };
}
