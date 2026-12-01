import assert from "node:assert/strict";
import { test } from "node:test";
import { agentSettings } from "../src/lib/voice/agent-settings.server.ts";
import { gervisAvailableCapabilities, gervisBrainPrompt } from "../src/lib/gervis-snoop/brain.ts";
import { voiceDestinationNames } from "../src/lib/voice/destinations.ts";
import { executionCapabilities } from "../src/lib/voice/execution-registry.ts";
import { RecordsQuery } from "../src/lib/voice/records-read.server.ts";
import { gervisActionTools } from "../src/lib/gervis-snoop/action-contract.ts";

test("Gervis capability vocabulary derives from existing registry, not made-up tools", () => {
  assert.deepEqual(gervisAvailableCapabilities.navigate, voiceDestinationNames);
  assert.deepEqual(gervisAvailableCapabilities.read, [...RecordsQuery.shape.kind.options]);
  assert.deepEqual(gervisAvailableCapabilities.execute, Object.keys(executionCapabilities));
});

test("Gervis is opt-in; existing Deepgram speech and read tools are unchanged, drafts use semantic tools", () => {
  const base = agentSettings("es", 16000);
  const gervis = agentSettings("es", 16000, undefined, false, false, true);
  assert.deepEqual(gervis.agent.listen, {...base.agent.listen,provider:{...base.agent.listen.provider,language_hints:["es","it","en"]}});
  assert.deepEqual(gervis.agent.speak, base.agent.speak);
  assert.deepEqual(gervis.audio, base.audio);
  assert.equal(gervis.agent.think.functions.some(f=>f.name==="snoop_propose"),false);
  for(const tool of gervisActionTools()) assert.deepEqual(gervis.agent.think.functions.find(f=>f.name===tool.name),tool);
  for(const f of base.agent.think.functions) if(!["snoop_propose","snoop_cash_period","snoop_cash_openers_today","snoop_member_requirements"].includes(f.name)) assert.deepEqual(gervis.agent.think.functions.find(x=>x.name===f.name),f);
  assert.equal(base.agent.think.provider.model, "gpt-4o-mini");
  assert.equal(gervis.agent.think.provider.model, "gpt-4.1-mini");
  assert.notEqual(gervis.agent.think.prompt, base.agent.think.prompt);
  assert.match(gervis.agent.think.prompt, /one intelligent coworker/);
  assert.match(gervis.agent.think.prompt, /DISABLED\. Never call it/);
  assert.match(gervis.agent.think.prompt, /human confirmation/);
  assert.match(gervis.agent.think.prompt, /member_create/);
  assert.match(gervis.agent.think.prompt, /CHATGPT-LIKE VOICE CONVERSATION/);
  assert.match(gervis.agent.think.prompt, /corrected midway/);
  assert.match(gervis.agent.think.prompt, /no puedo/);
  assert.match(gervis.agent.think.prompt, /compound tasks/);
  assert.match(gervis.agent.think.prompt, /relevant authorized tool/);
});

test("Gervis never enables mutations merely by rewriting the prompt", () => {
  const noExec = agentSettings("it", 16000, undefined, false, false, true);
  const exec = agentSettings("it", 16000, undefined, true, true, true);
  const functionNames = (x: typeof noExec) =>
    x.agent.think.functions.map((v) => v.name);
  assert.equal(functionNames(noExec).includes("snoop_execute"), false);
  assert.equal(functionNames(exec).includes("snoop_execute"), true);
  assert.match(noExec.agent.think.prompt, /DISABLED/);
  assert.match(exec.agent.think.prompt, /registered server actions/);
  assert.match(noExec.agent.think.prompt, /snoop_draft_member/);
  assert.match(noExec.agent.think.prompt, /No previous execution ID|previous execution ID/i);
});

test("Gervis natural coworker policy distinguishes error types and multi-step tasks", () => {
  const p = gervisBrainPrompt({ language: "es", executionEnabled: false, walletEnabled: false, today: "2026-11-27" });
  for (const phrase of [
    "Quiero crear un socio", "Muéstrame los ingresos y el inventario",
    "¿Quién abrió la caja hoy?", "Busca a Fátima",
    "transient service failure", "unauthorized account",
    "human confirmation", "2026-11-27",
  ]) assert.ok(p.includes(phrase), phrase);
  assert.equal(p.includes("gpt-4o-mini"), false, "Brain policy is model-agnostic");
});
