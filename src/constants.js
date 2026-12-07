export const getMemScale = () => {
  if (typeof navigator !== 'undefined' && navigator.deviceMemory) {
    return Math.max(0.125, Math.min(1.0, navigator.deviceMemory / 8.0));
  }
  return 0.5; // Default to 50% scale for average/unknown devices (e.g. 4GB)
};

export const MEMORY_CONFIG = {
  HLL_PRECISION: 10,
  BLOOM_SIZE: 4096,
  CMS_WIDTH: 512,
  CMS_DEPTH: 4,
  LSH_BANDS: 4,
  LSH_BITS_PER_BAND: 14,
  BATCHER_FRAME_SIZE: 14,
  MINHASH_SIZE: 64,
  ADJ_MATRIX_MAX_NODES: Math.floor(12288 * getMemScale()),
  SDM_SIZE: Math.floor(256 * getMemScale()),
  TEMPORAL_MEMORY_SIZE: Math.floor(512 * getMemScale()),
};

export const RL_CONFIG = {
  LEARNING_RATE: 0.1,
  DISCOUNT_FACTOR: 0.9,
  EXPLORATION_RATE: 0.2,
};

export const MODALITY = {
  TEXT: 0,
  STRUCTURED: 1,
  BINARY: 2,
  NUMERIC: 3,
  IMAGE: 4,
  AUDIO: 5,
};

export const COGNITIVE_THRESHOLDS = {
  SIMILARITY_MATCH: 0.65,
  HIGH_ENTROPY: 0.65,
  LOW_ENTROPY: 0.25,
  SDR_ARRAY_LENGTH: 8,
  MAX_ITERATIONS: 32,
  CONFIDENCE_THRESHOLD: 0.70
};
