import { getAssetById } from "../../src/lib/chains";
import { fetchCoinGeckoRegime, fetchHyperCoreBook } from "../../src/lib/market-data";
import { signCoinGeckoRegimeAttestation } from "../../src/lib/regime-signer";

/**
 * Server-side EIP-712 CoinGecko Regime Attestation Endpoint (Cloudflare Pages Edge Function)
 *
 * Strictly requires REGIME_SIGNER_PRIVATE_KEY configured as a Cloudflare Pages secret.
 * Never exposes private keys to the client bundle.
 */
export const onRequestGet = async (context: { request: Request; env?: Record<string, string> }) => {
  const serverPk = context.env?.REGIME_SIGNER_PRIVATE_KEY as `0x${string}` | undefined;
  const cgKey = context.env?.COINGECKO_API_KEY;

  if (!serverPk || !/^0x[0-9a-fA-F]{64}$/.test(serverPk)) {
    return new Response(
      JSON.stringify({
        error: "Server-side REGIME_SIGNER_PRIVATE_KEY is not configured in Cloudflare Pages secrets.",
        coingeckoKeyConfigured: Boolean(cgKey)
      }),
      { status: 503, headers: { "Content-Type": "application/json" } }
    );
  }

  try {
    const url = new URL(context.request.url);
    const assetId = Number(url.searchParams.get("assetId") ?? "0");
    const chainId = Number(url.searchParams.get("chainId") ?? "99801");
    const verifyingContract = (url.searchParams.get("verifyingContract") ??
      "0x0000000000000000000000000000000000000000") as `0x${string}`;

    const asset = getAssetById(assetId);
    const book = await fetchHyperCoreBook(asset.assetId, "normal", true);
    const regime = await fetchCoinGeckoRegime(asset.assetId, book);
    const signed = await signCoinGeckoRegimeAttestation(
      regime,
      chainId,
      verifyingContract,
      serverPk
    );

    return new Response(
      JSON.stringify({
        asset: asset.symbol,
        source: regime.source,
        volatilityMethod: regime.volatilityMethod,
        signer: signed.signer,
        signerMode: signed.signerMode,
        signature: signed.signature,
        attestation: {
          assetId: signed.attestation.assetId,
          globalVwapE8: signed.attestation.globalVwapE8.toString(),
          globalVolume24hUsdE8: signed.attestation.globalVolume24hUsdE8.toString(),
          realizedVolBps: signed.attestation.realizedVolBps,
          crossVenueSpreadBps: signed.attestation.crossVenueSpreadBps,
          recommendedSliceFactorBps: signed.attestation.recommendedSliceFactorBps,
          attestedAtMs: signed.attestation.attestedAtMs.toString(),
          validUntilMs: signed.attestation.validUntilMs.toString()
        }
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
      JSON.stringify({ error: err?.message ?? "Failed to sign CoinGecko regime attestation" }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }
};
