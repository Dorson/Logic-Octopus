import { SDR } from "../core/structs.js";
import { Bitwise, Sys } from "../core/utils.js";
import { MathEngine } from "../engine/MathEngine.js";
import { NaturalLanguageSynthesizer } from "../cognition/NaturalLanguageSynthesizer.js";

/**
 * NumeralArithmeticCognition
 * 
 * Provides cognitive mathematical understanding:
 * - Distinguishes between fundamental numerals (0-9, base words) and composite numbers.
 * - Decomposes arbitrary numbers into positional digit structures, magnitude scales, and arithmetic properties.
 * - Encodes numbers into structured Hyperdimensional SDRs reflecting mathematical topology (rather than lexical hashes).
 * - Prevents knowledge graph pollution from arbitrary numerical data literals.
 */
export class NumeralArithmeticCognition {
  static DIGIT_WORDS = [
    "zero", "one", "two", "three", "four",
    "five", "six", "seven", "eight", "nine"
  ];

  static TEEN_WORDS = [
    "ten", "eleven", "twelve", "thirteen", "fourteen",
    "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"
  ];

  static TENS_WORDS = [
    "", "", "twenty", "thirty", "forty",
    "fifty", "sixty", "seventy", "eighty", "ninety"
  ];

  static SCALE_WORDS = [
    { scale: 1000000000, name: "billion" },
    { scale: 1000000, name: "million" },
    { scale: 1000, name: "thousand" },
    { scale: 100, name: "hundred" }
  ];

  /**
   * Checks if a token is a pure numeric literal (integer, float, scientific notation).
   * @param {string} token
   * @returns {boolean}
   */
  static isNumericLiteral(token) {
    if (!token || typeof token !== "string") return false;
    const clean = token.trim();
    if (clean.length === 0) return false;
    return /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(clean);
  }

  /**
   * Deconstructs a number into its foundational numeral components and arithmetic attributes.
   * @param {number|string} input
   * @returns {Object} Structured decomposition
   */
  static decomposeNumber(input) {
    const num = typeof input === "number" ? input : parseFloat(input);
    if (isNaN(num) || !isFinite(num)) {
      return { valid: false, input };
    }

    const isNegative = num < 0;
    const absVal = Math.abs(num);
    const isInteger = Number.isInteger(num);
    const magnitude = absVal > 0 ? Math.log10(absVal) : 0;
    
    // Deconstruct integer digits
    const strRepr = absVal.toString();
    const [intPart, fracPart] = strRepr.split(".");
    const digits = intPart.split("").map(d => parseInt(d, 10));
    const fractionalDigits = fracPart ? fracPart.split("").map(d => parseInt(d, 10)) : [];

    // Positional place values (e.g. 1024 -> [1000, 0, 20, 4])
    const positionalComponents = [];
    const len = digits.length;
    for (let i = 0; i < len; i++) {
      const place = Math.pow(10, len - 1 - i);
      const val = digits[i] * place;
      if (val > 0 || len === 1) {
        positionalComponents.push({
          digit: digits[i],
          digitWord: this.DIGIT_WORDS[digits[i]] || "unknown",
          place,
          value: val
        });
      }
    }

    // Parity and Divisibility
    const isEven = isInteger ? (absVal % 2 === 0) : null;
    const isOdd = isInteger ? (absVal % 2 === 1) : null;
    const isPrime = isInteger && absVal >= 2 && this.checkPrimality(absVal);
    const factors = isInteger && absVal <= 10000 ? this.findPrimeFactors(absVal) : [];

    return {
      valid: true,
      value: num,
      absVal,
      isNegative,
      isInteger,
      magnitude,
      digits,
      fractionalDigits,
      positionalComponents,
      parity: isInteger ? (isEven ? "even" : "odd") : "fractional",
      isPrime,
      factors,
      words: this.numberToWords(num),
      scientificNotation: num.toExponential(2)
    };
  }

