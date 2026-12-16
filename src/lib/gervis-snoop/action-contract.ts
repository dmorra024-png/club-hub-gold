import { ConversationProposal, type ConversationProposalValue, memberFields, productFields, cashDraftFields } from "../snoop-conversation.ts";
import { voiceDestinationNames } from "../voice/destinations.ts";
import { administrativeFormSchemas, administrativeFormTargets } from "../voice/administrative-forms.ts";
import { normalizeGervisProposal, gervisProposalProblems } from "./proposal-envelope.ts";

type Fields=Record<string,unknown>;
type Property={type:string|string[]; description?:string; enum?:readonly string[]; items?:{type:string}};
type Definition={
  description:string;
  properties:Record<string,Property>;
  required:string[];
  build:(args:Fields)=>Fields;
  patch?:boolean;
  wallet?:boolean;
};
const string=(description:string):Property=>({type:"string",description});
const choice=(values:readonly string[],description:string):Property=>({type:"string",enum:values,description});
const strings=(keys:readonly string[],descriptions:Record<string,string>={}):Record<string,Property>=>
  Object.fromEntries(keys.map(key=>[key,string(descriptions[key]??"Only the explicitly dictated value. Omit otherwise.")]));
const memberDescriptions={
  birth_date:"Explicit full birth date YYYY-MM-DD. Do not invent a year.",
  phone:"Exact phone digits as text, preserve leading zeros.",
  dni_number:"Explicit DNI/NIE letters and digits only; do not guess missing characters. Human reviews before saving.",
  email:"Exact email including only the punctuation dictated. Never invent a period.",
  plan_name:"Exact name of an existing club membership plan.",
  avalador_first_name:"First name of the existing sponsor member, NOT the new member.",
  avalador_last_name:"Surname of the existing sponsor member, NOT the new member.",
  avalador_member_number:"Exact number of the existing sponsor member; alternatively use sponsor name and surname.",
};
const memberPatch=strings(Object.keys(memberFields.shape),memberDescriptions);
const productPatch={
  ...strings(Object.keys(productFields.shape),{
    name:"Exact new product name as stated by the operator.",
    category:"Exact name of an existing club category.",
    stock:"Explicit initial quantity in the product unit, decimal with at most three places.",
    buy_price:"Explicit purchase price in decimal euros (not cents), at most two decimal places.",
    sell_price:"Explicit sale price in decimal euros (not cents), at most two decimal places.",
  }),
  destination:choice(["almacen","dispensario"],"Only if the operator specifies the initial location."),
  strain:choice(["indica","sativa","hibrida"],"Only if explicitly dictated and the real category supports this field."),
};
const define=(description:string,properties:Record<string,Property>,required:string[],build:Definition["build"],extra:Partial<Pick<Definition,"patch"|"wallet">>={}):Definition=>
  ({description,properties,required,build,...extra});
const draft=(intent:string,target:string|null,key:string)=>(args:Fields)=>({intent,target,[key]:args});

/** One source of truth for the model-visible tools AND their server-side routes.
 * The model NEVER constructs the legacy intent/target/envelope.
 * All compiled requests still go through existing ConversationProposal, authorization,
 * mounted form validation and explicit confirmation. No tool writes records here. */
