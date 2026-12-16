import { test } from "node:test";
import assert from "node:assert/strict";
import {
  voiceCopy,
  voiceField,
  voiceRejection,
  voiceValue,
} from "../src/lib/gervis-snoop/voice-copy.ts";

test("GERVIS keeps the selected language across drafts, confirmations and errors", () => {
  for (const [locale, start, review, payment, correction] of [
    ["it", "Avvia voce", "Conferma operazione", "Contanti", "Completa documento e firma"],
    ["es", "Iniciar voz", "Confirmar operación", "Efectivo", "Completa documento y firma"],
    ["en", "Start voice", "Confirm operation", "Cash", "Add the document and signature"],
  ] as const) {
    assert.equal(voiceCopy(locale, "start"), start);
    assert.equal(voiceCopy(locale, "reviewTitle"), review);
    assert.equal(voiceValue(locale, "method", "cash"), payment);
    assert(voiceRejection(locale, "VOICE_HUMAN_DOCUMENTS_REQUIRED").startsWith(correction));
    assert.notEqual(voiceCopy(locale, "confirmed"), voiceCopy(locale, "uncertain"));
    assert.notEqual(voiceCopy(locale, "draft"), voiceCopy(locale, "confirmed"));
    assert.notEqual(voiceCopy(locale, "PERMISSION_DENIED"), voiceCopy(locale, "technical"));
    for (const code of ["__proto__", "confirmed", "VOICE_UNKNOWN", null, 123])
      assert.equal(voiceRejection(locale, code), voiceCopy(locale, "unavailable"));
  }
});

test("GERVIS presents money from ledger cents exactly once and keeps quantity separate", () => {
  assert.equal(voiceField("it", "buy_price_cents"), "Prezzo di acquisto");
  assert.match(voiceValue("it", "buy_price_cents", 475), /4,75\s*€/);
  assert.match(voiceValue("en", "amount_cents", 5), /€\s*0\.05/);
  assert.match(voiceValue("es", "percentage_basis_points", 1275), /12,75\s*%/);
  assert.equal(voiceValue("it", "delta", 0.125), "0.125");
  assert.equal(voiceValue("it", "active", true), "Sì");
});
