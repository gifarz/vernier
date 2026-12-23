import fs from "node:fs";
import path from "node:path";
import { createPublicClient, createWalletClient, defineChain, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";

export const elysiumTestnet = defineChain({
  id: 99801,
  name: "Elysium Testnet",
  nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 },
  rpcUrls: {
    default: { http: [process.env.ELYSIUM_TESTNET_RPC_URL || "https://testnet-rpc.elysium.kinetiq.xyz"] }
  },
  blockExplorers: {
    default: { name: "Elysium Testnet Explorer", url: "https://elysium.kinetiq.xyz/testnet-explorer" }
  }
});

export const elysiumMainnet = defineChain({
  id: 99901,
  name: "Elysium",
  nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 },
  rpcUrls: {
    default: { http: [process.env.ELYSIUM_MAINNET_RPC_URL || "https://rpc.elysium.kinetiq.xyz"] }
  },
  blockExplorers: {
    default: { name: "Elysium Explorer", url: "https://elysium.kinetiq.xyz/explorer" }
  }
});

async function main() {
  const networkArg = process.argv[2] || "testnet";
  const chain = networkArg === "mainnet" ? elysiumMainnet : elysiumTestnet;
  const pk = process.env.DEPLOYER_PRIVATE_KEY as `0x${string}` | undefined;

  if (!pk) {
    console.error(
      "Missing DEPLOYER_PRIVATE_KEY. Set DEPLOYER_PRIVATE_KEY and optional REGIME_SIGNER_ADDRESS, EL1_READ_ADDRESS, CORE_WRITER_ADDRESS."
    );
    process.exit(1);
  }

  const artifactsPath = path.join(process.cwd(), "src", "generated", "contracts.json");
  if (!fs.existsSync(artifactsPath)) {
    console.error("Compiled artifacts missing. Run `npm run compile:contracts` first.");
    process.exit(1);
  }

  const artifacts = JSON.parse(fs.readFileSync(artifactsPath, "utf8"));
  const account = privateKeyToAccount(pk);
  const regimeSigner = (process.env.REGIME_SIGNER_ADDRESS as `0x${string}`) || account.address;
  const el1ReadAddress =
    (process.env.EL1_READ_ADDRESS as `0x${string}`) || "0x0000000000000000000000000000000000000800";
  const coreWriterAddress =
    (process.env.CORE_WRITER_ADDRESS as `0x${string}`) || "0x0000000000000000000000000000000000000801";

  const publicClient = createPublicClient({ chain, transport: http() });
  const walletClient = createWalletClient({ account, chain, transport: http() });

  console.log(`Deploying Vernier adapter suite to ${chain.name} (Chain ID ${chain.id}) from ${account.address}...`);

  // 1. Deploy pluggable EL1Read Book Adapter
  const bookAdapterHash = await walletClient.deployContract({
    abi: artifacts.EL1ReadBookAdapter.abi,
    bytecode: artifacts.EL1ReadBookAdapter.bytecode,
    args: [el1ReadAddress]
  });
  const bookAdapterReceipt = await publicClient.waitForTransactionReceipt({ hash: bookAdapterHash });
  const bookAdapterAddress = bookAdapterReceipt.contractAddress!;
  console.log(`EL1ReadBookAdapter deployed at ${bookAdapterAddress} (tx: ${bookAdapterHash})`);

  // 2. Deploy pluggable ElysiumCoreWriter Execution Adapter
  const execAdapterHash = await walletClient.deployContract({
    abi: artifacts.CoreWriterExecutionAdapter.abi,
    bytecode: artifacts.CoreWriterExecutionAdapter.bytecode,
    args: [coreWriterAddress]
  });
  const execAdapterReceipt = await publicClient.waitForTransactionReceipt({ hash: execAdapterHash });
  const execAdapterAddress = execAdapterReceipt.contractAddress!;
  console.log(`CoreWriterExecutionAdapter deployed at ${execAdapterAddress} (tx: ${execAdapterHash})`);

  // 3. Deploy EIP-712 CoinGecko Regime Verifier
  const verifierHash = await walletClient.deployContract({
    abi: artifacts.VernierRegimeVerifier.abi,
    bytecode: artifacts.VernierRegimeVerifier.bytecode,
    args: [regimeSigner]
  });
  const verifierReceipt = await publicClient.waitForTransactionReceipt({ hash: verifierHash });
  const verifierAddress = verifierReceipt.contractAddress!;
  console.log(`VernierRegimeVerifier deployed at ${verifierAddress} (tx: ${verifierHash})`);

  // 4. Deploy VernierEngine pointing to pluggable adapters (NOT hardcoded precompile addresses)
  const engineHash = await walletClient.deployContract({
    abi: artifacts.VernierEngine.abi,
    bytecode: artifacts.VernierEngine.bytecode,
    args: [bookAdapterAddress, execAdapterAddress, verifierAddress]
  });
  const engineReceipt = await publicClient.waitForTransactionReceipt({ hash: engineHash });
  const engineAddress = engineReceipt.contractAddress!;
  console.log(`VernierEngine deployed at ${engineAddress} (tx: ${engineHash})`);

  // 5. Wire engine address back into CoreWriterExecutionAdapter so callbacks relay strictly to VernierEngine
  const wireHash = await walletClient.writeContract({
    address: execAdapterAddress,
    abi: artifacts.CoreWriterExecutionAdapter.abi,
    functionName: "setEngine",
    args: [engineAddress]
  });
  await publicClient.waitForTransactionReceipt({ hash: wireHash });
  console.log(`CoreWriterExecutionAdapter.setEngine(${engineAddress}) tx: ${wireHash}`);

  const deploymentOut = {
    network: chain.name,
    chainId: chain.id,
    deployedAt: new Date().toISOString(),
    deployer: account.address,
    regimeSigner,
    el1ReadTarget: el1ReadAddress,
    coreWriterTarget: coreWriterAddress,
    bookAdapter: bookAdapterAddress,
    executionAdapter: execAdapterAddress,
    vernierRegimeVerifier: verifierAddress,
    vernierEngine: engineAddress,
    transactions: {
      bookAdapter: bookAdapterHash,
      executionAdapter: execAdapterHash,
      verifier: verifierHash,
      engine: engineHash,
      wireEngineCallback: wireHash
    }
  };

  fs.writeFileSync(
    path.join(process.cwd(), `deployment.${networkArg}.json`),
    JSON.stringify(deploymentOut, null, 2),
    "utf8"
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
