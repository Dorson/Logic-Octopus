/**
 * Fail-closed parity check for the two public AgentCore drive aliases and
 * their authoritative BitwiseEmotionalModel fields.
 *
 * The production audit records values rounded to four decimal places, so
 * exact equality is expected. Missing/non-finite values are incomplete
 * evidence and must not be interpreted as a pass.
 */
export function assessAffectiveDriveParity(samples) {
  const rows = Array.isArray(samples) ? samples : [];
  const result = {
    sampleCount: rows.length,
    validSampleCount: 0,
    incompleteSampleCount: 0,
    curiosityMismatchCount: 0,
    boredomMismatchCount: 0,
    mismatches: [],
  };

  for (let index = 0; index < rows.length; index += 1) {
    const sample = rows[index];
    const state = sample?.emotionalState;
    const values = [
      state?.agentCuriosity,
      state?.modelCuriosity,
      state?.agentBoredom,
      state?.modelBoredom,
    ];

    if (!values.every(Number.isFinite)) {
      result.incompleteSampleCount += 1;
      continue;
    }

    result.validSampleCount += 1;
    const mismatch = {
      index,
      t: Number.isFinite(sample?.t) ? sample.t : null,
      agentCuriosity: state.agentCuriosity,
      modelCuriosity: state.modelCuriosity,
      agentBoredom: state.agentBoredom,
      modelBoredom: state.modelBoredom,
    };

    let hasMismatch = false;
    if (state.agentCuriosity !== state.modelCuriosity) {
      result.curiosityMismatchCount += 1;
      hasMismatch = true;
    }
    if (state.agentBoredom !== state.modelBoredom) {
      result.boredomMismatchCount += 1;
      hasMismatch = true;
    }
    if (hasMismatch) result.mismatches.push(mismatch);
  }

  result.passed =
    result.sampleCount > 0 &&
    result.validSampleCount === result.sampleCount &&
    result.curiosityMismatchCount === 0 &&
    result.boredomMismatchCount === 0;

  return result;
}
