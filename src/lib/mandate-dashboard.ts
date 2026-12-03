export type SectionId = "overview" | "vaults" | "replay" | "about";
export type StrategyFilter = "All" | "Volatile" | "Stable";
export type VaultStatus = "Active" | "Wind Down" | "Draft";
export type LiveChartRange = "1H" | "24H" | "7D" | "ALL";

export interface TvlHistoryPoint {
  block: number;
  tvl: number;
  label: string;
}

export interface MandateDraft {
  maxPositions: number;
  performanceFeeBps: number;
  epochSeconds: number;
  twapWindowSeconds: number;
  maxDrawdownBps: number;
  slashBps: number;
  minBondRatioBps: number;
}

export interface MandateVault {
  id: string;
  name: string;
  symbol: string;
  pair: string;
  curator: string;
  curatorAddress: string;
  curatorInitials: string;
  strategy: "Volatile" | "Stable";
  tvl: number;
  weekChange: number;
  sharePrice: number;
  highWaterMark: number;
  drawdownBps: number;
  bond: number;
  performanceFeeBps: number;
  range: string;
  status: VaultStatus;
  contractAddress: string;
}

export type DemoVault = MandateVault;

export const UNICHAIN_SEPOLIA_CONFIG = {
  chainId: 1301,
  networkName: "Unichain Sepolia",
  rpcUrl: "https://sepolia.unichain.org",
  blockExplorer: "https://sepolia.uniscan.xyz",
  contracts: {
    poolManager: "0x00B036B58a818B1BC34d502D3fE730Db729e62AC",
    mandateHook: "0x29e775C699cA99286c32130cBf6F43FAeeE21a80",
    vaultDeployer: "0x9a230338424361ac4cf4fe9aac65456a61bf7abb",
    vaultFactory: "0xdE702051723d16fb2392ca020054A528B031811f",
    vaultMigrator: "0x7d5b0A9854EF266C77e5e8bc911f7c821502dE91",
    currency0: "0x31d0220469e10c4E71834a79b1f276d740d3768F", // USDC (numeraire, 6 decimals)
    currency1: "0x4200000000000000000000000000000000000006", // WETH (18 decimals)
    weth: "0x4200000000000000000000000000000000000006",
    usdc: "0x31d0220469e10c4E71834a79b1f276d740d3768F",
    conservativeVault: "0x02C69E9D75B4dDBB76337Ba7F98face776Dec9ff",
    dynamicVault: "0xae68C9141586bE8549A97f15f5BD30e0F5137C99",
    curator: "0xa5325031120B9d136b54faF40517181C997E1676",
  },
  faucets: {
    circleUsdc: "https://faucet.circle.com",
    unichainEth: "https://faucet.unichain.org",
  },
} as const;

export const SEPOLIA_CONFIG = UNICHAIN_SEPOLIA_CONFIG;

export const APP_NAV_ITEMS: ReadonlyArray<{ id: SectionId; label: string }> = [
  { id: "overview", label: "Overview" },
  { id: "vaults", label: "Vaults" },
  { id: "replay", label: "Replay" },
  { id: "about", label: "About Mandate" },
];

export const INITIAL_MANDATE_DRAFT: MandateDraft = {
  maxPositions: 2,
  performanceFeeBps: 1000,
  epochSeconds: 3600,
  twapWindowSeconds: 1800,
  maxDrawdownBps: 800,
  slashBps: 5000,
  minBondRatioBps: 500,
};

export const SEPOLIA_VAULTS: MandateVault[] = [
  {
    id: "conservative-vault",
    name: "Mandate Conservative Vault",
    symbol: "MNDT-CONS",
    pair: "ETH / USDC",
    curator: "0xa532...1676",
    curatorAddress: "0xa5325031120B9d136b54faF40517181C997E1676",
    curatorInitials: "CV",
    strategy: "Stable",
    tvl: 1.0,
    weekChange: 0,
    sharePrice: 1.0,
    highWaterMark: 1.0,
    drawdownBps: 800,
    bond: 2,
    performanceFeeBps: 1000,
    range: "120 – 600 ticks (± 3% narrow)",
    status: "Active",
    contractAddress: "0x02C69E9D75B4dDBB76337Ba7F98face776Dec9ff",
  },
  {
    id: "dynamic-vault",
    name: "Mandate Dynamic Vault",
    symbol: "MNDT-DYN",
    pair: "ETH / USDC",
    curator: "0xa532...1676",
    curatorAddress: "0xa5325031120B9d136b54faF40517181C997E1676",
    curatorInitials: "DV",
    strategy: "Volatile",
    tvl: 1.0,
    weekChange: 0,
    sharePrice: 1.0,
    highWaterMark: 1.0,
    drawdownBps: 1500,
    bond: 2,
    performanceFeeBps: 1500,
    range: "120 – 1,800 ticks (± 10% dynamic)",
    status: "Active",
    contractAddress: "0xae68C9141586bE8549A97f15f5BD30e0F5137C99",
  },
];

