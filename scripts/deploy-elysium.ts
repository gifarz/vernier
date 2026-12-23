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

  console.log(`Deploying Vernier protocol to ${chain.name} (Chain ID ${chain.id}) from ${account.address}...`);

  const verifierHash = await walletClient.deployContract({
    abi: artifacts.VernierRegimeVerifier.abi,
    bytecode: artifacts.VernierRegimeVerifier.bytecode,
    args: [regimeSigner]
  });
  const verifierReceipt = await publicClient.waitForTransactionReceipt({ hash: verifierHash });
  const verifierAddress = verifierReceipt.contractAddress!;
  console.log(`VernierRegimeVerifier deployed at ${verifierAddress} (tx: ${verifierHash})`);

  const engineHash = await walletClient.deployContract({
    abi: artifacts.VernierEngine.abi,
    bytecode: artifacts.VernierEngine.bytecode,
    args: [el1ReadAddress, coreWriterAddress, verifierAddress]
  });
  const engineReceipt = await publicClient.waitForTransactionReceipt({ hash: engineHash });
  const engineAddress = engineReceipt.contractAddress!;
  console.log(`VernierEngine deployed at ${engineAddress} (tx: ${engineHash})`);

  const deploymentOut = {
    network: chain.name,
    chainId: chain.id,
    deployedAt: new Date().toISOString(),
    deployer: account.address,
    regimeSigner,
    el1Read: el1ReadAddress,
    coreWriter: coreWriterAddress,
    vernierRegimeVerifier: verifierAddress,
    vernierEngine: engineAddress,
    transactions: {
      verifier: verifierHash,
      engine: engineHash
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
