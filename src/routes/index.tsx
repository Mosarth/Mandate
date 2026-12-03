import { useMemo, useState, useEffect, useCallback, useRef, type FormEvent, type ReactNode } from "react";
import { createFileRoute } from "@tanstack/react-router";
import {
  Activity,
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowRight,
  ArrowUpRight,
  BadgeCheck,
  BarChart3,
  BookOpen,
  Check,
  ChevronDown,
  CircleDollarSign,
  CircleHelp,
  Clock3,
  Coins,
  Command,
  Compass,
  Copy,
  ExternalLink,
  Layers3,
  LogOut,
  Menu,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Wallet,
  X,
  Zap,
} from "lucide-react";

import { useWallet, truncateAddress } from "@/hooks/use-wallet";
import { DigitalTokenCounter } from "@/components/mandate/digital-counter";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  APP_NAV_ITEMS,
  SEPOLIA_CONFIG,
  SEPOLIA_VAULTS,
  REPLAY_SCORECARD,
  INITIAL_MANDATE_DRAFT,
  filterVaults,
  getMandateValidationErrors,
  fetchAllOnChainVaults,
  fetchOnChainTvlHistory,
  type MandateVault,
  type MandateDraft,
  type SectionId,
  type StrategyFilter,
  type LiveChartRange,
  type TvlHistoryPoint,
} from "@/lib/mandate-dashboard";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Mandate | Curator Accountability for Uniswap v4" },
      {
        name: "description",
        content:
          "Curator-managed Uniswap v4 liquidity vaults with on-chain mandates, bonded risk limits, and high-water-mark performance fees.",
      },
      {
        property: "og:title",
        content: "Mandate | Curator Accountability for Uniswap v4",
      },
      {
        property: "og:description",
        content:
          "An accountability protocol for curator-managed liquidity vaults, mandates, slashable bonds, and atomic cross-vault migration on Sepolia.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: MandateApp,
});

type ModalKind = "vault" | "deposit" | "withdraw" | "migrate" | "create" | "wallet" | "wrap" | "rebalance" | null;
type ChartRange = "1W" | "1M" | "3M" | "1Y";

// Real historical replay curve from contracts/scorecard.json (20 backtest samples over 1,000 swaps)
const replayCurvePoints = [
  0.9997, 1.0127, 0.9994, 1.0108, 1.0039, 1.0111, 1.0109, 1.0118,
  1.018, 1.0119, 1.0245, 1.0132, 1.0286, 0.9765, 0.9795, 0.9855,
  1.0231, 1.0159, 1.0347, 1.0764,
];

function computeChartCoords(values: number[], minVal: number, maxVal: number) {
  const width = 720;
  const inset = 12;
  const topPad = 20;
  const bottomY = 182;
  const usableH = bottomY - topPad;
  const span = maxVal - minVal;
  const safeSpan = span > 1e-9 ? span : 1;
  const denom = Math.max(1, values.length - 1);
  return values.map((value, index) => {
    const x = inset + (index * (width - inset * 2)) / denom;
    const normalized = span > 1e-9 ? Math.max(0, Math.min(1, (value - minVal) / safeSpan)) : 0.5;
    const y = bottomY - normalized * usableH;
    return { x, y, value };
  });
}

function padAddress(addr: string): string {
  return addr.toLowerCase().replace("0x", "").padStart(64, "0");
}

function padUint256(amount: bigint | number | string): string {
  return BigInt(amount).toString(16).padStart(64, "0");
}

function padInt24(val: number | string): string {
  let big = BigInt(val);
  if (big < 0n) {
    big = (1n << 256n) + big;
  }
  return big.toString(16).padStart(64, "0");
}

function parseDecimalToBigInt(value: string, decimals: number): bigint {
  const clean = value.trim();
  if (!clean || !/^\d+(\.\d*)?$/.test(clean)) return 0n;
  const [whole = "0", frac = ""] = clean.split(".");
  const paddedFrac = frac.slice(0, decimals).padEnd(decimals, "0");
  try {
    return BigInt(whole) * 10n ** BigInt(decimals) + BigInt(paddedFrac || "0");
  } catch {
    return 0n;
  }
}

function formatTokenUnits(wei: bigint, decimals = 18, displayDecimals = 4): string {
  if (wei <= 0n) return (0).toFixed(displayDecimals);
  const scale = 10n ** BigInt(decimals);
  const whole = wei / scale;
  const rem = wei % scale;
  const fracFull = rem.toString().padStart(decimals, "0");
  const fracTrunc = fracFull.slice(0, displayDecimals);
  if (whole === 0n && /^0+$/.test(fracTrunc)) {
    const exact = fracFull.replace(/0+$/, "");
    return exact ? `0.${exact}` : (0).toFixed(displayDecimals);
  }
  return `${whole.toString()}.${fracTrunc}`;
}

function formatExactInput(wei: bigint, decimals = 18, maxDecimals = 6): string {
  if (wei <= 0n) return "0";
  const scale = 10n ** BigInt(decimals);
  const whole = wei / scale;
  const rem = wei % scale;
  if (rem === 0n) return whole.toString();
  const fracFull = rem.toString().padStart(decimals, "0");
  let frac = fracFull.slice(0, maxDecimals).replace(/0+$/, "");
  if (whole === 0n && !frac) {
    // Never truncate a non-zero wei balance down to "0"
    frac = fracFull.replace(/0+$/, "");
  }
  return frac ? `${whole.toString()}.${frac}` : whole.toString();
}

function formatSharePrice(price: number): string {
  if (!Number.isFinite(price)) return "$1.0000";
  if (price >= 1_000_000) {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
      notation: "compact",
      maximumFractionDigits: 2,
    }).format(price);
  }
  return `$${price.toFixed(4)}`;
}

/** Convert raw 18-decimal vault shares into human-readable USDC value using the vault's live sharePrice. */
function sharesToUsdcValue(sharesWei: bigint, sharePrice: number): number {
  if (sharesWei <= 0n || !Number.isFinite(sharePrice) || sharePrice <= 0) return 0;
  return (Number(sharesWei) / 1e18) * sharePrice;
}

function formatUsdcInput(usdcVal: number): string {
  if (!Number.isFinite(usdcVal) || usdcVal <= 0) return "";
  return Number(usdcVal.toFixed(4)).toString();
}

/** Convert a user-entered USDC amount string into exact 18-decimal vault shares wei, bounded safely by availBal. */
function usdcInputToSharesWei(
  usdcStr: string,
  availBal: bigint | null,
  sharePrice: number
): { sharesWei: bigint; isOverdraw: boolean } {
  const reqUsdcMicro = parseDecimalToBigInt(usdcStr, 6);
  if (reqUsdcMicro <= 0n) return { sharesWei: 0n, isOverdraw: false };
  const safePrice = Number.isFinite(sharePrice) && sharePrice > 0 ? sharePrice : 1;

  if (availBal !== null) {
    if (availBal <= 0n) return { sharesWei: 0n, isOverdraw: true };
    const availUsdc = sharesToUsdcValue(availBal, safePrice);
    const availUsdcMicro = BigInt(Math.round(availUsdc * 1e6));
    if (availUsdcMicro <= 0n) return { sharesWei: availBal, isOverdraw: false };
    // Allow 100 micro-USDC ($0.0001) rounding tolerance when user clicks Max (4-decimal input)
    if (reqUsdcMicro > availUsdcMicro + 100n) {
      return { sharesWei: availBal + 1n, isOverdraw: true };
    }
    if (reqUsdcMicro >= availUsdcMicro) {
      return { sharesWei: availBal, isOverdraw: false };
    }
    const scaled = (availBal * reqUsdcMicro) / availUsdcMicro;
    return { sharesWei: scaled > availBal ? availBal : scaled, isOverdraw: false };
  }

  const priceScaled = BigInt(Math.max(1, Math.round(safePrice * 1e6)));
  const sharesWei = (reqUsdcMicro * 10n ** 18n) / priceScaled;
  return { sharesWei, isOverdraw: false };
}

function encodeAbiString(str: string): string {
  const bytes = new TextEncoder().encode(str);
  const lenHex = padUint256(bytes.length);
  let hex = "";
  for (const b of bytes) {
    hex += b.toString(16).padStart(2, "0");
  }
  const paddedChars = Math.max(64, Math.ceil(bytes.length / 32) * 64);
  return lenHex + hex.padEnd(paddedChars, "0");
}

function encodeCreateVaultCalldata(params: {
  name: string;
  symbol: string;
  draft: MandateDraft;
  bondAmountUsdc: bigint;
}): string {
  // VaultFactory.createVault(PoolKey, Currency, uint8, Mandate, uint256, string, string)
  // selector: 0x2232dfd4
  const encodedName = encodeAbiString(params.name);
  const encodedSymbol = encodeAbiString(params.symbol);
  const nameOffset = 20 * 32; // 640 bytes (5 PoolKey + 2 numeraire + 10 Mandate + 1 bond + 2 offsets)
  const symbolOffset = nameOffset + encodedName.length / 2;

  return (
    "0x2232dfd4" +
    padAddress(SEPOLIA_CONFIG.contracts.currency0) +
    padAddress(SEPOLIA_CONFIG.contracts.currency1) +
    padUint256(3000) +
    padInt24(60) +
    padAddress(SEPOLIA_CONFIG.contracts.mandateHook) +
    padAddress(SEPOLIA_CONFIG.contracts.currency0) +
    padUint256(6) +
    padInt24(120) +
    padInt24(1200) +
    padUint256(params.draft.maxPositions) +
    padUint256(3) +
    padUint256(params.draft.performanceFeeBps) +
    padUint256(params.draft.epochSeconds) +
    padUint256(params.draft.twapWindowSeconds) +
    padUint256(params.draft.maxDrawdownBps) +
    padUint256(params.draft.slashBps) +
    padUint256(params.draft.minBondRatioBps) +
    padUint256(params.bondAmountUsdc) +
    padUint256(nameOffset) +
    padUint256(symbolOffset) +
    encodedName +
    encodedSymbol
  );
}

const UNICHAIN_CHAIN_ID_HEX = "0x515"; // 1301

async function safePublicRpc(method: string, params: unknown[]): Promise<any> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(SEPOLIA_CONFIG.rpcUrl, {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
      if (!res.ok) {
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 300));
          continue;
        }
        return null;
      }
      const ct = res.headers.get("content-type") || "";
      if (!ct.includes("application/json")) return null;
      const json = await res.json();
      return json?.result ?? null;
    } catch {
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 300));
        continue;
      }
      return null;
    }
  }
  return null;
}

async function batchPublicEthCalls(
  calls: Array<{ to: string; data: string }>,
  provider?: any
): Promise<(bigint | null)[]> {
  if (calls.length === 0) return [];
  const payload = calls.map((c, idx) => ({
    jsonrpc: "2.0",
    id: idx + 1,
    method: "eth_call",
    params: [{ to: c.to, data: c.data }, "latest"],
  }));

  let rawResults: (string | null)[] = calls.map(() => null);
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
          await new Promise((r) => setTimeout(r, 300));
          continue;
        }
        break;
      }
      const ct = res.headers.get("content-type") || "";
      if (!ct.includes("application/json")) break;
      const json = await res.json();
      if (!Array.isArray(json)) break;
      const byId = new Map<number, string | null>();
      for (const item of json) {
        if (item && typeof item.id === "number") {
          byId.set(item.id, typeof item.result === "string" ? item.result : null);
        }
      }
      rawResults = calls.map((_, idx) => byId.get(idx + 1) ?? null);
      break;
    } catch {
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 300));
        continue;
      }
    }
  }

  // Fallback to injected browser wallet RPC if on Unichain Sepolia (1301) and public RPC dropped any call
  if (rawResults.some((r) => r === null) && provider && typeof provider.request === "function") {
    try {
      const cid = await provider.request({ method: "eth_chainId" });
      const parsedCid = typeof cid === "string" ? parseInt(cid, cid.startsWith("0x") ? 16 : 10) : Number(cid);
      if (parsedCid === SEPOLIA_CONFIG.chainId) {
        rawResults = await Promise.all(
          calls.map(async (c, idx): Promise<string | null> => {
            const existing = rawResults[idx] ?? null;
            if (existing !== null) return existing;
            try {
              const r = await provider.request({ method: "eth_call", params: [{ to: c.to, data: c.data }, "latest"] });
              return typeof r === "string" ? r : null;
            } catch {
              return null;
            }
          })
        );
      }
    } catch {}
  }

  return rawResults.map((hex) => {
    if (!hex || typeof hex !== "string" || !hex.startsWith("0x")) return null;
    if (hex === "0x") return 0n;
    try {
      return BigInt(hex);
    } catch {
      return null;
    }
  });
}

async function ethCallRead(to: string, data: string, provider?: any): Promise<bigint> {
  const [res] = await batchPublicEthCalls([{ to, data }], provider);
  return res ?? 0n;
}

async function simulatePublicEthCall(
  from: string,
  to: string,
  data: string
): Promise<{ ok: boolean; error?: string; errorData?: string }> {
  try {
    const res = await fetch(SEPOLIA_CONFIG.rpcUrl, {
      method: "POST",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "eth_call",
        params: [{ from, to, data }, "latest"],
      }),
    });
    if (!res.ok) return { ok: true }; // Don't block if RPC temporarily hiccups
    const ct = res.headers.get("content-type") || "";
    if (!ct.includes("application/json")) return { ok: true };
    const json = await res.json();
    if (json?.error) {
      return {
        ok: false,
        error: json.error.message || "Transaction simulation reverted on-chain.",
        errorData: typeof json.error.data === "string" ? json.error.data : undefined,
      };
    }
    return { ok: true };
  } catch {
    return { ok: true };
  }
}

async function checkAllowance(
  tokenAddress: string,
  owner: string | null | undefined,
  spender: string,
  provider?: any
): Promise<bigint> {
  if (!owner || !spender || !tokenAddress) return 0n;
  const data = `0xdd62ed3e${padAddress(owner)}${padAddress(spender)}`;
  return ethCallRead(tokenAddress, data, provider);
}

async function checkTokenBalance(
  tokenAddress: string,
  owner: string | null | undefined,
  provider?: any
): Promise<bigint> {
  if (!owner || !tokenAddress) return 0n;
  const data = `0x70a08231${padAddress(owner)}`;
  return ethCallRead(tokenAddress, data, provider);
}

async function checkAtomicBatchSupport(provider: any, account: string | null | undefined): Promise<boolean> {
  if (!provider || !account) return false;
  const parseCaps = (caps: any): boolean => {
    const chainCaps = caps?.[UNICHAIN_CHAIN_ID_HEX] ?? caps?.[UNICHAIN_CHAIN_ID_HEX.toLowerCase()];
    if (!chainCaps) return false;
    if (chainCaps?.atomic?.status === "supported") {
      return true;
    }
    if (chainCaps?.atomicBatch?.supported === true) {
      return true;
    }
    return false;
  };

  try {
    const caps = await provider.request({
      method: "wallet_getCapabilities",
      params: [account, [UNICHAIN_CHAIN_ID_HEX]],
    });
    if (parseCaps(caps)) return true;
  } catch {
    try {
      const caps = await provider.request({
        method: "wallet_getCapabilities",
        params: [account],
      });
      if (parseCaps(caps)) return true;
    } catch {
      return false;
    }
  }
  return false;
}

async function waitForTxReceipt(
  _provider: any,
  txHash: string,
  timeoutMs = 45000
): Promise<{ confirmed: boolean; reverted: boolean; receipt?: any }> {
  // Poll public Unichain Sepolia RPC directly so we never spam provider.request() in a loop.
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const receipt = await safePublicRpc("eth_getTransactionReceipt", [txHash]);
    if (receipt && receipt.blockNumber) {
      return {
        confirmed: true,
        reverted: receipt.status === "0x0" || receipt.status === 0,
        receipt,
      };
    }
    await new Promise((resolve) => setTimeout(resolve, 1200));
  }
  return { confirmed: false, reverted: false };
}

function extractVaultAddressFromReceipt(receipt: any): string | null {
  const logs = receipt?.logs;
  if (!Array.isArray(logs)) return null;
  const factoryLower = SEPOLIA_CONFIG.contracts.vaultFactory.toLowerCase();
  for (const log of logs) {
    if (
      typeof log?.address === "string" &&
      log.address.toLowerCase() === factoryLower &&
      Array.isArray(log?.topics) &&
      log.topics.length >= 4 &&
      typeof log.topics[1] === "string" &&
      log.topics[1].length >= 42
    ) {
      return `0x${log.topics[1].slice(-40)}`;
    }
  }
  return null;
}

async function waitForBatchCalls(
  provider: any,
  batchId: string,
  timeoutMs = 45000
): Promise<{ confirmed: boolean; reverted: boolean; txHash?: string }> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const statusRes = await provider.request({
        method: "wallet_getCallsStatus",
        params: [batchId],
      });
      const code = statusRes?.status;
      const receipts = statusRes?.receipts;
      if (code === 200 || code === "CONFIRMED") {
        const lastReceipt = Array.isArray(receipts) && receipts.length > 0 ? receipts[receipts.length - 1] : null;
        const reverted = Array.isArray(receipts)
          ? receipts.some((r: any) => r?.status === "0x0" || r?.status === 0)
          : false;
        return {
          confirmed: true,
          reverted,
          txHash: lastReceipt?.transactionHash,
        };
      }
      if (typeof code === "number" && code >= 400) {
        return { confirmed: true, reverted: true };
      }
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 1200));
  }
  return { confirmed: false, reverted: false };
}

async function sendAuthorizedTx(
  provider: any,
  from: string,
  tx: { to: string; data: string; value?: string }
): Promise<string> {
  const payload = { from, to: tx.to, data: tx.data, value: tx.value ?? "0x0" };
  try {
    return await provider.request({
      method: "eth_sendTransaction",
      params: [payload],
    });
  } catch (err: any) {
    const msg = String(err?.message || "").toLowerCase();
    if (err?.code === 4100 || msg.includes("not been authorized")) {
      const accounts: string[] = await provider.request({ method: "eth_requestAccounts" });
      const activeFrom = accounts?.[0];
      if (!activeFrom) throw err;
      return await provider.request({
        method: "eth_sendTransaction",
        params: [{ ...payload, from: activeFrom }],
      });
    }
    throw err;
  }
}

function formatTxError(err: any, fallback: string): string {
  if (err?.code === 4001) return "Transaction was cancelled in your wallet.";
  const raw = String(err?.data?.message || err?.shortMessage || err?.message || "");
  const hexData = String(
    err?.errorData || (typeof err?.data === "string" ? err.data : err?.data?.data || "")
  ).toLowerCase();
  const lower = raw.toLowerCase();

  if (err?.code === 4100 || lower.includes("not been authorized")) {
    return "Your wallet account was locked or switched. Please authorize the connection prompt in your wallet (or click Disconnect and reconnect) and try again.";
  }
  if (lower.includes("user rejected") || lower.includes("user denied") || lower.includes("cancelled")) {
    return "Transaction was cancelled in your wallet.";
  }
  if (lower.includes("insufficient funds")) {
    return "Insufficient Unichain Sepolia ETH to pay gas. Claim free testnet ETH at faucet.unichain.org.";
  }
  // Decode exact 4-byte Solidity custom error selectors returned by Unichain Sepolia RPC
  if (hexData.includes("c610993a")) {
    return "Blocked by MandateHook: tick range width is outside this vault's immutable mandate bounds.";
  }
  if (hexData.includes("f8ba3df5")) {
    return "Blocked by MandateHook: maximum rebalances per epoch reached for this vault.";
  }
  if (hexData.includes("df41452a")) {
    return "Blocked by MandateHook: vault has reached its maximum concurrent positions limit.";
  }
  if (hexData.includes("1cbb4b72") || lower.includes("onlycurator")) {
    return "Only this vault's authorized curator can execute this action.";
  }
  if (hexData.includes("29c1e1c2") || lower.includes("epochnotelapsed")) {
    // EpochNotElapsed(uint256 currentTimestamp, uint256 expectedTimestamp)
    const idx = hexData.indexOf("29c1e1c2");
    if (idx !== -1 && hexData.length >= idx + 8 + 128) {
      try {
        const curTs = BigInt("0x" + hexData.slice(idx + 8, idx + 72));
        const expTs = BigInt("0x" + hexData.slice(idx + 72, idx + 136));
        if (expTs > curTs) {
          const mins = Math.max(1, Math.ceil(Number(expTs - curTs) / 60));
          return `Epoch has not elapsed yet. settle() will be available in ~${mins} min.`;
        }
      } catch {}
    }
    return "Epoch has not elapsed yet. settle() is permitted once per 1-hour epoch.";
  }
  if (hexData.includes("37c021db") || lower.includes("tvlcapexceeded") || lower.includes("capexceeded")) {
    return "Deposit exceeds the vault's maximum TVL cap backed by the curator bond.";
  }
  if (hexData.includes("5bbe8622") || lower.includes("belowminimumdeposit")) {
    return "Deposit is below the vault's minimum initial deposit requirement (minimum ~0.1 USDC for a new vault).";
  }
  if (hexData.includes("a1d03145") || hexData.includes("4d4b7e34") || lower.includes("vaultinwinddown") || lower.includes("destinationinwinddown")) {
    return "Vault is in Wind-Down mode; new deposits and migrations into this vault are disabled.";
  }
  if (hexData.includes("39996567") || lower.includes("insufficientshares")) {
    return "Insufficient vault shares for this withdrawal or migration.";
  }
  if (hexData.includes("1f2a2005") || hexData.includes("9811e0c7") || lower.includes("zeroamount") || lower.includes("zeroshares")) {
    return "Amount cannot be zero or resulted in 0 shares.";
  }
  if (hexData.includes("3016023c") || lower.includes("differentpools")) {
    return "Atomic migration requires both vaults to manage the same Uniswap v4 pool.";
  }
  if (hexData.includes("8199f5f3") || lower.includes("slippageexceeded")) {
    return "Transaction reverted due to slippage limit.";
  }
  if (hexData.includes("14e6338c") || lower.includes("invalidmandateparameters")) {
    return "Invalid mandate parameters. Check positions, fee, drawdown, slash, and bond limits.";
  }
  if (hexData.includes("e92c469f") || lower.includes("insufficientbond")) {
    return "Curator bond amount must be greater than zero.";
  }
  if (hexData.includes("e450d38c") || lower.includes("transfer amount exceeds balance") || lower.includes("erc20insufficientbalance")) {
    return "Insufficient token balance on Unichain Sepolia. Claim free testnet USDC at faucet.circle.com.";
  }
  if (hexData.includes("fb8f41b2") || lower.includes("insufficient allowance") || lower.includes("erc20insufficientallowance")) {
    return "Token allowance not yet confirmed on-chain. Please wait 2 seconds and try again.";
  }
  if (lower.includes("<!doctype") || lower.includes("unexpected token")) {
    return fallback;
  }
  if (lower === "execution reverted" && fallback) {
    return fallback;
  }
  return raw ? raw.slice(0, 180) : fallback;
}