export const DEMO_VAULTS: MandateVault[] = SEPOLIA_VAULTS;

export const REPLAY_SCORECARD = {
  conservative: {
    name: "Mandate Conservative Vault",
    returnPct: "+3.97%",
    peakDrawdown: "−2.1%",
    tradingFees: "$3,478.75",
    perfFees: "$287.81",
    bondStatus: "2.0 USDC intact",
    slashEvents: "0 breaches",
    status: "Active",
  },
  dynamic: {
    name: "Mandate Dynamic Vault",
    returnPct: "+7.64%",
    peakDrawdown: "−3.4%",
    tradingFees: "$7,137.45",
    perfFees: "$857.49",
    bondStatus: "2.0 USDC intact",
    slashEvents: "0 breaches",
    status: "Active",
  },
  benchmark: {
    name: "Passive Hold Benchmark",
    returnPct: "+6.20%",
    peakDrawdown: "−7.4%",
    tradingFees: "$0.00",
    perfFees: "$0.00",
    bondStatus: "Unbonded",
    slashEvents: "None",
  },
};

interface JsonRpcCallSpec {
  method: string;
  params: unknown[];
}

async function batchJsonRpc(calls: JsonRpcCallSpec[]): Promise<(string | null)[]> {
  if (calls.length === 0) return [];
  const payload = calls.map((c, idx) => ({
    jsonrpc: "2.0",
    id: idx + 1,
    method: c.method,
    params: c.params,
  }));

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(SEPOLIA_CONFIG.rpcUrl, {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 350));
          continue;
        }
        return calls.map(() => null);
      }
      const ct = res.headers.get("content-type") || "";
      if (!ct.includes("application/json")) return calls.map(() => null);
      const json = await res.json();
      if (!Array.isArray(json)) return calls.map(() => null);

      const byId = new Map<number, string | null>();
      for (const item of json) {
        if (item && typeof item.id === "number") {
          byId.set(item.id, typeof item.result === "string" ? item.result : null);
        }
      }
      return calls.map((_, idx) => byId.get(idx + 1) ?? null);
    } catch {
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 350));
        continue;
      }
      return calls.map(() => null);
    }
  }
  return calls.map(() => null);
}

async function safeEthCallRpc(
  to: string,
  data: string,
  blockTag: string = "latest"
): Promise<string | null> {
  const [res] = await batchJsonRpc([{ method: "eth_call", params: [{ to, data }, blockTag] }]);
  return res ?? null;
}

const VAULT_DEPLOY_BLOCK = 68691420;

function formatRelativeBlockLabel(blocksAgo: number): string {
  if (blocksAgo <= 90) return "Now";
  if (blocksAgo < 3600) return `-${Math.round(blocksAgo / 60)}m`;
  if (blocksAgo < 86400) return `-${Math.round(blocksAgo / 3600)}h`;
  return `-${(blocksAgo / 86400).toFixed(1)}d`;
}