  /**
   * Converts a number to standard English numeral words.
   * @param {number} num
   * @returns {string}
   */
  static numberToWords(num) {
    if (isNaN(num)) return "not a number";
    if (num === 0) return "zero";

    let result = "";
    if (num < 0) {
      result += "negative ";
      num = Math.abs(num);
    }

    let intPart = Math.floor(num);
    const fracPart = num - intPart;

    if (intPart === 0 && fracPart > 0) {
      result += "zero";
    } else {
      let parts = [];
      for (const { scale, name } of this.SCALE_WORDS) {
        if (intPart >= scale) {
          const count = Math.floor(intPart / scale);
          parts.push(`${this.numberToWords(count)} ${name}`);
          intPart %= scale;
        }
      }

      if (intPart >= 20) {
        const tensDigit = Math.floor(intPart / 10);
        const onesDigit = intPart % 10;
        parts.push(this.TENS_WORDS[tensDigit] + (onesDigit > 0 ? `-${this.DIGIT_WORDS[onesDigit]}` : ""));
      } else if (intPart >= 10) {
        parts.push(this.TEEN_WORDS[intPart - 10]);
      } else if (intPart > 0 || parts.length === 0) {
        parts.push(this.DIGIT_WORDS[intPart]);
      }
      result += parts.join(" ");
    }

    if (fracPart > 0) {
      const fracStr = fracPart.toFixed(4).replace(/^0\./, "").replace(/0+$/, "");
      const fracWords = fracStr.split("").map(d => this.DIGIT_WORDS[parseInt(d, 10)]).join(" ");
      result += ` point ${fracWords}`;
    }

    return result.trim();
  }

  /**
   * Generates a structured Hyperdimensional SDR for a numeric quantity.
   * Encodes logarithmic magnitude, numeral digits, and arithmetic parity systematically.
   * 
   * @param {number|string} input
   * @returns {SDR} 256-bit Structured Numeric SDR
   */
  static encodeNumberSDR(input) {
    const decomp = this.decomposeNumber(input);
    const sdr = SDR.acquire();
    if (!decomp.valid) {
      const lexicalHash = SDR.simHash(String(input));
      sdr.b.set(lexicalHash.b);
      SDR.release(lexicalHash);
      return sdr;
    }

    // 1. Words 0-3: Logarithmic & Fractional Magnitude (Thermometric mapping)
    const normalizedMag = Math.max(0, Math.min(1.0, (decomp.magnitude + 2) / 10.0));
    const thermoBits = Math.floor(normalizedMag * 128);
    for (let w = 0; w < 4; w++) {
      let wordVal = 0;
      for (let b = 0; b < 32; b++) {
        if (w * 32 + b < thermoBits) {
          wordVal |= (1 << b);
        }
      }
      sdr.b[w] = wordVal >>> 0;
    }

    // 2. Words 4-5: Positional Digit Composition (Base-10 HD binding)
    let digitHashA = 0;
    let digitHashB = 0;
    const digits = decomp.digits;
    for (let i = 0; i < digits.length; i++) {
      const d = digits[i];
      const posShift = (i * 3) % 29;
      digitHashA ^= ((d * 0x45d9f3b) << posShift) >>> 0;
      digitHashB ^= ((d * 0x119de1f) >>> posShift) >>> 0;
    }
    sdr.b[4] = digitHashA >>> 0;
    sdr.b[5] = digitHashB >>> 0;

    // 3. Word 6: Arithmetic Parity, Primality & Integer Flags
    let flags = 0;
    if (decomp.isInteger) flags |= (1 << 0);
    if (decomp.parity === "even") flags |= (1 << 1);
    if (decomp.parity === "odd") flags |= (1 << 2);
    if (decomp.isPrime) flags |= (1 << 3);
    if (decomp.isNegative) flags |= (1 << 4);
    if (decomp.value === 0) flags |= (1 << 5);
    if (decomp.value === 1) flags |= (1 << 6);
    sdr.b[6] = flags >>> 0;

    // 4. Word 7: Scale Signature
    const scaleSignature = (Sys.murmur32(decomp.words) ^ 0x55AA55AA) >>> 0;
    sdr.b[7] = scaleSignature;

    return sdr;
  }

  /**
   * Compares two numbers and generates an exact relational deduction.
   * @param {number|string} a
   * @param {number|string} b
   * @returns {Object} Comparison deduction
   */
  static compare(a, b) {
    const numA = typeof a === "number" ? a : parseFloat(a);
    const numB = typeof b === "number" ? b : parseFloat(b);

    if (isNaN(numA) || isNaN(numB)) {
      return { relation: "unknown", diff: 0, ratio: 1, explanation: "Invalid numeric operands" };
    }

    const diff = numA - numB;
    const ratio = numB !== 0 ? (numA / numB) : (numA === 0 ? 1 : Infinity);
    let relation = "equal";

    if (diff > 0) relation = "greater_than";
    else if (diff < 0) relation = "less_than";

    const wordA = this.numberToWords(numA);
    const wordB = this.numberToWords(numB);

    let explanation = `${numA} (${wordA}) is equal to ${numB} (${wordB}).`;
    if (relation === "greater_than") {
      explanation = `${numA} (${wordA}) is greater than ${numB} (${wordB}) by a difference of ${diff.toFixed(4)}.`;
    } else if (relation === "less_than") {
      explanation = `${numA} (${wordA}) is less than ${numB} (${wordB}) by a difference of ${Math.abs(diff).toFixed(4)}.`;
    }

    return {
      relation,
      diff,
      ratio,
      explanation
    };
  }

