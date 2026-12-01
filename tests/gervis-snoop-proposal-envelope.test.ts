import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeGervisProposal, gervisProposalProblems } from "../src/lib/gervis-snoop/proposal-envelope.ts";
import { authorizeProposal } from "../src/lib/voice/agent-settings.server.ts";
import type { AccountAccess } from "../src/lib/access-context.ts";

const access:AccountAccess = {
  status:"active", role:"admin", clubId:"00000000-0000-4000-8000-000000000001",
  clubName:"Synthetic", clubLogo:null, permissions:["manage_members","manage_products","use_cash","view_reports"],
};
const validate=(p:unknown,actor=access)=>authorizeProposal(normalizeGervisProposal(p),actor);

test("Gervis accepts concise safe stock draft with existing permissions and validation",()=>{
  const raw={intent:"stock_draft",target:"stock",stock_movement:{name:"Amnesia Haze",delta:"+50"}};
  const normalized=normalizeGervisProposal(raw) as Record<string,unknown>;
  assert.deepEqual(normalized.member,{});
  assert.deepEqual(normalized.product,{});
  assert.equal(normalized.query,null);
  assert.deepEqual(normalized.stock_movement,raw.stock_movement);
  assert.equal(validate(raw).ok,true);
  assert.equal(validate(raw,{...access,permissions:["manage_members"]}).ok,false);
  assert.equal(validate(raw,{...access,status:"suspended"}).ok,false);
});

test("Gervis accepts succinct search and administration draft envelope, never auto saves",()=>{
  const search={intent:"search",target:"members",query:"Fatima"};
  assert.equal(validate(search).ok,true);
  const admin={intent:"administrative_draft",target:"collaborators",
    form:{kind:"collaborator_invite",fields:{first_name:"Ana",last_name:"Rossi",email:"ana@example.invalid"}}};
  const out=validate(admin);
  assert.equal(out.ok,true);
  if(out.ok) assert.equal(out.requiresManualSave,true);
  assert.equal(validate(admin,{...access,role:"collaborator"}).ok,false);
});

test("Gervis never invents or drops privileged fields, destinations, or malformed values",()=>{
  for (const raw of [
    {intent:"stock_draft",target:"stock"},
    {intent:"stock_draft",target:"stock",stock_movement:{name:"Amnesia Haze",delta:"0"}},
    {intent:"stock_draft",target:"stock",stock_movement:{name:"Amnesia Haze",delta:"+50"},bypass:true},
    {intent:"search",query:"Ana"},
    {intent:"navigate",target:"nonsense"},
    {intent:"member_edit",target:null,member:{id:"unauthorized"}},
    {intent:"cash_draft",target:"cash"},
    {intent:"cash_draft",target:"cash",cash:{closing_cash:"not-a-number"}},
    {intent:"navigate",target:"members",member:"not-an-object"},
  ]) {
    assert.equal(validate(raw).ok,false,JSON.stringify(raw));
    if("bypass" in raw || !("target" in raw) || typeof (raw as any).member === "string")
      assert.equal(normalizeGervisProposal(raw),raw);
  }
});


