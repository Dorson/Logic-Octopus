import { MathEngine } from "../engine/MathEngine.js";

export function registerMathTools(forge) {
  forge._nat(
    "math_eval",
    (a) => {
      let safe = String(a).trim();

      // Normalize using MathEngine (Roman numerals, etc.)
      safe = MathEngine.normalize(safe);

      // Only allow: digits, operators, spaces, parens, dots, and Math word calls
      if (
        !/^(\d+|\s+|\+|\-|\*|\/|\%|\(|\)|\.|\^|,|Math\.(PI|sqrt|abs|ceil|floor|sin|cos|tan|log|pow|round|max|min))*$/.test(
          safe,
        )
      ) {
        return "Math Error: Expression contains invalid characters.";
      }
      try {
        // Replace ^ with ** for power, then evaluate with Math in scope
        const expr = safe.replace(/\^/g, "**");
        const fn = new Function("Math", '"use strict"; return (' + expr + ")");
        return `Result: ${fn(Math)}`;
      } catch (e) {
        return `Math Error: ${e.message}`;
      }
    },
    "Evaluates a mathematical expression safely.",
    [
      {
        name: "expression",
        type: "string",
        desc: "The mathematical expression to evaluate",
      },
    ],
    null,
    null,
    "MATH",
  );
}
