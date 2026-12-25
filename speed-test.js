const assert = require("assert");
const { keyAction, isTyping, nextRate, formatRate, STRIP, KEYS } = require("./speed.js");

// Keys
assert.strictEqual(keyAction({ key: "d" }), "faster");
assert.strictEqual(keyAction({ key: "S" }), "slower"); // caps lock on
assert.strictEqual(keyAction({ key: "r" }), "reset");
assert.strictEqual(keyAction({ key: "a" }), "favourite");
assert.strictEqual(keyAction({ key: "d", metaKey: true }), null);
assert.strictEqual(keyAction({ key: "d", ctrlKey: true }), null);
assert.strictEqual(keyAction({ key: "d", altKey: true }), null);
assert.strictEqual(keyAction({ key: "D", shiftKey: true }), null);
assert.strictEqual(keyAction({ key: "k" }), null);

// Typing guard
assert.ok(isTyping({ tagName: "INPUT" }));
assert.ok(isTyping({ tagName: "textarea" }));
assert.ok(isTyping({ tagName: "DIV", isContentEditable: true }));
assert.ok(!isTyping({ tagName: "DIV" }));
assert.ok(!isTyping(null));

// Rates: 0.25 to 4, step 0.25
assert.strictEqual(nextRate(1, "faster"), 1.25);
assert.strictEqual(nextRate(1, "slower"), 0.75);
assert.strictEqual(nextRate(4, "faster"), 4);
assert.strictEqual(nextRate(0.25, "slower"), 0.25);
assert.strictEqual(nextRate(2.3, "faster"), 2.5); // snaps to the step grid
assert.strictEqual(nextRate(3.75, "faster"), 4);
assert.strictEqual(nextRate(2, "reset"), 1);
assert.strictEqual(nextRate(1, "favourite"), 1.5);
// Walk the full range
let r = 1; for (let i = 0; i < 20; i++) r = nextRate(r, "faster"); assert.strictEqual(r, 4);
for (let i = 0; i < 20; i++) r = nextRate(r, "slower"); assert.strictEqual(r, 0.25);

// Display text
assert.strictEqual(formatRate(1), "1x");
assert.strictEqual(formatRate(1.5), "1.5x");
assert.strictEqual(formatRate(0.25), "0.25x");
assert.strictEqual(formatRate(2.75), "2.75x");
assert.strictEqual(formatRate(4), "4x");

// The key strip must match the real keys, so it can never lie.
assert.deepStrictEqual(STRIP.map((k) => k.k.toLowerCase()).sort(), Object.keys(KEYS).sort());
for (const k of STRIP) assert.strictEqual(KEYS[k.k.toLowerCase()], k.action, k.k + " maps to its action");
for (const k of STRIP) assert.ok(k.label, k.k + " has a label");

console.log("speed tests passed");
