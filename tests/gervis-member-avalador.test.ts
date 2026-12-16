import {test} from "node:test";
import assert from "node:assert/strict";
import {normalizeGervisProposal} from "../src/lib/gervis-snoop/proposal-envelope.ts";
import {ConversationProposal,emptyConversation,reduceConversation} from "../src/lib/snoop-conversation.ts";
import {memberCreationPatch} from "../src/lib/voice/member-creation-fields.ts";
import {ActionReceipt,acknowledgedMemory} from "../src/lib/voice/action-protocol.ts";
test("Sponsor fields stage on registration only; no confirmed reference or checkpoint identity",()=>{
  const p=ConversationProposal.parse(normalizeGervisProposal({intent:"member",target:"member_create",member:{avalador_first_name:"Synthetic",avalador_last_name:"Sponsor"}}));
  assert.deepEqual(memberCreationPatch(p.member,[],["avalador_first_name","avalador_last_name"]),p.member);
  assert.throws(()=>memberCreationPatch(p.member,[],["first_name"]));
  assert.equal(ConversationProposal.safeParse({...p,intent:"member_edit",target:null}).success,false);
  assert.equal(ConversationProposal.safeParse({...p,member:{...p.member,avalador_member_number:"42"}}).success,false);
  const receipt=ActionReceipt.parse({type:"AppActionResult",id:"sponsor-draft",status:"prepared",applied:["avalador_first_name","avalador_last_name"]});
  assert.deepEqual(acknowledgedMemory(emptyConversation(),p,receipt).member,{});
  assert.deepEqual(reduceConversation(emptyConversation(),p).member,{});
});
