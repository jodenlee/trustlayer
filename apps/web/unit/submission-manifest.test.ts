import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  ManifestError,
  buildManifest,
  normalizeText,
  parseManifest,
  safeLink,
  sha256Hex,
  verifyManifest,
} from "../src/lib/submission-manifest";
import {
  displayNumber,
  disputeLabel,
  projectLabel,
} from "../src/lib/display-ids";

const escrow = `0x${"A".repeat(40)}`;
const h1 = `0x${"1".repeat(64)}`;
const h2 = `0x${"2".repeat(64)}`;
const base = {
  kind: "deliverable" as const,
  chainId: 11155111,
  escrow,
  projectId: 0n,
  milestoneIndex: 0,
  text: "Done. Review at https://example.com/build\r\nThanks",
  attachments: [
    { sha256: h2, byteSize: 20, mediaType: "application/pdf", name: "b.pdf" },
    { sha256: h1, byteSize: 10, mediaType: "text/plain", name: "a.txt" },
  ],
};

test("manifests are deterministic: same content, same bytes and hash on every device", async () => {
  const a = buildManifest(base);
  const b = buildManifest({
    ...base,
    attachments: [...base.attachments].reverse(),
  });
  assert.deepEqual(a, b);
  const hash = await sha256Hex(a);
  assert.equal(hash, `0x${createHash("sha256").update(a).digest("hex")}`);
  const m = parseManifest(a);
  assert.equal(m.escrow, escrow.toLowerCase());
  assert.equal(m.projectId, "0");
  assert.equal(m.text, "Done. Review at https://example.com/build\nThanks");
  assert.deepEqual(
    m.attachments.map((x) => x.sha256),
    [h1, h2],
  );
  // Unicode normalization: composed and decomposed forms commit identically.
  assert.deepEqual(
    buildManifest({ ...base, text: "café", attachments: [] }),
    buildManifest({ ...base, text: "café", attachments: [] }),
  );
  assert.equal(normalizeText("  x\r\n "), "x");
});

test("text-only, file-only and combined manifests are valid; empty is rejected", async () => {
  const textOnly = buildManifest({ ...base, attachments: [] });
  assert.equal(parseManifest(textOnly).attachments.length, 0);
  const fileOnly = buildManifest({ ...base, text: "   " });
  assert.equal(parseManifest(fileOnly).text, "");
  assert.throws(
    () => buildManifest({ ...base, text: " \n ", attachments: [] }),
    /written content, at least one file, or both/,
  );
  assert.throws(
    () =>
      buildManifest({
        ...base,
        attachments: [base.attachments[0], { ...base.attachments[0] }],
      }),
    /attached twice/,
  );
  assert.throws(
    () => buildManifest({ ...base, text: "x".repeat(10_001) }),
    /10000 characters/,
  );
  assert.throws(
    () => buildManifest({ ...base, text: "bell\u0007" }),
    /control characters/,
  );
});

test("any modification of committed content fails verification", async () => {
  const bytes = buildManifest(base);
  const committed = await sha256Hex(bytes);
  assert.equal((await verifyManifest(bytes, committed)).kind, "deliverable");
  const edited = new TextEncoder().encode(
    new TextDecoder().decode(bytes).replace("Thanks", "Thank!"),
  );
  await assert.rejects(
    verifyManifest(edited, committed),
    /on-chain fingerprint/,
  );
  // Re-hashing an edit cannot reuse the original commitment, and a
  // non-canonical but equivalent encoding is rejected outright.
  const spaced = new TextEncoder().encode(
    JSON.stringify(JSON.parse(new TextDecoder().decode(bytes)), null, 1),
  );
  assert.throws(() => parseManifest(spaced), ManifestError);
  const extra = new TextEncoder().encode(
    new TextDecoder()
      .decode(bytes)
      .replace('{"attachments"', '{"x":1,"attachments"'),
  );
  assert.throws(() => parseManifest(extra), /Unexpected manifest fields/);
});

test("scope binding: case kinds require a case, others must not have one", () => {
  assert.throws(
    () => buildManifest({ ...base, kind: "response", disputeId: null }),
    /case reference/,
  );
  assert.equal(
    parseManifest(buildManifest({ ...base, kind: "response", disputeId: 0n }))
      .disputeId,
    "0",
  );
  assert.throws(
    () => buildManifest({ ...base, kind: "deliverable", disputeId: 1n }),
    /case reference/,
  );
});

test("a legacy file's bytes are never accepted as a manifest", () => {
  const pdf = new TextEncoder().encode("%PDF-1.4\n%%EOF\n");
  assert.throws(() => parseManifest(pdf), ManifestError);
});

test("only http(s) links are rendered as links", () => {
  assert.equal(
    safeLink("https://example.com/a?b=1"),
    "https://example.com/a?b=1",
  );
  assert.equal(safeLink("javascript:alert(1)"), undefined);
  assert.equal(safeLink("data:text/html,<b>x</b>"), undefined);
  assert.equal(safeLink("example.com"), undefined);
});

test("user-facing numbering starts at 1 while raw IDs stay zero-based", () => {
  assert.equal(displayNumber(0n), "1");
  assert.equal(projectLabel(0n), "Project #1");
  assert.equal(projectLabel("1"), "Project #2");
  assert.equal(disputeLabel(2), "Dispute #3");
  assert.throws(() => displayNumber(-1n), RangeError);
});
