/**
 * @typedef {Object} NodeCore
 * @property {number} id - Unique hash ID
 * @property {string} lbl - Semantic label
 * @property {SDR} sdr - Sparse Distributed Representation
 * @property {number} act - Activation level (0-1)
 * @property {number} blf - Belief confidence (0-1)
 */

/**
 * @typedef {Object} Edge
 * @property {number} source - Source Node ID
 * @property {number} target - Target Node ID
 * @property {string} type - Relationship type
 * @property {number} weight - Synaptic weight
 */

/**
 * @typedef {Object} CognitiveContext
 * @property {SDR} activeSDR - The current working memory state
 * @property {number} surprise - The predictive coding surprise metric
 * @property {number} entropy - The information entropy of the state
 */

export {};
