const ALLOWED_OPERATIONS = new Set(["write", "append"]);

/**
 * Fail closed when a VFS mutation reports that it did not commit.
 *
 * VFS.write() and VFS.append() return boolean success values. Treating a
 * quota-rejected false as success can corrupt action telemetry or, during
 * memory condensation, cause source logs to be deleted without a saved
 * replacement.
 *
 * @param {unknown} result
 * @param {"write"|"append"} operation
 * @param {string} path
 * @returns {true}
 */
function requireVfsMutationSucceeded(result, operation, path) {
  if (!ALLOWED_OPERATIONS.has(operation)) {
    throw new TypeError("Unsupported VFS mutation operation");
  }
  if (result !== true) {
    const safePath = typeof path === "string" ? path.slice(0, 256) : "<invalid-path>";
    const error = new Error(`VFS_${operation.toUpperCase()}_REJECTED: ${safePath}`);
    error.code = "VFS_MUTATION_REJECTED";
    error.operation = operation;
    error.path = safePath;
    throw error;
  }
  return true;
}

export { requireVfsMutationSucceeded };
