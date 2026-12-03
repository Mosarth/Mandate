import { useState, useEffect, useCallback, useRef } from "react";
import { SEPOLIA_CONFIG } from "@/lib/mandate-dashboard";

interface RpcCallSpec {
  method: string;
  params: unknown[];
}

async function batchJsonRpc(calls: RpcCallSpec[]): Promise<(string | null)[]> {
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
      const contentType = res.headers.get("content-type") || "";
      if (!contentType.includes("application/json")) return calls.map(() => null);
      const data = await res.json();
      if (!Array.isArray(data)) return calls.map(() => null);

      const byId = new Map<number, string | null>();
      for (const item of data) {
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

export interface WalletState {
  account: string | null;
  chainId: number | null;
  networkName: string;
  balance: string;
  vaultShares: string;
  vaultPositionUsd: number;
  wethBalance: string;
  usdcBalance: string;
  usdcRaw: bigint;
  wethRaw: bigint;
  balancesSynced: boolean;
  isLoadingBalances: boolean;
  isConnecting: boolean;
  error: string | null;
  providerType: "injected" | "test" | null;
  providerName: string | null;
}

export const TEST_ACCOUNTS = [
  {
    address: "0xa5325031120B9d136b54faF40517181C997E1676",
    label: "Curator (Unichain Sepolia)",
    role: "Curator / Deployer",
    balance: "~0.19 ETH",
  },
  {
    address: "0x1111111254fb6c44bac0bed2854e76f90643097d",
    label: "Follower A (Alice)",
    role: "Follower LP",
    balance: "0.25 ETH",
  },
  {
    address: "0x222222204c3569c7657d42cf3faae2ebfc2fa2a2",
    label: "Follower B (Bob)",
    role: "Follower LP",
    balance: "0.25 ETH",
  },
];

export interface ConnectResult {
  success: boolean;
  account?: string;
  name?: string;
  type?: "injected" | "test";
  fallback?: boolean;
  error?: string;
}

interface EIP6963ProviderDetail {
  info: {
    uuid: string;
    name: string;
    icon: string;
    rdns: string;
  };
  provider: any;
}

const eip6963Providers = new Map<string, EIP6963ProviderDetail>();

if (typeof window !== "undefined") {
  window.addEventListener("eip6963:announceProvider", (event: any) => {
    if (event?.detail?.info && event?.detail?.provider) {
      const key = (event.detail.info.rdns || event.detail.info.name || "").toLowerCase();
      eip6963Providers.set(key, event.detail);
    }
  });
  try {
    window.dispatchEvent(new Event("eip6963:requestProvider"));
  } catch {}
}

export function isPureMetaMask(provider: any): boolean {
  if (!provider) return false;
  // Phantom, Rabby, Coinbase, Brave, Trust, OKX often set isMetaMask: true
  // We must strictly reject them to guarantee MetaMask exclusivity.
  if (provider.isPhantom) return false;
  if (provider.isRabby) return false;
  if (provider.isBraveWallet) return false;
  if (provider.isCoinbaseWallet) return false;
  if (provider.isTrust || provider.isTrustWallet) return false;
  if (provider.isOkxWallet) return false;
  return !!provider.isMetaMask;
}

export function getMetaMaskProvider(): any {
  if (typeof window === "undefined") return null;

  // 1. Check EIP-6963 announced providers (modern Web3 standard)
  for (const [key, detail] of eip6963Providers.entries()) {
    if (key.includes("metamask") && isPureMetaMask(detail.provider)) {
      return detail.provider;
    }
  }

  const eth = (window as any).ethereum;
  if (!eth) return null;

  // 2. Check window.ethereum.providers array (standard multi-extension injection)
  if (Array.isArray(eth.providers)) {
    const pure = eth.providers.find((p: any) => isPureMetaMask(p));
    if (pure) return pure;
  }

  // 3. Check window.ethereum directly, strictly verifying it is NOT Phantom or another wallet
  if (isPureMetaMask(eth)) {
    return eth;
  }

  return null;
}

export function getOtherInjectedProvider(): { provider: any; name: string } | null {
  if (typeof window === "undefined") return null;

  const mm = getMetaMaskProvider();

  // 1. Direct Phantom check (window.phantom?.ethereum is Phantom's dedicated injection)
  const phantomEth = (window as any).phantom?.ethereum;
  if (phantomEth && phantomEth !== mm) {
    return { provider: phantomEth, name: "Phantom" };
  }

  // 2. Check EIP-6963 for other non-MetaMask providers (Phantom, Rabby, Coinbase, etc.)
  for (const [key, detail] of eip6963Providers.entries()) {
    if (detail.provider !== mm) {
      const name = detail.info.name || (key.includes("phantom") ? "Phantom" : "Injected EOA Wallet");
      return { provider: detail.provider, name };
    }
  }

  const eth = (window as any).ethereum;
  if (!eth) return null;

  // 3. Check window.ethereum.providers array
  if (Array.isArray(eth.providers)) {
    const nonMeta = eth.providers.find((p: any) => p !== mm);
    if (nonMeta) {
      const name = nonMeta.isPhantom
        ? "Phantom"
        : nonMeta.isRabby
        ? "Rabby"
        : nonMeta.isCoinbaseWallet
        ? "Coinbase"
        : nonMeta.isBraveWallet
        ? "Brave"
        : nonMeta.isTrust || nonMeta.isTrustWallet
        ? "Trust Wallet"
        : nonMeta.isOkxWallet
        ? "OKX Wallet"
        : "Injected EOA Wallet";
      return { provider: nonMeta, name };
    }
  }

  // 4. Check window.ethereum directly if it's not pure MetaMask
  if (eth && eth !== mm) {
    const name = eth.isPhantom
      ? "Phantom"
      : eth.isRabby
      ? "Rabby"
      : eth.isCoinbaseWallet
      ? "Coinbase"
      : eth.isBraveWallet
      ? "Brave"
      : eth.isTrust || eth.isTrustWallet
      ? "Trust Wallet"
      : eth.isOkxWallet
      ? "OKX Wallet"
      : "Injected EOA Wallet";
    return { provider: eth, name };
  }

  return null;
}

export function detectWallets(): {
  hasMetaMask: boolean;
  hasOtherInjected: boolean;
  otherWalletName: string | null;
} {
  const mm = getMetaMaskProvider();
  const other = getOtherInjectedProvider();
  return {
    hasMetaMask: !!mm,
    hasOtherInjected: !!other,
    otherWalletName: other?.name || null,
  };
}

export function truncateAddress(addr: string | null): string {
  if (!addr) return "";
  if (addr.length <= 10) return addr;
  return `${addr.slice(0, 6)}...${addr.slice(-4)}`;
}

export function getNetworkName(chainId: number | null): string {
  if (!chainId) return "Not Connected";
  switch (chainId) {
    case 1301:
      return "Unichain Sepolia";
    case 11155111:
      return "Ethereum Sepolia";
    case 1:
      return "Ethereum Mainnet";
    default:
      return `Testnet (${chainId})`;
  }
}

const STORAGE_KEY = "mandate_connected_wallet_v2";

const UNICHAIN_CHAIN_ID_HEX = `0x${SEPOLIA_CONFIG.chainId.toString(16)}`; // 0x515 (1301)

function parseChainId(val: unknown): number {
  if (typeof val === "number") return val;
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (trimmed.startsWith("0x") || trimmed.startsWith("0X")) {
      return parseInt(trimmed, 16);
    }
    return parseInt(trimmed, 10);
  }
  return NaN;
}

export async function switchOrAddUnichainSepolia(provider: any): Promise<boolean> {
  if (!provider) return false;
  try {
    const currentVal = await provider.request({ method: "eth_chainId" });
    if (parseChainId(currentVal) === SEPOLIA_CONFIG.chainId) return true;
  } catch {}
  try {
    await provider.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: UNICHAIN_CHAIN_ID_HEX }],
    });
    return true;
  } catch (switchError: any) {
    if (switchError?.code === 4902 || switchError?.data?.originalError?.code === 4902) {
      await provider.request({
        method: "wallet_addEthereumChain",
        params: [
          {
            chainId: UNICHAIN_CHAIN_ID_HEX,
            chainName: "Unichain Sepolia",
            rpcUrls: [SEPOLIA_CONFIG.rpcUrl],
            nativeCurrency: { name: "ETH", symbol: "ETH", decimals: 18 },
            blockExplorerUrls: [SEPOLIA_CONFIG.blockExplorer],
          },
        ],
      });
      return true;
    }
    throw switchError;
  }
}