/// Fetches real historical on-chain TVL snapshots by querying CuratorVault.NAV() across archive blocks on Unichain Sepolia.
export async function fetchOnChainTvlHistory(
  vaultAddresses: string[],
  range: LiveChartRange = "ALL",
  samples = 12
): Promise<TvlHistoryPoint[]> {
  if (vaultAddresses.length === 0) return [];
  try {
    const [blockHex] = await batchJsonRpc([{ method: "eth_blockNumber", params: [] }]);
    const latest =
      typeof blockHex === "string" && blockHex.startsWith("0x")
        ? parseInt(blockHex, 16)
        : 0;
    if (!latest || latest <= VAULT_DEPLOY_BLOCK) return [];

    const spanByRange: Record<LiveChartRange, number> = {
      "1H": 3_600,
      "24H": 86_400,
      "7D": 604_800,
      ALL: latest - VAULT_DEPLOY_BLOCK,
    };

    const startBlock = Math.max(VAULT_DEPLOY_BLOCK, latest - spanByRange[range]);
    const count = Math.max(4, samples);
    const blockNumbers = Array.from({ length: count }, (_, i) =>
      i === count - 1
        ? latest
        : Math.floor(startBlock + (i * (latest - startBlock)) / (count - 1))
    );

    // Send all historical NAV() reads in a single JSON-RPC batch to avoid rate-limiting
    const batchCalls: JsonRpcCallSpec[] = [];
    for (let idx = 0; idx < blockNumbers.length; idx++) {
      const tag = idx === count - 1 ? "latest" : `0x${blockNumbers[idx]!.toString(16)}`;
      for (const addr of vaultAddresses) {
        batchCalls.push({ method: "eth_call", params: [{ to: addr, data: "0x52fd856b" }, tag] });
      }
    }

    const batchResults = await batchJsonRpc(batchCalls);
    const points: TvlHistoryPoint[] = [];
    const stride = vaultAddresses.length;
    for (let idx = 0; idx < blockNumbers.length; idx++) {
      let tvl = 0;
      let anyValid = false;
      for (let vIdx = 0; vIdx < stride; vIdx++) {
        const hex = batchResults[idx * stride + vIdx];
        if (hex && hex.startsWith("0x") && hex.length > 2) {
          try {
            tvl += Number(BigInt(hex)) / 1e6;
            anyValid = true;
          } catch {}
        }
      }
      if (anyValid) {
        points.push({
          block: blockNumbers[idx]!,
          tvl: Number(tvl.toFixed(6)),
          label: idx === count - 1 ? "Live" : formatRelativeBlockLabel(latest - blockNumbers[idx]!),
        });
      }
    }

    return points;
  } catch (err) {
    console.error("Failed to fetch on-chain TVL history:", err);
    return [];
  }
}

function decodeAbiString(hex: string | null | undefined): string {
  if (!hex || !hex.startsWith("0x") || hex.length < 130) return "";
  try {
    const body = hex.slice(2);
    const offset = parseInt(body.slice(0, 64), 16) * 2;
    const len = parseInt(body.slice(offset, offset + 64), 16);
    if (!Number.isFinite(len) || len <= 0 || len > 256) return "";
    const strHex = body.slice(offset + 64, offset + 64 + len * 2);
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = parseInt(strHex.slice(i * 2, i * 2 + 2), 16);
    }
    return new TextDecoder().decode(bytes);
  } catch {
    return "";
  }
}

function parseHexBigInt(hex: string | null | undefined, fallback: bigint = 0n): bigint {
  if (!hex || hex === "0x" || hex === "0x0" || !hex.startsWith("0x")) {
    return fallback;
  }
  try {
    return BigInt(hex);
  } catch {
    return fallback;
  }
}

function decodeVaultMetricsSlice(slice: (string | null | undefined)[]): {
  tvl: number;
  sharePrice: number;
  highWaterMark: number;
  bond: number;
  status: VaultStatus;
} | null {
  const [navHex, supplyHex, priceHex, hwmHex, statusHex, bondHex] = slice;
  const navRaw = parseHexBigInt(navHex, 0n);
  const supplyWei = parseHexBigInt(supplyHex, 0n);
  const priceWei = parseHexBigInt(priceHex, 10n ** 18n);
  const sharePrice = Number(priceWei) / 1e18;

  // Prefer exact on-chain NAV() in 6-decimal USDC; fall back to full-precision (supply * price) / 1e36
  const tvl =
    navHex && navHex !== "0x"
      ? Number(navRaw) / 1e6
      : Number((supplyWei * priceWei) / 10n ** 30n) / 1e6;

  const hwmWei = parseHexBigInt(hwmHex, 10n ** 18n);
  const highWaterMark = Number(hwmWei) / 1e18;

  const statusVal = statusHex && statusHex !== "0x" ? parseInt(statusHex, 16) : 1;
  const status: VaultStatus = statusVal === 2 ? "Wind Down" : "Active";

  const bondWei = parseHexBigInt(bondHex, 0n);
  const bond =
    bondWei > 0n
      ? bondWei > 10n ** 12n
        ? Number(bondWei / 10n ** 18n)
        : Number(bondWei) / 1e6
      : 0;

  if (supplyWei === 0n && bondWei === 0n && (!statusHex || statusHex === "0x")) {
    return null;
  }

  return { tvl, sharePrice, highWaterMark, bond, status };
}

