import fs from "node:fs";
import path from "node:path";
import solc from "solc";

const ROOT = process.cwd();
const CONTRACTS_DIR = path.join(ROOT, "contracts");
const OUT_DIR = path.join(ROOT, "src", "generated");

function collectSolFiles(dir: string, baseDir = dir): Record<string, { content: string }> {
  const sources: Record<string, { content: string }> = {};
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      Object.assign(sources, collectSolFiles(fullPath, baseDir));
    } else if (entry.isFile() && entry.name.endsWith(".sol")) {
      const rel = path.relative(baseDir, fullPath).replace(/\\/g, "/");
      sources[rel] = { content: fs.readFileSync(fullPath, "utf8") };
    }
  }
  return sources;
}

function main() {
  const sources = collectSolFiles(CONTRACTS_DIR);
  const input = {
    language: "Solidity",
    sources,
    settings: {
      viaIR: true,
      optimizer: {
        enabled: true,
        runs: 200
      },
      outputSelection: {
        "*": {
          "*": ["abi", "evm.bytecode.object", "evm.deployedBytecode.object"]
        }
      }
    }
  };

  console.log(`Compiling ${Object.keys(sources).length} Solidity files with solc ${solc.version()}...`);
  const rawOutput = solc.compile(JSON.stringify(input));
  const output = JSON.parse(rawOutput);

  if (output.errors) {
    let hasFatal = false;
    for (const err of output.errors) {
      if (err.severity === "error") {
        hasFatal = true;
        console.error(err.formattedMessage);
      } else {
        console.warn(err.formattedMessage);
      }
    }
    if (hasFatal) {
      process.exit(1);
    }
  }

  const artifacts: Record<
    string,
    {
      contractName: string;
      sourceName: string;
      abi: unknown[];
      bytecode: `0x${string}`;
      deployedBytecode: `0x${string}`;
    }
  > = {};

  for (const [sourceName, fileContracts] of Object.entries<any>(output.contracts ?? {})) {
    for (const [contractName, data] of Object.entries<any>(fileContracts)) {
      const bytecode = data.evm?.bytecode?.object ? (`0x${data.evm.bytecode.object}` as const) : ("0x" as const);
      const deployedBytecode = data.evm?.deployedBytecode?.object
        ? (`0x${data.evm.deployedBytecode.object}` as const)
        : ("0x" as const);

      artifacts[contractName] = {
        contractName,
        sourceName,
        abi: data.abi,
        bytecode,
        deployedBytecode
      };
    }
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const outFile = path.join(OUT_DIR, "contracts.json");
  fs.writeFileSync(outFile, JSON.stringify(artifacts, null, 2), "utf8");
  console.log(`Compiled ${Object.keys(artifacts).length} contracts -> ${outFile}`);
}

main();
