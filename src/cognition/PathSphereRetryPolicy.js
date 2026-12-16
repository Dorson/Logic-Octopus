export const PATH_SPHERE_RETRY_COOLDOWN_MS = 60_000;

/**
 * Retry after an abstention only when the context changed or the cooldown
 * elapsed. This suppresses repeat compute on an unchanged, known-unproductive
 * context without blocking fresh evidence.
 */
export function shouldRetryPathSphere({
  lastAbstainAt = -Infinity,
  lastContextWords = null,
  currentContextWords = null,
  now = 0,
  cooldownMs = PATH_SPHERE_RETRY_COOLDOWN_MS,
} = {}) {
  if (!Number.isFinite(lastAbstainAt) || lastAbstainAt === -Infinity) return true;
  if (!Number.isFinite(now) || !Number.isFinite(cooldownMs) || cooldownMs < 0) return true;
  if (now - lastAbstainAt >= cooldownMs) return true;
  if (!lastContextWords || !currentContextWords) return true;
  if (lastContextWords.length !== currentContextWords.length) return true;

  for (let i = 0; i < currentContextWords.length; i++) {
    if ((lastContextWords[i] >>> 0) !== (currentContextWords[i] >>> 0)) return true;
  }
  return false;
}