function buildVaultMetricCalls(vaultAddress: string): JsonRpcCallSpec[] {
  const padVault = vaultAddress.toLowerCase().replace("0x", "").padStart(64, "0");
  return [
    { method: "eth_call", params: [{ to: vaultAddress, data: "0x52fd856b" }, "latest"] }, // NAV()
    { method: "eth_call", params: [{ to: vaultAddress, data: "0x18160ddd" }, "latest"] }, // totalSupply()
    { method: "eth_call", params: [{ to: vaultAddress, data: "0x87269729" }, "latest"] }, // sharePrice()
    { method: "eth_call", params: [{ to: vaultAddress, data: "0x1e8410da" }, "latest"] }, // highWaterMark()
    { method: "eth_call", params: [{ to: vaultAddress, data: "0x200d2ed2" }, "latest"] }, // status()
    { method: "eth_call", params: [{ to: SEPOLIA_CONFIG.contracts.vaultFactory, data: `0xd42fd0ed${padVault}` }, "latest"] }, // curatorBonds(vault)
  ];
}

export async function fetchOnChainVaultMetrics(vaultAddress: string): Promise<{
  tvl: number;
  sharePrice: number;
  highWaterMark: number;
  bond: number;
  status: VaultStatus;
} | null> {
  try {
    const results = await batchJsonRpc(buildVaultMetricCalls(vaultAddress));
    return decodeVaultMetricsSlice(results);
  } catch (err) {
    console.error("Failed to fetch on-chain vault metrics:", err);
    return null;
  }
}

/// Discovers all vaults registered in VaultFactory (including newly deployed vaults) and loads live on-chain metrics.
export async function fetchAllOnChainVaults(): Promise<MandateVault[]> {
  try {
    const factory = SEPOLIA_CONFIG.contracts.vaultFactory;
    const lenHex = await safeEthCallRpc(factory, "0x4cd18577"); // allVaultsLength()
    const total = lenHex && lenHex !== "0x" ? Math.min(parseInt(lenHex, 16), 25) : 0;

    const knownByAddr = new Map<string, MandateVault>(
      SEPOLIA_VAULTS.map((v) => [v.contractAddress.toLowerCase(), v])
    );

    const discoveredAddresses: string[] = [];
    if (total > 0) {
      const addrCalls: JsonRpcCallSpec[] = Array.from({ length: total }, (_, i) => ({
        method: "eth_call",
        params: [{ to: factory, data: `0x9094a91e${i.toString(16).padStart(64, "0")}` }, "latest"],
      }));
      const addrResults = await batchJsonRpc(addrCalls);
      for (const raw of addrResults) {
        if (raw && raw.length >= 42) {
          discoveredAddresses.push(`0x${raw.slice(-40)}`);
        }
      }
    }

    const orderedAddresses =
      discoveredAddresses.length > 0
        ? discoveredAddresses
        : SEPOLIA_VAULTS.map((v) => v.contractAddress);

    // Fetch live metrics for ALL discovered vaults in a single JSON-RPC batch
    const allMetricCalls: JsonRpcCallSpec[] = orderedAddresses.flatMap((addr) => buildVaultMetricCalls(addr));
    const allMetricResults = await batchJsonRpc(allMetricCalls);

    const vaults = await Promise.all(
      orderedAddresses.map(async (addr, idx) => {
        const known = knownByAddr.get(addr.toLowerCase());
        const metrics = decodeVaultMetricsSlice(allMetricResults.slice(idx * 6, idx * 6 + 6));
        if (known) {
          return metrics
            ? {
                ...known,
                tvl: metrics.tvl,
                sharePrice: metrics.sharePrice,
                highWaterMark: metrics.highWaterMark,
                bond: metrics.bond,
                status: metrics.status,
              }
            : known;
        }

        // Newly deployed vault discovered dynamically from VaultFactory (batched)
        const padAddr = addr.toLowerCase().replace("0x", "").padStart(64, "0");
        const [nameHex, symbolHex, curatorHex, mandateHex] = await batchJsonRpc([
          { method: "eth_call", params: [{ to: addr, data: "0x06fdde03" }, "latest"] }, // name()
          { method: "eth_call", params: [{ to: addr, data: "0x95d89b41" }, "latest"] }, // symbol()
          { method: "eth_call", params: [{ to: addr, data: "0xe66f53b7" }, "latest"] }, // curator()
          { method: "eth_call", params: [{ to: SEPOLIA_CONFIG.contracts.mandateHook, data: `0x30bee5d0${padAddr}` }, "latest"] }, // getMandate(vault)
        ]);

        const name = decodeAbiString(nameHex) || `Mandate Vault #${idx + 1}`;
        const symbol = decodeAbiString(symbolHex) || `MNDT-${idx + 1}`;
        const curatorAddress =
          curatorHex && curatorHex.length >= 42
            ? `0x${curatorHex.slice(-40)}`
            : SEPOLIA_CONFIG.contracts.curator;
        const curatorShort = `${curatorAddress.slice(0, 6)}...${curatorAddress.slice(-4)}`;

        let minTicks = 120;
        let maxTicks = 1200;
        let perfFeeBps = 1000;
        let drawdownBps = 1000;
        if (mandateHex && mandateHex.startsWith("0x") && mandateHex.length >= 2 + 64 * 10) {
          const body = mandateHex.slice(2);
          const word = (i: number) => parseInt(body.slice(i * 64, (i + 1) * 64), 16);
          minTicks = word(0) || 120;
          maxTicks = word(1) || 1200;
          perfFeeBps = word(4) || 1000;
          drawdownBps = word(7) || 1000;
        }

        const initials = symbol.replace(/[^A-Z0-9]/gi, "").slice(0, 2).toUpperCase() || "MV";
        return {
          id: `vault-${addr.toLowerCase()}`,
          name,
          symbol,
          pair: "ETH / USDC",
          curator: curatorShort,
          curatorAddress,
          curatorInitials: initials,
          strategy: drawdownBps <= 1000 ? ("Stable" as const) : ("Volatile" as const),
          tvl: metrics?.tvl ?? 0,
          weekChange: 0,
          sharePrice: metrics?.sharePrice ?? 1.0,
          highWaterMark: metrics?.highWaterMark ?? 1.0,
          drawdownBps,
          bond: metrics?.bond ?? 0,
          performanceFeeBps: perfFeeBps,
          range: `${minTicks} – ${maxTicks.toLocaleString()} ticks`,
          status: metrics?.status ?? ("Active" as const),
          contractAddress: addr,
        };
      })
    );

    return vaults;
  } catch (err) {
    console.error("Failed to discover on-chain vaults:", err);
    return SEPOLIA_VAULTS;
  }
}

