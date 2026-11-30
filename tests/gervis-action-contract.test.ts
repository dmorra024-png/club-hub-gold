import assert from "node:assert/strict";
import {test} from "node:test";
import {compileGervisAction,gervisActionTools} from "../src/lib/gervis-snoop/action-contract.ts";
import {ConversationProposal} from "../src/lib/snoop-conversation.ts";
import {authorizeProposal} from "../src/lib/voice/agent-settings.server.ts";
import type {AccountAccess} from "../src/lib/access-context.ts";
const access:AccountAccess={status:"active",role:"admin",clubId:"00000000-0000-4000-8000-000000000001",clubName:"Synthetic",clubLogo:null,permissions:["manage_members","manage_products","use_cash","view_reports"]};
const catalog={products:[],categories:["Bebidas"]};
function compile(name:string,args:unknown,wallet=false){
 const r=compileGervisAction(name,args,wallet);assert.equal(r.ok,true,JSON.stringify(r));
 if(!r.ok)throw Error("Compilation failed");
 const p=ConversationProposal.parse(r.proposal);
 return p;
}
test("Each advertised action has a real compiler route and no internal envelope fields",()=>{
 const examples:Record<string,unknown>={
 snoop_open:{section:"member_create"},snoop_draft_member:{first_name:"Synthetic",last_name:"Person"},
 snoop_draft_product:{name:"Synthetic product"},snoop_draft_category:{name:"Synthetic category"},
 snoop_draft_stock:{name:"Synthetic product",delta:"+2.50"},snoop_find_member:{query:"Synthetic"},
 snoop_find_product:{query:"Synthetic"},snoop_edit_member:{city:"Palma"},snoop_member_section:{section:"history"},
 snoop_draft_cash:{opening_cash:"1250.00"},snoop_correct_surname:{letters:["A","B"]},snoop_correct_email_dot:{},
 snoop_decline_phone:{},snoop_review:{},snoop_stop:{},snoop_draft_collaborator_invite:{first_name:"Synthetic"},
 snoop_draft_membership_fee:{name:"Synthetic plan",price:"12.50"},snoop_draft_discount:{name:"Synthetic discount",percentage:"10"},
 snoop_draft_member_discount:{discount_name:"Synthetic discount"},snoop_draft_wallet_topup:{amount:"10"},
 };
 const names=gervisActionTools(true).map(t=>t.name);assert.equal(new Set(names).size,names.length);
 assert.deepEqual([...names].sort(),Object.keys(examples).sort());
 for(const t of gervisActionTools(true)){
   assert.equal(t.parameters.additionalProperties,false);
   for(const internal of ["intent","target","member","product","stock_movement","declined","asking","question"])assert(!Object.hasOwn(t.parameters.properties,internal));
   const p=compile(t.name,examples[t.name],true);
   assert.equal(authorizeProposal(p,access,catalog).ok,true,t.name);
 }
 assert(!gervisActionTools(false).some(t=>t.name==="snoop_draft_wallet_topup"));
 assert.equal(compileGervisAction("snoop_draft_wallet_topup",{amount:"10"},false).ok,false);
});
test("Independent names and compound product patches cannot generate inconsistent routes",()=>{
 const name=compile("snoop_draft_product",{name:"Synthetic",stock:null,category:""});
 assert.equal(name.intent,"product");assert.equal(name.target,"product_create");assert.deepEqual(name.product,{name:"Synthetic"});
 assert.deepEqual(compile("snoop_draft_category",{name:"Synthetic category"}).product,{name:"Synthetic category"});
 const p=compile("snoop_draft_product",{name:"Synthetic",category:"Bebidas",stock:"125,50",buy_price:"3,50 €",sell_price:8.75,destination:"Almacén"});
 assert.deepEqual(p.product,{name:"Synthetic",category:"Bebidas",stock:"125.50",buy_price:"3.50",sell_price:"8.75",destination:"almacen"});
 const restricted={...access,permissions:["manage_members"]} as AccountAccess;
 assert.equal(authorizeProposal(p,restricted,catalog).ok,false);
 for(const args of [{},{name:""},{name:"Synthetic",target:"members"},{name:"Synthetic",buy_price:"bad"},{name:"Synthetic",unknown:null}]){
  assert.equal(compileGervisAction("snoop_draft_product",args).ok,false);
 }
});
test("Member, sponsor, correction, and signed quantity use the same validated compiler",()=>{
 const p=compile("snoop_draft_member",{first_name:"Synthetic",dni_number:"12 345 678-z",avalador_member_number:"0042"});
 assert.equal(p.member.dni_number,"12345678Z");assert.equal(p.member.avalador_member_number,"0042");
 assert.deepEqual(compile("snoop_draft_stock",{name:"Synthetic",delta:"−2,50"}).stock_movement,{name:"Synthetic",delta:"-2.50"});
 const r=compileGervisAction("snoop_draft_member",{email:"ana.prueba@example.test"},false,"El correo es anaprueba@example.test");
 assert.equal(r.ok,false);
 if(!r.ok)assert.deepEqual(r.fields,[{field:"member.email",code:"literal_transcript_mismatch"}]);
 assert.equal(compileGervisAction("snoop_propose",{intent:"product",target:"product_create"}).ok,false);
});
