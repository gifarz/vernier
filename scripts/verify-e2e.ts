import assert from "node:assert/strict";

const BASE = process.env.VERIFY_BASE_URL || "http://127.0.0.1:3120";

async function main() {
  console.log(`Verifying Vernier full-stack application at ${BASE}...`);

  // 1. Verify HTML routes
  for (const route of ["/", "/desk", "/privacy", "/terms"]) {
    const res = await fetch(`${BASE}${route}`);
    assert.equal(res.status, 200, `Expected 200 on ${route}, got ${res.status}`);
    const html = await res.text();
    assert.ok(html.includes("Vernier"), `Expected branded HTML on ${route}`);
    console.log(`[OK] GET ${route} -> 200 (${html.length} bytes)`);
  }

  // 2. Verify /api/market
  const marketRes = await fetch(`${BASE}/api/market?assetId=0&size=8500&isBuy=true&scenario=normal`);
  assert.equal(marketRes.status, 200);
  const marketJson = await marketRes.json();
  assert.equal(marketJson.book.symbol, "HYPE");
  assert.ok(marketJson.tca.naiveSweepImpactBps > 0);
  console.log(
    `[OK] GET /api/market -> HYPE mid $${marketJson.book.midPrice} (${marketJson.book.source}), CoinGecko VWAP $${marketJson.regime.globalVwapUsd.toFixed(3)} (${marketJson.regime.source}), projected savings $${Math.round(marketJson.tca.projectedSavingsUsd)}`
  );

  // 3. Verify /api/mcp (Model Context Protocol JSON-RPC)
  const mcpCommitRes = await fetch(`${BASE}/api/mcp`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name: "vernier_prepare_sealed_commitment",
        arguments: { totalSize: 2500 }
      }
    })
  });
  assert.equal(mcpCommitRes.status, 200);
  const mcpCommitJson = await mcpCommitRes.json();
  const commitmentPayload = JSON.parse(mcpCommitJson.result.content[0].text);
  assert.ok(commitmentPayload.sizeCommitment.startsWith("0x"));
  console.log(`[OK] POST /api/mcp -> sizeCommitment ${commitmentPayload.sizeCommitment.slice(0, 18)}...`);

  // 4. Verify /api/devnet end-to-end Solidity EVM workflow
  const createRes = await fetch(`${BASE}/api/devnet`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      action: "create_mandate",
      assetId: 0,
      isBuy: true,
      sizeCommitment: commitmentPayload.sizeCommitment,
      maxSlippageBps: 55,
      maxDepthParticipationBps: 2500,
      maxSpreadBps: 25,
      maxCrossVenueDislocationBps: 28,
      minSliceSize: 50,
      maxSliceSize: 900
    })
  });
  assert.equal(createRes.status, 200);
  const createJson = await createRes.json();
  const mandateId = createJson.state.activeMandate.mandateId;
  assert.equal(createJson.state.activeMandate.status, "ACTIVE");
  console.log(`[OK] POST /api/devnet (create_mandate #${mandateId}) -> ACTIVE`);

  // Test cross-venue dislocation circuit breaker
  const squeezeRes = await fetch(`${BASE}/api/devnet`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      action: "execute_slice",
      mandateId,
      scenario: "hypercore_squeeze",
      requestedSliceCap: 900
    })
  });
  assert.equal(squeezeRes.status, 200);
  const squeezeJson = await squeezeRes.json();
  assert.equal(squeezeJson.state.activeMandate.slicesPaused, 1);
  console.log(`[OK] POST /api/devnet (hypercore_squeeze) -> SlicePaused recorded on chain`);

  // Auto-complete remaining slices under normal market
  const autoRes = await fetch(`${BASE}/api/devnet`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      action: "auto_execute",
      mandateId,
      scenario: "normal",
      targetTotalSize: 2500
    })
  });
  assert.equal(autoRes.status, 200);
  const autoJson = await autoRes.json();
  assert.equal(autoJson.state.activeMandate.executedSize, 2500);
  console.log(
    `[OK] POST /api/devnet (auto_execute) -> Filled 2,500 HYPE across ${autoJson.state.activeMandate.slicesFilled} slices`
  );

  // Reveal commitment and verify TCA proof
  const revealRes = await fetch(`${BASE}/api/devnet`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      action: "reveal_mandate",
      mandateId,
      totalSize: 2500,
      salt: commitmentPayload.salt,
      scheduleSeed: commitmentPayload.scheduleSeed
    })
  });
  assert.equal(revealRes.status, 200);
  const revealJson = await revealRes.json();
  assert.equal(revealJson.state.activeMandate.status, "COMPLETED");
  console.log(
    `[OK] POST /api/devnet (reveal_mandate) -> COMPLETED, saved ${revealJson.state.activeMandate.tca.slippageSavedVsSweepBps} bps vs market sweep`
  );

  console.log("ALL END-TO-END VERIFICATION CHECKS PASSED.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
