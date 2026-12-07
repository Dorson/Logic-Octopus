/**
 * Zero-Copy Event Bus
 *
 * A lightweight, synchronous event bus designed for extreme computational efficiency.
 * - Zero-Copy: Payloads are passed by reference. No cloning or serialization occurs.
 * - Synchronous: Handlers are executed immediately in the same call stack.
 * - Decoupling: Allows modules to communicate state changes without hard dependencies.
 */
export class EventBus {
  constructor() {
    this.listeners = new Map();
    this.isEmitting = false;
    this.queue = [];
  }

  /**
   * Subscribe to an event.
   * @param {string} event - The event name.
   * @param {Function} callback - The handler function.
   * @returns {Function} - A function to unsubscribe.
   */
  on(event, callback) {
    if (!this.listeners.has(event)) {
      this.listeners.set(event, new Set());
    }
    this.listeners.get(event).add(callback);

    // Return unsubscribe function
    return () => this.off(event, callback);
  }

  /**
   * Unsubscribe from an event.
   * @param {string} event - The event name.
   * @param {Function} callback - The handler function to remove.
   */
  off(event, callback) {
    const eventListeners = this.listeners.get(event);
    if (eventListeners) {
      eventListeners.delete(callback);
      if (eventListeners.size === 0) {
        this.listeners.delete(event);
      }
    }
  }

  /**
   * Emit an event. Uses a queue to prevent stack overflow from recursive emits.
   * @param {string} event - The event name.
   * @param {*} payload - The data to pass to listeners (passed by reference).
   */
  emit(event, payload) {
    this.queue.push({ event, payload });
    if (this.isEmitting) return;

    this.isEmitting = true;
    while (this.queue.length > 0) {
      const { event: currentEvent, payload: currentPayload } =
        this.queue.shift();
      const eventListeners = this.listeners.get(currentEvent);
      if (eventListeners) {
        for (const callback of eventListeners) {
          try {
            callback(currentPayload);
          } catch (e) {
            console.error(
              `[EventBus] Error in handler for event '${currentEvent}':`,
              e,
            );
          }
        }
      }
    }
    this.isEmitting = false;
  }

  /**
   * Clear all listeners.
   */
  clear() {
    this.listeners.clear();
    this.queue = [];
  }
}

// Global singleton instance
export const bus = new EventBus();
if (typeof window !== "undefined") {
  window.bus = bus;
}