function MandateApp() {
  const wallet = useWallet();
  const [copiedAddress, setCopiedAddress] = useState(false);
  const [activeSection, setActiveSection] = useState<SectionId>("overview");
  const [vaults, setVaults] = useState<MandateVault[]>(SEPOLIA_VAULTS);
  const [search, setSearch] = useState("");
  const [strategy, setStrategy] = useState<StrategyFilter>("All");
  const [chartRange, setChartRange] = useState<ChartRange>("1Y");
  const [liveChartRange, setLiveChartRange] = useState<LiveChartRange>("ALL");
  const [tvlHistory, setTvlHistory] = useState<TvlHistoryPoint[]>([]);
  const [isLoadingChart, setIsLoadingChart] = useState(false);
  const [chartRefreshNonce, setChartRefreshNonce] = useState(0);
  const [modal, setModal] = useState<ModalKind>(null);
  const [selectedVaultId, setSelectedVaultId] = useState<string | null>("conservative-vault");
  const [actionAmount, setActionAmount] = useState("1"); // USDC numeraire
  const [actionAmountWeth, setActionAmountWeth] = useState("0"); // paired WETH (default 0 for single-token USDC vaults)
  const [currentUsdcAllowance, setCurrentUsdcAllowance] = useState<bigint | null>(null);
  const [currentWethAllowance, setCurrentWethAllowance] = useState<bigint | null>(null);
  const [currentShareAllowance, setCurrentShareAllowance] = useState<bigint | null>(null);
  const [factoryUsdcAllowance, setFactoryUsdcAllowance] = useState<bigint | null>(null);
  const [vaultShareBalances, setVaultShareBalances] = useState<Record<string, bigint>>({});
  const [selectedVaultShareBalance, setSelectedVaultShareBalance] = useState<bigint | null>(null);
  const [walletSupportsAtomicBatch, setWalletSupportsAtomicBatch] = useState(false);
  const [txStage, setTxStage] = useState("");
  const [rebalancePreset, setRebalancePreset] = useState<"narrow" | "dynamic" | "breach" | "custom">("narrow");
  const [rebalanceTickLower, setRebalanceTickLower] = useState("60");
  const [rebalanceTickUpper, setRebalanceTickUpper] = useState("300");
  const [rebalanceLiquidity, setRebalanceLiquidity] = useState("1000000");
  const [destinationId, setDestinationId] = useState("dynamic-vault");
  const [draft, setDraft] = useState<MandateDraft>(INITIAL_MANDATE_DRAFT);
  const [draftName, setDraftName] = useState("Mandate Custom Vault");
  const [draftSymbol, setDraftSymbol] = useState("MNDT-CUST");
  const [draftBondUsdc, setDraftBondUsdc] = useState("2");
  const [formMessage, setFormMessage] = useState("");
  const [announcement, setAnnouncement] = useState("");
  const [latestTxHash, setLatestTxHash] = useState<string | null>(null);
  const [lastTxReceipt, setLastTxReceipt] = useState<{
    kind: "Deposit" | "Withdraw" | "Migrate" | "Wrap ETH" | "Deploy Vault" | "Settle" | "Rebalance";
    direction: "up" | "down" | "transfer";
    amountText: string;
    vaultName: string;
    txHash: string | null;
    explorerUrl: string;
    timeLabel: string;
  } | null>(null);
  const [copiedTxUrl, setCopiedTxUrl] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [hasLiveSync, setHasLiveSync] = useState(false);
  const submittingRef = useRef(false);
  const postTxTimersRef = useRef<number[]>([]);

  const selectedVault: MandateVault =
    vaults.find((vault) => vault.id === selectedVaultId) ?? vaults[0] ?? SEPOLIA_VAULTS[0]!;
  const visibleVaults = useMemo(
    () => filterVaults(vaults, search, strategy),
    [vaults, search, strategy],
  );
  const totalValue = vaults.reduce((sum, vault) => sum + vault.tvl, 0);
  const totalBond = vaults.reduce((sum, vault) => sum + vault.bond, 0);
  const activeCount = vaults.filter((vault) => vault.status === "Active").length;
  const activeNav = APP_NAV_ITEMS.find((item) => item.id === activeSection) ?? APP_NAV_ITEMS[0]!;
  const walletUsdcNumber = Number(wallet.usdcRaw) / 1e6;
  const totalSharesUsdNumber = useMemo(() => {
    const hasEntries = Object.keys(vaultShareBalances).length > 0;
    if (hasEntries && hasLiveSync) {
      let totalUsd = 0;
      for (const v of vaults) {
        const bal = vaultShareBalances[v.id] ?? 0n;
        if (bal > 0n) {
          totalUsd += (Number(bal) / 1e18) * (v.sharePrice || 1);
        }
      }
      return totalUsd;
    }
    if (wallet.balancesSynced) {
      return wallet.vaultPositionUsd;
    }
    return null;
  }, [vaultShareBalances, vaults, hasLiveSync, wallet.balancesSynced, wallet.vaultPositionUsd]);
  const totalSharesAcrossAllVaults = useMemo(() => {
    if (totalSharesUsdNumber === null) return wallet.vaultShares;
    return `$${totalSharesUsdNumber.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }, [totalSharesUsdNumber, wallet.vaultShares]);

  const refreshVaultShareBalances = useCallback(async (targetVaults?: MandateVault[]) => {
    if (!wallet.account) {
      setVaultShareBalances({});
      return {};
    }
    const list = targetVaults && targetVaults.length > 0 ? targetVaults : vaults;
    const provider = wallet.getProvider?.();
    const paddedOwner = padAddress(wallet.account);
    const results = await batchPublicEthCalls(
      list.map((v) => ({ to: v.contractAddress, data: `0x70a08231${paddedOwner}` })),
      provider
    );
    let nextSnapshot: Record<string, bigint> = {};
    setVaultShareBalances((prev) => {
      const merged: Record<string, bigint> = { ...prev };
      list.forEach((v, idx) => {
        const bal = results[idx];
        if (bal !== null && bal !== undefined) {
          merged[v.id] = bal;
        }
      });
      nextSnapshot = merged;
      return merged;
    });
    return nextSnapshot;
  }, [wallet.account, wallet.getProvider, vaults]);

  const refreshAll = useCallback(async () => {
    wallet.refreshBalances?.();
    try {
      const updated = await fetchAllOnChainVaults();
      if (updated.length > 0) {
        setVaults(updated);
        setHasLiveSync(true);
        refreshVaultShareBalances(updated).catch(() => {});
        setChartRefreshNonce((n) => n + 1);
        return;
      }
    } catch (e) {
      console.error("Refresh error:", e);
    }
    setHasLiveSync(true);
    refreshVaultShareBalances().catch(() => {});
    setChartRefreshNonce((n) => n + 1);
  }, [wallet, refreshVaultShareBalances]);

  const recordConfirmedTx = useCallback(
    (opts: {
      kind: "Deposit" | "Withdraw" | "Migrate" | "Wrap ETH" | "Deploy Vault" | "Settle" | "Rebalance";
      direction: "up" | "down" | "transfer";
      amountText: string;
      vaultName: string;
      txHash?: string | null | undefined;
      fallbackAddress?: string | undefined;
      optimisticVaultDeltas?: Record<string, number> | undefined;
    }) => {
      const hash = opts.txHash && opts.txHash.startsWith("0x") ? opts.txHash : null;
      if (hash) setLatestTxHash(hash);
      const explorerUrl = hash
        ? `${SEPOLIA_CONFIG.blockExplorer}/tx/${hash}`
        : `${SEPOLIA_CONFIG.blockExplorer}/address/${opts.fallbackAddress || SEPOLIA_CONFIG.contracts.mandateHook}`;
      setLastTxReceipt({
        kind: opts.kind,
        direction: opts.direction,
        amountText: opts.amountText,
        vaultName: opts.vaultName,
        txHash: hash,
        explorerUrl,
        timeLabel: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
      });
      setCopiedTxUrl(false);

      // Apply immediate optimistic TVL step so digital counters start rolling the instant the modal closes,
      // then reconcile with fresh on-chain RPC reads at 0ms, +2s, and +5s.
      if (opts.optimisticVaultDeltas && Object.keys(opts.optimisticVaultDeltas).length > 0) {
        setHasLiveSync(true);
        setVaults((prev) =>
          prev.map((v) => {
            const delta = opts.optimisticVaultDeltas?.[v.id];
            if (typeof delta !== "number" || delta === 0) return v;
            return { ...v, tvl: Math.max(0, Number((v.tvl + delta).toFixed(6))) };
          })
        );
      }

      if (typeof window !== "undefined") {
        window.scrollTo({ top: 0, behavior: "smooth" });
        for (const t of postTxTimersRef.current) window.clearTimeout(t);
        postTxTimersRef.current = [
          window.setTimeout(() => {
            refreshAll();
          }, 1800),
          window.setTimeout(() => {
            refreshAll();
          }, 4800),
        ];
      }
      refreshAll();
    },
    [refreshAll]
  );

  useEffect(() => {
    return () => {
      for (const t of postTxTimersRef.current) window.clearTimeout(t);
    };
  }, []);

  const vaultAddressKey = useMemo(
    () => vaults.map((v) => v.contractAddress.toLowerCase()).join(","),
    [vaults]
  );

  useEffect(() => {
    let cancelled = false;
    const addresses = vaultAddressKey ? vaultAddressKey.split(",") : [];
    if (addresses.length === 0) return;
    setIsLoadingChart(true);
    fetchOnChainTvlHistory(addresses, liveChartRange, 12)
      .then((pts) => {
        if (!cancelled && pts.length > 0) {
          setTvlHistory(pts);
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoadingChart(false);
      });
    return () => {
      cancelled = true;
    };
  }, [vaultAddressKey, liveChartRange, chartRefreshNonce]);

  useEffect(() => {
    refreshAll();
  }, []);

  useEffect(() => {
    if (wallet.account) {
      refreshVaultShareBalances().catch(() => {});
    } else {
      setVaultShareBalances({});
    }
  }, [wallet.account, vaults.length]);

  useEffect(() => {
    let cancelled = false;
    const provider = wallet.getProvider?.();
    if (wallet.account && modal) {
      wallet.refreshBalances?.().catch(() => {});
    }
    if (wallet.account && selectedVault?.contractAddress && modal === "deposit") {
      checkAllowance(SEPOLIA_CONFIG.contracts.currency0, wallet.account, selectedVault.contractAddress, provider)
        .then((allowance) => {
          if (!cancelled) setCurrentUsdcAllowance(allowance);
        })
        .catch(() => {
          if (!cancelled) setCurrentUsdcAllowance(0n);
        });
      checkAllowance(SEPOLIA_CONFIG.contracts.currency1, wallet.account, selectedVault.contractAddress, provider)
        .then((allowance) => {
          if (!cancelled) setCurrentWethAllowance(allowance);
        })
        .catch(() => {
          if (!cancelled) setCurrentWethAllowance(0n);
        });
      checkAtomicBatchSupport(provider, wallet.account)
        .then((supported) => {
          if (!cancelled) setWalletSupportsAtomicBatch(supported);
        })
        .catch(() => {
          if (!cancelled) setWalletSupportsAtomicBatch(false);
        });
      setSelectedVaultShareBalance(null);
    } else if (wallet.account && selectedVault?.contractAddress && (modal === "withdraw" || modal === "migrate" || modal === "vault")) {
      refreshVaultShareBalances()
        .then((map) => {
          if (!cancelled) setSelectedVaultShareBalance(map[selectedVault.id] ?? 0n);
        })
        .catch(() => {
          if (!cancelled) setSelectedVaultShareBalance(0n);
        });
      if (modal === "migrate") {
        checkAllowance(selectedVault.contractAddress, wallet.account, SEPOLIA_CONFIG.contracts.vaultMigrator, provider)
          .then((allowance) => {
            if (!cancelled) setCurrentShareAllowance(allowance);
          })
          .catch(() => {
            if (!cancelled) setCurrentShareAllowance(0n);
          });
        checkAtomicBatchSupport(provider, wallet.account)
          .then((supported) => {
            if (!cancelled) setWalletSupportsAtomicBatch(supported);
          })
          .catch(() => {
            if (!cancelled) setWalletSupportsAtomicBatch(false);
          });
      } else {
        setCurrentShareAllowance(null);
        setWalletSupportsAtomicBatch(false);
      }
      setCurrentUsdcAllowance(null);
      setCurrentWethAllowance(null);
      setFactoryUsdcAllowance(null);
    } else if (wallet.account && modal === "create") {
      checkAllowance(SEPOLIA_CONFIG.contracts.currency0, wallet.account, SEPOLIA_CONFIG.contracts.vaultFactory, provider)
        .then((allowance) => {
          if (!cancelled) setFactoryUsdcAllowance(allowance);
        })
        .catch(() => {
          if (!cancelled) setFactoryUsdcAllowance(0n);
        });
      checkAtomicBatchSupport(provider, wallet.account)
        .then((supported) => {
          if (!cancelled) setWalletSupportsAtomicBatch(supported);
        })
        .catch(() => {
          if (!cancelled) setWalletSupportsAtomicBatch(false);
        });
      setCurrentUsdcAllowance(null);
      setCurrentWethAllowance(null);
      setCurrentShareAllowance(null);
      setSelectedVaultShareBalance(null);
    } else {
      setCurrentUsdcAllowance(null);
      setCurrentWethAllowance(null);
      setCurrentShareAllowance(null);
      setFactoryUsdcAllowance(null);
      setSelectedVaultShareBalance(null);
      setWalletSupportsAtomicBatch(false);
    }
    return () => {
      cancelled = true;
    };
  }, [wallet.account, wallet.providerType, selectedVault?.id, selectedVault?.contractAddress, modal]);

  const changeSection = (section: SectionId) => {
    setActiveSection(section);
    setAnnouncement("");
  };

  const openVault = (vault: MandateVault) => {
    setSelectedVaultId(vault.id);
    setFormMessage("");
    setModal("vault");
  };

  const openAction = (kind: Exclude<ModalKind, "vault" | "wallet" | "create" | null>) => {
    setFormMessage("");
    setTxStage("");
    setActionAmountWeth("0");

    let nextVaultId = selectedVault?.id || vaults[0]?.id || "conservative-vault";
    if (kind === "withdraw" || kind === "migrate") {
      // Auto-select a vault where the user actually holds shares if the current one is 0
      const currentBal = vaultShareBalances[nextVaultId] ?? 0n;
      if (currentBal === 0n) {
        const fundedVault = vaults.find((v) => (vaultShareBalances[v.id] ?? 0n) > 0n);
        if (fundedVault) {
          nextVaultId = fundedVault.id;
          setSelectedVaultId(fundedVault.id);
        }
      }
      const bal = vaultShareBalances[nextVaultId] ?? 0n;
      const targetVaultObj = vaults.find((v) => v.id === nextVaultId) ?? selectedVault;
      setActionAmount(bal > 0n ? formatUsdcInput(sharesToUsdcValue(bal, targetVaultObj?.sharePrice ?? 1)) : "");
    } else {
      setActionAmount(kind === "wrap" ? "0.01" : "1");
    }

    if (kind === "migrate") {
      const other = vaults.find((v) => v.id !== nextVaultId);
      if (other) setDestinationId(other.id);
    }
    setModal(kind);
  };

  const handleDepositVault = (vault: MandateVault) => {
    setSelectedVaultId(vault.id);
    setActionAmount("1");
    setActionAmountWeth("0");
    setFormMessage("");
    setTxStage("");
    setModal("deposit");
  };

  const handleWithdrawVault = (vault: MandateVault) => {
    setSelectedVaultId(vault.id);
    const bal = vaultShareBalances[vault.id] ?? 0n;
    setActionAmount(bal > 0n ? formatUsdcInput(sharesToUsdcValue(bal, vault.sharePrice)) : "");
    setActionAmountWeth("0");
    setFormMessage("");
    setTxStage("");
    setModal("withdraw");
  };

  const updateDraft = (key: keyof MandateDraft, value: string) => {
    setDraft((current) => ({ ...current, [key]: value === "" ? 0 : Number(value) }));
    setFormMessage("");
  };

  const handleConnectWallet = async (target: "metamask" | "other" | "auto" = "auto") => {
    setIsSubmitting(true);
    setFormMessage("");
    setAnnouncement(target === "metamask" ? "Connecting to MetaMask..." : "Connecting wallet...");
    try {
      const res = await wallet.connectWallet(target);
      setIsSubmitting(false);
      if (res?.success) {
        const acc = res.account || "";
        setAnnouncement(
          `Connected to ${res.name} (${truncateAddress(acc)}) on Unichain Sepolia.`
        );
        if (modal === "wallet") {
          setModal(null);
        }
      } else if (res?.error) {
        setAnnouncement(res.error);
        setModal("wallet");
      }
    } catch {
      setIsSubmitting(false);
      setModal("wallet");
    }
  };

  const handleActionSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submittingRef.current) return;

    if (modal === "create") {
      const errors = getMandateValidationErrors(draft);
      if (errors.length > 0) {
        setFormMessage(`Adjust the highlighted mandate limits: ${errors.join(", ")}.`);
        return;
      }
      const bondAmtUsdc = parseDecimalToBigInt(draftBondUsdc, 6);
      if (bondAmtUsdc <= 0n) {
        setFormMessage("Enter a curator bond amount greater than 0 USDC.");
        return;
      }
      if (!wallet.isConnected) {
        setFormMessage("Connect your browser wallet to deploy a vault on Unichain Sepolia.");
        return;
      }
      const provider = wallet.getProvider?.();
      if (wallet.providerType !== "injected" || !provider) {
        setFormMessage("Connect MetaMask or another browser wallet to sign on-chain vault deployment.");
        return;
      }

      submittingRef.current = true;
      setIsSubmitting(true);
      setFormMessage("");
      setTxStage("Verifying wallet authorization...");

      try {
        const auth = await wallet.ensureAuthorizedAccount();
        if (!auth) {
          setIsSubmitting(false);
          setTxStage("");
          setFormMessage("Please authorize your wallet account to deploy a vault on Unichain Sepolia.");
          return;
        }
        const activeProvider = auth.provider;
        const sender = auth.account;

        setTxStage("Verifying network...");
        await wallet.ensureUnichainSepolia(activeProvider);

        const vaultNameClean = draftName.trim() || "Mandate Custom Vault";
        const vaultSymbolClean = (draftSymbol.trim() || "MNDT-CUST").toUpperCase().slice(0, 12);
        const factoryAddr = SEPOLIA_CONFIG.contracts.vaultFactory;
        const maxUint256Hex = "0xffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff";

        setTxStage("Checking USDC bond balance & allowance...");
        const [usdcBalance, factoryAllowance, atomicSupported] = await Promise.all([
          checkTokenBalance(SEPOLIA_CONFIG.contracts.currency0, sender, activeProvider),
          checkAllowance(SEPOLIA_CONFIG.contracts.currency0, sender, factoryAddr, activeProvider),
          checkAtomicBatchSupport(activeProvider, sender),
        ]);
        setFactoryUsdcAllowance(factoryAllowance);
        setWalletSupportsAtomicBatch(atomicSupported);

        if (usdcBalance < bondAmtUsdc) {
          setIsSubmitting(false);
          setTxStage("");
          setFormMessage(
            `Insufficient USDC for curator bond (have ${(Number(usdcBalance) / 1e6).toFixed(2)} USDC, need ${draftBondUsdc} USDC). Claim testnet USDC at faucet.circle.com.`
          );
          return;
        }

        const createCalldata = encodeCreateVaultCalldata({
          name: vaultNameClean,
          symbol: vaultSymbolClean,
          draft,
          bondAmountUsdc: bondAmtUsdc,
        });

        const needsApproval = factoryAllowance < bondAmtUsdc;
        let deployedVaultAddr: string | null = null;
        let finalTxHash: string | null = null;

        if (needsApproval && atomicSupported) {
          try {
            setTxStage("Confirm batched deploy in wallet...");
            setAnnouncement("Requesting 1-signature EIP-5792 batch (Approve Bond + Deploy Vault)...");
            const batchRes = await activeProvider.request({
              method: "wallet_sendCalls",
              params: [
                {
                  version: "2.0.0",
                  from: sender,
                  chainId: UNICHAIN_CHAIN_ID_HEX,
                  atomicRequired: true,
                  calls: [
                    {
                      to: SEPOLIA_CONFIG.contracts.currency0,
                      data: `0x095ea7b3${padAddress(factoryAddr)}${maxUint256Hex.slice(2)}`,
                      value: "0x0",
                    },
                    {
                      to: factoryAddr,
                      data: createCalldata,
                      value: "0x0",
                    },
                  ],
                },
              ],
            });
            const batchId = typeof batchRes === "string" ? batchRes : batchRes?.id;
            if (batchId) {
              setTxStage("Confirming vault deployment on-chain...");
              const status = await waitForBatchCalls(activeProvider, batchId);
              if (status.reverted) {
                setIsSubmitting(false);
                setTxStage("");
                setFormMessage("Batched vault deployment reverted on-chain.");
                return;
              }
              finalTxHash = status.txHash || null;
              if (finalTxHash) {
                const receiptRes = await waitForTxReceipt(activeProvider, finalTxHash, 15000);
                deployedVaultAddr = extractVaultAddressFromReceipt(receiptRes.receipt);
              }
              setFactoryUsdcAllowance(10n ** 30n);
            }
          } catch (batchErr: any) {
            if (batchErr?.code === 4001) {
              setIsSubmitting(false);
              setTxStage("");
              setFormMessage("Vault deployment was cancelled in your wallet.");
              return;
            }
            setWalletSupportsAtomicBatch(false);
          }
        }

        if (!finalTxHash && needsApproval) {
          setTxStage("Confirm bond USDC approval in wallet...");
          setAnnouncement("Step 1 of 2: Approving USDC bond for VaultFactory...");
          const approveTx = await sendAuthorizedTx(activeProvider, sender, {
            to: SEPOLIA_CONFIG.contracts.currency0,
            data: `0x095ea7b3${padAddress(factoryAddr)}${maxUint256Hex.slice(2)}`,
          });
          setLatestTxHash(approveTx);
          setTxStage("Confirming approval on-chain (~2s)...");
          const approveReceipt = await waitForTxReceipt(activeProvider, approveTx);
          if (!approveReceipt.confirmed) {
            setIsSubmitting(false);
            setTxStage("");
            setFormMessage("USDC bond approval was submitted and is still confirming on Unichain Sepolia. Wait a few seconds and try again.");
            return;
          }
          if (approveReceipt.reverted) {
            setIsSubmitting(false);
            setTxStage("");
            setFormMessage("USDC bond approval reverted on-chain.");
            return;
          }
          setFactoryUsdcAllowance(10n ** 30n);
          setAnnouncement(`VaultFactory approved! Click "Deploy Vault (1 Signature)" to broadcast on Unichain Sepolia.`);
          setIsSubmitting(false);
          setTxStage("");
          return;
        }

        if (!finalTxHash) {
          setTxStage("Simulating vault deployment...");
          const sim = await simulatePublicEthCall(sender, factoryAddr, createCalldata);
          if (!sim.ok) {
            setIsSubmitting(false);
            setTxStage("");
            setFormMessage(
              formatTxError(
                { message: sim.error, errorData: sim.errorData },
                "Vault deployment simulation reverted on Unichain Sepolia."
              )
            );
            return;
          }

          setTxStage("Confirm deployment in wallet...");
          setAnnouncement(`Deploying "${vaultNameClean}" via VaultFactory on Unichain Sepolia...`);
          finalTxHash = await sendAuthorizedTx(activeProvider, sender, {
            to: factoryAddr,
            data: createCalldata,
          });
          setLatestTxHash(finalTxHash);
          setTxStage("Confirming vault deployment on-chain (~3s)...");
          const receiptRes = await waitForTxReceipt(activeProvider, finalTxHash!);
          if (!receiptRes.confirmed) {
            setIsSubmitting(false);
            setTxStage("");
            setModal(null);
            setAnnouncement(`Vault deployment submitted (${finalTxHash!.slice(0, 10)}...) — still confirming on Unichain Sepolia.`);
            return;
          }
          if (receiptRes.reverted) {
            setIsSubmitting(false);
            setTxStage("");
            setFormMessage("Vault deployment reverted on-chain. Verify mandate parameters and USDC bond balance.");
            return;
          }
          deployedVaultAddr = extractVaultAddressFromReceipt(receiptRes.receipt);
        }

        const resolvedAddr = deployedVaultAddr || factoryAddr;
        const initials = vaultSymbolClean.replace(/[^A-Z0-9]/g, "").slice(0, 2) || "MV";
        const newVault: MandateVault = {
          id: `vault-${resolvedAddr.toLowerCase()}`,
          name: vaultNameClean,
          symbol: vaultSymbolClean,
          pair: "ETH / USDC",
          curator: truncateAddress(sender),
          curatorAddress: sender || SEPOLIA_CONFIG.contracts.curator,
          curatorInitials: initials,
          strategy: draft.maxDrawdownBps <= 1000 ? "Stable" : "Volatile",
          tvl: 0,
          weekChange: 0,
          sharePrice: 1.0,
          highWaterMark: 1.0,
          drawdownBps: draft.maxDrawdownBps,
          bond: Number(draftBondUsdc) || 2,
          performanceFeeBps: draft.performanceFeeBps,
          range: `120 – 1,200 ticks · ${draft.maxPositions} pos`,
          status: "Active",
          contractAddress: resolvedAddr,
        };

        setVaults((current) => [...current, newVault]);
        setSelectedVaultId(newVault.id);
        setActiveSection("vaults");
        setModal(null);
        setAnnouncement(
          `Deployed "${newVault.name}" on Unichain Sepolia (${truncateAddress(resolvedAddr)}) with ${draftBondUsdc} USDC bond!`
        );
        recordConfirmedTx({
          kind: "Deploy Vault",
          direction: "up",
          amountText: `+${draftBondUsdc} USDC bond`,
          vaultName: newVault.name,
          txHash: finalTxHash,
          fallbackAddress: resolvedAddr,
        });
      } catch (createErr: any) {
        setFormMessage(formatTxError(createErr, "Vault deployment failed on Unichain Sepolia."));
      } finally {
        setIsSubmitting(false);
        setTxStage("");
        submittingRef.current = false;
      }
      return;
    }

    const amount = Number(actionAmount || "0");
    const amountWethNum = Number(actionAmountWeth || "0");
    if (modal === "deposit") {
      if (!Number.isFinite(amount) || amount < 0 || !Number.isFinite(amountWethNum) || amountWethNum < 0) {
        setFormMessage("Deposit amounts must be valid non-negative numbers.");
        return;
      }
      if (amount <= 0 && amountWethNum <= 0) {
        setFormMessage("Enter a USDC or paired WETH amount greater than zero.");
        return;
      }
    } else if (modal !== "rebalance" && (!Number.isFinite(amount) || amount <= 0)) {
      setFormMessage("Enter an amount greater than zero to execute this action.");
      return;
    }

    if (!wallet.isConnected) {
      setFormMessage("Please connect a wallet to sign this transaction on Unichain Sepolia.");
      return;
    }

    const provider = wallet.getProvider?.();
    if (wallet.providerType !== "injected" || !provider) {
      setFormMessage(
        "You are using a read-only preview address. Connect MetaMask or another browser wallet to sign live Unichain Sepolia transactions."
      );
      return;
    }

    const actionLabel =
      modal === "deposit"
        ? "Deposit"
        : modal === "withdraw"
        ? "Withdrawal"
        : modal === "migrate"
        ? "Atomic Migration"
        : modal === "wrap"
        ? "ETH Wrap"
        : "Rebalance";

    submittingRef.current = true;
    setIsSubmitting(true);
    setFormMessage("");
    setTxStage("Verifying wallet authorization...");

    try {
      let activeProvider = provider;
      let sender = wallet.account || "";
      try {
        const auth = await wallet.ensureAuthorizedAccount();
        if (!auth) {
          setIsSubmitting(false);
          setTxStage("");
          setFormMessage("Please authorize your wallet account to sign this transaction on Unichain Sepolia.");
          return;
        }
        activeProvider = auth.provider;
        sender = auth.account;
      } catch (authErr: any) {
        setIsSubmitting(false);
        setTxStage("");
        setFormMessage(formatTxError(authErr, "Please authorize your wallet account to continue."));
        return;
      }

      setTxStage("Verifying network...");
      try {
        await wallet.ensureUnichainSepolia(activeProvider);
      } catch (netErr: any) {
        setIsSubmitting(false);
        setTxStage("");
        setFormMessage(formatTxError(netErr, "Please switch your wallet network to Unichain Sepolia (Chain ID 1301)."));
        return;
      }

    if (modal === "rebalance") {
      const lower = parseInt(rebalanceTickLower, 10);
      const upper = parseInt(rebalanceTickUpper, 10);
      const liqClean = (rebalanceLiquidity || "1000000").trim();
      if (!/^\d+$/.test(liqClean)) {
        setIsSubmitting(false);
        setTxStage("");
        setFormMessage("Target liquidity must be a positive whole integer.");
        return;
      }
      const liq = BigInt(liqClean);
      const maxUint128 = (1n << 128n) - 1n;

      if (!Number.isFinite(lower) || !Number.isFinite(upper) || lower >= upper) {
        setIsSubmitting(false);
        setTxStage("");
        setFormMessage("Tick lower must be strictly less than tick upper.");
        return;
      }
      if (lower % 60 !== 0 || upper % 60 !== 0) {
        setIsSubmitting(false);
        setTxStage("");
        setFormMessage("Ticks must be multiples of the pool tick spacing (60).");
        return;
      }
      if (liq <= 0n || liq > maxUint128) {
        setIsSubmitting(false);
        setTxStage("");
        setFormMessage("Target liquidity must be a valid positive uint128 integer.");
        return;
      }

      try {
        // rebalance(removes, adds) selector 0x062fd5ce
        const rebalanceData =
          "0x062fd5ce" +
          padUint256(64) +
          padUint256(96) +
          padUint256(0) +
          padUint256(1) +
          padInt24(lower) +
          padInt24(upper) +
          padUint256(liq);

        setTxStage("Simulating rebalance against MandateHook...");
        const sim = await simulatePublicEthCall(
          sender,
          selectedVault.contractAddress,
          rebalanceData
        );
        if (!sim.ok) {
          setIsSubmitting(false);
          setTxStage("");
          const errHex = (sim.errorData || "").toLowerCase();
          if (errHex.includes("c610993a")) {
            setFormMessage(
              `Blocked by MandateHook: tick width (${upper - lower}) is outside ${selectedVault.name}'s immutable mandate bounds (${selectedVault.range}).`
            );
          } else if (errHex.includes("4200000000000000000000000000000000000006")) {
            setFormMessage(
              `Rebalance range [${lower}, ${upper}] requires WETH that the vault does not currently hold. Use a single-sided USDC range above tick 0 (e.g. [60, 300]) or deposit paired WETH first.`
            );
          } else if (
            sender &&
            selectedVault.curatorAddress &&
            sender.toLowerCase() !== selectedVault.curatorAddress.toLowerCase()
          ) {
            setFormMessage(
              `Only the vault curator (${truncateAddress(selectedVault.curatorAddress)}) can rebalance ${selectedVault.name}.`
            );
          } else {
            setFormMessage(
              formatTxError(
                { message: sim.error, errorData: sim.errorData },
                "Rebalance blocked on-chain by MandateHook or vault constraints."
              )
            );
          }
          return;
        }

        setTxStage("Confirm in wallet...");
        setAnnouncement(`Broadcasting rebalance [${lower}, ${upper}] to Uniswap v4 on Unichain Sepolia...`);

        const txHash = await sendAuthorizedTx(activeProvider, sender, {
          to: selectedVault.contractAddress,
          data: rebalanceData,
        });

        setLatestTxHash(txHash);
        setTxStage("Confirming on-chain...");
        const receipt = await waitForTxReceipt(activeProvider, txHash);
        setIsSubmitting(false);
        setTxStage("");

        if (!receipt.confirmed) {
          setModal(null);
          setAnnouncement(`Rebalance submitted (${txHash.slice(0, 10)}...) — still confirming on Unichain Sepolia.`);
          return;
        }
        if (receipt.reverted) {
          setFormMessage("Rebalance reverted on-chain. Verify mandate range limits and curator authorization.");
          return;
        }

        setAnnouncement(`Rebalance confirmed on Uniswap v4! Tx: ${txHash.slice(0, 10)}...${txHash.slice(-6)}`);
        setModal(null);
        recordConfirmedTx({
          kind: "Rebalance",
          direction: "transfer",
          amountText: `Ticks [${lower}, ${upper}]`,
          vaultName: selectedVault.name,
          txHash,
          fallbackAddress: selectedVault.contractAddress,
        });
        return;
      } catch (err: any) {
        setIsSubmitting(false);
        setTxStage("");
        setFormMessage(formatTxError(err, "Rebalance reverted on-chain (verify mandate limits and curator authorization)."));
        return;
      }
    }

    if (modal === "wrap") {
      try {
        const weiBig = parseDecimalToBigInt(actionAmount, 18);
        if (weiBig <= 0n) {
          setIsSubmitting(false);
          setTxStage("");
          setFormMessage("Enter a valid ETH amount greater than 0.");
          return;
        }
        setTxStage("Checking ETH balance...");
        const ethBalHex = await safePublicRpc("eth_getBalance", [sender, "latest"]);
        const ethBalWei =
          ethBalHex && typeof ethBalHex === "string" && ethBalHex.startsWith("0x") ? BigInt(ethBalHex) : null;
        if (ethBalWei !== null && ethBalWei < weiBig) {
          setIsSubmitting(false);
          setTxStage("");
          setFormMessage(
            `Insufficient Unichain Sepolia ETH (you have ${formatTokenUnits(ethBalWei, 18, 4)} ETH, need ${actionAmount} ETH plus gas).`
          );
          return;
        }

        setTxStage("Confirm in wallet...");
        setAnnouncement("Wrapping ETH to WETH on Unichain Sepolia...");
        const weiValue = "0x" + weiBig.toString(16);
        const txHash = await sendAuthorizedTx(activeProvider, sender, {
          to: SEPOLIA_CONFIG.contracts.weth,
          data: "0xd0e30db0",
          value: weiValue,
        });
        setLatestTxHash(txHash);
        setTxStage("Confirming on-chain...");
        const receipt = await waitForTxReceipt(activeProvider, txHash);
        setIsSubmitting(false);
        setTxStage("");

        if (!receipt.confirmed) {
          setModal(null);
          setAnnouncement(`ETH Wrap submitted (${txHash.slice(0, 10)}...) — still confirming on Unichain Sepolia.`);
          return;
        }
        if (receipt.reverted) {
          setFormMessage("Wrap transaction reverted on-chain. Check your Unichain Sepolia ETH balance.");
          return;
        }

        setAnnouncement(`Wrapped ${amount} ETH to WETH! Tx: ${txHash.slice(0, 10)}...${txHash.slice(-6)}`);
        setModal(null);
        recordConfirmedTx({
          kind: "Wrap ETH",
          direction: "transfer",
          amountText: `${actionAmount} ETH → WETH`,
          vaultName: "Canonical WETH9",
          txHash,
          fallbackAddress: SEPOLIA_CONFIG.contracts.weth,
        });
        return;
      } catch (err: any) {
        setIsSubmitting(false);
        setTxStage("");
        setFormMessage(formatTxError(err, "Failed to wrap ETH."));
        return;
      }
    }

    const targetAddress =
      modal === "migrate"
        ? SEPOLIA_CONFIG.contracts.vaultMigrator
        : selectedVault?.contractAddress || SEPOLIA_CONFIG.contracts.conservativeVault;

    const amtWei = parseDecimalToBigInt(actionAmount, 18); // exact 18 decimals
    const maxUint256Hex = "0xffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff";

    try {
      if (modal === "deposit") {
        if (selectedVault.status === "Wind Down") {
          setIsSubmitting(false);
          setTxStage("");
          setFormMessage(`${selectedVault.name} is in Wind-Down mode; new deposits are disabled.`);
          return;
        }
        const amtUsdc = parseDecimalToBigInt(actionAmount, 6);
        const amtWeth =
          actionAmountWeth && Number(actionAmountWeth) > 0
            ? parseDecimalToBigInt(actionAmountWeth, 18)
            : 0n;

        if (amtUsdc === 0n && amtWeth === 0n) {
          setIsSubmitting(false);
          setTxStage("");
          setFormMessage("Enter a valid deposit amount (minimum 0.000001 USDC).");
          return;
        }

        setTxStage("Checking balance & allowance...");
        setAnnouncement("Checking USDC balance and allowance on Unichain Sepolia...");

        const [usdcBalance, wethBalance, usdcAllowance, wethAllowance, atomicSupported] = await Promise.all([
          checkTokenBalance(SEPOLIA_CONFIG.contracts.currency0, sender, activeProvider),
          amtWeth > 0n
            ? checkTokenBalance(SEPOLIA_CONFIG.contracts.currency1, sender, activeProvider)
            : Promise.resolve(0n),
          checkAllowance(SEPOLIA_CONFIG.contracts.currency0, sender, targetAddress, activeProvider),
          amtWeth > 0n
            ? checkAllowance(SEPOLIA_CONFIG.contracts.currency1, sender, targetAddress, activeProvider)
            : Promise.resolve(10n ** 30n),
          checkAtomicBatchSupport(activeProvider, sender),
        ]);

        setCurrentUsdcAllowance(usdcAllowance);
        if (amtWeth > 0n) setCurrentWethAllowance(wethAllowance);
        setWalletSupportsAtomicBatch(atomicSupported);

        if (usdcBalance < amtUsdc) {
          const haveStr = (Number(usdcBalance) / 1e6).toFixed(2);
          setIsSubmitting(false);
          setTxStage("");
          setFormMessage(
            `Insufficient USDC balance on Unichain Sepolia (you have ${haveStr} USDC, need ${actionAmount} USDC). Claim free testnet USDC at faucet.circle.com.`
          );
          return;
        }
        if (amtWeth > 0n && wethBalance < amtWeth) {
          setIsSubmitting(false);
          setTxStage("");
          setFormMessage(
            `Insufficient WETH balance on Unichain Sepolia (you have ${formatTokenUnits(wethBalance, 18, 4)} WETH, need ${actionAmountWeth} WETH). Use Wrap ETH first or leave Paired WETH at 0.`
          );
          return;
        }

        const needsUsdcApprove = usdcAllowance < amtUsdc;
        const needsWethApprove = amtWeth > 0n && wethAllowance < amtWeth;
        const depositData = `0x8dbdbe6d${padUint256(amtUsdc)}${padUint256(amtWeth)}${padAddress(sender)}`;

        // Path 1: If approval is needed AND wallet supports EIP-5792 atomic batching (e.g. Smart Account / EIP-7702),
        // batch [approve, deposit] into 1 SINGLE wallet signature!
        if ((needsUsdcApprove || needsWethApprove) && atomicSupported) {
          const calls: Array<{ to: string; data: string; value: string }> = [];
          if (needsUsdcApprove) {
            calls.push({
              to: SEPOLIA_CONFIG.contracts.currency0,
              data: `0x095ea7b3${padAddress(targetAddress)}${maxUint256Hex.slice(2)}`,
              value: "0x0",
            });
          }
          if (needsWethApprove) {
            calls.push({
              to: SEPOLIA_CONFIG.contracts.currency1,
              data: `0x095ea7b3${padAddress(targetAddress)}${maxUint256Hex.slice(2)}`,
              value: "0x0",
            });
          }
          calls.push({
            to: targetAddress,
            data: depositData,
            value: "0x0",
          });

          try {
            setTxStage("Confirm batched deposit in wallet...");
            setAnnouncement("Requesting 1-signature EIP-5792 atomic batch (Approve + Deposit)...");
            const batchRes = await activeProvider.request({
              method: "wallet_sendCalls",
              params: [
                {
                  version: "2.0.0",
                  from: sender,
                  chainId: UNICHAIN_CHAIN_ID_HEX,
                  atomicRequired: true,
                  calls,
                },
              ],
            });

            const batchId = typeof batchRes === "string" ? batchRes : batchRes?.id;
            if (batchId) {
              setTxStage("Confirming batch on-chain...");
              const status = await waitForBatchCalls(activeProvider, batchId);
              if (status.txHash) setLatestTxHash(status.txHash);
              setIsSubmitting(false);
              setTxStage("");

              if (status.reverted) {
                setFormMessage("Batched deposit reverted on-chain. Verify USDC balance and vault status.");
                return;
              }

              setCurrentUsdcAllowance(10n ** 30n);
              const depUsdcNum = Number(amtUsdc) / 1e6;
              setAnnouncement(
                `Batched deposit confirmed on Unichain Sepolia (1 signature)! Minted vault shares to ${truncateAddress(sender)}.`
              );
              setModal(null);
              recordConfirmedTx({
                kind: "Deposit",
                direction: "up",
                amountText: `+${depUsdcNum.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 4 })} USDC`,
                vaultName: selectedVault.name,
                txHash: status.txHash ?? null,
                fallbackAddress: targetAddress,
                optimisticVaultDeltas: depUsdcNum > 0 ? { [selectedVault.id]: depUsdcNum } : undefined,
              });
              return;
            }
          } catch (batchErr: any) {
            if (batchErr?.code === 4001) {
              setIsSubmitting(false);
              setTxStage("");
              setFormMessage("Deposit was cancelled in your wallet.");
              return;
            }
            // Wallet rejected atomic batching on this chain; fall through cleanly to single-step approval below
            setWalletSupportsAtomicBatch(false);
          }
        }

        // Path 2: Legacy EOA wallet needing one-time USDC approval -> strictly 1 popup, then WAIT for on-chain confirmation!
        if (needsUsdcApprove) {
          setTxStage("Confirm USDC approval in wallet...");
          setAnnouncement("Step 1 of 2: Approve USDC (one-time permanent approval)...");
          const approveUsdc = `0x095ea7b3${padAddress(targetAddress)}${maxUint256Hex.slice(2)}`;
          const approveTx = await sendAuthorizedTx(activeProvider, sender, {
            to: SEPOLIA_CONFIG.contracts.currency0,
            data: approveUsdc,
          });
          setLatestTxHash(approveTx);
          setTxStage("Confirming approval on-chain (~2s)...");
          setAnnouncement(`Approval submitted (${approveTx.slice(0, 10)}...). Waiting for on-chain confirmation...`);

          const receipt = await waitForTxReceipt(activeProvider, approveTx);
          if (!receipt.confirmed) {
            setIsSubmitting(false);
            setTxStage("");
            setFormMessage("USDC approval submitted and still confirming on-chain. Please wait a few seconds and click Deposit again.");
            return;
          }
          if (receipt.reverted) {
            setIsSubmitting(false);
            setTxStage("");
            setFormMessage("USDC approval reverted on-chain. Please try again.");
            return;
          }

          const confirmedAllowance = await checkAllowance(
            SEPOLIA_CONFIG.contracts.currency0,
            sender,
            targetAddress,
            activeProvider
          );
          setCurrentUsdcAllowance(confirmedAllowance >= amtUsdc ? confirmedAllowance : 10n ** 30n);
          setAnnouncement(
            `USDC permanently approved on Unichain Sepolia! Click "Confirm Deposit (1 Signature)" to finalize.`
          );
          setIsSubmitting(false);
          setTxStage("");
          return;
        }

        if (needsWethApprove) {
          setTxStage("Confirm WETH approval in wallet...");
          setAnnouncement("Approving WETH (one-time approval)...");
          const approveWeth = `0x095ea7b3${padAddress(targetAddress)}${maxUint256Hex.slice(2)}`;
          const approveTx = await sendAuthorizedTx(activeProvider, sender, {
            to: SEPOLIA_CONFIG.contracts.currency1,
            data: approveWeth,
          });
          setLatestTxHash(approveTx);
          setTxStage("Confirming approval on-chain (~2s)...");
          const receipt = await waitForTxReceipt(activeProvider, approveTx);
          setIsSubmitting(false);
          setTxStage("");

          if (!receipt.confirmed) {
            setFormMessage("WETH approval submitted and still confirming on-chain. Wait a few seconds and click Deposit again.");
            return;
          }
          if (receipt.reverted) {
            setFormMessage("WETH approval reverted on-chain.");
            return;
          }

          setCurrentWethAllowance(10n ** 30n);
          setAnnouncement(`WETH approved! Click "Confirm Deposit (1 Signature)" to finalize.`);
          return;
        }

        // Path 3: Allowance already confirmed -> pre-flight simulate then strictly 1 single signature for deposit!
        setTxStage("Simulating deposit...");
        const depositSim = await simulatePublicEthCall(sender, targetAddress, depositData);
        if (!depositSim.ok) {
          setIsSubmitting(false);
          setTxStage("");
          setFormMessage(
            formatTxError(
              { message: depositSim.error, errorData: depositSim.errorData },
              "Deposit simulation reverted on-chain. Verify USDC balance, TVL cap, and vault status."
            )
          );
          return;
        }

        setTxStage("Confirm deposit in wallet...");
        setAnnouncement("Depositing liquidity and minting vault shares (1 signature)...");
        const txHash = await sendAuthorizedTx(activeProvider, sender, {
          to: targetAddress,
          data: depositData,
        });

        setLatestTxHash(txHash);
        setTxStage("Confirming deposit on-chain (~2s)...");
        const receipt = await waitForTxReceipt(activeProvider, txHash);
        setIsSubmitting(false);
        setTxStage("");

        if (!receipt.confirmed) {
          setModal(null);
          setAnnouncement(`Deposit submitted (${txHash.slice(0, 10)}...) — still confirming on Unichain Sepolia.`);
          return;
        }
        if (receipt.reverted) {
          setFormMessage("Deposit transaction reverted on-chain. Verify USDC balance and allowance.");
          return;
        }

        const depUsdcNum = Number(amtUsdc) / 1e6;
        setAnnouncement(
          `Deposit confirmed on Unichain Sepolia! Minted vault shares to ${truncateAddress(sender)}. Tx: ${txHash.slice(0, 10)}...${txHash.slice(-6)}`
        );
        setModal(null);
        recordConfirmedTx({
          kind: "Deposit",
          direction: "up",
          amountText: `+${depUsdcNum.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 4 })} USDC`,
          vaultName: selectedVault.name,
          txHash,
          fallbackAddress: targetAddress,
          optimisticVaultDeltas: depUsdcNum > 0 ? { [selectedVault.id]: depUsdcNum } : undefined,
        });
        return;
      }

      if (modal === "withdraw") {
        setTxStage("Verifying vault balance...");
        const liveShareBalance = await checkTokenBalance(targetAddress, sender, activeProvider);
        setSelectedVaultShareBalance(liveShareBalance);
        if (liveShareBalance === 0n) {
          setIsSubmitting(false);
          setTxStage("");
          setFormMessage(`You have 0.00 USDC available to withdraw in ${selectedVault.name}.`);
          return;
        }
        const { sharesWei: withdrawSharesWei, isOverdraw: withdrawOverdraw } = usdcInputToSharesWei(
          actionAmount,
          liveShareBalance,
          selectedVault.sharePrice
        );
        if (withdrawSharesWei === 0n) {
          setIsSubmitting(false);
          setTxStage("");
          setFormMessage("Enter a valid USDC amount greater than 0.");
          return;
        }
        if (withdrawOverdraw || withdrawSharesWei > liveShareBalance) {
          setIsSubmitting(false);
          setTxStage("");
          const availUsdcStr = sharesToUsdcValue(liveShareBalance, selectedVault.sharePrice).toFixed(4);
          setFormMessage(
            `Cannot overdraw: you requested ${actionAmount} USDC, but your balance in ${selectedVault.name} is ${availUsdcStr} USDC.`
          );
          return;
        }

        // withdraw(shares, receiver) selector 0x00f714ce
        const withdrawData = `0x00f714ce${padUint256(withdrawSharesWei)}${padAddress(sender)}`;
        const sim = await simulatePublicEthCall(sender, targetAddress, withdrawData);
        if (!sim.ok) {
          setIsSubmitting(false);
          setTxStage("");
          setFormMessage(
            formatTxError(
              { message: sim.error, errorData: sim.errorData },
              "Withdrawal simulation reverted on Unichain Sepolia."
            )
          );
          return;
        }

        setTxStage("Confirm withdrawal in wallet...");
        setAnnouncement("Redeeming vault position on Unichain Sepolia (1 signature)...");
        const txHash = await sendAuthorizedTx(activeProvider, sender, {
          to: targetAddress,
          data: withdrawData,
        });

        setLatestTxHash(txHash);
        setTxStage("Confirming withdrawal on-chain...");
        const receipt = await waitForTxReceipt(activeProvider, txHash);
        setIsSubmitting(false);
        setTxStage("");

        if (!receipt.confirmed) {
          setModal(null);
          setAnnouncement(`Withdrawal submitted (${txHash.slice(0, 10)}...) — still confirming on Unichain Sepolia.`);
          return;
        }
        if (receipt.reverted) {
          setFormMessage("Withdrawal reverted on-chain. Verify you hold enough balance in this vault.");
          return;
        }

        const withdrawEstUsdc = sharesToUsdcValue(withdrawSharesWei, selectedVault.sharePrice);
        setAnnouncement(`${actionLabel} confirmed on Sepolia! Hash: ${txHash.slice(0, 10)}...${txHash.slice(-6)}`);
        setModal(null);
        recordConfirmedTx({
          kind: "Withdraw",
          direction: "down",
          amountText: `-${withdrawEstUsdc.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 4 })} USDC`,
          vaultName: selectedVault.name,
          txHash,
          fallbackAddress: targetAddress,
          optimisticVaultDeltas: withdrawEstUsdc > 0 ? { [selectedVault.id]: -withdrawEstUsdc } : undefined,
        });
        return;
      }

      if (modal === "migrate") {
        const destVaultObj = vaults.find((v) => v.id === destinationId);
        const destVault = destVaultObj?.contractAddress || SEPOLIA_CONFIG.contracts.dynamicVault;
        if (destVault.toLowerCase() === selectedVault.contractAddress.toLowerCase()) {
          setIsSubmitting(false);
          setTxStage("");
          setFormMessage("Source and destination vaults must be different.");
          return;
        }
        if (destVaultObj?.status === "Wind Down") {
          setIsSubmitting(false);
          setTxStage("");
          setFormMessage(`Cannot migrate into ${destVaultObj.name}: destination vault is in Wind-Down mode.`);
          return;
        }

        setTxStage("Checking vault balance & allowance...");
        setAnnouncement("Checking vault balance and allowance on Unichain Sepolia...");
        const [liveShareBalance, shareAllowance, atomicSupported] = await Promise.all([
          checkTokenBalance(selectedVault.contractAddress, sender, activeProvider),
          checkAllowance(selectedVault.contractAddress, sender, SEPOLIA_CONFIG.contracts.vaultMigrator, activeProvider),
          checkAtomicBatchSupport(activeProvider, sender),
        ]);
        setSelectedVaultShareBalance(liveShareBalance);
        setCurrentShareAllowance(shareAllowance);
        setWalletSupportsAtomicBatch(atomicSupported);

        const { sharesWei: migrateSharesWei, isOverdraw: migrateOverdraw } = usdcInputToSharesWei(
          actionAmount,
          liveShareBalance,
          selectedVault.sharePrice
        );
        if (migrateSharesWei === 0n) {
          setIsSubmitting(false);
          setTxStage("");
          setFormMessage("Enter a valid USDC amount greater than 0.");
          return;
        }
        if (liveShareBalance === 0n || migrateOverdraw || migrateSharesWei > liveShareBalance) {
          setIsSubmitting(false);
          setTxStage("");
          const availUsdcStr = sharesToUsdcValue(liveShareBalance, selectedVault.sharePrice).toFixed(4);
          setFormMessage(
            `Cannot overdraw: your balance in ${selectedVault.name} is ${availUsdcStr} USDC.`
          );
          return;
        }

        const needsShareApproval = shareAllowance < migrateSharesWei;
        const migrateData = `0xa79721fe${padAddress(selectedVault.contractAddress)}${padAddress(destVault)}${padUint256(migrateSharesWei)}${padUint256(0)}`;

        if (needsShareApproval && atomicSupported) {
          try {
            setTxStage("Confirm batched migration in wallet...");
            setAnnouncement("Requesting 1-signature EIP-5792 atomic migration...");
            const batchRes = await activeProvider.request({
              method: "wallet_sendCalls",
              params: [
                {
                  version: "2.0.0",
                  from: sender,
                  chainId: UNICHAIN_CHAIN_ID_HEX,
                  atomicRequired: true,
                  calls: [
                    {
                      to: selectedVault.contractAddress,
                      data: `0x095ea7b3${padAddress(SEPOLIA_CONFIG.contracts.vaultMigrator)}${maxUint256Hex.slice(2)}`,
                      value: "0x0",
                    },
                    {
                      to: SEPOLIA_CONFIG.contracts.vaultMigrator,
                      data: migrateData,
                      value: "0x0",
                    },
                  ],
                },
              ],
            });
            const batchId = typeof batchRes === "string" ? batchRes : batchRes?.id;
            if (batchId) {
              setTxStage("Confirming migration on-chain...");
              const status = await waitForBatchCalls(activeProvider, batchId);
              if (status.txHash) setLatestTxHash(status.txHash);
              setIsSubmitting(false);
              setTxStage("");
              if (status.reverted) {
                setFormMessage("Atomic migration reverted on-chain. Check your share balance in the source vault.");
                return;
              }
              setCurrentShareAllowance(10n ** 30n);
              const migEstUsdc = sharesToUsdcValue(migrateSharesWei, selectedVault.sharePrice);
              setAnnouncement("Atomic cross-vault migration confirmed on Unichain Sepolia (1 signature)!");
              setModal(null);
              recordConfirmedTx({
                kind: "Migrate",
                direction: "transfer",
                amountText: `${migEstUsdc.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 4 })} USDC`,
                vaultName: `${selectedVault.symbol} → ${destVaultObj?.symbol || "Destination"}`,
                txHash: status.txHash ?? null,
                fallbackAddress: SEPOLIA_CONFIG.contracts.vaultMigrator,
                optimisticVaultDeltas:
                  migEstUsdc > 0 && destVaultObj
                    ? { [selectedVault.id]: -migEstUsdc, [destVaultObj.id]: migEstUsdc }
                    : undefined,
              });
              return;
            }
          } catch (batchErr: any) {
            if (batchErr?.code === 4001) {
              setIsSubmitting(false);
              setTxStage("");
              setFormMessage("Migration was cancelled in your wallet.");
              return;
            }
            setWalletSupportsAtomicBatch(false);
          }
        }

        if (needsShareApproval) {
          setTxStage("Confirm VaultMigrator approval...");
          setAnnouncement("Step 1 of 2: Authorizing VaultMigrator (one-time approval)...");
          const approveData = `0x095ea7b3${padAddress(SEPOLIA_CONFIG.contracts.vaultMigrator)}${maxUint256Hex.slice(2)}`;
          const approveTx = await sendAuthorizedTx(activeProvider, sender, {
            to: selectedVault.contractAddress,
            data: approveData,
          });
          setLatestTxHash(approveTx);
          setTxStage("Confirming approval on-chain (~2s)...");
          const receipt = await waitForTxReceipt(activeProvider, approveTx);
          setIsSubmitting(false);
          setTxStage("");

          if (!receipt.confirmed) {
            setFormMessage("VaultMigrator approval submitted and still confirming on-chain. Wait a few seconds and click Migrate again.");
            return;
          }
          if (receipt.reverted) {
            setFormMessage("VaultMigrator approval reverted on-chain.");
            return;
          }

          setCurrentShareAllowance(10n ** 30n);
          setAnnouncement(`VaultMigrator approved! Click "Execute Migration (1 Signature)" to complete.`);
          return;
        }

        setTxStage("Simulating atomic migration...");
        const migrateSim = await simulatePublicEthCall(
          sender,
          SEPOLIA_CONFIG.contracts.vaultMigrator,
          migrateData
        );
        if (!migrateSim.ok) {
          setIsSubmitting(false);
          setTxStage("");
          setFormMessage(
            formatTxError(
              { message: migrateSim.error, errorData: migrateSim.errorData },
              "Migration simulation reverted on-chain. Verify share balance and destination vault TVL cap."
            )
          );
          return;
        }

        setTxStage("Confirm migration in wallet...");
        setAnnouncement("Executing atomic cross-vault migration on Sepolia (1 signature)...");
        const txHash = await sendAuthorizedTx(activeProvider, sender, {
          to: SEPOLIA_CONFIG.contracts.vaultMigrator,
          data: migrateData,
        });

        setLatestTxHash(txHash);
        setTxStage("Confirming migration on-chain...");
        const receipt = await waitForTxReceipt(activeProvider, txHash);
        setIsSubmitting(false);
        setTxStage("");

        if (!receipt.confirmed) {
          setModal(null);
          setAnnouncement(`Migration submitted (${txHash.slice(0, 10)}...) — still confirming on Unichain Sepolia.`);
          return;
        }
        if (receipt.reverted) {
          setFormMessage("Migration reverted on-chain. Verify your source vault shares and destination vault.");
          return;
        }

        const migEstUsdc = sharesToUsdcValue(migrateSharesWei, selectedVault.sharePrice);
        setAnnouncement(`${actionLabel} confirmed on Sepolia! Hash: ${txHash.slice(0, 10)}...${txHash.slice(-6)}`);
        setModal(null);
        recordConfirmedTx({
          kind: "Migrate",
          direction: "transfer",
          amountText: `${migEstUsdc.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 4 })} USDC`,
          vaultName: `${selectedVault.symbol} → ${destVaultObj?.symbol || "Destination"}`,
          txHash,
          fallbackAddress: SEPOLIA_CONFIG.contracts.vaultMigrator,
          optimisticVaultDeltas:
            migEstUsdc > 0 && destVaultObj
              ? { [selectedVault.id]: -migEstUsdc, [destVaultObj.id]: migEstUsdc }
              : undefined,
        });
        return;
      }
    } catch (err: any) {
      setIsSubmitting(false);
      setTxStage("");
      setFormMessage(formatTxError(err, `${actionLabel} transaction rejected or reverted on Unichain Sepolia.`));
      return;
    }
    } finally {
      submittingRef.current = false;
    }

    setIsSubmitting(false);
    setTxStage("");
  };

  const handleSettleEpoch = async (vault: MandateVault) => {
    if (submittingRef.current) return;
    if (!wallet.isConnected) {
      setAnnouncement("Connect a wallet to trigger permissionless settle() on Sepolia.");
      setModal("wallet");
      return;
    }
    const provider = wallet.getProvider?.();
    if (wallet.providerType !== "injected" || !provider) {
      setAnnouncement("Connect MetaMask or another browser wallet to broadcast settle() on Unichain Sepolia.");
      setModal("wallet");
      return;
    }

    const targetAddress = vault.contractAddress || SEPOLIA_CONFIG.contracts.conservativeVault;
    submittingRef.current = true;
    setIsSubmitting(true);
    setFormMessage("");
    setAnnouncement(`Checking epoch readiness for ${vault.name} on Unichain Sepolia...`);

    try {
      const auth = await wallet.ensureAuthorizedAccount();
      if (!auth) {
        const msg = "Please authorize your wallet account to call settle().";
        setFormMessage(msg);
        setAnnouncement(msg);
        return;
      }
      await wallet.ensureUnichainSepolia(auth.provider);

      const settleSim = await simulatePublicEthCall(auth.account, targetAddress, "0x11da60b4");
      if (!settleSim.ok) {
        const msg = formatTxError(
          { message: settleSim.error, errorData: settleSim.errorData },
          "settle() is not ready yet (1-hour epoch has not elapsed)."
        );
        setFormMessage(msg);
        setAnnouncement(msg);
        return;
      }

      setAnnouncement(`Confirm settle() on ${vault.name} in your wallet...`);
      const txHash = await sendAuthorizedTx(auth.provider, auth.account, {
        to: targetAddress,
        data: "0x11da60b4",
      });
      setLatestTxHash(txHash);
      const receipt = await waitForTxReceipt(auth.provider, txHash);
      if (!receipt.confirmed) {
        setAnnouncement(`settle() submitted (${txHash.slice(0, 10)}...) — still confirming on Unichain Sepolia.`);
        if (modal === "vault") setModal(null);
        return;
      }
      if (receipt.reverted) {
        const msg = "settle() reverted on-chain (1-hour epoch may not have elapsed yet).";
        setFormMessage(msg);
        setAnnouncement(msg);
        return;
      }
      setAnnouncement(`settle() confirmed on Sepolia! Tx: ${txHash.slice(0, 10)}...${txHash.slice(-6)}`);
      if (modal === "vault") setModal(null);
      recordConfirmedTx({
        kind: "Settle",
        direction: "transfer",
        amountText: "Epoch settled",
        vaultName: vault.name,
        txHash,
        fallbackAddress: targetAddress,
      });
    } catch (err: any) {
      if (err?.code === 4001) {
        setAnnouncement("settle() cancelled in wallet.");
        return;
      }
      const msg = formatTxError(err, "settle() reverted on Unichain Sepolia.");
      setFormMessage(msg);
      setAnnouncement(msg);
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  const openCreate = () => {
    setDraft(INITIAL_MANDATE_DRAFT);
    setFormMessage("");
    setTxStage("");
    setModal("create");
  };

  const pageTitle: Record<SectionId, string> = {
    overview: "Overview",
    vaults: "Vaults",
    replay: "Strategy Replay",
    about: "Protocol & Contracts",
  };

  const pageSubtitle: Record<SectionId, string> = {
    overview: "Hook-enforced curator vaults with bonded capital and high-water mark fees.",
    vaults: "Deposit, withdraw, or migrate liquidity across live Unichain Sepolia vaults.",
    replay: "1,000-swap historical backtest vs. passive hold.",
    about: "Verified Unichain Sepolia contracts, fee flows, and on-chain guardrails.",
  };

  return (
    <div className="min-h-screen bg-background text-foreground">
      <aside className="app-sidebar fixed inset-y-0 left-0 z-30 hidden w-[248px] flex-col overflow-y-auto px-4 py-5 lg:flex">
        <div className="mb-5 flex items-center justify-between px-1">
          <div className="flex items-center gap-2.5">
            <span className="app-brand-mark grid size-9 place-items-center rounded-lg">
              <Layers3 size={19} strokeWidth={2.2} />
            </span>
            <div>
              <span className="block font-display text-lg font-extrabold leading-none tracking-tight">mandate</span>
              <span className="mt-1 flex items-center gap-1.5 text-[10px] font-medium text-emerald-400">
                <span className="size-1.5 rounded-full bg-emerald-500 animate-pulse" />
                Unichain Sepolia
              </span>
            </div>
          </div>
        </div>

        <div className="mb-5 rounded-lg border border-sidebar-foreground/10 bg-sidebar-foreground/5 p-2.5">
          <p className="mb-2 px-0.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-sidebar-foreground/55">
            Quick Actions
          </p>
          <div className="grid grid-cols-2 gap-1.5">
            <Button
              type="button"
              onClick={() => openAction("deposit")}
              className="h-9 justify-center gap-1.5 rounded-md bg-primary px-2 text-xs font-semibold text-primary-foreground shadow-sm hover:bg-primary/90"
            >
              <ArrowDownToLine size={14} />
              Deposit
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => openAction("withdraw")}
              className="h-9 justify-center gap-1.5 rounded-md border-sidebar-foreground/20 bg-transparent px-2 text-xs font-medium text-sidebar-foreground hover:bg-sidebar-foreground/10 hover:text-sidebar-foreground"
            >
              <ArrowUpRight size={14} />
              Withdraw
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => openAction("migrate")}
              className="h-8 justify-center gap-1.5 rounded-md border border-sidebar-foreground/10 px-2 text-[11px] font-medium text-sidebar-foreground/90 hover:bg-sidebar-foreground/10"
            >
              <ArrowLeftRight size={13} />
              Migrate
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => openAction("wrap")}
              className="h-8 justify-center gap-1.5 rounded-md border border-sidebar-foreground/10 px-2 text-[11px] font-medium text-sidebar-foreground/90 hover:bg-sidebar-foreground/10"
            >
              <Coins size={13} />
              Wrap ETH
            </Button>
          </div>
        </div>

        <p className="px-2 pb-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-sidebar-foreground/50">
          Navigation
        </p>
        <nav aria-label="Main navigation" className="flex flex-col gap-1">
          {APP_NAV_ITEMS.map((item, index) => {
            const NAV_ICONS = [Compass, Layers3, Activity, BookOpen] as const;
            const Icon = NAV_ICONS[index] ?? Compass;
            return (
              <Button
                key={item.id}
                type="button"
                variant="ghost"
                aria-current={activeSection === item.id ? "page" : undefined}
                onClick={() => changeSection(item.id)}
                className="sidebar-nav-item h-9 justify-start gap-3 rounded-md px-3 text-sm font-medium"
              >
                <Icon size={16} strokeWidth={1.8} />
                {item.label}
                {item.id === "vaults" && (
                  <span className="ml-auto rounded bg-sidebar-foreground/10 px-1.5 py-0.5 text-[10px] font-semibold text-sidebar-foreground/75">
                    {vaults.length}
                  </span>
                )}
              </Button>
            );
          })}
        </nav>

        <div className="mt-auto pt-4">
          {wallet.isConnected ? (
            <div className="w-full rounded-lg border border-sidebar-foreground/20 bg-sidebar-foreground/5 p-3">
              <div className="flex items-center justify-between gap-1 text-xs font-semibold text-sidebar-foreground">
                <button
                  type="button"
                  onClick={() => setModal("wallet")}
                  className="flex min-w-0 items-center gap-1.5 font-mono hover:text-primary transition"
                  title="Manage connected wallet"
                >
                  <span className="size-2 shrink-0 rounded-full bg-emerald-500 animate-pulse" />
                  <span className="truncate">{truncateAddress(wallet.account)}</span>
                </button>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      refreshAll();
                    }}
                    disabled={wallet.isLoadingBalances}
                    title="Refresh live Unichain Sepolia balances"
                    aria-label="Refresh wallet balances"
                    className="rounded p-1 text-sidebar-foreground/60 transition hover:bg-sidebar-foreground/10 hover:text-sidebar-foreground disabled:opacity-50"
                  >
                    <RefreshCw size={12} className={wallet.isLoadingBalances ? "animate-spin" : ""} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setModal("wallet")}
                    className="text-[10px] font-medium text-primary hover:underline"
                  >
                    Manage &rarr;
                  </button>
                </div>
              </div>
              {wallet.providerType === "injected" && wallet.chainId && wallet.chainId !== SEPOLIA_CONFIG.chainId && (
                <button
                  type="button"
                  onClick={() => {
                    wallet.ensureUnichainSepolia().catch(() => {});
                  }}
                  className="mt-2 w-full rounded border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-left text-[10px] font-medium text-amber-300 transition hover:bg-amber-500/20"
                >
                  Wrong network ({wallet.networkName}) &middot; Switch to Unichain Sepolia
                </button>
              )}
              <button
                type="button"
                onClick={() => setModal("wallet")}
                className="mt-2.5 grid w-full grid-cols-2 gap-1.5 border-t border-sidebar-foreground/10 pt-2 text-left text-[10px] transition hover:opacity-90"
              >
                <div>
                  <span className="block text-sidebar-foreground/50">USDC</span>
                  {wallet.isLoadingBalances && !wallet.balancesSynced ? (
                    <span className="font-mono text-sidebar-foreground/50">Syncing…</span>
                  ) : (
                    <DigitalTokenCounter
                      value={walletUsdcNumber}
                      minimumFractionDigits={2}
                      maximumFractionDigits={2}
                      animateChanges={hasLiveSync && wallet.balancesSynced}
                      showDelta={false}
                      compact
                      className="font-semibold text-sidebar-foreground"
                    />
                  )}
                </div>
                <div>
                  <span className="block text-sidebar-foreground/50">In Vaults</span>
                  {wallet.isLoadingBalances && !wallet.balancesSynced && totalSharesUsdNumber === null ? (
                    <span className="font-mono text-emerald-400/60">Syncing…</span>
                  ) : totalSharesUsdNumber !== null ? (
                    <DigitalTokenCounter
                      value={totalSharesUsdNumber}
                      prefix="$"
                      minimumFractionDigits={2}
                      maximumFractionDigits={2}
                      animateChanges={hasLiveSync && wallet.balancesSynced}
                      showDelta={false}
                      compact
                      className="font-semibold text-emerald-400"
                    />
                  ) : (
                    <span className="font-mono font-semibold text-emerald-400">{totalSharesAcrossAllVaults}</span>
                  )}
                </div>
                <div>
                  <span className="block text-sidebar-foreground/50">ETH</span>
                  <span className="font-mono text-sidebar-foreground/85">
                    {wallet.isLoadingBalances && !wallet.balancesSynced ? "…" : wallet.balance.replace(" ETH", "")}
                  </span>
                </div>
                <div>
                  <span className="block text-sidebar-foreground/50">WETH</span>
                  <span className="font-mono text-sidebar-foreground/85">
                    {wallet.isLoadingBalances && !wallet.balancesSynced ? "…" : wallet.wethBalance.replace(" WETH", "")}
                  </span>
                </div>
              </button>
            </div>
          ) : (
            <Button
              type="button"
              variant="outline"
              disabled={wallet.isConnecting}
              onClick={() => handleConnectWallet()}
              className="w-full justify-start gap-2 border-sidebar-foreground/20 bg-transparent text-sidebar-foreground hover:bg-sidebar-foreground/10 hover:text-sidebar-foreground"
            >
              <Wallet size={16} />
              {wallet.isConnecting ? "Connecting..." : "Connect wallet"}
              <ArrowUpRight size={14} className="ml-auto opacity-60" />
            </Button>
          )}
          <a
            href={`${SEPOLIA_CONFIG.blockExplorer}/address/${SEPOLIA_CONFIG.contracts.mandateHook}`}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-2.5 flex items-center justify-center gap-1 px-1 font-mono text-[10px] text-sidebar-foreground/50 hover:text-sidebar-foreground/85 transition"
          >
            Hook {truncateAddress(SEPOLIA_CONFIG.contracts.mandateHook)}
            <ExternalLink size={10} />
          </a>
        </div>
      </aside>

      <div className="min-h-screen overflow-x-clip lg:pl-[248px]">
        <header className="sticky top-0 z-20 border-b border-border bg-background/95 backdrop-blur-sm">
          <div className="mx-auto flex h-[58px] max-w-[1480px] items-center gap-2.5 px-3.5 sm:h-[64px] sm:gap-3 sm:px-6 xl:px-9">
            <div className="flex shrink-0 items-center gap-2 lg:hidden">
              <span className="app-brand-mark grid size-8 place-items-center rounded-md">
                <Layers3 size={17} />
              </span>
              <div className="leading-none">
                <span className="block font-display text-base font-extrabold tracking-tight">mandate</span>
                <span className="mt-0.5 flex items-center gap-1 text-[9px] font-medium text-emerald-500 sm:hidden">
                  <span className="size-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  Sepolia
                </span>
              </div>
            </div>

            <div className="hidden items-center gap-1.5 md:flex" aria-label="Primary actions">
              <Button
                type="button"
                size="sm"
                onClick={() => openAction("deposit")}
                className="h-8 gap-1.5 rounded-md bg-primary px-3 text-xs font-semibold text-primary-foreground hover:bg-primary/90"
              >
                <ArrowDownToLine size={14} />
                Deposit
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => openAction("withdraw")}
                className="h-8 gap-1.5 rounded-md px-3 text-xs font-medium"
              >
                <ArrowUpRight size={14} />
                Withdraw
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => openAction("migrate")}
                className="h-8 gap-1.5 rounded-md px-2.5 text-xs font-medium"
              >
                <ArrowLeftRight size={14} />
                Migrate
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => openAction("wrap")}
                className="h-8 gap-1.5 rounded-md px-2.5 text-xs font-medium"
              >
                <Coins size={14} />
                Wrap ETH
              </Button>
            </div>

            <label className="relative ml-auto hidden w-full max-w-[260px] xl:block">
              <Search aria-hidden="true" size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input
                aria-label="Search vaults and curators"
                value={search}
                onChange={(event) => {
                  setSearch(event.target.value);
                  if (event.target.value) setActiveSection("vaults");
                }}
                placeholder="Search vaults…"
                className="h-8 rounded-md border-transparent bg-muted pl-8 text-xs focus-visible:border-ring"
              />
            </label>

            <div className="ml-auto flex shrink-0 items-center gap-1.5 sm:gap-2 xl:ml-0">
              {wallet.isConnected && (
                <div className="hidden items-center gap-1.5 rounded-md border border-border bg-muted/50 px-2.5 py-1 text-[11px] font-mono sm:flex">
                  <button
                    type="button"
                    onClick={() => openAction("deposit")}
                    className="hover:text-primary transition"
                    title="Available USDC — click to Deposit"
                  >
                    <DigitalTokenCounter
                      value={walletUsdcNumber}
                      suffix="USDC"
                      minimumFractionDigits={2}
                      maximumFractionDigits={2}
                      animateChanges={hasLiveSync}
                      showDelta={false}
                      compact
                    />
                  </button>
                  <span className="text-border">·</span>
                  <button
                    type="button"
                    onClick={() => openAction("withdraw")}
                    className="font-semibold text-emerald-600 dark:text-emerald-400 hover:underline"
                    title="Your Vault Position — click to Withdraw"
                  >
                    {totalSharesUsdNumber !== null ? (
                      <DigitalTokenCounter
                        value={totalSharesUsdNumber}
                        prefix="$"
                        minimumFractionDigits={2}
                        maximumFractionDigits={2}
                        animateChanges={hasLiveSync}
                        showDelta={false}
                        compact
                        className="font-semibold text-emerald-600 dark:text-emerald-400"
                      />
                    ) : (
                      totalSharesAcrossAllVaults
                    )}
                  </button>
                </div>
              )}
              <Button
                type="button"
                onClick={() => setModal("wallet")}
                variant="outline"
                size="sm"
                disabled={wallet.isConnecting}
                className="h-8 gap-1.5 rounded-md px-2.5 text-xs font-medium sm:gap-2 sm:px-3"
                aria-label={wallet.isConnected ? "Connected wallet" : "Connect wallet"}
              >
                <Wallet size={14} />
                {wallet.isConnected ? (
                  <span className="flex items-center gap-1.5 font-mono text-[11px] sm:text-xs">
                    <span className="size-2 rounded-full bg-emerald-500 animate-pulse" />
                    {truncateAddress(wallet.account)}
                  </span>
                ) : (
                  <span>{wallet.isConnecting ? "Connecting..." : "Connect"}</span>
                )}
              </Button>
            </div>
          </div>

          {wallet.isConnected && (
            <div className="flex items-center justify-between gap-2 border-t border-border/60 bg-muted/35 px-3.5 py-1.5 text-[11px] font-mono sm:hidden">
              <button
                type="button"
                onClick={() => openAction("deposit")}
                className="flex items-center gap-1 text-muted-foreground hover:text-foreground"
              >
                <span>USDC:</span>
                <DigitalTokenCounter
                  value={walletUsdcNumber}
                  minimumFractionDigits={2}
                  maximumFractionDigits={2}
                  animateChanges={hasLiveSync}
                  showDelta={false}
                  compact
                  className="font-semibold text-foreground"
                />
              </button>
              <button
                type="button"
                onClick={() => openAction("withdraw")}
                className="flex items-center gap-1 text-muted-foreground hover:text-foreground"
              >
                <span>In Vaults:</span>
                {totalSharesUsdNumber !== null ? (
                  <DigitalTokenCounter
                    value={totalSharesUsdNumber}
                    prefix="$"
                    minimumFractionDigits={2}
                    maximumFractionDigits={2}
                    animateChanges={hasLiveSync}
                    showDelta={false}
                    compact
                    className="font-semibold text-emerald-600 dark:text-emerald-400"
                  />
                ) : (
                  <strong className="text-emerald-600 dark:text-emerald-400">{totalSharesAcrossAllVaults}</strong>
                )}
              </button>
            </div>
          )}

          <div className="grid grid-cols-4 gap-1.5 border-t border-border/60 px-3.5 py-2 md:hidden">
            <Button type="button" size="sm" onClick={() => openAction("deposit")} className="h-8 gap-1 px-1.5 text-[11px] font-semibold">
              <ArrowDownToLine size={12} className="shrink-0" /> <span className="truncate">Deposit</span>
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => openAction("withdraw")} className="h-8 gap-1 px-1.5 text-[11px]">
              <ArrowUpRight size={12} className="shrink-0" /> <span className="truncate">Withdraw</span>
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => openAction("migrate")} className="h-8 gap-1 px-1.5 text-[11px]">
              <ArrowLeftRight size={12} className="shrink-0" /> <span className="truncate">Migrate</span>
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => openAction("wrap")} className="h-8 gap-1 px-1.5 text-[11px]">
              <Coins size={12} className="shrink-0" /> <span className="truncate">Wrap</span>
            </Button>
          </div>

          <nav aria-label="Mobile navigation" className="no-scrollbar flex gap-1 overflow-x-auto border-t border-border/60 px-3.5 py-1.5 sm:px-6 lg:hidden">
            {APP_NAV_ITEMS.map((item) => (
              <Button
                key={item.id}
                type="button"
                variant={activeSection === item.id ? "secondary" : "ghost"}
                aria-current={activeSection === item.id ? "page" : undefined}
                onClick={() => changeSection(item.id)}
                className="h-8 shrink-0 gap-1.5 rounded-md px-3 text-xs font-medium"
              >
                {item.label}
                {item.id === "vaults" && (
                  <span className="rounded bg-foreground/10 px-1.5 py-0.2 text-[10px] font-semibold">
                    {vaults.length}
                  </span>
                )}
              </Button>
            ))}
          </nav>
        </header>

        <main className="mx-auto max-w-[1480px] px-3.5 pb-16 pt-5 sm:px-6 sm:pt-8 xl:px-9">
          <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between sm:gap-4">
            <div className="max-w-2xl">
              <div className="mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium text-muted-foreground">
                <span>{activeNav.label}</span>
                <span aria-hidden="true">/</span>
                <span className="text-emerald-500 font-medium flex items-center gap-1.5">
                  <span className="size-2 rounded-full bg-emerald-500 animate-pulse" />
                  Unichain Sepolia · Verified Contracts
                </span>
              </div>
              <h1 className="font-display text-xl font-bold leading-tight sm:text-3xl">
                {pageTitle[activeSection]}
              </h1>
              <p className="mt-1 text-xs text-muted-foreground sm:mt-1.5 sm:text-sm">{pageSubtitle[activeSection]}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" onClick={openCreate} className="h-9 w-full gap-2 rounded-md text-xs font-medium sm:w-auto">
                <Plus size={15} />
                Deploy Vault
              </Button>
            </div>
          </div>

          {lastTxReceipt && (
            <div
              role="status"
              className={`mb-5 rounded-lg border p-3.5 shadow-xs transition-all ${
                lastTxReceipt.direction === "up"
                  ? "border-emerald-500/40 bg-emerald-500/10"
                  : lastTxReceipt.direction === "down"
                  ? "border-amber-500/40 bg-amber-500/10"
                  : "border-primary/40 bg-primary/10"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm">
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-mono text-[11px] font-bold uppercase ${
                      lastTxReceipt.direction === "up"
                        ? "bg-emerald-500 text-white"
                        : lastTxReceipt.direction === "down"
                        ? "bg-amber-500 text-black"
                        : "bg-primary text-primary-foreground"
                    }`}
                  >
                    {lastTxReceipt.direction === "up" ? "▲" : lastTxReceipt.direction === "down" ? "▼" : "⇄"}{" "}
                    {lastTxReceipt.kind} Confirmed
                  </span>
                  <strong className="font-mono text-foreground">{lastTxReceipt.amountText}</strong>
                  <span className="text-muted-foreground">· {lastTxReceipt.vaultName}</span>
                  <span className="font-mono text-[11px] text-muted-foreground">({lastTxReceipt.timeLabel})</span>
                </div>
                <div className="flex w-full flex-wrap items-center gap-1.5 sm:w-auto">
                  <a
                    href={lastTxReceipt.explorerUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-md bg-primary px-2.5 text-xs font-semibold text-primary-foreground shadow-xs transition hover:bg-primary/90 sm:h-7 sm:flex-none"
                  >
                    View on Uniscan <ExternalLink size={12} />
                  </a>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(lastTxReceipt.explorerUrl).catch(() => {});
                      setCopiedTxUrl(true);
                      window.setTimeout(() => setCopiedTxUrl(false), 2000);
                    }}
                    className="inline-flex h-8 items-center gap-1 rounded-md border border-border bg-background px-2.5 text-xs font-medium text-foreground transition hover:bg-muted sm:h-7 sm:px-2"
                    title="Copy Uniscan explorer URL"
                  >
                    {copiedTxUrl ? <Check size={12} className="text-emerald-500" /> : <Copy size={12} />}
                    {copiedTxUrl ? "Copied" : "Copy URL"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setLastTxReceipt(null)}
                    className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-background/60 hover:text-foreground sm:size-7"
                    aria-label="Dismiss transaction receipt"
                  >
                    <X size={14} />
                  </button>
                </div>
              </div>
              <div className="mt-2.5 flex flex-col gap-1 rounded-md bg-background/60 px-2.5 py-1.5 text-[11px] sm:flex-row sm:items-center sm:gap-2">
                <span className="shrink-0 font-medium text-muted-foreground">Block Explorer URL:</span>
                <a
                  href={lastTxReceipt.explorerUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="break-all font-mono text-primary underline underline-offset-2 hover:text-primary/80"
                >
                  {lastTxReceipt.explorerUrl}
                </a>
              </div>
            </div>
          )}

          {(announcement || search) && (() => {
            const lowerAnn = announcement.toLowerCase();
            const isWarnOrErr =
              !!announcement &&
              (lowerAnn.includes("reverted") ||
                lowerAnn.includes("failed") ||
                lowerAnn.includes("cancelled") ||
                lowerAnn.includes("not elapsed") ||
                lowerAnn.includes("blocked") ||
                lowerAnn.includes("insufficient") ||
                lowerAnn.includes("only this vault") ||
                lowerAnn.includes("authorize"));
            return (
              <div
                role="status"
                className={`mb-5 flex flex-wrap items-center justify-between gap-3 border-l-2 px-4 py-3 text-sm rounded-r-md ${
                  isWarnOrErr
                    ? "border-amber-500 bg-amber-500/10 text-amber-800 dark:text-amber-300"
                    : "border-primary bg-secondary/60 text-secondary-foreground"
                }`}
              >
                <span className="flex flex-wrap items-center gap-2">
                  {isWarnOrErr ? (
                    <Clock3 size={16} className="text-amber-500 shrink-0" />
                  ) : (
                    <Check size={16} className="text-emerald-500 shrink-0" />
                  )}
                  <span>{announcement || `Showing vaults matching “${search}”.`}</span>
                  {(latestTxHash || announcement.match(/0x[a-fA-F0-9]{64}/)) && !isWarnOrErr && (
                    <a
                      href={`${SEPOLIA_CONFIG.blockExplorer}/tx/${latestTxHash || announcement.match(/0x[a-fA-F0-9]{64}/)?.[0]}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded bg-primary text-primary-foreground px-2.5 py-0.5 text-xs font-semibold hover:bg-primary/90 ml-1 transition-colors shadow-xs"
                    >
                      View on Uniscan <ExternalLink size={11} />
                    </a>
                  )}
                </span>
                {search && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setSearch("")}
                    className="h-7 gap-1 text-xs"
                  >
                    Clear search <X size={13} />
                  </Button>
                )}
              </div>
            );
          })()}

          {activeSection === "overview" && (
            <OverviewView
              vaults={vaults}
              totalValue={totalValue}
              totalBond={totalBond}
              activeCount={activeCount}
              liveRange={liveChartRange}
              onLiveRangeChange={setLiveChartRange}
              tvlHistory={tvlHistory}
              isLoadingChart={isLoadingChart}
              hasLiveSync={hasLiveSync}
              onOpenVault={openVault}
              onAction={openAction}
              onViewVaults={() => changeSection("vaults")}
              onDeposit={handleDepositVault}
              onWithdraw={handleWithdrawVault}
            />
          )}
          {activeSection === "vaults" && (
            <VaultsView
              vaults={visibleVaults}
              strategy={strategy}
              onStrategyChange={setStrategy}
              onOpenVault={openVault}
              onDeposit={handleDepositVault}
              onWithdraw={handleWithdrawVault}
              hasLiveSync={hasLiveSync}
              search={search}
              onSearchChange={setSearch}
            />
          )}
          {activeSection === "replay" && (
            <ReplayView chartRange={chartRange} onRangeChange={setChartRange} />
          )}
          {activeSection === "about" && <AboutView />}
        </main>
      </div>

      <Dialog
        open={modal !== null}
        onOpenChange={(open) => {
          if (!open && !isSubmitting) {
            setModal(null);
            setFormMessage("");
            setTxStage("");
          }
        }}
      >
        <DialogContent className="max-h-[90dvh] w-[calc(100vw-1.5rem)] max-w-[calc(100vw-1.5rem)] overflow-y-auto rounded-lg border-border p-4 sm:max-w-lg sm:p-6">
          {modal === "wallet" && (
            <div className="space-y-4">
              <DialogHeader className="pr-8 text-left">
                <DialogTitle className="font-display text-xl">
                  {wallet.isConnected ? "Wallet" : "Connect Wallet"}
                </DialogTitle>
                <DialogDescription className="text-xs text-muted-foreground">
                  {wallet.isConnected
                    ? "Unichain Sepolia (Chain ID 1301)"
                    : "Connect a browser wallet on Unichain Sepolia."}
                </DialogDescription>
              </DialogHeader>

              {wallet.error && (
                <div className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
                  {wallet.error}
                </div>
              )}

              {wallet.isConnected ? (
                <div className="space-y-4">
                  <div className="rounded-lg border border-border bg-card p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="size-2.5 shrink-0 rounded-full bg-emerald-500 animate-pulse" />
                        <span className="truncate font-mono text-xs sm:text-sm font-semibold">{wallet.account}</span>
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="size-8 shrink-0"
                        onClick={() => {
                          if (wallet.account) {
                            navigator.clipboard?.writeText(wallet.account).catch(() => {});
                            setCopiedAddress(true);
                            setTimeout(() => setCopiedAddress(false), 2000);
                          }
                        }}
                      >
                        {copiedAddress ? <Check size={14} className="text-emerald-500" /> : <Copy size={14} />}
                      </Button>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-border text-xs">
                      <div>
                        <span className="text-muted-foreground block text-[10px] uppercase">ETH</span>
                        <span className="font-semibold text-foreground">{wallet.balance}</span>
                      </div>
                      <div>
                        <span className="text-muted-foreground block text-[10px] uppercase">WETH</span>
                        <span className="font-semibold text-foreground">{wallet.wethBalance}</span>
                      </div>
                      <div>
                        <span className="text-muted-foreground block text-[10px] uppercase">USDC</span>
                        <span className="font-semibold text-foreground">{wallet.usdcBalance}</span>
                      </div>
                      <div>
                        <span className="text-muted-foreground block text-[10px] uppercase">In Vaults</span>
                        <span className="font-semibold text-foreground">{totalSharesAcrossAllVaults}</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-muted/30 p-2.5 text-xs">
                    <span className="text-[11px] font-medium text-muted-foreground">Testnet Faucets:</span>
                    <a
                      href="https://faucet.unichain.org"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded bg-background border border-border px-2 py-1 text-[11px] font-medium text-foreground hover:bg-muted"
                    >
                      ETH <ExternalLink size={10} />
                    </a>
                    <a
                      href="https://faucet.circle.com"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded bg-background border border-border px-2 py-1 text-[11px] font-medium text-foreground hover:bg-muted"
                    >
                      USDC <ExternalLink size={10} />
                    </a>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      className="ml-auto h-7 text-[11px] px-2.5"
                      onClick={() => {
                        setModal("wrap");
                        setActionAmount("0.01");
                      }}
                    >
                      Wrap ETH &rarr; WETH
                    </Button>
                  </div>

                  <Button
                    type="button"
                    variant="outline"
                    className="w-full gap-2 text-xs h-9 text-destructive hover:bg-destructive/10 hover:text-destructive"
                    onClick={() => {
                      wallet.disconnect();
                      setAnnouncement("Wallet disconnected.");
                    }}
                  >
                    <LogOut size={14} />
                    Disconnect
                  </Button>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <Button
                    type="button"
                    variant="default"
                    className="w-full h-11 justify-between gap-2 text-sm font-semibold"
                    disabled={wallet.isConnecting}
                    onClick={() => handleConnectWallet("metamask")}
                  >
                    <span className="flex items-center gap-2.5">
                      <Wallet size={17} />
                      {wallet.isConnecting ? "Connecting..." : "MetaMask"}
                    </span>
                    <ArrowRight size={15} />
                  </Button>

                  <Button
                    type="button"
                    variant="outline"
                    className="w-full h-11 justify-between gap-2 text-sm font-medium"
                    disabled={wallet.isConnecting}
                    onClick={() => handleConnectWallet("other")}
                  >
                    <span className="flex items-center gap-2.5">
                      <Wallet size={17} />
                      {wallet.isConnecting ? "Connecting..." : "Other Browser Wallet"}
                    </span>
                    <span className="text-[11px] text-muted-foreground">Phantom · Rabby · Coinbase</span>
                  </Button>
                </div>
              )}
            </div>
          )}

          {modal === "vault" && selectedVault && (
            <>
              <DialogHeader className="pr-8 text-left">
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <StatusPill status={selectedVault.status} />
                  <span className="rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 px-2 py-0.5 text-[10px] font-semibold border border-emerald-500/30">
                    Sepolia Verified
                  </span>
                </div>
                <DialogTitle className="font-display text-2xl">{selectedVault.name}</DialogTitle>
                <DialogDescription className="font-mono text-xs">
                  {selectedVault.pair} · Curator: {truncateAddress(selectedVault.curatorAddress || selectedVault.curator)}
                </DialogDescription>
              </DialogHeader>

              <div className="rounded-md border border-border bg-muted/40 p-3 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground font-medium text-[11px]">Vault Contract</span>
                  <a
                    href={`${SEPOLIA_CONFIG.blockExplorer}/address/${selectedVault.contractAddress || SEPOLIA_CONFIG.contracts.conservativeVault}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-mono text-primary hover:underline flex items-center gap-1 text-[11px]"
                  >
                    {truncateAddress(selectedVault.contractAddress || SEPOLIA_CONFIG.contracts.conservativeVault)}
                    <ExternalLink size={12} />
                  </a>
                </div>
                <div className="flex items-center justify-between border-t border-border/60 pt-2">
                  <span className="text-muted-foreground font-medium text-[11px]">MandateHook (Flags 0x1A80)</span>
                  <a
                    href={`${SEPOLIA_CONFIG.blockExplorer}/address/${SEPOLIA_CONFIG.contracts.mandateHook}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-mono text-muted-foreground hover:text-foreground flex items-center gap-1 text-[11px]"
                  >
                    {truncateAddress(SEPOLIA_CONFIG.contracts.mandateHook)}
                    <ExternalLink size={12} />
                  </a>
                </div>
                <div className="flex items-center justify-between border-t border-border/60 pt-2">
                  <span className="text-muted-foreground font-medium text-[11px]">PoolManager</span>
                  <a
                    href={`${SEPOLIA_CONFIG.blockExplorer}/address/${SEPOLIA_CONFIG.contracts.poolManager}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-mono text-muted-foreground hover:text-foreground flex items-center gap-1 text-[11px]"
                  >
                    {truncateAddress(SEPOLIA_CONFIG.contracts.poolManager)}
                    <ExternalLink size={12} />
                  </a>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-border bg-border">
                <MetricCell label="Total Value Locked" value={`${selectedVault.tvl.toLocaleString(undefined, { maximumFractionDigits: 4 })} USDC`} />
                <MetricCell label="Share price" value={formatSharePrice(selectedVault.sharePrice)} />
                <MetricCell label="High-water mark" value={formatSharePrice(selectedVault.highWaterMark)} />
                <MetricCell label="Escrowed Bond" value={`${selectedVault.bond.toLocaleString()} USDC`} />
                <MetricCell label="Drawdown limit" value={`${(selectedVault.drawdownBps / 100).toFixed(2)}%`} />
                <MetricCell label="Performance fee" value={`${(selectedVault.performanceFeeBps / 100).toFixed(1)}%`} />
              </div>

              {formMessage && <p role="alert" className="text-sm text-destructive">{formMessage}</p>}

              <div className="grid grid-cols-2 gap-2 pt-2 sm:flex sm:flex-wrap">
                <Button type="button" onClick={() => openAction("deposit")} className="h-9 gap-2 text-xs">
                  <ArrowDownToLine size={15} /> Deposit
                </Button>
                <Button type="button" variant="outline" onClick={() => openAction("withdraw")} className="h-9 gap-2 text-xs">
                  <ArrowUpRight size={15} /> Withdraw
                </Button>
                <Button type="button" variant="outline" onClick={() => openAction("migrate")} className="h-9 gap-2 text-xs">
                  <ArrowLeftRight size={15} /> Migrate
                </Button>
                <Button type="button" variant="outline" onClick={() => openAction("rebalance")} className="h-9 gap-2 text-xs">
                  <ShieldCheck size={15} /> Rebalance
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={isSubmitting}
                  onClick={() => handleSettleEpoch(selectedVault)}
                  className="h-9 gap-1.5 text-xs sm:ml-auto"
                >
                  <Clock3 size={14} /> {isSubmitting ? "Settling..." : "Settle Epoch"}
                </Button>
              </div>
            </>
          )}

          {(modal === "deposit" || modal === "withdraw" || modal === "migrate" || modal === "wrap") && (
            <form onSubmit={handleActionSubmit} className="space-y-4">
              <DialogHeader className="pr-8 text-left">
                <DialogTitle className="font-display text-xl">
                  {modal === "deposit"
                    ? "Deposit Liquidity"
                    : modal === "withdraw"
                    ? "Withdraw Shares"
                    : modal === "wrap"
                    ? "Wrap ETH to WETH"
                    : "Migrate Shares"}
                </DialogTitle>
                <DialogDescription className="text-xs">
                  {modal === "migrate"
                    ? "Move shares atomically between vaults via VaultMigrator."
                    : modal === "wrap"
                    ? "Convert Unichain Sepolia ETH to WETH."
                    : `${selectedVault?.name ?? "Selected vault"} · Unichain Sepolia`}
                </DialogDescription>
              </DialogHeader>

              {(modal === "deposit" || modal === "withdraw" || modal === "migrate") && (
                <label className="block space-y-1.5 text-xs font-semibold text-foreground">
                  <span>{modal === "migrate" ? "Source Vault" : "Selected Vault"}</span>
                  <select
                    value={selectedVaultId || vaults[0]?.id}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setSelectedVaultId(nextId);
                      setFormMessage("");
                      setCurrentUsdcAllowance(null);
                      setCurrentWethAllowance(null);
                      setCurrentShareAllowance(null);
                      if (modal === "withdraw" || modal === "migrate") {
                        const nextBal = vaultShareBalances[nextId] ?? 0n;
                        const nextVaultObj = vaults.find((v) => v.id === nextId);
                        setSelectedVaultShareBalance(nextBal);
                        setActionAmount(
                          nextBal > 0n
                            ? formatUsdcInput(sharesToUsdcValue(nextBal, nextVaultObj?.sharePrice ?? 1))
                            : ""
                        );
                      }
                      if (modal === "migrate" && nextId === destinationId) {
                        const other = vaults.find((v) => v.id !== nextId);
                        if (other) setDestinationId(other.id);
                      }
                    }}
                    className="w-full h-9 rounded-md border border-input bg-background px-3 py-1.5 text-xs text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  >
                    {vaults.map((v) => {
                      const bal = vaultShareBalances[v.id];
                      const balUsdc = bal !== undefined ? sharesToUsdcValue(bal, v.sharePrice) : null;
                      const balSuffix =
                        (modal === "withdraw" || modal === "migrate") && wallet.isConnected
                          ? ` · Available: ${balUsdc !== null ? `${balUsdc.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 4 })} USDC` : "…"}`
                          : ` · TVL: ${v.tvl.toLocaleString(undefined, { maximumFractionDigits: 4 })} USDC`;
                      return (
                        <option key={v.id} value={v.id}>
                          {v.name} ({v.symbol}){balSuffix}
                        </option>
                      );
                    })}
                  </select>
                </label>
              )}

              {(modal === "withdraw" || modal === "migrate") && (() => {
                const availBal = selectedVaultShareBalance ?? vaultShareBalances[selectedVault.id] ?? null;
                const estUsdc =
                  availBal !== null
                    ? sharesToUsdcValue(availBal, selectedVault?.sharePrice ?? 1)
                    : 0;
                const setFraction = (num: bigint, den: bigint) => {
                  if (availBal === null || availBal <= 0n) return;
                  const target = (availBal * num) / den;
                  const usdcTarget = sharesToUsdcValue(target, selectedVault?.sharePrice ?? 1);
                  setActionAmount(formatUsdcInput(usdcTarget));
                  setFormMessage("");
                };
                return (
                  <div className="rounded-lg border border-primary/25 bg-primary/5 p-3 text-xs space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-foreground">
                        Vault Position Available to {modal === "withdraw" ? "Withdraw" : "Migrate"}
                      </span>
                      {wallet.account && (
                        <span className="font-mono text-[10px] text-muted-foreground">
                          {truncateAddress(wallet.account)}
                        </span>
                      )}
                    </div>
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="font-display text-lg font-bold tabular-nums text-foreground">
                        {availBal !== null
                          ? `${estUsdc.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 4 })} USDC`
                          : wallet.isConnected
                          ? "Loading..."
                          : "Connect wallet"}
                      </span>
                      <span className="font-mono text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                        {availBal !== null ? `${selectedVault?.symbol || "MNDT"} position` : ""}
                      </span>
                    </div>
                    <div className="flex items-center justify-between border-t border-border/60 pt-2 text-[11px] text-muted-foreground">
                      <span>Wallet USDC: <strong className="text-foreground font-mono">{wallet.usdcBalance}</strong></span>
                      <span>Vault TVL: <strong className="text-foreground font-mono">{selectedVault.tvl.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 4 })} USDC</strong></span>
                    </div>
                    {availBal !== null && availBal > 0n && (
                      <div className="flex items-center gap-1.5 pt-1">
                        {[
                          { label: "25%", num: 1n, den: 4n },
                          { label: "50%", num: 1n, den: 2n },
                          { label: "75%", num: 3n, den: 4n },
                          { label: "Max", num: 1n, den: 1n },
                        ].map((pct) => (
                          <button
                            key={pct.label}
                            type="button"
                            onClick={() => setFraction(pct.num, pct.den)}
                            className="flex-1 rounded border border-primary/30 bg-background py-1 text-[11px] font-semibold text-primary transition hover:bg-primary hover:text-primary-foreground"
                          >
                            {pct.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })()}

              {modal === "deposit" && (
                <div className="rounded-md border border-border bg-muted/30 p-2.5 text-xs text-muted-foreground space-y-1">
                  <div className="flex justify-between text-foreground">
                    <span>Available USDC Balance:</span>
                    <span className="font-semibold font-mono">{wallet.usdcBalance}</span>
                  </div>
                  <div className="flex justify-between text-foreground">
                    <span>Available WETH Balance:</span>
                    <span className="font-semibold font-mono">{wallet.wethBalance}</span>
                  </div>
                  <div className="text-[11px] pt-1 border-t border-border/50 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span>Need test tokens?</span>
                      <a href="https://faucet.circle.com" target="_blank" rel="noopener noreferrer" className="text-primary hover:underline flex items-center gap-0.5">
                        Circle USDC Faucet <ExternalLink size={10} />
                      </a>
                    </div>
                    <button
                      type="button"
                      onClick={() => wallet.refreshBalances?.()}
                      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-foreground/80 hover:bg-muted hover:text-foreground transition"
                      title="Refresh on-chain wallet balances"
                    >
                      <RefreshCw size={11} />
                      Refresh
                    </button>
                  </div>
                </div>
              )}

              {modal === "wrap" && (
                <div className="rounded-md border border-border bg-muted/30 p-2.5 text-xs text-muted-foreground space-y-1">
                  <div className="flex justify-between text-foreground">
                    <span>Native Sepolia ETH:</span>
                    <span className="font-semibold">{wallet.balance}</span>
                  </div>
                  <div className="flex justify-between text-foreground">
                    <span>Current WETH:</span>
                    <span className="font-semibold">{wallet.wethBalance}</span>
                  </div>
                </div>
              )}

              {(modal === "withdraw" || modal === "migrate") && selectedVault?.status === "Wind Down" && (
                <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 p-2.5 text-xs text-emerald-700 dark:text-emerald-400 flex items-center gap-2">
                  <BadgeCheck size={16} className="shrink-0 text-emerald-600 dark:text-emerald-400" />
                  <span><strong>0% Exit Fee Guaranteed:</strong> Source vault is in Wind-Down status. Followers exit or migrate with zero curator fee deductions.</span>
                </div>
              )}

              {modal === "deposit" && (() => {
                const reqAmt = parseDecimalToBigInt(actionAmount, 6);
                const reqWeth = parseDecimalToBigInt(actionAmountWeth || "0", 18);
                const usdcOk = reqAmt === 0n || (currentUsdcAllowance !== null && currentUsdcAllowance >= reqAmt);
                const wethOk = reqWeth === 0n || (currentWethAllowance !== null && currentWethAllowance >= reqWeth);
                const isApproved = (reqAmt > 0n || reqWeth > 0n) && usdcOk && wethOk;
                return (
                  <div className="rounded-md border px-2.5 py-2 text-xs flex items-center gap-2 bg-emerald-500/10 border-emerald-500/20 text-emerald-700 dark:text-emerald-300">
                    <Zap size={14} className="shrink-0 text-emerald-500" />
                    <p>
                      {isApproved
                        ? "Allowance ready — 1 signature required."
                        : walletSupportsAtomicBatch
                        ? "EIP-5792 batching active — approve + deposit in 1 signature."
                        : !usdcOk
                        ? "First deposit requires a one-time USDC approval, then 1 click to deposit."
                        : "Paired WETH requires a one-time WETH approval, then 1 click to deposit."}
                    </p>
                  </div>
                );
              })()}

              {modal === "deposit" ? (
                <div className="space-y-3">
                  <label className="block space-y-1.5 text-sm font-medium">
                    <span className="flex items-center justify-between">
                      <span>USDC Amount</span>
                      <span className="text-[11px] font-normal text-muted-foreground">6 decimals</span>
                    </span>
                    <Input
                      type="number"
                      min="0"
                      step="any"
                      value={actionAmount}
                      onChange={(event) => setActionAmount(event.target.value)}
                      className="h-10 rounded-md"
                      aria-label="USDC Amount"
                    />
                  </label>
                  <label className="block space-y-1.5 text-sm font-medium">
                    <span className="flex items-center justify-between">
                      <span>Paired WETH</span>
                      <span className="text-[11px] text-muted-foreground font-normal">Optional · keep 0 for USDC-only</span>
                    </span>
                    <Input
                      type="number"
                      min="0"
                      step="any"
                      value={actionAmountWeth}
                      onChange={(event) => setActionAmountWeth(event.target.value)}
                      className="h-10 rounded-md"
                      aria-label="WETH Amount"
                      placeholder="0"
                    />
                  </label>
                </div>
              ) : (
                (() => {
                  const availBal = selectedVaultShareBalance ?? vaultShareBalances[selectedVault.id] ?? null;
                  const availUsdc =
                    availBal !== null ? sharesToUsdcValue(availBal, selectedVault?.sharePrice ?? 1) : 0;
                  const { isOverdraw: rawOverdraw } = usdcInputToSharesWei(
                    actionAmount,
                    availBal,
                    selectedVault?.sharePrice ?? 1
                  );
                  const isOverdraw =
                    (modal === "withdraw" || modal === "migrate") &&
                    availBal !== null &&
                    rawOverdraw;
                  const isZeroBal =
                    (modal === "withdraw" || modal === "migrate") &&
                    wallet.isConnected &&
                    availBal === 0n;

                  return (
                    <div className="space-y-2">
                      <label className="block space-y-1.5 text-sm font-medium">
                        <span className="flex items-center justify-between">
                          <span>
                            {modal === "wrap"
                              ? "Amount in ETH to Wrap"
                              : `Amount to ${modal === "withdraw" ? "Withdraw" : "Migrate"} (USDC)`}
                          </span>
                          {(modal === "withdraw" || modal === "migrate") && availBal !== null && (
                            <span className="text-xs font-normal text-muted-foreground">
                              Max: <strong className="font-mono text-foreground">{availUsdc.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 4 })} USDC</strong>
                            </span>
                          )}
                        </span>
                        <Input
                          type="number"
                          min="0"
                          step="any"
                          value={actionAmount}
                          onChange={(event) => {
                            setActionAmount(event.target.value);
                            setFormMessage("");
                          }}
                          placeholder={availBal !== null ? formatUsdcInput(availUsdc) || "0.00" : "0.00"}
                          className={`h-11 rounded-md ${isOverdraw ? "border-destructive focus-visible:ring-destructive" : ""}`}
                          aria-label="Action Amount"
                        />
                      </label>
                      {isOverdraw && availBal !== null && (
                        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive">
                          Exceeds available balance ({availUsdc.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 4 })} USDC). Lower the amount or click <strong>Max</strong>.
                        </p>
                      )}
                      {isZeroBal && (
                        <p className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
                          You have <strong>0.00 USDC</strong> in {selectedVault?.name}. Switch vaults above or deposit first.
                        </p>
                      )}
                    </div>
                  );
                })()
              )}

              {modal === "migrate" && (
                <label className="block space-y-2 text-sm font-medium">
                  <span>Destination vault</span>
                  <select
                    value={destinationId}
                    onChange={(event) => setDestinationId(event.target.value)}
                    className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                    aria-label="Destination vault"
                  >
                    {vaults
                      .filter((vault) => vault.id !== selectedVault?.id)
                      .map((vault) => (
                        <option key={vault.id} value={vault.id}>
                          {vault.name} · {vault.pair}
                        </option>
                      ))}
                  </select>
                  <span className="block text-xs font-normal text-muted-foreground">
                    Atomic migration flash-nets pool liquidity via VaultMigrator ({truncateAddress(SEPOLIA_CONFIG.contracts.vaultMigrator)}) without leaving the transaction.
                  </span>
                </label>
              )}

              {wallet.isConnected ? (
                <div className="flex items-center justify-between rounded-md bg-muted px-3 py-2.5 text-xs text-muted-foreground">
                  <span className="flex items-center gap-1.5">
                    <span className="size-2 rounded-full bg-emerald-500 animate-pulse" />
                    Signing with <span className="font-mono text-foreground font-semibold">{truncateAddress(wallet.account)}</span>
                  </span>
                  <span className="text-[10px] text-primary font-medium">{wallet.providerName}</span>
                </div>
              ) : (
                <div className="flex items-center justify-between rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-700 dark:text-amber-400">
                  <span>Connect a wallet to sign on-chain transactions.</span>
                  <button
                    type="button"
                    onClick={() => handleConnectWallet()}
                    className="font-semibold underline hover:no-underline ml-2"
                  >
                    Connect &rarr;
                  </button>
                </div>
              )}

              {formMessage && <p role="alert" className="text-sm text-destructive">{formMessage}</p>}

              <DialogFooter>
                {(() => {
                  const availBal = selectedVaultShareBalance ?? vaultShareBalances[selectedVault.id] ?? null;
                  const { sharesWei: reqShareWei, isOverdraw: rawOverdraw } = usdcInputToSharesWei(
                    actionAmount,
                    availBal,
                    selectedVault?.sharePrice ?? 1
                  );
                  const isShareAction = modal === "withdraw" || modal === "migrate";
                  const isOverdraw = isShareAction && availBal !== null && rawOverdraw;
                  const isZeroBal = isShareAction && wallet.isConnected && availBal === 0n;
                  const isDisabled = isSubmitting || isOverdraw || isZeroBal;

                  return !wallet.isConnected ? (
                    <Button
                      type="button"
                      onClick={() => handleConnectWallet()}
                      disabled={wallet.isConnecting || isSubmitting}
                      className="h-10 w-full gap-2 sm:w-auto font-medium"
                    >
                      <Wallet size={15} />
                      {wallet.isConnecting ? "Connecting..." : "Connect Wallet to Continue"}
                    </Button>
                  ) : (
                    <Button type="submit" className="h-10 w-full gap-2 sm:w-auto font-medium" disabled={isDisabled}>
                      {isSubmitting ? (
                        txStage || "Processing..."
                      ) : isZeroBal ? (
                        "No Shares Available"
                      ) : isOverdraw ? (
                        "Amount Exceeds Balance"
                      ) : modal === "deposit" ? (
                        (() => {
                          const reqAmt = parseDecimalToBigInt(actionAmount, 6);
                          const reqWeth = parseDecimalToBigInt(actionAmountWeth || "0", 18);
                          const usdcOk = reqAmt === 0n || (currentUsdcAllowance !== null && currentUsdcAllowance >= reqAmt);
                          const wethOk = reqWeth === 0n || (currentWethAllowance !== null && currentWethAllowance >= reqWeth);
                          const isApproved = (reqAmt > 0n || reqWeth > 0n) && usdcOk && wethOk;
                          if (isApproved) {
                            return (
                              <>
                                <ArrowDownToLine size={15} /> Confirm Deposit (1 Signature)
                              </>
                            );
                          }
                          if (walletSupportsAtomicBatch) {
                            return (
                              <>
                                <Zap size={15} /> Batch Approve &amp; Deposit (1 Signature)
                              </>
                            );
                          }
                          return (
                            <>
                              <ShieldCheck size={15} /> {!usdcOk ? "Step 1 of 2: Approve USDC (One-Time)" : "Step 1 of 2: Approve WETH (One-Time)"}
                            </>
                          );
                        })()
                      ) : modal === "withdraw" ? (
                        <>
                          Confirm Withdraw (1 Signature) <ArrowRight size={15} />
                        </>
                      ) : modal === "migrate" ? (
                        (() => {
                          const isApproved = currentShareAllowance !== null && currentShareAllowance >= reqShareWei && reqShareWei > 0n;
                          if (isApproved) {
                            return (
                              <>
                                Execute Migration (1 Signature) <ArrowRight size={15} />
                              </>
                            );
                          }
                          if (walletSupportsAtomicBatch) {
                            return (
                              <>
                                <Zap size={15} /> Batch Approve &amp; Migrate (1 Signature)
                              </>
                            );
                          }
                          return (
                            <>
                              <ShieldCheck size={15} /> Step 1 of 2: Approve Migrator
                            </>
                          );
                        })()
                      ) : modal === "wrap" ? (
                        <>
                          Wrap ETH &rarr; WETH <ArrowRight size={15} />
                        </>
                      ) : (
                        <>
                          Confirm & Broadcast <ArrowRight size={15} />
                        </>
                      )}
                    </Button>
                  );
                })()}
              </DialogFooter>
            </form>
          )}

          {modal === "rebalance" && (
            <form onSubmit={handleActionSubmit} className="space-y-4">
              <DialogHeader className="pr-8 text-left">
                <DialogTitle className="font-display text-xl">Rebalance Vault Positions</DialogTitle>
                <DialogDescription>
                  Modify active Uniswap v4 tick ranges on {selectedVault.name}. Range width and epoch rebalance frequency are verified on-chain by MandateHook.
                </DialogDescription>
              </DialogHeader>

              <label className="block space-y-1.5 text-xs font-semibold text-foreground">
                <span>Target Vault</span>
                <select
                  value={selectedVault.id}
                  onChange={(e) => {
                    setSelectedVaultId(e.target.value);
                    setFormMessage("");
                  }}
                  className="w-full h-9 rounded-md border border-input bg-background px-3 py-1.5 text-xs text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  {vaults.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name} ({v.symbol}) · Curator {truncateAddress(v.curatorAddress)}
                    </option>
                  ))}
                </select>
              </label>

              <div className="rounded-md border border-border bg-muted/30 p-2.5 text-xs text-muted-foreground space-y-1">
                <div className="flex justify-between text-foreground">
                  <span>Authorized Curator:</span>
                  <span className="font-mono font-semibold">{truncateAddress(selectedVault.curatorAddress)}</span>
                </div>
                <div className="flex justify-between text-foreground">
                  <span>Allowed Range Bounds:</span>
                  <span className="font-semibold">{selectedVault.range}</span>
                </div>
              </div>

              <div className="space-y-2">
                <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Range Strategy Preset</label>
                <div className="grid grid-cols-3 gap-2">
                  <Button
                    type="button"
                    variant={rebalancePreset === "narrow" ? "default" : "outline"}
                    size="sm"
                    onClick={() => {
                      setRebalancePreset("narrow");
                      setRebalanceTickLower("60");
                      setRebalanceTickUpper("300");
                      setFormMessage("");
                    }}
                    className="text-xs h-8 px-2"
                  >
                    Narrow [+60, +300]
                  </Button>
                  <Button
                    type="button"
                    variant={rebalancePreset === "dynamic" ? "default" : "outline"}
                    size="sm"
                    onClick={() => {
                      setRebalancePreset("dynamic");
                      setRebalanceTickLower("60");
                      setRebalanceTickUpper("660");
                      setFormMessage("");
                    }}
                    className="text-xs h-8 px-2"
                  >
                    Dynamic [+60, +660]
                  </Button>
                  <Button
                    type="button"
                    variant={rebalancePreset === "breach" ? "destructive" : "outline"}
                    size="sm"
                    onClick={() => {
                      setRebalancePreset("breach");
                      setRebalanceTickLower("60");
                      setRebalanceTickUpper("120");
                      setFormMessage("");
                    }}
                    className="text-xs h-8 px-2 border-amber-500/40 text-amber-600 dark:text-amber-400 hover:bg-amber-500/10"
                  >
                    Breach [+60, +120]
                  </Button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="block space-y-1.5 text-xs font-medium text-muted-foreground">
                  <span>Tick Lower</span>
                  <Input
                    type="number"
                    step="60"
                    value={rebalanceTickLower}
                    onChange={(e) => {
                      setRebalancePreset("custom");
                      setRebalanceTickLower(e.target.value);
                    }}
                    className="h-9 rounded-md text-sm text-foreground"
                  />
                </label>
                <label className="block space-y-1.5 text-xs font-medium text-muted-foreground">
                  <span>Tick Upper</span>
                  <Input
                    type="number"
                    step="60"
                    value={rebalanceTickUpper}
                    onChange={(e) => {
                      setRebalancePreset("custom");
                      setRebalanceTickUpper(e.target.value);
                    }}
                    className="h-9 rounded-md text-sm text-foreground"
                  />
                </label>
              </div>

              <label className="block space-y-1.5 text-xs font-medium text-muted-foreground">
                <span>Target Liquidity Units</span>
                <Input
                  type="number"
                  min="1"
                  step="1"
                  value={rebalanceLiquidity}
                  onChange={(e) => setRebalanceLiquidity(e.target.value)}
                  className="h-9 rounded-md text-sm text-foreground"
                />
              </label>

              <div className="rounded-md bg-secondary/30 p-2.5 text-xs text-secondary-foreground flex items-start gap-2">
                <ShieldCheck size={16} className="mt-0.5 shrink-0 text-primary" />
                <span>
                  Uniswap v4's <code>MandateHook.beforeAddLiquidity</code> verifies tick boundaries on-chain. If the tick width is out of mandate bounds or the epoch limit is exceeded, the transaction will revert.
                </span>
              </div>

              {formMessage && <p role="alert" className="text-sm text-destructive">{formMessage}</p>}

              <DialogFooter>
                {!wallet.isConnected ? (
                  <Button
                    type="button"
                    onClick={() => handleConnectWallet()}
                    disabled={wallet.isConnecting || isSubmitting}
                    className="h-10 w-full gap-2 sm:w-auto font-medium"
                  >
                    <Wallet size={15} />
                    {wallet.isConnecting ? "Connecting..." : "Connect Wallet to Rebalance"}
                  </Button>
                ) : (
                  <Button type="submit" disabled={isSubmitting} className="h-10 w-full gap-2 sm:w-auto font-medium">
                    {isSubmitting ? (
                      txStage || "Processing..."
                    ) : (
                      <>
                        Broadcast Rebalance <ArrowRight size={15} />
                      </>
                    )}
                  </Button>
                )}
              </DialogFooter>
            </form>
          )}

          {modal === "create" && (
            <form onSubmit={handleActionSubmit} className="space-y-4">
              <DialogHeader className="pr-8 text-left">
                <DialogTitle className="font-display text-xl">Deploy Mandate Vault</DialogTitle>
                <DialogDescription className="text-xs">
                  Creates an on-chain CuratorVault via VaultFactory ({truncateAddress(SEPOLIA_CONFIG.contracts.vaultFactory)}) with an escrowed USDC curator bond.
                </DialogDescription>
              </DialogHeader>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label className="block space-y-1 text-xs font-medium sm:col-span-2">
                  <span>Vault Name</span>
                  <Input
                    value={draftName}
                    onChange={(event) => setDraftName(event.target.value)}
                    maxLength={48}
                    className="h-9 rounded-md text-sm"
                  />
                </label>
                <label className="block space-y-1 text-xs font-medium">
                  <span>Symbol</span>
                  <Input
                    value={draftSymbol}
                    onChange={(event) => setDraftSymbol(event.target.value.toUpperCase())}
                    maxLength={12}
                    className="h-9 rounded-md font-mono text-sm"
                  />
                </label>
              </div>

              <div className="rounded-md border border-border bg-muted/30 p-2.5 text-xs space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-foreground">Curator Bond (USDC)</span>
                  <span className="text-[11px] text-muted-foreground">
                    Wallet: <strong className="font-mono text-foreground">{wallet.usdcBalance}</strong>
                  </span>
                </div>
                <Input
                  type="number"
                  min="0.1"
                  step="any"
                  value={draftBondUsdc}
                  onChange={(event) => setDraftBondUsdc(event.target.value)}
                  className="h-9 rounded-md text-sm"
                  aria-label="Curator Bond USDC"
                />
                <div className="flex justify-between text-[11px] text-muted-foreground">
                  <span>Max Vault TVL Cap:</span>
                  <span className="font-mono font-semibold text-foreground">
                    {draft.minBondRatioBps > 0
                      ? `${((Number(draftBondUsdc || "0") * 10000) / draft.minBondRatioBps).toLocaleString(undefined, { maximumFractionDigits: 2 })} USDC`
                      : "—"}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <MandateField
                  label="Max positions · max 3"
                  value={draft.maxPositions}
                  min={1}
                  max={3}
                  onChange={(value) => updateDraft("maxPositions", value)}
                />
                <MandateField
                  label="Performance fee · bps"
                  value={draft.performanceFeeBps}
                  min={0}
                  max={2000}
                  onChange={(value) => updateDraft("performanceFeeBps", value)}
                />
                <MandateField
                  label="Epoch · seconds (≥ 3,600)"
                  value={draft.epochSeconds}
                  min={3600}
                  onChange={(value) => updateDraft("epochSeconds", value)}
                />
                <MandateField
                  label="TWAP · seconds (≥ 1,800)"
                  value={draft.twapWindowSeconds}
                  min={1800}
                  onChange={(value) => updateDraft("twapWindowSeconds", value)}
                />
                <MandateField
                  label="Max drawdown · bps"
                  value={draft.maxDrawdownBps}
                  min={100}
                  max={5000}
                  onChange={(value) => updateDraft("maxDrawdownBps", value)}
                />
                <MandateField
                  label="Bond slash · bps"
                  value={draft.slashBps}
                  min={1}
                  max={10000}
                  onChange={(value) => updateDraft("slashBps", value)}
                />
                <MandateField
                  label="Minimum bond · bps"
                  value={draft.minBondRatioBps}
                  min={100}
                  onChange={(value) => updateDraft("minBondRatioBps", value)}
                />
              </div>

              {formMessage && <p role="alert" className="text-sm text-destructive">{formMessage}</p>}

              <DialogFooter>
                {(() => {
                  const reqBond = parseDecimalToBigInt(draftBondUsdc, 6);
                  const isApproved = factoryUsdcAllowance !== null && factoryUsdcAllowance >= reqBond && reqBond > 0n;
                  return !wallet.isConnected ? (
                    <Button
                      type="button"
                      onClick={() => handleConnectWallet()}
                      disabled={wallet.isConnecting || isSubmitting}
                      className="h-10 w-full gap-2 sm:w-auto font-medium"
                    >
                      <Wallet size={15} />
                      {wallet.isConnecting ? "Connecting..." : "Connect Wallet to Deploy"}
                    </Button>
                  ) : (
                    <Button type="submit" className="h-10 w-full gap-2 sm:w-auto font-medium" disabled={isSubmitting}>
                      {isSubmitting ? (
                        txStage || "Deploying..."
                      ) : isApproved ? (
                        <>
                          Deploy Vault (1 Signature) <ArrowRight size={15} />
                        </>
                      ) : walletSupportsAtomicBatch ? (
                        <>
                          <Zap size={15} /> Batch Approve &amp; Deploy (1 Signature)
                        </>
                      ) : (
                        <>
                          <ShieldCheck size={15} /> Step 1 of 2: Approve Bond USDC
                        </>
                      )}
                    </Button>
                  );
                })()}
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function PageSection({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <section className={`motion-rise ${className}`}>{children}</section>;
}

function SectionTitle({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 className="font-display text-base font-bold">{title}</h2>
        {description && <p className="mt-1 text-xs text-muted-foreground">{description}</p>}
      </div>
      {action}
    </div>
  );
}

function StatusPill({ status }: { status: MandateVault["status"] }) {
  const className =
    status === "Active"
      ? "status-active"
      : status === "Draft"
      ? "status-draft"
      : "status-wind-down";
  return (
    <span className={`status-pill ${className}`}>
      {status === "Wind Down" ? "Wind down" : status}
    </span>
  );
}

function MetricCell({
  label,
  value,
  accent = false,
}: {
  label: string;
  value: string;
  accent?: boolean;
}) {
  return (
    <div className="bg-card px-3 py-3.5 sm:px-4">
      <p className="text-[11px] text-muted-foreground">{label}</p>
      <p className={`mt-1 font-display text-base font-bold ${accent ? "text-primary" : "text-foreground"}`}>
        {value}
      </p>
    </div>
  );
}

function StatBlock({
  label,
  value,
  detail,
  icon: Icon,
  positive,
}: {
  label: string;
  value: ReactNode;
  detail: string;
  icon: typeof CircleDollarSign;
  positive?: boolean;
}) {
  return (
    <div className="min-w-0 py-4 first:pt-0 last:pb-0 md:px-5 md:py-0 md:first:pl-0 md:last:pr-0">
      <div className="mb-2.5 flex items-center justify-between md:mb-3">
        <span className="text-xs text-muted-foreground">{label}</span>
        <Icon size={16} className="shrink-0 text-muted-foreground" strokeWidth={1.8} />
      </div>
      <div className="font-display text-xl font-bold tabular-nums sm:text-2xl">{value}</div>
      <p className={`mt-1 text-xs ${positive ? "text-primary" : "text-muted-foreground"}`}>{detail}</p>
    </div>
  );
}

function PortfolioChart({
  range,
  onRangeChange,
  liveRange,
  onLiveRangeChange,
  tvlHistory = [],
  currentTvl = 0,
  isLoading = false,
  hasLiveSync = false,
  replay = false,
}: {
  range?: ChartRange;
  onRangeChange?: (range: ChartRange) => void;
  liveRange?: LiveChartRange;
  onLiveRangeChange?: (range: LiveChartRange) => void;
  tvlHistory?: TvlHistoryPoint[];
  currentTvl?: number;
  isLoading?: boolean;
  hasLiveSync?: boolean;
  replay?: boolean;
}) {
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);

  const replaySliceCounts: Record<ChartRange, number> = {
    "1W": 6,
    "1M": 10,
    "3M": 15,
    "1Y": replayCurvePoints.length,
  };

  const activeReplayRange: ChartRange = range ?? "1Y";
  const activeLiveRange: LiveChartRange = liveRange ?? "ALL";

  const series = useMemo(() => {
    if (replay) {
      const count = replaySliceCounts[activeReplayRange] ?? replayCurvePoints.length;
      const startIdx = Math.max(0, replayCurvePoints.length - count);
      return replayCurvePoints.slice(startIdx).map((val, i) => ({
        value: val,
        label: i === count - 1 ? "Swap 1,000" : `Swap ${Math.round(((startIdx + i + 1) / replayCurvePoints.length) * 1000)}`,
        sublabel: "Backtest sample",
      }));
    }

    if (tvlHistory.length >= 2) {
      return tvlHistory.map((pt, idx) => ({
        value: idx === tvlHistory.length - 1 && currentTvl > 0 ? currentTvl : pt.tvl,
        label: pt.label,
        sublabel: `Block #${pt.block.toLocaleString()}`,
      }));
    }

    // Immediate graceful fallback while archive RPC loads (~500ms)
    const liveVal = currentTvl > 0 ? currentTvl : 0;
    return [
      { value: liveVal, label: "Loading…", sublabel: "Syncing Unichain Sepolia" },
      { value: liveVal, label: "Live", sublabel: "Current on-chain NAV" },
    ];
  }, [replay, activeReplayRange, tvlHistory, currentTvl]);

  const values = series.map((s) => s.value);
  const rawMin = Math.min(...values);
  const rawMax = Math.max(...values);
  const pad = rawMax === rawMin ? Math.max(1, rawMax * 0.15) : (rawMax - rawMin) * 0.14;
  const minVal = Math.max(0, rawMin - pad);
  const maxVal = rawMax + pad;

  const coords = computeChartCoords(values, minVal, maxVal);
  const polylinePoints = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(" ");
  const lastCoord = coords[coords.length - 1] ?? { x: 708, y: 100, value: 0 };
  const activeIdx = hoverIndex !== null && hoverIndex < series.length ? hoverIndex : series.length - 1;
  const activePoint = series[activeIdx] ?? series[series.length - 1]!;
  const activeCoord = coords[activeIdx] ?? lastCoord;

  const firstVal = series[0]?.value ?? 0;
  const latestVal = activePoint.value;
  const delta = latestVal - firstVal;
  const deltaPct = firstVal > 0 ? (delta / firstVal) * 100 : null;

  const handlePointer = (clientX: number, rect: DOMRect) => {
    if (rect.width <= 0 || series.length <= 1) return;
    const relX = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const idx = Math.round(relX * (series.length - 1));
    setHoverIndex(idx);
  };

  const replayRanges: ChartRange[] = ["1W", "1M", "3M", "1Y"];
  const liveRanges: LiveChartRange[] = ["1H", "24H", "7D", "ALL"];

  const axisIndices =
    series.length >= 4
      ? [0, Math.floor((series.length - 1) / 3), Math.floor(((series.length - 1) * 2) / 3), series.length - 1]
      : series.map((_, i) => i);

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span>
              {replay
                ? "Backtested strategy value (1,000 swaps)"
                : "On-Chain Protocol TVL (Unichain Sepolia)"}
            </span>
            {!replay && isLoading && (
              <span className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-foreground">
                <span className="size-1.5 rounded-full bg-primary animate-pulse" />
                Syncing
              </span>
            )}
          </div>
          <div className="mt-1 flex flex-wrap items-baseline gap-2">
            <span className="font-display text-[26px] font-bold leading-none tabular-nums sm:text-3xl">
              {replay ? (
                `$${latestVal.toFixed(4)}`
              ) : hoverIndex !== null ? (
                `${latestVal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 4 })} USDC`
              ) : (
                <DigitalTokenCounter
                  value={latestVal}
                  suffix="USDC"
                  minimumFractionDigits={2}
                  maximumFractionDigits={4}
                  animateChanges={hasLiveSync}
                  variant="device"
                  showDelta
                  className="text-xl font-bold leading-none sm:text-2xl"
                />
              )}
            </span>
            <span
              className={`text-xs font-semibold tabular-nums ${
                delta < 0 ? "text-destructive" : "text-primary"
              }`}
            >
              {replay
                ? `${delta >= 0 ? "+" : ""}${(deltaPct ?? 0).toFixed(2)}%`
                : `${delta >= 0 ? "+" : ""}${delta.toLocaleString(undefined, { maximumFractionDigits: 2 })} USDC${
                    deltaPct !== null ? ` (${delta >= 0 ? "+" : ""}${deltaPct.toFixed(1)}%)` : ""
                  }`}
            </span>
          </div>
          <p className="mt-1 font-mono text-[10px] text-muted-foreground">
            {hoverIndex !== null
              ? `${activePoint.label} · ${activePoint.sublabel}`
              : !replay && tvlHistory.length > 0
              ? `Live on-chain · ${activePoint.sublabel} · hover chart to inspect`
              : replay
              ? `${activePoint.label} · hover chart to inspect`
              : "Querying Unichain Sepolia archive blocks…"}
          </p>
        </div>

        <div className="flex items-center gap-0.5 rounded-md border border-border p-0.5" aria-label="Chart date range">
          {replay
            ? replayRanges.map((item) => (
                <Button
                  key={item}
                  type="button"
                  size="sm"
                  variant={activeReplayRange === item ? "secondary" : "ghost"}
                  aria-pressed={activeReplayRange === item}
                  onClick={() => {
                    setHoverIndex(null);
                    onRangeChange?.(item);
                  }}
                  className="h-7 min-w-9 rounded px-2 text-[11px]"
                >
                  {item}
                </Button>
              ))
            : liveRanges.map((item) => (
                <Button
                  key={item}
                  type="button"
                  size="sm"
                  variant={activeLiveRange === item ? "secondary" : "ghost"}
                  aria-pressed={activeLiveRange === item}
                  onClick={() => {
                    setHoverIndex(null);
                    onLiveRangeChange?.(item);
                  }}
                  className="h-7 min-w-9 rounded px-2 text-[11px]"
                >
                  {item}
                </Button>
              ))}
        </div>
      </div>

      <div
        className="relative h-[196px] w-full cursor-crosshair select-none sm:h-[224px]"
        onMouseMove={(e) => handlePointer(e.clientX, e.currentTarget.getBoundingClientRect())}
        onMouseLeave={() => setHoverIndex(null)}
        onTouchMove={(e) => {
          const touch = e.touches[0];
          if (touch) handlePointer(touch.clientX, e.currentTarget.getBoundingClientRect());
        }}
        onTouchEnd={() => setHoverIndex(null)}
      >
        <svg
          role="img"
          aria-label={replay ? `${activeReplayRange} backtest value chart` : `${activeLiveRange} live on-chain TVL chart`}
          className="h-full w-full overflow-visible"
          viewBox="0 0 720 200"
          preserveAspectRatio="none"
        >
          {[30, 72, 114, 156, 194].map((y) => (
            <line key={y} x1="0" y1={y} x2="720" y2={y} className="dashboard-chart-grid" />
          ))}
          <polygon points={`12,194 ${polylinePoints} 708,194`} className="dashboard-chart-area" />
          <polyline points={polylinePoints} className="dashboard-chart-line" />
          {hoverIndex !== null && (
            <line
              x1={activeCoord.x}
              y1="14"
              x2={activeCoord.x}
              y2="194"
              stroke="currentColor"
              strokeOpacity="0.25"
              strokeDasharray="3 3"
              strokeWidth="1.5"
            />
          )}
          <circle cx={activeCoord.x} cy={activeCoord.y} r="5" className="dashboard-chart-dot" />
        </svg>
      </div>

      <div className="mt-1 flex justify-between text-[10px] font-mono text-muted-foreground">
        {axisIndices.map((idx, pos) => (
          <span key={`${idx}-${pos}`}>{series[idx]?.label ?? ""}</span>
        ))}
      </div>
    </div>
  );
}

function VaultTable({
  vaults,
  onOpenVault,
  onDeposit,
  onWithdraw,
  hasLiveSync = false,
}: {
  vaults: MandateVault[];
  onOpenVault: (vault: MandateVault) => void;
  onDeposit?: ((vault: MandateVault) => void) | undefined;
  onWithdraw?: ((vault: MandateVault) => void) | undefined;
  hasLiveSync?: boolean;
}) {
  return (
    <div>
      {/* Mobile / Small Tablet Card Stack */}
      <div className="space-y-3 md:hidden">
        {vaults.map((vault, index) => (
          <div
            key={vault.id}
            className="rounded-lg border border-border bg-card p-3.5 shadow-2xs transition-colors hover:border-primary/40"
          >
            <div className="flex items-start justify-between gap-2.5">
              <button
                type="button"
                onClick={() => onOpenVault(vault)}
                className="flex min-w-0 items-center gap-2.5 text-left"
              >
                <span className={`avatar-tone-${index % 4} grid size-9 shrink-0 place-items-center rounded-full text-[10px] font-bold`}>
                  {vault.curatorInitials.slice(0, 2)}
                </span>
                <span className="min-w-0">
                  <span className="flex flex-wrap items-center gap-1.5 font-semibold text-sm leading-tight">
                    <span className="truncate">{vault.name}</span>
                    <span className="rounded bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 px-1.5 py-0.2 text-[9px] font-mono border border-emerald-500/30">
                      {vault.symbol || "MNDT"}
                    </span>
                  </span>
                  <span className="mt-0.5 block truncate text-[11px] text-muted-foreground font-mono">
                    {vault.curator} · {vault.pair}
                  </span>
                </span>
              </button>
              <StatusPill status={vault.status} />
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2 rounded-md bg-muted/40 p-2.5 text-xs">
              <div>
                <span className="block text-[10px] uppercase tracking-wider text-muted-foreground">Vault TVL</span>
                <DigitalTokenCounter
                  value={vault.tvl}
                  suffix="USDC"
                  minimumFractionDigits={2}
                  maximumFractionDigits={4}
                  animateChanges={hasLiveSync}
                  compact
                  className="font-semibold"
                />
              </div>
              <div>
                <span className="block text-[10px] uppercase tracking-wider text-muted-foreground">Share Price</span>
                <span className="font-semibold tabular-nums">{formatSharePrice(vault.sharePrice)}</span>
              </div>
              <div>
                <span className="block text-[10px] uppercase tracking-wider text-muted-foreground">Curator Bond</span>
                <span className="font-medium tabular-nums">{vault.bond.toLocaleString()} USDC</span>
              </div>
              <div className="min-w-0">
                <span className="block text-[10px] uppercase tracking-wider text-muted-foreground">Mandate Range</span>
                <span className="block truncate text-[11px] text-muted-foreground">{vault.range}</span>
              </div>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2">
              {onDeposit && (
                <Button
                  type="button"
                  size="sm"
                  className="h-9 gap-1.5 text-xs font-semibold"
                  onClick={() => onDeposit(vault)}
                >
                  <ArrowDownToLine size={14} /> Deposit
                </Button>
              )}
              {onWithdraw && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-9 gap-1.5 text-xs font-medium"
                  onClick={() => onWithdraw(vault)}
                >
                  <ArrowUpRight size={14} /> Withdraw
                </Button>
              )}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="col-span-2 h-8 gap-1 text-xs text-muted-foreground hover:text-foreground"
                onClick={() => onOpenVault(vault)}
              >
                Inspect vault &amp; contracts <ArrowRight size={13} />
              </Button>
            </div>
          </div>
        ))}
      </div>

      {/* Desktop / Large Tablet Table */}
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full min-w-[720px] border-collapse text-left">
          <thead>
            <tr className="border-y border-border text-[10px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
              <th className="py-3 pr-4 font-medium">Strategy / curator</th>
              <th className="px-4 py-3 font-medium">Vault TVL</th>
              <th className="px-4 py-3 font-medium">Share Price</th>
              <th className="px-4 py-3 font-medium">Curator Bond</th>
              <th className="px-4 py-3 font-medium">Mandate Range</th>
              <th className="px-4 py-3 font-medium">Status</th>
              <th className="py-3 pl-4 text-right font-medium"> </th>
            </tr>
          </thead>
          <tbody>
            {vaults.map((vault, index) => (
              <tr key={vault.id} className="group border-b border-border/80 transition-colors hover:bg-muted/45">
                <td className="py-3.5 pr-4">
                  <div className="flex items-center gap-3">
                    <span className={`avatar-tone-${index % 4} grid size-9 shrink-0 place-items-center rounded-full text-[10px] font-bold`}>
                      {vault.curatorInitials.slice(0, 2)}
                    </span>
                    <span className="min-w-0">
                      <span className="flex items-center gap-1.5 font-semibold text-sm">
                        {vault.name}
                        <span className="rounded bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 px-1.5 py-0.2 text-[9px] font-mono border border-emerald-500/30">
                          {vault.symbol || "MNDT"}
                        </span>
                      </span>
                      <span className="mt-0.5 block truncate text-xs text-muted-foreground font-mono">
                        {vault.curator} · {vault.pair}
                      </span>
                    </span>
                  </div>
                </td>
                <td className="px-4 py-3.5 font-semibold tabular-nums">
                  <DigitalTokenCounter
                    value={vault.tvl}
                    suffix="USDC"
                    minimumFractionDigits={2}
                    maximumFractionDigits={4}
                    animateChanges={hasLiveSync}
                    compact
                    className="font-semibold"
                  />
                </td>
                <td className="px-4 py-3.5 text-sm font-medium tabular-nums text-foreground">
                  {formatSharePrice(vault.sharePrice)}
                </td>
                <td className="px-4 py-3.5 text-sm tabular-nums">{vault.bond.toLocaleString()} USDC</td>
                <td className="px-4 py-3.5 text-xs text-muted-foreground">{vault.range}</td>
                <td className="px-4 py-3.5"><StatusPill status={vault.status} /></td>
                <td className="py-3.5 pl-4 text-right">
                  <div className="flex items-center justify-end gap-1.5">
                    {onDeposit && (
                      <Button
                        type="button"
                        size="sm"
                        className="h-7 px-2.5 gap-1 text-[11px] font-semibold"
                        onClick={() => onDeposit(vault)}
                      >
                        <ArrowDownToLine size={13} /> Deposit
                      </Button>
                    )}
                    {onWithdraw && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-7 px-2.5 gap-1 text-[11px] font-medium"
                        onClick={() => onWithdraw(vault)}
                      >
                        <ArrowUpRight size={13} /> Withdraw
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-8"
                      aria-label={`View ${vault.name}`}
                      onClick={() => onOpenVault(vault)}
                    >
                      <ArrowUpRight size={16} />
                    </Button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {vaults.length === 0 && (
        <div className="py-12 text-center">
          <Search className="mx-auto mb-3 text-muted-foreground" size={22} />
          <p className="text-sm font-semibold">No vaults found</p>
          <p className="mt-1 text-xs text-muted-foreground">Try another query or filter.</p>
        </div>
      )}
    </div>
  );
}

function OverviewView({
  vaults,
  totalValue,
  totalBond,
  activeCount,
  liveRange,
  onLiveRangeChange,
  tvlHistory,
  isLoadingChart,
  hasLiveSync,
  onOpenVault,
  onAction,
  onViewVaults,
  onDeposit,
  onWithdraw,
}: {
  vaults: MandateVault[];
  totalValue: number;
  totalBond: number;
  activeCount: number;
  liveRange: LiveChartRange;
  onLiveRangeChange: (range: LiveChartRange) => void;
  tvlHistory: TvlHistoryPoint[];
  isLoadingChart: boolean;
  hasLiveSync: boolean;
  onOpenVault: (vault: MandateVault) => void;
  onAction: (kind: Exclude<ModalKind, "vault" | "wallet" | "create" | null>) => void;
  onViewVaults: () => void;
  onDeposit?: (vault: MandateVault) => void;
  onWithdraw?: (vault: MandateVault) => void;
}) {
  return (
    <div className="space-y-8">
      <PageSection className="grid grid-cols-1 divide-y divide-border border-y border-border py-5 md:grid-cols-3 md:divide-x md:divide-y-0 md:py-6">
        <StatBlock
          label="Total Value Locked"
          value={
            <DigitalTokenCounter
              value={totalValue}
              suffix="USDC"
              minimumFractionDigits={2}
              maximumFractionDigits={4}
              animateChanges={hasLiveSync}
              variant="device"
              className="text-lg font-bold sm:text-xl"
            />
          }
          detail="Live on-chain deposits on Sepolia"
          icon={CircleDollarSign}
        />
        <StatBlock
          label="Curator Escrowed Bonds"
          value={
            <DigitalTokenCounter
              value={totalBond}
              suffix="USDC"
              minimumFractionDigits={0}
              maximumFractionDigits={2}
              animateChanges={hasLiveSync}
              className="font-display text-xl font-bold sm:text-2xl"
            />
          }
          detail={`Escrowed in VaultFactory (${truncateAddress(SEPOLIA_CONFIG.contracts.vaultFactory)})`}
          icon={Layers3}
        />
        <StatBlock
          label="Active Mandates"
          value={`${activeCount} Live Vaults`}
          detail="100% backed by curator skin-in-the-game"
          icon={TrendingUp}
          positive
        />
      </PageSection>

      <PageSection className="grid grid-cols-1 gap-7 xl:grid-cols-[minmax(0,1.8fr)_minmax(260px,0.9fr)] xl:gap-10">
        <div className="min-w-0">
          <PortfolioChart
            liveRange={liveRange}
            onLiveRangeChange={onLiveRangeChange}
            tvlHistory={tvlHistory}
            currentTvl={totalValue}
            isLoading={isLoadingChart}
            hasLiveSync={hasLiveSync}
          />
        </div>
        <div className="border-t border-border pt-5 xl:border-l xl:border-t-0 xl:pl-7 xl:pt-0">
          <div className="mb-4 flex items-center gap-2">
            <ShieldCheck size={17} className="text-primary" />
            <h2 className="font-display text-sm font-bold">On-Chain Guardrails</h2>
          </div>
          <div className="flex items-center gap-2 text-xs font-medium text-emerald-600 dark:text-emerald-400">
            <span className="size-2 rounded-full bg-emerald-500" />
            MandateHook active (0x1A80)
          </div>
          <div className="mt-4 space-y-3">
            <div className="flex items-center justify-between gap-3 border-b border-border pb-2.5">
              <div>
                <p className="text-xs font-medium">High-water mark fees</p>
                <p className="text-[11px] text-muted-foreground">Fees only on new profit above peak NAV</p>
              </div>
              <BadgeCheck size={16} className="shrink-0 text-primary" />
            </div>
            <div className="flex items-center justify-between gap-3 border-b border-border pb-2.5">
              <div>
                <p className="text-xs font-medium">Bonded curator risk</p>
                <p className="text-[11px] text-muted-foreground">Drawdown breach slashes bond into vault NAV</p>
              </div>
              <BadgeCheck size={16} className="shrink-0 text-primary" />
            </div>
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-medium">Unblocked exits</p>
                <p className="text-[11px] text-muted-foreground">0% exit fee in wind-down; exits never locked</p>
              </div>
              <BadgeCheck size={16} className="shrink-0 text-primary" />
            </div>
          </div>
          <Button
            type="button"
            variant="link"
            onClick={() => onAction("migrate")}
            className="mt-4 h-auto gap-1 p-0 text-xs font-semibold text-primary"
          >
            Migrate between vaults <ArrowRight size={14} />
          </Button>
        </div>
      </PageSection>

      <PageSection>
        <SectionTitle
          title="Live Vaults"
          action={
            <Button type="button" variant="ghost" onClick={onViewVaults} className="h-8 gap-1 px-2 text-xs">
              All vaults <ArrowRight size={14} />
            </Button>
          }
        />
        <VaultTable
          vaults={vaults}
          onOpenVault={onOpenVault}
          onDeposit={onDeposit}
          onWithdraw={onWithdraw}
          hasLiveSync={hasLiveSync}
        />
      </PageSection>
    </div>
  );
}

function VaultsView({
  vaults,
  strategy,
  onStrategyChange,
  onOpenVault,
  onDeposit,
  onWithdraw,
  hasLiveSync,
  search,
  onSearchChange,
}: {
  vaults: MandateVault[];
  strategy: StrategyFilter;
  onStrategyChange: (filter: StrategyFilter) => void;
  onOpenVault: (vault: MandateVault) => void;
  onDeposit?: (vault: MandateVault) => void;
  onWithdraw?: (vault: MandateVault) => void;
  hasLiveSync: boolean;
  search: string;
  onSearchChange: (value: string) => void;
}) {
  return (
    <PageSection>
      <div className="mb-5 flex flex-col gap-3 border-b border-border pb-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span className="font-semibold text-foreground">{vaults.length}</span> active vaults
          {search && <span>· Filter: “{search}”</span>}
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <label className="relative w-full sm:w-[220px] xl:hidden">
            <Search aria-hidden="true" size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input
              aria-label="Filter vaults"
              value={search}
              onChange={(event) => onSearchChange(event.target.value)}
              placeholder="Search vaults or curators…"
              className="h-8 rounded-md bg-muted pl-8 text-xs"
            />
          </label>
          <div className="flex items-center gap-1 self-start rounded-md border border-border p-0.5 sm:self-auto" aria-label="Filter by strategy">
            {(["All", "Volatile", "Stable"] as StrategyFilter[]).map((filter) => (
              <Button
                key={filter}
                type="button"
                size="sm"
                variant={strategy === filter ? "secondary" : "ghost"}
                aria-pressed={strategy === filter}
                onClick={() => onStrategyChange(filter)}
                className="h-7 rounded px-2.5 text-[11px]"
              >
                {filter}
              </Button>
            ))}
          </div>
        </div>
      </div>
      <VaultTable
        vaults={vaults}
        onOpenVault={onOpenVault}
        onDeposit={onDeposit}
        onWithdraw={onWithdraw}
        hasLiveSync={hasLiveSync}
      />
    </PageSection>
  );
}

function MandateField({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max?: number;
  onChange: (value: string) => void;
}) {
  return (
    <label className="block min-w-0 space-y-1.5 text-[11px] font-medium text-muted-foreground">
      <span className="block min-h-7 leading-snug">{label}</span>
      <Input
        type="number"
        value={value}
        min={min}
        max={max}
        step="1"
        onChange={(event) => onChange(event.target.value)}
        className="h-9 rounded-md text-sm text-foreground"
      />
    </label>
  );
}

function ReplayView({
  chartRange,
  onRangeChange,
}: {
  chartRange: ChartRange;
  onRangeChange: (range: ChartRange) => void;
}) {
  return (
    <div className="space-y-7">
      <PageSection className="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-border bg-border sm:grid-cols-4">
        <MetricCell label="Conservative Return" value={REPLAY_SCORECARD.conservative.returnPct} accent />
        <MetricCell label="Dynamic Return" value={REPLAY_SCORECARD.dynamic.returnPct} accent />
        <MetricCell label="Trading Fees" value="$10,616.20" />
        <MetricCell label="Bond Slashes" value="0 breaches" />
      </PageSection>

      <PageSection className="grid grid-cols-1 gap-7 xl:grid-cols-[minmax(0,1.8fr)_minmax(260px,0.9fr)]">
        <div className="min-w-0">
          <PortfolioChart range={chartRange} onRangeChange={onRangeChange} replay />
        </div>
        <div className="border-t border-border pt-5 xl:border-l xl:border-t-0 xl:pl-7 xl:pt-0">
          <SectionTitle title="Replay Scorecard" description="1,000 simulated Uniswap v4 swaps" />
          <div className="space-y-0 border-y border-border">
            <MetricCell
              label="Dynamic Strategy"
              value={`${REPLAY_SCORECARD.dynamic.returnPct} · ${REPLAY_SCORECARD.dynamic.peakDrawdown} DD · ${REPLAY_SCORECARD.dynamic.tradingFees} fees`}
            />
            <MetricCell
              label="Conservative Strategy"
              value={`${REPLAY_SCORECARD.conservative.returnPct} · ${REPLAY_SCORECARD.conservative.peakDrawdown} DD · ${REPLAY_SCORECARD.conservative.tradingFees} fees`}
            />
            <MetricCell
              label="Passive Hold Benchmark"
              value={`${REPLAY_SCORECARD.benchmark.returnPct} · ${REPLAY_SCORECARD.benchmark.peakDrawdown} DD`}
            />
          </div>
        </div>
      </PageSection>
    </div>
  );
}

function AboutView() {
  const contractRows = [
    ["PoolManager", SEPOLIA_CONFIG.contracts.poolManager, "Uniswap v4 Core Pool Manager"],
    ["MandateHook", SEPOLIA_CONFIG.contracts.mandateHook, "Permissions bitmask 0x1A80 · TWAP ring buffer"],
    ["VaultDeployer", SEPOLIA_CONFIG.contracts.vaultDeployer, "External deployer (EIP-170 compliance)"],
    ["VaultFactory", SEPOLIA_CONFIG.contracts.vaultFactory, "Vault factory & curator bond escrow"],
    ["VaultMigrator", SEPOLIA_CONFIG.contracts.vaultMigrator, "Atomic cross-vault migration on same pool"],
    ["Conservative Vault", SEPOLIA_CONFIG.contracts.conservativeVault, "Narrow range · 8% max DD · 10% perf fee"],
    ["Dynamic Vault", SEPOLIA_CONFIG.contracts.dynamicVault, "Dynamic range · 15% max DD · 15% perf fee"],
    ["Currency0 (USDC)", SEPOLIA_CONFIG.contracts.currency0, "Vault numeraire token (6 decimals)"],
    ["Currency1 (WETH)", SEPOLIA_CONFIG.contracts.currency1, "Paired token (18 decimals)"],
  ] as const;
  const flowRows = [
    ["Swap fees", "Traders", "In-range LPs", "Unchanged by MandateHook"],
    ["Performance fee", "Followers", "Curator", "Only on profit above HWM"],
    ["Drawdown slash", "Curator bond", "Vault NAV", "Enforced by immutable mandate"],
  ];
  const guardrails = [
    ["Range width", "≥ 1 tick spacing · max fixed at launch"],
    ["Tracked positions", "Max 3 concurrent"],
    ["Performance fee", "≤ 20% · HWM only"],
    ["TWAP window", "≥ 30 minutes"],
    ["Max drawdown", "1–50% of HWM"],
    ["Bond slash", "1–100% of excess loss"],
    ["Follower exits", "Never blocked"],
  ];
  return (
    <div className="space-y-9">
      <PageSection className="max-w-2xl">
        <p className="font-display text-lg font-bold">Curator accountability at the Uniswap v4 hook layer.</p>
        <p className="mt-1.5 text-sm text-muted-foreground">
          MandateHook validates range and rebalance rules with a 64-cardinality TWAP; CuratorVaults manage LP shares, HWM fees, and bonded risk.
        </p>
      </PageSection>

      <PageSection>
        <SectionTitle title="Verified Unichain Sepolia Contracts" />
        {/* Mobile Card List */}
        <div className="divide-y divide-border rounded-md border border-border bg-card md:hidden">
          {contractRows.map(([name, addr, role]) => (
            <div key={name} className="space-y-1 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-foreground">{name}</span>
                <a
                  href={`${SEPOLIA_CONFIG.blockExplorer}/address/${addr}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-mono text-[11px] text-primary hover:underline"
                >
                  {truncateAddress(addr)} <ExternalLink size={11} />
                </a>
              </div>
              <p className="text-[11px] text-muted-foreground">{role}</p>
            </div>
          ))}
        </div>
        {/* Desktop Table */}
        <div className="hidden overflow-x-auto border-y border-border md:block">
          <table className="w-full min-w-[650px] border-collapse text-left">
            <thead>
              <tr className="text-[10px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
                <th className="py-3 pr-4 font-medium">Contract</th>
                <th className="px-4 py-3 font-medium">Address</th>
                <th className="py-3 pl-4 font-medium">Role</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60 text-xs font-mono">
              {contractRows.map(([name, addr, role]) => (
                <tr key={name}>
                  <td className="py-2.5 pr-4 font-semibold font-sans">{name}</td>
                  <td className="px-4 py-2.5">
                    <a
                      href={`${SEPOLIA_CONFIG.blockExplorer}/address/${addr}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-primary hover:underline flex items-center gap-1"
                    >
                      {addr} <ExternalLink size={11} />
                    </a>
                  </td>
                  <td className="py-2.5 pl-4 font-sans text-muted-foreground">{role}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </PageSection>

      <PageSection>
        <SectionTitle title="Who pays whom" description="Each value flow has a named payer and receiver." />
        {/* Mobile Card List */}
        <div className="divide-y divide-border rounded-md border border-border bg-card md:hidden">
          {flowRows.map((row) => (
            <div key={row[0]} className="space-y-1 p-3 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-foreground">{row[0]}</span>
                <span className="text-[11px] text-muted-foreground">
                  {row[1]} &rarr; <strong className="text-foreground">{row[2]}</strong>
                </span>
              </div>
              <p className="text-[11px] text-muted-foreground">{row[3]}</p>
            </div>
          ))}
        </div>
        {/* Desktop Table */}
        <div className="hidden overflow-x-auto border-y border-border md:block">
          <table className="w-full min-w-[650px] border-collapse text-left">
            <thead>
              <tr className="text-[10px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
                <th className="py-3 pr-4 font-medium">Flow</th>
                <th className="px-4 py-3 font-medium">Payer</th>
                <th className="px-4 py-3 font-medium">Receiver</th>
                <th className="py-3 pl-4 font-medium">Terms</th>
              </tr>
            </thead>
            <tbody>
              {flowRows.map((row) => (
                <tr key={row[0]} className="border-t border-border/80 text-sm">
                  <th className="py-3 pr-4 font-semibold">{row[0]}</th>
                  <td className="px-4 py-3 text-muted-foreground">{row[1]}</td>
                  <td className="px-4 py-3 font-medium">{row[2]}</td>
                  <td className="py-3 pl-4 text-xs text-muted-foreground">{row[3]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </PageSection>

      <PageSection className="grid grid-cols-1 gap-8 xl:grid-cols-2">
        <div>
          <SectionTitle title="Mandate guardrails" description="Set once when a vault is created." />
          <dl className="divide-y border-y border-border">
            {guardrails.map(([label, value]) => (
              <div key={label} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3 text-sm">
                <dt className="font-medium">{label}</dt>
                <dd className="text-right text-xs text-muted-foreground">{value}</dd>
              </div>
            ))}
          </dl>
        </div>
        <div>
          <SectionTitle title="How it fits together" description="The hook stays deliberately thin." />
          <div className="border-y border-border">
            <ArchitectureRow
              number="01"
              title="MandateHook"
              description="TWAP oracle ring buffer · registered vault rules · add-liquidity gate"
              accent
            />
            <ArchitectureRow
              number="02"
              title="CuratorVault"
              description="LP shares · deposits · exits · HWM fees · drawdown wind-down protection"
            />
            <ArchitectureRow
              number="03"
              title="VaultFactory + bond"
              description="Creates vaults · registers mandates · escrows curator bond · slashes on breach"
            />
          </div>
        </div>
      </PageSection>
    </div>
  );
}

function ArchitectureRow({
  number,
  title,
  description,
  accent = false,
}: {
  number: string;
  title: string;
  description: string;
  accent?: boolean;
}) {
  return (
    <div className="flex items-start gap-4 border-b border-border/80 py-4 last:border-b-0">
      <span
        className={`grid size-8 shrink-0 place-items-center rounded-md font-mono text-xs ${
          accent ? "bg-secondary text-secondary-foreground" : "bg-muted text-muted-foreground"
        }`}
      >
        {number}
      </span>
      <div>
        <h3 className="text-sm font-semibold">{title}</h3>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{description}</p>
      </div>
    </div>
  );
}