const registry:Record<string,Definition>={
  snoop_open:define("Open an existing screen or an empty form. Does not create or save.",{section:choice(voiceDestinationNames,"Destination from the actual application routes.")},["section"],a=>({intent:"navigate",target:a.section})),
  snoop_draft_member:define("Fill one or more explicitly dictated fields of a NEW member form. Can open the form and populate it in the same call. Never saves.",memberPatch,[],draft("member","member_create","member"),{patch:true}),
  snoop_draft_product:define("Fill one or more fields of a NEW product form. Name alone is valid. Can open and fill in one call. Omit all unspoken values. Never saves.",productPatch,[],draft("product","product_create","product"),{patch:true}),
  snoop_draft_category:define("Enter the name of a NEW category, not assign an existing category to a product. Never saves.",{name:string("Exact new category name.")},["name"],draft("category","categories","product"),{patch:true}),
  snoop_draft_stock:define("Prepare an administrative inventory correction for on-screen human confirmation. Does not change inventory.",{name:string("Exact existing product name."),delta:string("Explicit signed quantity change, e.g. +2.50 or -1.25, not an absolute count.")},["name","delta"],draft("stock_draft","stock","stock_movement")),
  snoop_find_member:define("Search existing members by known name or number; never create a new member.",{query:string("Only the known name or member number.")},["query"],a=>({intent:"search",target:"members",query:a.query})),
  snoop_find_product:define("Open the product list filtered by the known name.",{query:string("Only the known product name.")},["query"],a=>({intent:"search",target:"products",query:a.query})),
  snoop_edit_member:define("Prepare explicitly requested changes on the currently selected existing member. Never saves.",strings(["first_name","last_name","birth_date","city","phone","email"],memberDescriptions),[],draft("member_edit",null,"member"),{patch:true}),
  snoop_member_section:define("Open a section of the selected existing member, without changing records.",{section:choice(["qr","history","discounts","renewal"],"Requested member section.")},["section"],a=>({intent:"member_section",target:null,query:a.section})),
  snoop_draft_cash:define("Prepare opening cash OR closing count with optional notes on the existing form. No payment or cash change.",strings(Object.keys(cashDraftFields.shape),{opening_cash:"Explicit opening amount in decimal euros.",closing_cash:"Explicit counted closing amount in decimal euros."}),[],draft("cash_draft","cash","cash"),{patch:true}),
  snoop_correct_surname:define("Replace the voice-owned surname on the active new-member form with all explicitly spelled letters.",{letters:{type:"array",items:{type:"string"},description:"Each element is exactly one clearly spoken letter."}},["letters"],a=>({intent:"member",target:"member_create",surname_spelling:a})),
  snoop_correct_email_dot:define("Remove exactly one mistaken dot before @ from the voice-owned email on the active new-member form. Use only if explicitly requested.",{},[],()=>({intent:"member",target:"member_create",email_correction:"remove_single_local_dot"})),
  snoop_decline_phone:define("Remember an explicit refusal of the optional phone field in the current member draft.",{},[],()=>({intent:"member",target:"member_create",declined:["phone"]})),
  snoop_review:define("Ask the operator to review the currently prepared form and confirm manually.",{},[],()=>({intent:"review",target:null})),
  snoop_stop:define("Stop listening when the operator explicitly asks.",{},[],()=>({intent:"stop",target:null})),
};
for(const kind of Object.keys(administrativeFormSchemas) as Array<keyof typeof administrativeFormSchemas>){
  registry["snoop_draft_"+kind]=define(
    "Prepare the existing "+kind+" form with only explicit fields. Never saves, sends, pays or grants privileges.",
    strings(Object.keys(administrativeFormSchemas[kind].shape),{price:"Decimal euros, not cents.",amount:"Decimal euros, not cents.",duration_days:"Explicit number of days.",percentage:"Explicit percentage, not basis points.",valid_from:"ISO date.",valid_until:"ISO date."}),
    [],a=>({intent:"administrative_draft",target:administrativeFormTargets[kind],form:{kind,fields:a}}),
    {patch:true,wallet:kind==="wallet_topup"},
  );
}
export function gervisActionTools(walletEnabled=false){
  return Object.entries(registry).filter(([,d])=>!d.wallet||walletEnabled).map(([name,d])=>({
    name,description:d.description,
    parameters:{type:"object",additionalProperties:false,properties:d.properties,required:d.required},
    defer_until_eot:true,
  }));
}
export function isGervisAction(name:unknown):name is string{
  return typeof name==="string"&&Object.hasOwn(registry,name);
}
type Problem={field:string;code:string};
type Compilation={ok:true;proposal:ConversationProposalValue}|{ok:false;fields:Problem[]};
const invalid=(field:string,code:string):Compilation=>({ok:false,fields:[{field,code}]});
export function compileGervisAction(name:string,args:unknown,walletEnabled=false,utterance=""):Compilation{
  if(!isGervisAction(name))return invalid("action","unsupported_action");
  const d=registry[name];
  if(d.wallet&&!walletEnabled)return invalid("action","feature_unavailable");
  if(!args||typeof args!=="object"||Array.isArray(args))return invalid("arguments","invalid_object");
  const input=args as Fields;
  if(Object.keys(input).some(k=>!Object.hasOwn(d.properties,k)))return invalid("arguments","unexpected_field");
  const values:Fields={};
  for(const [key,value] of Object.entries(input)){
    // An unused optional parameter is not a request to erase a field.
    if(!d.required.includes(key)&&(value===null||value===undefined||(typeof value==="string"&&!value.trim())))continue;
    values[key]=value;
  }
  for(const key of d.required)if(!Object.hasOwn(values,key)||values[key]===null||values[key]===undefined||(typeof values[key]==="string"&&!(values[key] as string).trim()))return invalid(key,"required");
  if(d.patch&&!Object.keys(values).length)return invalid("arguments","no_fields_to_apply");
  // The old proposal adapter remains the ONLY numeric normalization and strict validator.
  const proposal=normalizeGervisProposal(d.build(values),utterance);
  const fields=gervisProposalProblems(proposal,utterance);
  return fields.length?{ok:false,fields}:{ok:true,proposal:ConversationProposal.parse(proposal)};
}
export function gervisActionGuide(walletEnabled=false){
  return gervisActionTools(walletEnabled).map(t=>t.name+": "+t.description).join("\n");
}