test("Shared representation adapter accepts exact numeric and identifier forms without guessing",()=>{
  const p=(x:unknown)=>normalizeGervisProposal(x) as any;
  assert.equal(p({intent:"stock_draft",target:"stock",stock_movement:{name:"Synthetic",delta:"−2,50"},query:""}).stock_movement.delta,"-2.50");
  assert.equal(validate({intent:"stock_draft",target:"stock",stock_movement:{name:"Synthetic",delta:2.5}}).ok,true);
  const product=p({intent:"product",target:"product_create",product:{name:"Synthetic",stock:2.5,buy_price:"3,50 €",sell_price:7,destination:"Almacén",strain:"Híbrida"}});
  assert.deepEqual(product.product,{name:"Synthetic",stock:"2.5",buy_price:"3.50",sell_price:"7",destination:"almacen",strain:"hibrida"});
  const member=p({intent:"member",target:"member_create",member:{dni_number:"12 345 678-z",birth_date:"1/2/1990"},asking:"dni_number"});
  assert.equal(member.member.dni_number,"12345678Z");assert.equal(member.member.birth_date,"1990-02-01");assert.equal(member.asking,"other");
  assert.equal(validate({intent:"member",target:"member_create",member:{dni_number:"12 345 678-z"}}).ok,true);
  for(const delta of ["1,234","1.000,50","2kg","50 or 60",Infinity]) assert.equal(validate({intent:"stock_draft",target:"stock",stock_movement:{name:"Synthetic",delta}}).ok,false);
});
test("Field validation returns safe diagnostics and protects literal email punctuation",()=>{
  const raw=normalizeGervisProposal({intent:"member",target:"member_create",member:{email:"ana.prueba@example.test"}});
  assert.deepEqual(gervisProposalProblems(raw,"El correo es anaprueba@example.test"),[{field:"member.email",code:"literal_transcript_mismatch"}]);
  assert.deepEqual(gervisProposalProblems(raw,"ana.prueba@example.test"),[]);
  assert.deepEqual(gervisProposalProblems(normalizeGervisProposal({intent:"product",target:"product_create",product:{stock:"1.234"}})),[{field:"product.stock",code:"two_decimal_places_required"}]);
  const issues=gervisProposalProblems(normalizeGervisProposal({intent:"stock_draft",target:"stock",stock_movement:{name:"Synthetic",delta:"BAD_VALUE"}}));
  assert(issues.some(i=>i.field==="stock_movement.delta"));assert(!JSON.stringify(issues).includes("BAD_VALUE"));
  const corrected=normalizeGervisProposal({intent:"member",target:"member_create",email_correction:"remove_single_local_dot",query:""});
  assert.deepEqual(gervisProposalProblems(corrected),[]);
});

test("Known unused provider placeholders cannot reject a valid product or category name draft",()=>{
  const vocabulary={products:[],categories:["Bebidas"]};
  const raw={intent:"product",target:"product_create",member:null,product:{name:"Synthetic item",category:"",stock:null,buy_price:"",sell_price:null,destination:null,strain:""},query:null,cash:null,form:null,stock_movement:null,declined:null,question:null};
  const p=normalizeGervisProposal(raw) as any;
  assert.deepEqual(p.product,{name:"Synthetic item"});
  assert.deepEqual(gervisProposalProblems(p),[]);
  assert.equal(authorizeProposal(p,access,vocabulary).ok,true);
  assert.equal(authorizeProposal(normalizeGervisProposal({intent:"category",target:"categories",product:{name:"Synthetic category",category:null,stock:"",buy_price:null}}),access,vocabulary).ok,true);
  assert.equal(authorizeProposal(normalizeGervisProposal({intent:"product",target:"product_create",product:{name:"Synthetic item",category:"Bebidas",stock:null}}),access,vocabulary).ok,true);
  assert.equal(validate({intent:"product",target:"product_create",product:{name:"Synthetic item",unexpected:null}}).ok,false);
  assert.equal(validate({intent:"product",target:"product_create",product:{name:"Synthetic item",buy_price:"not a price"}}).ok,false);
  assert.equal(validate({intent:"navigate",target:"product_create",product:{name:"Synthetic item"}}).ok,false);
});
test("Semantic errors identify the actual incorrect field without exposing supplied values",()=>{
  const errors=gervisProposalProblems(normalizeGervisProposal({intent:"category",target:"product_create",product:{name:"Private test label"}}));
  assert.deepEqual(errors,[{field:"target",code:"category_requires_categories"}]);
  assert(!JSON.stringify(errors).includes("Private test label"));
  assert.deepEqual(gervisProposalProblems(normalizeGervisProposal({intent:"product",target:"product_create",product:{name:"Synthetic"},query:"Synthetic"})),[{field:"query",code:"query_only_for_search_or_member_section"}]);
});