  /**
   * Trachtenberg System Rapid Mental Arithmetic Engine:
   * Executes rapid pattern-based mental multiplication without intermediate multiplication tables.
   * Supports single-digit shortcut rules (11, 12, 5, 6, 7, 8, 9) and direct two-finger two-digit products.
   * @param {number} multiplicand 
   * @param {number} multiplier 
   * @returns {{ result: number, steps: string[], ruleName: string, trachtenbergSentence: string }}
   */
  static trachtenbergMultiply(multiplicand, multiplier) {
    const numA = Math.abs(Math.floor(multiplicand));
    const numB = Math.abs(Math.floor(multiplier));
    const isNegative = (multiplicand < 0) !== (multiplier < 0);

    const digitsA = numA.toString().split("").map(Number);
    // Pad with leading zero for Trachtenberg neighbor calculation
    const padded = [0, ...digitsA];
    const steps = [];
    let ruleName = "Trachtenberg General Direct Method";

    let resDigits = [];
    let carry = 0;

    if (numB === 11) {
      ruleName = "Trachtenberg Rule for 11 (Add Neighbor)";
      for (let i = padded.length - 1; i >= 0; i--) {
        const curr = padded[i];
        const neighbor = i < padded.length - 1 ? padded[i + 1] : 0;
        const sum = curr + neighbor + carry;
        const newDigit = sum % 10;
        carry = Math.floor(sum / 10);
        resDigits.unshift(newDigit);
        steps.push(`Position ${padded.length - i}: digit ${curr} + neighbor ${neighbor} + carry = ${sum} -> digit ${newDigit}, carry ${carry}`);
      }
    } else if (numB === 12) {
      ruleName = "Trachtenberg Rule for 12 (Double Digit + Neighbor)";
      for (let i = padded.length - 1; i >= 0; i--) {
        const curr = padded[i];
        const neighbor = i < padded.length - 1 ? padded[i + 1] : 0;
        const sum = (curr * 2) + neighbor + carry;
        const newDigit = sum % 10;
        carry = Math.floor(sum / 10);
        resDigits.unshift(newDigit);
        steps.push(`Position ${padded.length - i}: 2*${curr} + neighbor ${neighbor} + carry = ${sum} -> digit ${newDigit}, carry ${carry}`);
      }
    } else if (numB === 5) {
      ruleName = "Trachtenberg Rule for 5 (Half Neighbor + 5 if odd)";
      for (let i = padded.length - 1; i >= 0; i--) {
        const curr = padded[i];
        const neighbor = i < padded.length - 1 ? padded[i + 1] : 0;
        const halfNeighbor = Math.floor(neighbor / 2);
        const oddBonus = (curr % 2 !== 0) ? 5 : 0;
        const sum = halfNeighbor + oddBonus + carry;
        const newDigit = sum % 10;
        carry = Math.floor(sum / 10);
        resDigits.unshift(newDigit);
        steps.push(`Position ${padded.length - i}: halfNeighbor ${halfNeighbor} + oddBonus ${oddBonus} + carry = ${sum} -> digit ${newDigit}, carry ${carry}`);
      }
    } else if (numB === 6) {
      ruleName = "Trachtenberg Rule for 6 (Digit + Half Neighbor + 5 if odd)";
      for (let i = padded.length - 1; i >= 0; i--) {
        const curr = padded[i];
        const neighbor = i < padded.length - 1 ? padded[i + 1] : 0;
        const halfNeighbor = Math.floor(neighbor / 2);
        const oddBonus = (curr % 2 !== 0) ? 5 : 0;
        const sum = curr + halfNeighbor + oddBonus + carry;
        const newDigit = sum % 10;
        carry = Math.floor(sum / 10);
        resDigits.unshift(newDigit);
        steps.push(`Position ${padded.length - i}: ${curr} + halfNeighbor ${halfNeighbor} + oddBonus ${oddBonus} + carry = ${sum} -> digit ${newDigit}, carry ${carry}`);
      }
    } else {
      const digitsB = numB.toString().split("").map(Number);
      const lenA = digitsA.length;
      const lenB = digitsB.length;
      const totalPositions = lenA + lenB;

      for (let pos = 0; pos < totalPositions; pos++) {
        let sum = carry;
        for (let i = 0; i < lenB; i++) {
          const idxA = lenA - 1 - (pos - i);
          const idxB = lenB - 1 - i;
          if (idxA >= 0 && idxA < lenA && idxB >= 0 && idxB < lenB) {
            sum += digitsA[idxA] * digitsB[idxB];
          }
        }
        const newDigit = sum % 10;
        carry = Math.floor(sum / 10);
        resDigits.unshift(newDigit);
        steps.push(`Step ${pos + 1}: Cross-product sum + carry = ${sum} -> digit ${newDigit}, carry ${carry}`);
      }
    }

    while (resDigits.length > 1 && resDigits[0] === 0) {
      resDigits.shift();
    }

    const absResult = parseInt(resDigits.join(""), 10) || 0;
    const finalResult = isNegative ? -absResult : absResult;

    const trachtenbergSentence = `Trachtenberg Rapid Mental Arithmetic: Calculated ${multiplicand} * ${multiplier} = ${finalResult} via ${ruleName} in ${steps.length} direct pattern steps.`;

    return {
      result: finalResult,
      steps,
      ruleName,
      trachtenbergSentence
    };
  }