export function filterVaults(
  vaults: MandateVault[],
  search: string,
  strategy: StrategyFilter,
): MandateVault[] {
  const normalized = search.trim().toLowerCase();
  return vaults.filter((vault) => {
    const matchesQuery =
      normalized.length === 0 ||
      `${vault.name} ${vault.symbol} ${vault.pair} ${vault.curator} ${vault.curatorAddress} ${vault.strategy} ${vault.contractAddress}`
        .toLowerCase()
        .includes(normalized);
    const matchesStrategy = strategy === "All" || vault.strategy === strategy;
    return matchesQuery && matchesStrategy;
  });
}

export function getMandateValidationErrors(draft: MandateDraft): (keyof MandateDraft)[] {
  const errors: (keyof MandateDraft)[] = [];
  if (!Number.isInteger(draft.maxPositions) || draft.maxPositions < 1 || draft.maxPositions > 3) {
    errors.push("maxPositions");
  }
  if (!Number.isInteger(draft.performanceFeeBps) || draft.performanceFeeBps < 0 || draft.performanceFeeBps > 2000) {
    errors.push("performanceFeeBps");
  }
  if (!Number.isInteger(draft.epochSeconds) || draft.epochSeconds < 3600) {
    errors.push("epochSeconds");
  }
  if (!Number.isInteger(draft.twapWindowSeconds) || draft.twapWindowSeconds < 1800) {
    errors.push("twapWindowSeconds");
  }
  if (!Number.isInteger(draft.maxDrawdownBps) || draft.maxDrawdownBps < 100 || draft.maxDrawdownBps > 5000) {
    errors.push("maxDrawdownBps");
  }
  if (!Number.isInteger(draft.slashBps) || draft.slashBps < 1 || draft.slashBps > 10000) {
    errors.push("slashBps");
  }
  if (!Number.isInteger(draft.minBondRatioBps) || draft.minBondRatioBps < 100) {
    errors.push("minBondRatioBps");
  }
  return errors;
}
