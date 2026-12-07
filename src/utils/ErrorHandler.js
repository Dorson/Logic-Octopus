import { VM } from "../core/VM.js";
import { bus } from "../bus.js";

/**
 * Centralized Error Handling and Logging for the Bitwise AI Agent.
 * Provides robust error boundaries and consistent logging across modules.
 */
export class ErrorHandler {
  /**
   * Logs an error to the system bus and console.
   * @param {string} module - The module where the error occurred.
   * @param {Error|string} error - The error object or message.
   * @param {Object} context - Optional context data for debugging.
   */
  static handleError(moduleOrError, errorOrModule, context = {}) {
    let actualModule = "System";
    let actualError = moduleOrError;

    if (moduleOrError instanceof Error) {
      actualError = moduleOrError;
      actualModule = typeof errorOrModule === "string" ? errorOrModule : "System";
    } else if (typeof moduleOrError === "string" && (errorOrModule instanceof Error || typeof errorOrModule === "string")) {
      actualModule = moduleOrError;
      actualError = errorOrModule;
    } else if (typeof errorOrModule === "string") {
      actualModule = errorOrModule;
      actualError = moduleOrError;
    } else if (typeof moduleOrError === "string") {
      actualModule = moduleOrError;
      actualError = errorOrModule;
    }

    const message = actualError instanceof Error ? actualError.message : String(actualError);
    const stack = actualError instanceof Error ? actualError.stack : null;

    const errorData = {
      type: "ERR",
      module: actualModule,
      msg: message,
      stack,
      context,
      timestamp: Date.now(),
    };

    // Emit to system bus for UI and episodic memory
    bus.emit("SYS_LOG", errorData);

    // Console output for developers
    console.error(`[${actualModule}] ERROR: ${message}`, {
      stack,
      context,
      timestamp: errorData.timestamp ? new Date(errorData.timestamp).toISOString() : new Date().toISOString(),
    });

    // Optional: Trigger system stress or metabolic changes
    if (VM) {
      VM.stress = Math.min(1, VM.stress + 0.1);
    }

    return errorData;
  }

  /**
   * Alias for handleError to report an error.
   */
  static error(moduleOrError, errorOrModule, context = {}) {
    return this.handleError(moduleOrError, errorOrModule, context);
  }

  /**
   * Wraps an asynchronous function with error handling.
   * @param {string} module - The module name.
   * @param {Function} fn - The function to wrap.
   * @returns {Function} - The wrapped function.
   */
  static wrapAsync(module, fn) {
    return async (...args) => {
      try {
        return await fn(...args);
      } catch (error) {
        return this.handleError(module, error, { args });
      }
    };
  }

  /**
   * Wraps a synchronous function with error handling.
   * @param {string} module - The module name.
   * @param {Function} fn - The function to wrap.
   * @returns {Function} - The wrapped function.
   */
  static wrapSync(module, fn) {
    return (...args) => {
      try {
        return fn(...args);
      } catch (error) {
        return this.handleError(module, error, { args });
      }
    };
  }

  /**
   * Reports a warning to the system.
   * @param {string} module - The module name.
   * @param {string} msg - The warning message.
   */
  static warn(module, msg) {
    bus.emit("SYS_LOG", {
      type: "WARN",
      module,
      msg,
      timestamp: Date.now(),
    });
    console.warn(`[${module}] WARNING: ${msg}`);
  }

  /**
   * Reports an informative message to the system.
   * @param {string} module - The module name.
   * @param {string} msg - The message.
   */
  static info(module, msg) {
    bus.emit("SYS_LOG", {
      type: "SYS",
      module,
      msg,
      timestamp: Date.now(),
    });
  }
}