export function useWallet() {
  const activeProviderRef = useRef<any>(null);
  const [wallet, setWallet] = useState<WalletState>({
    account: null,
    chainId: null,
    networkName: "Not Connected",
    balance: "0.0000 ETH",
    vaultShares: "$0.00",
    vaultPositionUsd: 0,
    wethBalance: "0.0000 WETH",
    usdcBalance: "0.00 USDC",
    usdcRaw: 0n,
    wethRaw: 0n,
    balancesSynced: false,
    isLoadingBalances: false,
    isConnecting: false,
    error: null,
    providerType: null,
    providerName: null,
  });

  const getProvider = useCallback(() => {
    if (activeProviderRef.current) return activeProviderRef.current;
    if (wallet.providerName === "MetaMask") {
      const mm = getMetaMaskProvider();
      if (mm) return mm;
    }
    const other = getOtherInjectedProvider();
    if (wallet.providerName && wallet.providerName !== "MetaMask" && other?.provider) {
      return other.provider;
    }
    if (typeof window !== "undefined") {
      return getMetaMaskProvider() || other?.provider || (window as any).ethereum || null;
    }
    return null;
  }, [wallet.providerName]);

  const ensureUnichainSepolia = useCallback(async (explicitProvider?: any) => {
    const provider = explicitProvider || getProvider();
    if (!provider) return false;
    const switched = await switchOrAddUnichainSepolia(provider);
    if (switched) {
      setWallet((prev) => ({
        ...prev,
        chainId: SEPOLIA_CONFIG.chainId,
        networkName: getNetworkName(SEPOLIA_CONFIG.chainId),
      }));
    }
    return switched;
  }, [getProvider]);

  const ensureAuthorizedAccount = useCallback(async (): Promise<{
    provider: any;
    account: string;
  } | null> => {
    const provider = getProvider();
    if (!provider) return null;

    let accounts: string[] = [];
    try {
      const existing = await provider.request({ method: "eth_accounts" });
      if (Array.isArray(existing)) accounts = existing;
    } catch {}

    const wantedLower = wallet.account?.toLowerCase();
    const matched = wantedLower
      ? accounts.find((a) => typeof a === "string" && a.toLowerCase() === wantedLower)
      : accounts[0];

    let activeAccount = matched || accounts[0] || "";

    // If no authorized accounts (wallet locked, site disconnected, or provider mismatch), request authorization now
    if (!activeAccount || (wantedLower && activeAccount.toLowerCase() !== wantedLower && !matched)) {
      const requested: string[] = await provider.request({ method: "eth_requestAccounts" });
      activeAccount = requested?.[0] || "";
    }

    if (!activeAccount) return null;

    activeProviderRef.current = provider;
    if (activeAccount.toLowerCase() !== wantedLower) {
      let chainId = wallet.chainId;
      try {
        const cidHex = await provider.request({ method: "eth_chainId" });
        const parsedCid = parseChainId(cidHex);
        if (Number.isFinite(parsedCid)) chainId = parsedCid;
      } catch {}
      setWallet((prev) => ({
        ...prev,
        account: activeAccount,
        chainId,
        networkName: getNetworkName(chainId),
        providerType: "injected",
        providerName: prev.providerName || (isPureMetaMask(provider) ? "MetaMask" : "Injected Wallet"),
      }));
      try {
        localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify({
            type: "injected",
            account: activeAccount,
            providerName: wallet.providerName || (isPureMetaMask(provider) ? "MetaMask" : "Injected Wallet"),
          })
        );
      } catch {}
    }

    return { provider, account: activeAccount };
  }, [getProvider, wallet.account, wallet.chainId, wallet.providerName]);

  const fetchOnChainBalances = useCallback(async (account: string, provider?: any, providerChainId?: number | null) => {
    const padAddr = account.toLowerCase().replace("0x", "").padStart(64, "0");
    const calls: RpcCallSpec[] = [
      { method: "eth_getBalance", params: [account, "latest"] },
      { method: "eth_call", params: [{ to: SEPOLIA_CONFIG.contracts.conservativeVault, data: `0x70a08231${padAddr}` }, "latest"] },
      { method: "eth_call", params: [{ to: SEPOLIA_CONFIG.contracts.dynamicVault, data: `0x70a08231${padAddr}` }, "latest"] },
      { method: "eth_call", params: [{ to: SEPOLIA_CONFIG.contracts.usdc, data: `0x70a08231${padAddr}` }, "latest"] },
      { method: "eth_call", params: [{ to: SEPOLIA_CONFIG.contracts.weth, data: `0x70a08231${padAddr}` }, "latest"] },
      { method: "eth_call", params: [{ to: SEPOLIA_CONFIG.contracts.conservativeVault, data: "0x87269729" }, "latest"] },
      { method: "eth_call", params: [{ to: SEPOLIA_CONFIG.contracts.dynamicVault, data: "0x87269729" }, "latest"] },
    ];

    let results = await batchJsonRpc(calls);

    // If public Unichain Sepolia RPC failed/timed out and the browser wallet is already on Unichain Sepolia (1301),
    // seamlessly fall back to the wallet's own RPC endpoint so balances never drop to zero.
    const activeProv = provider || activeProviderRef.current;
    const anyMissing = results.some((r) => r === null);
    if (anyMissing && activeProv && typeof activeProv.request === "function") {
      let onUnichain = providerChainId === SEPOLIA_CONFIG.chainId;
      if (!onUnichain) {
        try {
          const cid = await activeProv.request({ method: "eth_chainId" });
          onUnichain = parseChainId(cid) === SEPOLIA_CONFIG.chainId;
        } catch {}
      }
      if (onUnichain) {
        const filled = await Promise.all(
          calls.map(async (c, idx): Promise<string | null> => {
            const existing = results[idx] ?? null;
            if (existing !== null) return existing;
            try {
              const res = await activeProv.request({ method: c.method, params: c.params });
              return typeof res === "string" ? res : null;
            } catch {
              return null;
            }
          })
        );
        results = filled;
      }
    }

    const toBigIntNullable = (hex: string | null | undefined): bigint | null => {
      if (!hex || typeof hex !== "string" || !hex.startsWith("0x")) return null;
      if (hex === "0x") return 0n;
      try {
        return BigInt(hex);
      } catch {
        return null;
      }
    };

    const [ethHex, consSharesHex, dynSharesHex, usdcHex, wethHex, consPriceHex, dynPriceHex] = results;

    const ethWei = toBigIntNullable(ethHex);
    const ethStr = ethWei !== null ? `${(Number(ethWei) / 1e18).toFixed(4)} ETH` : null;

    const usdcRaw = toBigIntNullable(usdcHex);
    const usdcStr =
      usdcRaw !== null
        ? `${(Number(usdcRaw) / 1e6).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDC`
        : null;

    const wethRaw = toBigIntNullable(wethHex);
    const wethStr = wethRaw !== null ? `${(Number(wethRaw) / 1e18).toFixed(4)} WETH` : null;

    const consShares = toBigIntNullable(consSharesHex);
    const dynShares = toBigIntNullable(dynSharesHex);
    const consPrice = toBigIntNullable(consPriceHex);
    const dynPrice = toBigIntNullable(dynPriceHex);

    let vaultPositionUsd: number | null = null;
    let vaultShares: string | null = null;
    if (consShares !== null || dynShares !== null) {
      const cVal =
        consShares !== null && consShares > 0n
          ? (Number(consShares) / 1e18) * (consPrice !== null && consPrice > 0n ? Number(consPrice) / 1e18 : 1)
          : 0;
      const dVal =
        dynShares !== null && dynShares > 0n
          ? (Number(dynShares) / 1e18) * (dynPrice !== null && dynPrice > 0n ? Number(dynPrice) / 1e18 : 1)
          : 0;
      // Only trust the USD figure when any non-zero share balance also has a valid sharePrice response
      const missingNeededPrice =
        (consShares !== null && consShares > 0n && consPrice === null) ||
        (dynShares !== null && dynShares > 0n && dynPrice === null);
      if (!missingNeededPrice) {
        vaultPositionUsd = cVal + dVal;
        vaultShares = `$${vaultPositionUsd.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
      }
    }

    const anySucceeded = ethStr !== null || usdcRaw !== null || wethRaw !== null || vaultPositionUsd !== null;
    return { ethStr, vaultShares, vaultPositionUsd, wethStr, usdcStr, usdcRaw, wethRaw, anySucceeded };
  }, []);

  const connectWallet = useCallback(async (target: "metamask" | "other" | "auto" = "auto"): Promise<ConnectResult> => {
    setWallet((prev) => ({ ...prev, isConnecting: true, error: null }));

    const connectInjectedProvider = async (provider: any, name: string): Promise<ConnectResult> => {
      const accounts: string[] = await provider.request({
        method: "eth_requestAccounts",
      });
      const account = accounts?.[0];
      if (!account) {
        return { success: false, error: `No account returned by ${name}.` };
      }
      activeProviderRef.current = provider;
      await switchOrAddUnichainSepolia(provider).catch(() => {});
      const chainIdHex: string = await provider.request({ method: "eth_chainId" });
      const chainId = parseChainId(chainIdHex);
      const snap = await fetchOnChainBalances(account, provider, chainId);

      const newState: WalletState = {
        account,
        chainId,
        networkName: getNetworkName(chainId),
        balance: snap.ethStr ?? "0.0000 ETH",
        vaultShares: snap.vaultShares ?? "$0.00",
        vaultPositionUsd: snap.vaultPositionUsd ?? 0,
        wethBalance: snap.wethStr ?? "0.0000 WETH",
        usdcBalance: snap.usdcStr ?? "0.00 USDC",
        usdcRaw: snap.usdcRaw ?? 0n,
        wethRaw: snap.wethRaw ?? 0n,
        balancesSynced: snap.anySucceeded,
        isLoadingBalances: false,
        isConnecting: false,
        error: null,
        providerType: "injected",
        providerName: name,
      };

      setWallet(newState);
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ type: "injected", account, providerName: name })
      );

      return { success: true, account, name, type: "injected" };
    };

    try {
      // Direct targeting: If explicitly asking for MetaMask
      if (target === "metamask") {
        const metaMaskProvider = getMetaMaskProvider();
        if (!metaMaskProvider) {
          const errorMsg = "MetaMask not detected. If you only have Phantom installed, click 'Connect Other Wallet (Phantom)' below.";
          setWallet((prev) => ({ ...prev, isConnecting: false, error: errorMsg }));
          return { success: false, error: errorMsg };
        }
        try {
          return await connectInjectedProvider(metaMaskProvider, "MetaMask");
        } catch (mmErr: any) {
          const msg = mmErr?.code === 4001 ? "Connection request was cancelled in MetaMask." : mmErr?.message || "Failed to connect to MetaMask.";
          setWallet((prev) => ({ ...prev, isConnecting: false, error: msg }));
          return { success: false, error: msg };
        }
      }

      // Direct targeting: If explicitly asking for another injected wallet (Phantom, Rabby, etc.)
      if (target === "other") {
        const other = getOtherInjectedProvider();
        if (!other) {
          const errorMsg = "No other injected browser wallet detected.";
          setWallet((prev) => ({ ...prev, isConnecting: false, error: errorMsg }));
          return { success: false, error: errorMsg };
        }
        try {
          return await connectInjectedProvider(other.provider, other.name);
        } catch (otherErr: any) {
          const msg = otherErr?.code === 4001 ? `Connection request was cancelled in ${other.name}.` : otherErr?.message || `Failed to connect to ${other.name}.`;
          setWallet((prev) => ({ ...prev, isConnecting: false, error: msg }));
          return { success: false, error: msg };
        }
      }

      // Auto mode: Priority 1 - Choose pure MetaMask FIRST
      const metaMaskProvider = getMetaMaskProvider();
      if (metaMaskProvider) {
        try {
          return await connectInjectedProvider(metaMaskProvider, "MetaMask");
        } catch (mmErr: any) {
          if (mmErr?.code === 4001) {
            setWallet((prev) => ({
              ...prev,
              isConnecting: false,
              error: "Connection request was cancelled in MetaMask.",
            }));
            return { success: false, error: "Connection cancelled in MetaMask." };
          }
          console.warn("MetaMask request failed, checking for another EOA wallet:", mmErr);
        }
      }

      // Priority 2 - Another injected browser EOA wallet (Phantom, Rabby, Coinbase, Trust, OKX, Brave, etc.)
      const other = getOtherInjectedProvider();
      if (other && other.provider !== metaMaskProvider) {
        try {
          return await connectInjectedProvider(other.provider, other.name);
        } catch (otherErr: any) {
          if (otherErr?.code === 4001) {
            setWallet((prev) => ({
              ...prev,
              isConnecting: false,
              error: `Connection request was cancelled in ${other.name}.`,
            }));
            return { success: false, error: `Connection cancelled in ${other.name}.` };
          }
          console.warn("Other injected wallet failed, falling back to Unichain Sepolia EOA:", otherErr);
        }
      }

      // Priority 3 - Fall back to read-only Unichain Sepolia EOA preview
      activeProviderRef.current = null;
      // Priority 3 - No browser wallet extension detected
      const noWalletError = "No browser wallet detected. Install MetaMask, Rabby, Phantom, or Coinbase Wallet to sign transactions on Unichain Sepolia.";
      setWallet((prev) => ({
        ...prev,
        isConnecting: false,
        error: noWalletError,
      }));
      return {
        success: false,
        error: noWalletError,
      };
    } catch (err: any) {
      setWallet((prev) => ({
        ...prev,
        isConnecting: false,
        error: err?.message || "Failed to connect wallet.",
      }));
      return { success: false, error: err?.message };
    }
  }, [fetchOnChainBalances]);

  const connectInjected = useCallback(async () => {
    return connectWallet("auto");
  }, [connectWallet]);

  const connectMetaMask = useCallback(async () => {
    return connectWallet("metamask");
  }, [connectWallet]);

  const connectOther = useCallback(async () => {
    return connectWallet("other");
  }, [connectWallet]);

  const connectTestAccount = useCallback(
    async (accountAddress: string, label: string) => {
      activeProviderRef.current = null;
      setWallet((prev) => ({ ...prev, isConnecting: true, isLoadingBalances: true }));
      const snap = await fetchOnChainBalances(accountAddress);

      const newState: WalletState = {
        account: accountAddress,
        chainId: 1301,
        networkName: "Unichain Sepolia",
        balance: snap.ethStr ?? "0.0000 ETH",
        vaultShares: snap.vaultShares ?? "$0.00",
        vaultPositionUsd: snap.vaultPositionUsd ?? 0,
        wethBalance: snap.wethStr ?? "0.0000 WETH",
        usdcBalance: snap.usdcStr ?? "0.00 USDC",
        usdcRaw: snap.usdcRaw ?? 0n,
        wethRaw: snap.wethRaw ?? 0n,
        balancesSynced: snap.anySucceeded,
        isLoadingBalances: false,
        isConnecting: false,
        error: null,
        providerType: "test",
        providerName: label,
      };
      setWallet(newState);
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ type: "test", account: accountAddress, label })
      );
    },
    [fetchOnChainBalances]
  );

  const disconnect = useCallback(() => {
    activeProviderRef.current = null;
    setWallet({
      account: null,
      chainId: null,
      networkName: "Not Connected",
      balance: "0.0000 ETH",
      vaultShares: "$0.00",
      vaultPositionUsd: 0,
      wethBalance: "0.0000 WETH",
      usdcBalance: "0.00 USDC",
      usdcRaw: 0n,
      wethRaw: 0n,
      balancesSynced: false,
      isLoadingBalances: false,
      isConnecting: false,
      error: null,
      providerType: null,
      providerName: null,
    });
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem("mandate_connected_wallet"); // clean old key
  }, []);

  // Restore on mount (with brief EIP-6963 retry for extensions that announce asynchronously)
  useEffect(() => {
    let cancelled = false;
    let restored = false;

    const tryRestore = () => {
      if (cancelled || restored) return;
      try {
        localStorage.removeItem("mandate_connected_wallet"); // purge legacy mock storage

        const saved = localStorage.getItem(STORAGE_KEY);
        if (!saved) return;
        const parsed = JSON.parse(saved);

        if (parsed.type === "test" && parsed.account) {
          restored = true;
          connectTestAccount(parsed.account, parsed.label || "Curator (Unichain Sepolia)");
        } else if (parsed.type === "injected" && typeof window !== "undefined") {
          try {
            window.dispatchEvent(new Event("eip6963:requestProvider"));
          } catch {}

          const resolveSavedProvider = () =>
            parsed.providerName === "MetaMask"
              ? getMetaMaskProvider() || (window as any).ethereum
              : getOtherInjectedProvider()?.provider || getMetaMaskProvider() || (window as any).ethereum;

          const provider = resolveSavedProvider();
          if (!provider) return;
          restored = true;

          provider
            .request({ method: "eth_accounts" })
            .then(async (accounts: string[]) => {
              if (cancelled) return;
              const savedLower = typeof parsed.account === "string" ? parsed.account.toLowerCase() : "";
              const account =
                (savedLower && accounts?.find((a) => a.toLowerCase() === savedLower)) || accounts?.[0];
              if (account) {
                activeProviderRef.current = provider;
                const chainIdHex = await provider.request({ method: "eth_chainId" });
                const chainId = parseChainId(chainIdHex);
                const snap = await fetchOnChainBalances(account, provider, chainId);
                if (cancelled) return;
                setWallet({
                  account,
                  chainId,
                  networkName: getNetworkName(chainId),
                  balance: snap.ethStr ?? "0.0000 ETH",
                  vaultShares: snap.vaultShares ?? "$0.00",
                  vaultPositionUsd: snap.vaultPositionUsd ?? 0,
                  wethBalance: snap.wethStr ?? "0.0000 WETH",
                  usdcBalance: snap.usdcStr ?? "0.00 USDC",
                  usdcRaw: snap.usdcRaw ?? 0n,
                  wethRaw: snap.wethRaw ?? 0n,
                  balancesSynced: snap.anySucceeded,
                  isLoadingBalances: false,
                  isConnecting: false,
                  error: null,
                  providerType: "injected",
                  providerName: parsed.providerName || (isPureMetaMask(provider) ? "MetaMask" : "Injected Wallet"),
                });
              } else {
                localStorage.removeItem(STORAGE_KEY);
              }
            })
            .catch(() => {
              localStorage.removeItem(STORAGE_KEY);
            });
        }
      } catch {}
    };

    tryRestore();
    const retryTimer = typeof window !== "undefined" ? window.setTimeout(tryRestore, 350) : null;
    if (typeof window !== "undefined") {
      window.addEventListener("eip6963:announceProvider", tryRestore);
    }

    return () => {
      cancelled = true;
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      if (typeof window !== "undefined") {
        window.removeEventListener("eip6963:announceProvider", tryRestore);
      }
    };
  }, [connectTestAccount, fetchOnChainBalances]);

  // Listen to active injected provider events
  useEffect(() => {
    const provider = getProvider();
    if (!provider) return;

    const handleAccountsChanged = async (accounts: string[]) => {
      const account = accounts?.[0];
      if (!account) {
        disconnect();
      } else {
        activeProviderRef.current = provider;
        const chainIdHex = await provider.request({ method: "eth_chainId" });
        const chainId = parseChainId(chainIdHex);
        const snap = await fetchOnChainBalances(account, provider, chainId);
        setWallet((prev) => ({
          ...prev,
          account,
          chainId,
          networkName: getNetworkName(chainId),
          balance: snap.ethStr ?? "0.0000 ETH",
          vaultShares: snap.vaultShares ?? "$0.00",
          vaultPositionUsd: snap.vaultPositionUsd ?? 0,
          wethBalance: snap.wethStr ?? "0.0000 WETH",
          usdcBalance: snap.usdcStr ?? "0.00 USDC",
          usdcRaw: snap.usdcRaw ?? 0n,
          wethRaw: snap.wethRaw ?? 0n,
          balancesSynced: snap.anySucceeded,
          isLoadingBalances: false,
        }));
      }
    };

    const handleChainChanged = (chainIdHex: string) => {
      const chainId = parseChainId(chainIdHex);
      setWallet((prev) => ({
        ...prev,
        chainId,
        networkName: getNetworkName(chainId),
      }));
      if (wallet.account) {
        fetchOnChainBalances(wallet.account, provider, chainId)
          .then((snap) => {
            if (!snap.anySucceeded) return;
            setWallet((prev) => ({
              ...prev,
              balance: snap.ethStr ?? prev.balance,
              vaultShares: snap.vaultShares ?? prev.vaultShares,
              vaultPositionUsd: snap.vaultPositionUsd ?? prev.vaultPositionUsd,
              wethBalance: snap.wethStr ?? prev.wethBalance,
              usdcBalance: snap.usdcStr ?? prev.usdcBalance,
              usdcRaw: snap.usdcRaw ?? prev.usdcRaw,
              wethRaw: snap.wethRaw ?? prev.wethRaw,
              balancesSynced: true,
              isLoadingBalances: false,
            }));
          })
          .catch(() => {});
      }
    };

    provider.on?.("accountsChanged", handleAccountsChanged);
    provider.on?.("chainChanged", handleChainChanged);

    return () => {
      provider.removeListener?.("accountsChanged", handleAccountsChanged);
      provider.removeListener?.("chainChanged", handleChainChanged);
    };
  }, [disconnect, fetchOnChainBalances, getProvider, wallet.account, wallet.providerName]);

  const refreshBalances = useCallback(async () => {
    if (!wallet.account) return;
    setWallet((prev) => ({ ...prev, isLoadingBalances: true }));
    const snap = await fetchOnChainBalances(wallet.account, getProvider(), wallet.chainId);
    setWallet((prev) => {
      if (!snap.anySucceeded) {
        return { ...prev, isLoadingBalances: false };
      }
      return {
        ...prev,
        balance: snap.ethStr ?? prev.balance,
        vaultShares: snap.vaultShares ?? prev.vaultShares,
        vaultPositionUsd: snap.vaultPositionUsd ?? prev.vaultPositionUsd,
        wethBalance: snap.wethStr ?? prev.wethBalance,
        usdcBalance: snap.usdcStr ?? prev.usdcBalance,
        usdcRaw: snap.usdcRaw ?? prev.usdcRaw,
        wethRaw: snap.wethRaw ?? prev.wethRaw,
        balancesSynced: true,
        isLoadingBalances: false,
      };
    });
  }, [wallet.account, wallet.chainId, getProvider, fetchOnChainBalances]);

  // Auto-refresh on-chain balances when returning to the tab (e.g. after claiming faucet tokens) and periodically
  useEffect(() => {
    if (!wallet.account || typeof window === "undefined") return;

    const triggerRefresh = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      refreshBalances().catch(() => {});
    };

    window.addEventListener("focus", triggerRefresh);
    document.addEventListener("visibilitychange", triggerRefresh);
    const intervalId = window.setInterval(triggerRefresh, 20000);

    return () => {
      window.removeEventListener("focus", triggerRefresh);
      document.removeEventListener("visibilitychange", triggerRefresh);
      window.clearInterval(intervalId);
    };
  }, [wallet.account, refreshBalances]);

  return {
    ...wallet,
    isConnected: !!wallet.account,
    getProvider,
    ensureUnichainSepolia,
    ensureAuthorizedAccount,
    connectWallet,
    connectMetaMask,
    connectOther,
    connectInjected,
    connectTestAccount,
    disconnect,
    refreshBalances,
  };
}
