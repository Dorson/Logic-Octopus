/**
 * Immutable identity captured synchronously at the start of one thought-chain run.
 * A run's ID must not be reconstructed later from a mutable shared counter.
 * @param {number|string} namespaceId Unique engine instance namespace.
 * @param {number} chainId Monotonic run sequence reserved before the first await.
 * @returns {{chainId:number, outcomeId:string}}
 */
export function createThoughtChainRunIdentity(namespaceId, chainId) {
  if (!Number.isSafeInteger(chainId) || chainId < 1) {
    throw new TypeError("chainId must be a positive safe integer");
  }
  if ((typeof namespaceId !== "number" && typeof namespaceId !== "string") || String(namespaceId).trim() === "") {
    throw new TypeError("namespaceId must be a non-empty number or string");
  }
  return Object.freeze({
    chainId,
    outcomeId: `thought-chain:${namespaceId}:${chainId}`
  });
}
