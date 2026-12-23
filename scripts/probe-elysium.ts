import { createPublicClient, http, type Chain } from "viem";
import { elysiumMainnet, elysiumTestnet } from "../src/lib/chains";

const ARB_SYS = "0x0000000000000000000000000000000000000064" as const;
const CANDIDATE_PRECOMPILES: Array<{ label: string; address: `0x${string}` }> = [
  ...Array.from({ length: 19 }, (_, idx) => {
    const hex = (0x800 + idx).toString(16).padStart(4, "0");
    return {
      label: `0x${hex}`,
      address: `0x000000000000000000000000000000000000${hex}` as `0x${string}`
    };
  }),
  { label: "HyperEVM-CoreWriter-candidate", address: "0x3333333333333333333333333333333333333333" }
];

async function probeNetwork(name: string, chain: Chain, rpcUrl: string) {
  const client = createPublicClient({ chain, transport: http(rpcUrl) });
  console.log(`\n=== ${name} (Chain ID ${chain.id}) :: ${rpcUrl} ===`);

  const blockNumber = await client.getBlockNumber();
  console.log(`latest block: ${blockNumber}`);

  try {
    const arbBlockHex = await client.call({
      to: ARB_SYS,
      data: "0xa3b1b31d" // arbBlockNumber()
    });
    const arbBlock = arbBlockHex.data ? BigInt(arbBlockHex.data) : 0n;
    console.log(`ArbSys(0x64).arbBlockNumber(): ${arbBlock} [LIVE]`);
  } catch (err: any) {
    console.log(`ArbSys(0x64).arbBlockNumber(): FAILED (${err?.shortMessage ?? err?.message})`);
  }

  let sentinelCount = 0;
  let codeCount = 0;
  const details: string[] = [];

  for (const item of CANDIDATE_PRECOMPILES) {
    const code = await client.getCode({ address: item.address });
    if (!code || code === "0x") {
      continue;
    }
    if (code === "0xfe") {
      sentinelCount++;
    } else {
      codeCount++;
      details.push(`${item.label}: deployed bytecode (${code.length} hex chars)`);
    }
  }

  console.log(`0x800..0x812 sentinels (0xfe): ${sentinelCount}`);
  console.log(`Non-sentinel deployed contracts: ${codeCount}`);
  for (const d of details) console.log(`  -> ${d}`);

  // Probe 0x800 eth_call behavior explicitly
  try {
    const res = await client.call({
      to: "0x0000000000000000000000000000000000000800",
      data: "0x"
    });
    console.log(`eth_call(0x800, 0x): returned ${res.data ?? "0x"}`);
  } catch (err: any) {
    const msg = err?.details ?? err?.shortMessage ?? err?.message ?? String(err);
    console.log(`eth_call(0x800, 0x): REVERTED -> ${msg}`);
  }
}

async function main() {
  const target = process.argv[2] ?? "all";
  if (target === "all" || target === "testnet") {
    await probeNetwork(
      "Elysium Testnet",
      elysiumTestnet,
      process.env.ELYSIUM_TESTNET_RPC_URL || "https://testnet-rpc.elysium.kinetiq.xyz"
    );
  }
  if (target === "all" || target === "mainnet") {
    await probeNetwork(
      "Elysium Mainnet",
      elysiumMainnet,
      process.env.ELYSIUM_MAINNET_RPC_URL || "https://rpc.elysium.kinetiq.xyz"
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