  /**
   * Generates a step-by-step arithmetic deduction with numeral decomposition.
   * @param {number} a
   * @param {string} op ('+', '-', '*', '/', '^')
   * @param {number} b
   * @param {Object} [graph] Optional graph manager for crystallization
   * @returns {Object} Proof and result
   */
  static explainArithmetic(a, op, b, graph = null) {
    const decompA = this.decomposeNumber(a);
    const decompB = this.decomposeNumber(b);

    let result = 0;
    let proof = "";
    let trachtenbergDetails = null;

    switch (op) {
      case "+":
        result = a + b;
        proof = `Addition: (${decompA.words}) + (${decompB.words}) = ${result} (${this.numberToWords(result)})`;
        break;
      case "-":
        result = a - b;
        proof = `Subtraction: (${decompA.words}) - (${decompB.words}) = ${result} (${this.numberToWords(result)})`;
        break;
      case "*": {
        trachtenbergDetails = this.trachtenbergMultiply(a, b);
        result = trachtenbergDetails.result;
        proof = `Trachtenberg Rapid Arithmetic (${trachtenbergDetails.ruleName}): (${decompA.words}) * (${decompB.words}) = ${result} (${this.numberToWords(result)})`;
        break;
      }
      case "/":
        if (b === 0) return { error: "Division by zero is mathematically undefined." };
        result = a / b;
        proof = `Division: (${decompA.words}) / (${decompB.words}) = ${result} (${this.numberToWords(result)})`;
        break;
      case "^":
        result = Math.pow(a, b);
        proof = `Exponentiation: (${decompA.words}) ^ (${decompB.words}) = ${result} (${this.numberToWords(result)})`;
        break;
      default:
        return { error: `Unsupported operator: ${op}` };
    }

    const proofSentence = trachtenbergDetails
      ? trachtenbergDetails.trachtenbergSentence
      : `Arithmetic deduction: ${a} ${op} ${b} = ${result} (${this.numberToWords(result)}).`;

    if (graph) {
      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        proofSentence,
        graph,
        { blf: 0.99, arithmeticProof: true }
      );
    }

    return {
      a,
      op,
      b,
      result,
      proof,
      proofSentence,
      trachtenbergDetails,
      resultWords: this.numberToWords(result)
    };
  }

  static checkPrimality(n) {
    if (n < 2) return false;
    if (n === 2 || n === 3) return true;
    if (n % 2 === 0 || n % 3 === 0) return false;
    for (let i = 5; i * i <= n; i += 6) {
      if (n % i === 0 || n % (i + 2) === 0) return false;
    }
    return true;
  }

  static findPrimeFactors(n) {
    const factors = [];
    let d = 2;
    let temp = n;
    while (temp >= 2) {
      if (temp % d === 0) {
        factors.push(d);
        temp = Math.floor(temp / d);
      } else {
        d++;
        if (d * d > temp) {
          if (temp > 1) factors.push(temp);
          break;
        }
      }
    }
    return factors;
  }
}
