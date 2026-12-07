export class BitwiseMultiPattern {
  /**
   * Implements the Aho-Corasick Automaton for linear-time O(N + M + Z) multi-pattern matching.
   * Far superior to naive iterative matching (which is O(N * M)).
   * Constructs a prefix trie with failure links to enable state machine transitions without backtracking.
   */
  constructor(patterns) {
    this.patterns = patterns;
    this.trie = [{ next: {}, fail: 0, output: [] }]; // Root node is at index 0

    // Phase 1: Build the Trie
    for (let i = 0; i < patterns.length; i++) {
      const word = patterns[i];
      let currentState = 0;
      for (let j = 0; j < word.length; j++) {
        const char = word[j];
        if (this.trie[currentState].next[char] === undefined) {
          this.trie[currentState].next[char] = this.trie.length;
          this.trie.push({ next: {}, fail: 0, output: [] });
        }
        currentState = this.trie[currentState].next[char];
      }
      this.trie[currentState].output.push(word);
    }

    // Phase 2: Build Failure Links using BFS
    const queue = [];
    for (const char in this.trie[0].next) {
      const state = this.trie[0].next[char];
      this.trie[state].fail = 0;
      queue.push(state);
    }

    while (queue.length > 0) {
      const currentState = queue.shift();

      for (const char in this.trie[currentState].next) {
        const nextState = this.trie[currentState].next[char];
        queue.push(nextState);

        let failState = this.trie[currentState].fail;
        while (failState > 0 && this.trie[failState].next[char] === undefined) {
          failState = this.trie[failState].fail;
        }

        if (this.trie[failState].next[char] !== undefined) {
          this.trie[nextState].fail = this.trie[failState].next[char];
        } else {
          this.trie[nextState].fail = 0;
        }

        // Merge outputs from failure links
        const failOutput = this.trie[this.trie[nextState].fail].output;
        if (failOutput.length > 0) {
          this.trie[nextState].output = this.trie[nextState].output.concat(failOutput);
        }
      }
    }
  }

  /**
   * Scans text for all patterns in a single O(N) pass.
   * @param {string} text
   * @returns {Array<{pattern: string, pos: number}>}
   */
  search(text) {
    let hits = [];
    let currentState = 0;

    for (let i = 0; i < text.length; i++) {
      const char = text[i];

      while (currentState > 0 && this.trie[currentState].next[char] === undefined) {
        currentState = this.trie[currentState].fail;
      }

      if (this.trie[currentState].next[char] !== undefined) {
        currentState = this.trie[currentState].next[char];
      } else {
        currentState = 0;
      }

      if (this.trie[currentState].output.length > 0) {
        for (const pattern of this.trie[currentState].output) {
          hits.push({ pattern, pos: i - pattern.length + 1 });
        }
      }
    }
    
    return hits;
  }
}
