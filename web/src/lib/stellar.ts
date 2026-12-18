import { StrKey } from "@stellar/stellar-sdk";

export const TESTNET_RPC_URL = "https://soroban-testnet.stellar.org";
export const EXPLORER_BASE = "https://stellar.expert/explorer/testnet";

export function encodeMuxedContractW(contractId: string, invoiceId: bigint | number | string): string {
  const rawC = StrKey.decodeContract(contractId);
  const idBig = BigInt(invoiceId);
  const idBytes = new Uint8Array(8);
  const view = new DataView(idBytes.buffer);
  view.setBigUint64(0, idBig, false);
  const combined = new Uint8Array(rawC.length + 8);
  combined.set(rawC, 0);
  combined.set(idBytes, rawC.length);
  return StrKey.encodeMuxedContract(Buffer.from(combined));
}

export function shortAddr(addr: string, head = 6, tail = 6): string {
  if (!addr || addr.length <= head + tail + 3) return addr;
  return `${addr.slice(0, head)}...${addr.slice(-tail)}`;
}

export function explorerTxUrl(hash: string): string {
  return `${EXPLORER_BASE}/tx/${hash}`;
}

export function explorerContractUrl(id: string): string {
  return `${EXPLORER_BASE}/contract/${id}`;
}

export function toSafeJson<T>(obj: T): T {
  return JSON.parse(
    JSON.stringify(obj, (_k, v) => (typeof v === "bigint" ? v.toString() : v))
  );
}
