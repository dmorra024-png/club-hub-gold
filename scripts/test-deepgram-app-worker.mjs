import assert from "node:assert/strict";
import { build } from "esbuild";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { readdir } from "node:fs/promises";
const databaseMode = process.argv.includes("--database");
const registryMode = process.argv.includes("--registry") || databaseMode;
const executionMode = process.argv.includes("--execution") || registryMode;
const compiled = process.argv.includes("--compiled");
const closeRetryOnly = process.argv.includes("--close-retry");
const noThinking = process.argv.includes("--no-thinking");
const gervisMode = process.argv.includes("--gervis");
const measureSession = process.argv.includes("--measure-session");
const measureIdle = process.argv.includes("--measure-idle");
if ((measureSession || measureIdle) && (!gervisMode || measureSession && (measureIdle || closeRetryOnly || noThinking)))
  throw Error("Use --gervis with either --measure-session alone or --measure-idle [--close-retry]");
const conversationTurns = gervisMode || noThinking ? 20 : closeRetryOnly ? 2 : 8;
const require = createRequire(import.meta.url),
  { Miniflare, convertV4MiniflareOptions } = require(
    require.resolve("miniflare", { paths: [require.resolve("wrangler")] }),
  );
const bundled = await build({
  entryPoints: ["src/lib/deepgram-app-gateway.ts"],
  bundle: true,
  write: false,
  format: "esm",
  platform: "browser",
  // Production already uses nodejs_compat; resolve built-ins in Workerd itself.
  external: ["node:*"],
  target: "es2022",
});
const script =
  bundled.outputFiles[0].text +
  '\nexport default{async fetch(req,env,ctx){req.waitUntil=ctx.waitUntil.bind(ctx);return await deepgramAppSocket(req,req.headers.get("x-test-wrong-project")?{...env,SUPABASE_URL:"https://other-project.example.invalid"}:env)??new Response("normal app");}}';
const uid = "00000000-0000-4000-8000-000000000001",
  club = "10000000-0000-4000-8000-000000000001";
const sqlDb = databaseMode
  ? await (await import("../tests/helpers/voice-execution-db.mjs")).voiceExecutionDatabase(club)
  : null;
if (sqlDb)
  await sqlDb.query("update public.product_categories set name='Synthetic category' where id=$1", [
    "00000000-0000-4000-8000-000000000201",
  ]);
const sqlActor = async (sql, args = []) =>
  sqlDb.transaction(async (tx) => {
    await tx.exec("SET LOCAL ROLE authenticated");
    await tx.query("select set_config('request.jwt.claim.sub',$1,true)", [uid]);
    return tx.query(sql, args);
  });
const bindings = {
  SNOOP_VOICE_EXECUTION_PILOT_ENABLED: executionMode ? "true" : "false",
  GERVIS_SNOOP_EXPERIMENTAL: gervisMode ? "true" : "false",
  SNOOP_GERVIS_ORIGIN: "https://gervis-test.invalid",
  DEEPGRAM_API_KEY: "test-provider-only",
  SNOOP_DEEPGRAM_PILOT_ENABLED: "true",
  SNOOP_DEEPGRAM_PILOT_USER_ID: uid,
  SNOOP_DEEPGRAM_PILOT_CLUB_ID: club,
  SUPABASE_URL: "https://bnwanxbmprbymbutoths.supabase.co",
  SUPABASE_PUBLISHABLE_KEY: "synthetic-public-key",
  SUPABASE_SERVICE_ROLE_KEY: "sb_secret_synthetic-meter",
  SNOOP_RESOURCE_NAMESPACE: "snoop-pilot",
};
const fake = `let providerCalls=0,authCalls=0,forbiddenCalls=0,tools=0,closeAttempts=0;const meterLog=[],closeDurations=[],cashResponses=[],tables=[];let executionWrites=0,lastExpenseReference,lastCategoryReference,lastProductReference;const executionRecords=new Map();export default{async fetch(req,env){const u=new URL(req.url),token=req.headers.get('Authorization')||'';
 if(u.hostname==='metrics.invalid')return Response.json({meterLog,providerCalls,authCalls,forbiddenCalls,tools,closeAttempts,closeDurations,cashResponses,tables,executionWrites});
 if(u.hostname==='bnwanxbmprbymbutoths.supabase.co'){
  if(u.pathname==='/rest/v1/rpc/snoop_voice_usage'){
   if(req.headers.get('apikey')!=='sb_secret_synthetic-meter'||req.method!=='POST')throw Error('Meter credential scope');
   const p=await req.json();if(p.p_actor!=='${uid}'||p.p_club!=='${club}')throw Error('Meter identity');
   meterLog.push([p.p_operation,p.p_sequence,p.p_connected_ms]);
   if(p.p_operation==='close'){closeAttempts++;closeDurations.push(p.p_connected_ms);if(closeAttempts===1)return Response.json({message:'synthetic transient close failure'},{status:503});}
   return Response.json({session:p.p_id,sequence:p.p_sequence,state:p.p_operation==='close'?'closed':'active',leaseUntil:new Date(Date.now()+30000).toISOString(),reservedSeconds:30*(p.p_sequence+1),remainingSeconds:3500,monthlySeconds:3600,connectedMs:p.p_connected_ms,estimatedMicrousd:null,billedCostVerified:false});
  }
  if(u.pathname==='/rest/v1/rpc/snoop_voice_command'){
   ${databaseMode ? "return env.SQL.fetch(req);" : ""}
   if(token!=='Bearer synthetic.authorized.token')throw Error('Execution identity');
   const body=await req.json();let value=executionRecords.get(body.p_request);
   if(body.p_operation==='prepare'){value={id:body.p_request,status:'confirmation_required',action:body.p_action,summary:body.p_action==='access_control.set'?{label:'Control',enabled:body.p_arguments.enabled}:{label:'Category',name:body.p_arguments.name,archived:body.p_arguments.archived,id:body.p_arguments.id},result:null,token:'${uid}'};executionRecords.set(body.p_request,value);}
   if(!value)return new Response('missing',{status:404});
   if(body.p_operation==='cancel'){if(body.p_token!=='${uid}'||value.status==='completed')throw Error('Invalid cancellation');value={...value,status:'cancelled',token:null};executionRecords.set(body.p_request,value);}
   if(body.p_operation==='confirm'){if(value.status==='cancelled')throw Error('Cancelled');if(body.p_token!=='${uid}')throw Error('Confirmation token');if(value.status!=='completed'){executionWrites++;value={...value,status:'completed',result:value.action==='access_control.set'?{enabled:value.summary.enabled}:{id:value.summary.id,name:value.summary.name,archived:value.summary.archived},token:null};executionRecords.set(body.p_request,value);}}
   return Response.json(value);
  }
  if(u.pathname==='/rest/v1/product_categories'&&u.searchParams.get('select')==='id,name,archived'){
    ${databaseMode ? "return env.SQL.fetch(req);" : ""}
    if(token!=='Bearer synthetic.authorized.token'||u.searchParams.get('club_id')!=='eq.${club}'||u.searchParams.get('limit')!=='7')throw Error('Registry read scope');
    return Response.json([{id:'00000000-0000-4000-8000-000000000201',name:'Synthetic category',archived:false}]);
  }
  if(${gervisMode}&&req.method==='HEAD'&&u.pathname==='/rest/v1/members'){
    if(token!=='Bearer synthetic.authorized.token'||u.searchParams.get('club_id')!=='eq.${club}'||req.headers.get('prefer')!=='count=exact'||u.searchParams.getAll('created_at').length!==2)throw Error('Missing activity scope');
    return new Response(null,{headers:{'content-range':'0-13/14'}});
  }
  authCalls++;tables.push(u.pathname);if(token.includes('revoked'))return new Response('denied',{status:401});
  if(u.pathname==='/auth/v1/user')return Response.json({id:token.includes('otheruser')?'00000000-0000-4000-8000-000000000002':'${uid}'});
  if(u.pathname==='/rest/v1/rpc/snoop_access_context')return Response.json({role:token.includes('staff')?'collaborator':'admin',status:'active',clubId:token.includes('otherclub')?'other-club':'${club}',permissions:['manage_members','manage_products','use_cash','view_reports']});
  if(['/rest/v1/products','/rest/v1/product_categories'].includes(u.pathname)&&req.method==='GET'&&u.searchParams.get('select')==='name'&&u.searchParams.get('club_id')==='eq.${club}'){if(u.searchParams.has('name')){if(u.searchParams.get('name')!=='ilike.%Flores Especial%'||u.searchParams.get('limit')!=='7')throw Error('Unbounded catalog lookup');return Response.json([{name:'Flores Especial'}]);}return Response.json([{name:u.pathname.endsWith('/products')?'Amnesia Haze':'Flores'}]);}
  if(u.pathname==='/rest/v1/rpc/is_current_user_club_admin'&&req.method==='POST')return Response.json(true);
  if(['/rest/v1/orders','/rest/v1/membership_receipts','/rest/v1/cash_sessions','/rest/v1/financial_order_reversals','/rest/v1/financial_order_refunds','/rest/v1/profiles'].includes(u.pathname)&&req.method==='GET'){
   if(!token.includes('authorized'))throw Error('Cash requires user JWT');
   if(!u.pathname.endsWith('/profiles')&&u.searchParams.get('club_id')!=='eq.${club}')throw Error('Cash club filter');
   if(${gervisMode}&&u.pathname.endsWith('/cash_sessions')&&String(u.searchParams.get('opened_at')).includes('2026-10-25'))return Response.json([{id:'00000000-0000-4000-8000-000000000501',user_id:'${uid}',club_id:'${club}',opened_at:'2026-10-25T09:00:00Z',closed_at:'2026-10-25T17:00:00Z',closed_by:'${uid}',opening_cash_cents:5000,closing_cash_cents:5000,status:'closed'}]);
   if(${gervisMode}&&u.pathname.endsWith('/profiles'))return Response.json([{id:'${uid}',full_name:'Synthetic operator'}]);
   return Response.json([]);
  }
  forbiddenCalls++;return new Response('unexpected data request',{status:403});
 }
 if(['www.wikidata.org','commons.wikimedia.org','html.duckduckgo.com','www.leafly.com','www.strainpedia.com','seedfinder.eu','www.allbud.com','www.wikileaf.com'].includes(u.hostname)){
  if(token||req.headers.get('apikey'))throw Error('Credentials leaked to public source');
  if(u.hostname==='www.wikidata.org')throw Error('Retired source must not receive requests');
  if(u.hostname==='www.leafly.com'&&u.pathname==='/robots.txt')return new Response('User-agent: *'+String.fromCharCode(10)+'Allow: /strains/');
  if(u.hostname==='www.leafly.com'&&u.pathname==='/strains/amnesia-haze')
    return new Response('<title>Amnesia Haze | Leafly</title><meta name="description" content="This is a synthetic verified informational text about the requested Amnesia Haze cultivar.">');
  if(u.hostname==='commons.wikimedia.org')return Response.json({});
  if(u.pathname==='/robots.txt')return new Response('User-agent: *'+String.fromCharCode(10)+'Disallow: /');
  return new Response('');
 }
 if(u.hostname==='agent.deepgram.com'&&u.pathname==='/v1/agent/converse'){
  providerCalls++;if(token!=='Token test-provider-only')return new Response('bad key',{status:401});
  const p=new WebSocketPair();p[1].binaryType='arraybuffer';p[1].accept();let count=0;
  p[1].addEventListener('message',e=>{if(typeof e.data==='string'){
   const m=JSON.parse(e.data);
   if(m.type==='Settings'){
    const r=m.agent.listen.provider,s=JSON.stringify(m);if(m.agent.think.provider.model!=='${gervisMode ? "gpt-4.1-mini" : "gpt-4o-mini"}'||JSON.stringify(r.language_hints)!==JSON.stringify(${gervisMode ? "['it','es','en']" : "['it']"})||r.eot_threshold!==.85||r.eot_timeout_ms!==5000||!r.keyterms.includes('Amnesia Haze')||!r.keyterms.includes('Flores')||s.includes('${uid}')||s.includes('${club}')||s.includes('synthetic.authorized.token'))throw Error('Provider scope leaked');
    p[1].send(JSON.stringify({type:'SettingsApplied'}));
   }
   if(m.type==='FunctionCallResponse'){const r=JSON.parse(m.content);
    if(${gervisMode}&&m.id==='activity-summary'){
      if(!r.ok||r.status!=='read'||r.persisted!==false||r.summary.metric!=='new_members'||r.summary.count!==14||r.summary.scope!=='club'||r.summary.from!==r.summary.to)throw Error('Bad activity count');
      tools++;p[1].send(JSON.stringify({type:'AgentStartedSpeaking'}));p[1].send(new ArrayBuffer(2400));p[1].send(JSON.stringify({type:'AgentAudioDone'}));return;
    }
    if(${gervisMode}&&m.id==='literal-conflict'){if(r.ok!==false||r.error_kind!=='format'||!r.fields.some(x=>x.field==='member.email'&&x.code==='literal_transcript_mismatch'))throw Error('Invented punctuation was accepted');tools++;p[1].send(JSON.stringify({type:'AgentStartedSpeaking'}));p[1].send(new ArrayBuffer(2400));p[1].send(JSON.stringify({type:'AgentAudioDone'}));return;}
    if(${gervisMode}&&['period-invalid','opener-invalid'].includes(m.id)){if(r.ok!==false||r.error_kind!=='format'||r.persisted!==false||!r.fields.length)throw Error('Read format feedback missing');tools++;p[1].send(JSON.stringify({type:'AgentStartedSpeaking'}));p[1].send(new ArrayBuffer(2400));p[1].send(JSON.stringify({type:'AgentAudioDone'}));return;}
    if(${gervisMode}&&m.name==='snoop_cash_openers_today'){if(!r.ok||r.day!=='2026-10-25'||r.scope!=='club'||r.opened.length!==1||r.opened[0].operator!=='Synthetic operator'||r.opened[0].at!=='2026-10-25T09:00:00.000Z'||r.persisted!==false)throw Error('Historical opener not verified');tools++;p[1].send(JSON.stringify({type:'AgentStartedSpeaking'}));p[1].send(new ArrayBuffer(2400));p[1].send(JSON.stringify({type:'AgentAudioDone'}));return;}
    if(${gervisMode}&&m.name==='snoop_cash_period'){if(!r.ok||r.persisted!==false||r.measurement!=='recorded_receipts'||Date.parse(r.to)-Date.parse(r.from)!==6*86400000||r.euros!=='0.00')throw Error('Expected one verified seven-day report');tools++;p[1].send(JSON.stringify({type:'AgentStartedSpeaking'}));p[1].send(new ArrayBuffer(2400));p[1].send(JSON.stringify({type:'AgentAudioDone'}));return;}
    if(${gervisMode}&&(m.name==='snoop_open'||m.name.startsWith('snoop_draft_'))){const rejected=count===5; if(r.persisted!==false||r.ok===rejected|| (rejected ? r.code!=='FORM_NOT_APPLIED'||!r.next_step.includes('Do NOT claim') : count===1 ? r.status!=='opened' : r.status!=='prepared'))throw Error('Incorrect Gervis receipt or recovery');tools++;p[1].send(JSON.stringify({type:'AgentStartedSpeaking'}));p[1].send(new ArrayBuffer(2400));p[1].send(JSON.stringify({type:'AgentAudioDone'}));return;}
    if(m.name==='snoop_execution_status'){if(r.status!=='cancelled'||r.persisted!==false||r.readOnly!==true)throw Error('False completion after cancellation');tools++;return;}
    if(m.name==='snoop_cancel_pending'){if(r.status!=='cancel_confirmation_requested')throw Error('Cancel preparation');tools++;return;}
    if(m.name==='snoop_execute'&&r.status==='cancelled'){if(r.persisted!==false)throw Error('Cancelled operation was applied');tools++;p[1].send(JSON.stringify({type:'AgentStartedSpeaking'}));p[1].send(new ArrayBuffer(2400));return;}
    if(m.name==='snoop_records_search'){if(!r.ok||r.references.length!==1||m.content.includes('FORBIDDEN_MEMBER'))throw Error('Registry privacy');tools++;p[1].send(JSON.stringify({type:'FunctionCallRequest',functions:[{id:'registry-'+count,name:'snoop_execute',client_side:true,arguments:JSON.stringify({action:'category.update',arguments:{id:r.references[0].ref,name:'Updated category',archived:true}})}]}));return;}
    if(m.name==='snoop_execute'&&r.action==='finance.expense.create')lastExpenseReference=r.reference;
    if(m.name==='snoop_execute'&&r.action==='category.create')lastCategoryReference=r.reference;
    if(m.name==='snoop_execute'&&r.action==='product.create')lastProductReference=r.reference;
    if(m.name==='snoop_access_control'||m.name==='snoop_execute'){if(!r.ok||r.status!=='completed'||r.persisted!==true||m.content.includes('${uid}'))throw Error('Unverified execution outcome');tools++;p[1].send(JSON.stringify({type:'AgentStartedSpeaking'}));p[1].send(new ArrayBuffer(2400));p[1].send(JSON.stringify({type:'AgentAudioDone'}));return;}
    if(m.name==='snoop_catalog_search'){if(!r.ok||r.persisted!==false||r.matches.length!==1||r.matches[0]!=='Flores Especial')throw Error('Catalog lookup result');tools++;p[1].send(JSON.stringify({type:'FunctionCallRequest',functions:[{id:'catalog-draft-'+count,name:'snoop_propose',client_side:true,arguments:JSON.stringify({intent:'product',target:'product_create',member:{},product:{name:'Synthetic',category:'Flores Especial'},query:null,declined:[],question:'',asking:null})}]}));return;}
if(m.name==='snoop_cash_day')cashResponses.push({ok:r.ok,code:r.code,status:r.status,summary:r.summary});if(r.ok!==true||r.persisted!==false)throw Error('Unsafe tool result');if(m.name==='snoop_cash_day'){if(r.status!=='read'||r.summary.day!=='2026-10-25'||(${gervisMode} ? r.summary.euros!=='0.00' : r.summary.cents!==0)||r.summary.scope!=='club')throw Error('Cash day mismatch');}else if(m.name==='snoop_cash_period'){if(r.from!=='2026-10-24'||r.to!=='2026-10-25'||r.cents!==0||r.measurement!=='recorded_receipts')throw Error('Period result mismatch');}else if(m.name==='snoop_genetics_information'){if(!r.verified||r.sources.length!==1||r.sources[0]!=='https://www.leafly.com/strains/amnesia-haze')throw Error('Botanical source missing');}else if(r.requiresConfirmation!==true&&!(m.name==='snoop_propose'&&count===1&&${gervisMode}))throw Error('Missing manual confirmation');tools++;p[1].send(JSON.stringify({type:'AgentStartedSpeaking'}));p[1].send(new ArrayBuffer(2400));p[1].send(JSON.stringify({type:'AgentAudioDone'}));}
  }else{
   if(e.data.byteLength!==4800)throw Error('Not binary PCM');count++;
   if(${gervisMode}&&new Uint8Array(e.data)[0]>=21&&new Uint8Array(e.data)[0]<=31){
    const c=new Uint8Array(e.data)[0];
    const cases={
     21:['dni-format','snoop_draft_member',{dni_number:'12 345 678-z'},'El DNI es doce tres cuatro cinco seis siete ocho zeta'],
     22:['literal-conflict','snoop_draft_member',{email:'ana.prueba@example.test'},'El correo es anaprueba@example.test'],
     23:['literal-corrected','snoop_draft_member',{email:'anaprueba@example.test'},'No, el correcto es anaprueba@example.test'],
     24:['stock-format','snoop_draft_stock',{name:'Synthetic item',delta:'−2,50'},'Quita dos coma cincuenta del stock de Synthetic item'],
     25:['product-format','snoop_draft_product',{name:'Synthetic item',stock:2.5,buy_price:'3,50 €',sell_price:7,destination:'Almacén'},'Prepara un producto nuevo con esos datos'],
     26:['opener-date','snoop_cash_openers_today',{day:'2026-10-25'},'¿Quién estaba a cargo de abrir la caja ese día?'],
     27:['period-relative','snoop_cash_period',{last_days:7},'¿Cómo nos ha ido estos últimos siete días?'],
     28:['period-invalid','snoop_cash_period',{last_days:'7'},'Consulta los últimos siete días'],
     29:['opener-invalid','snoop_cash_openers_today',{day:'2026-02-30'},'Consulta la apertura de ese día'],
     30:['period-repaired','snoop_cash_period',{last_days:7},'Sí, siete días'],
     31:['activity-summary','snoop_activity_summary',{metric:'new_members',last_days:1},'Quanti soci abbiamo registrato oggi?']
    };
    const [id,name,args,utterance]=cases[c];
    p[1].send(JSON.stringify({type:'UserStartedSpeaking'}));
    p[1].send(JSON.stringify({type:'ConversationText',role:'user',content:utterance}));
    p[1].send(JSON.stringify({type:'AgentThinking'}));
    p[1].send(JSON.stringify({type:'FunctionCallRequest',functions:[{id,name,client_side:true,arguments:JSON.stringify(args)}]}));
    return;
   }
   if([11,12,13].includes(new Uint8Array(e.data)[0])){const code=new Uint8Array(e.data)[0];const proposal=code===11?{action:'category.create',arguments:{name:'Synthetic office supplies',unit_type:'unit',is_smokeable:false}}:code===12?{action:'product.create',arguments:{name:'Synthetic Binder',category_id:lastCategoryReference,destination:'almacen',buy_price_cents:420,sell_price_cents:1250,strain:null,notes:'Synthetic test fixture',description:'Office supplies'}}:{action:'product.update',arguments:{id:lastProductReference,sell_price_cents:1350}};p[1].send(JSON.stringify({type:'UserStartedSpeaking'}));p[1].send(JSON.stringify({type:'FunctionCallRequest',functions:[{id:'catalog-execution-'+count,name:'snoop_execute',client_side:true,arguments:JSON.stringify(proposal)}]}));return;}
   if(new Uint8Array(e.data)[0]===9||new Uint8Array(e.data)[0]===10){const cancel=new Uint8Array(e.data)[0]===10;p[1].send(JSON.stringify({type:'UserStartedSpeaking'}));p[1].send(JSON.stringify({type:'FunctionCallRequest',functions:[{id:'finance-'+count,name:'snoop_execute',client_side:true,arguments:JSON.stringify(cancel?{action:'finance.expense.cancel',arguments:{id:lastExpenseReference,reason:'Synthetic duplicate expense correction'}}:{action:'finance.expense.create',arguments:{supplier_id:null,category:'suministros',description:'Synthetic electricity accrual',amount_cents:12500,payment_method:'pendiente'}})}]}));return;}
   if(new Uint8Array(e.data)[0]===8){p[1].send(JSON.stringify({type:'UserStartedSpeaking'}));p[1].send(JSON.stringify({type:'FunctionCallRequest',functions:[{id:'status-'+count,name:'snoop_execution_status',client_side:true,arguments:'{}'}]}));return;}
   if(new Uint8Array(e.data)[0]===7){p[1].send(JSON.stringify({type:'UserStartedSpeaking'}));p[1].send(JSON.stringify({type:'FunctionCallRequest',functions:[{id:'cancel-'+count,name:'snoop_cancel_pending',client_side:true,arguments:'{}'}]}));return;}
   if(new Uint8Array(e.data)[0]===6){p[1].send(JSON.stringify({type:'UserStartedSpeaking'}));p[1].send(JSON.stringify({type:'FunctionCallRequest',functions:[{id:'records-'+count,name:'snoop_records_search',client_side:true,arguments:JSON.stringify({kind:'categories',query:'${databaseMode ? "" : "Synthetic"}'})}]}));return;}
   if(new Uint8Array(e.data)[0]===5){p[1].send(JSON.stringify({type:'UserStartedSpeaking'}));p[1].send(JSON.stringify({type:'FunctionCallRequest',functions:[{id:'execute-'+count,name:'snoop_access_control',client_side:true,arguments:JSON.stringify({enabled:false})}]}));return;}
   if([3,4].includes(new Uint8Array(e.data)[0])){const period=new Uint8Array(e.data)[0]===3;p[1].send(JSON.stringify({type:'UserStartedSpeaking'}));p[1].send(JSON.stringify({type:'FunctionCallRequest',functions:[{id:'read-'+count,name:period?'snoop_cash_period':'snoop_genetics_information',client_side:true,arguments:JSON.stringify(period?{from:'2026-10-24',to:'2026-10-25'}:{name:'Amnesia Haze'})}]}));return;}
   if(new Uint8Array(e.data)[0]===2){p[1].send(JSON.stringify({type:'UserStartedSpeaking'}));p[1].send(JSON.stringify({type:'FunctionCallRequest',functions:[{id:'catalog-'+count,name:'snoop_catalog_search',client_side:true,arguments:JSON.stringify({kind:'categories',query:'Flores Especial'})}]}));return;}
   if(new Uint8Array(e.data)[0]===1){p[1].send(JSON.stringify({type:'UserStartedSpeaking'}));p[1].send(JSON.stringify({type:'FunctionCallRequest',functions:[{id:'cash-'+count,name:'snoop_cash_day',client_side:true,arguments:JSON.stringify({day:'2026-10-25'})}]}));return;}
   p[1].send(JSON.stringify({type:'UserStartedSpeaking'}));p[1].send(JSON.stringify({type:'ConversationText',role:'user',content:${gervisMode ? "count===1?'Snoop, quiero crear un socio':count===2?'Añade la ciudad Palma al formulario':count===3?'Se llama Ana':count===4?'El apellido es Prueba':count===5?'El correo es ana punto prueba arroba example punto test':count===6?'Corrige el correo, ana prueba arroba example punto test':count===7?'El teléfono es el número de prueba':count===8?'La fecha de nacimiento es el uno de enero de 1990':'Continúa con la ficha, cambia la ciudad'" : "'Synthetic administrative draft'"}}));${noThinking ? "" : "p[1].send(JSON.stringify({type:'AgentThinking'}));"}p[1].send(JSON.stringify({type:'FunctionCallRequest',functions:[{id:'draft-'+count,name:${gervisMode}?count===1?'snoop_open':'snoop_draft_member':'snoop_propose',client_side:true,arguments:JSON.stringify(${gervisMode ? "count===1?{section:'member_create'}:count===2?{city:'Palma'}:count===3?{first_name:'Ana'}:count===4?{last_name:'Prueba'}:count===5?{email:'ana.prueba@example.test'}:count===6?{email:'anaprueba@example.test'}:count===7?{phone:'+34000000000'}:count===8?{birth_date:'1990-01-01'}:{city:count%2===0?'Palma':'Inca'}" : "{intent:'member',target:'member_create',member:count===1?{first_name:'Ana',last_name:'Prueba'}:{city:'Palma'},product:{},query:null,declined:[],question:'',asking:null}"})}]}));
  }});return new Response(null,{status:101,webSocket:p[0]});
 }
 forbiddenCalls++;return new Response('unexpected network request',{status:403});
}}`;
const compiledFiles = compiled
  ? [
      "index.mjs",
      ...(await readdir(".output/server", { recursive: true })).filter(
        (n) => n.endsWith(".mjs") && n !== "index.mjs",
      ),
    ]
  : [];
const sqlService = async (req) => {
  const url = new URL(req.url);
  if (
    url.hostname === "bnwanxbmprbymbutoths.supabase.co" &&
    url.pathname === "/rest/v1/rpc/snoop_voice_command"
  ) {
    assert.equal(req.headers.get("authorization"), "Bearer synthetic.authorized.token");
    const body = await req.json();
    try {
      const r = await sqlActor("select public.snoop_voice_command($1,$2,$3,$4,$5,$6) value", [
        body.p_request,
        body.p_operation,
        body.p_action,
        body.p_arguments,
        body.p_token,
        body.p_receipt_confirmed === true,
      ]);
      return Response.json(r.rows[0].value);
    } catch (error) {
      return Response.json(
        { code: error.code, message: "Isolated SQL rejected command" },
        { status: 400 },
      );
    }
  }
  if (
    url.hostname === "bnwanxbmprbymbutoths.supabase.co" &&
    url.pathname === "/rest/v1/product_categories" &&
    url.searchParams.get("select") === "id,name,archived"
  ) {
    assert.equal(req.headers.get("authorization"), "Bearer synthetic.authorized.token");
    assert.equal(url.searchParams.get("club_id"), "eq." + club);
    return Response.json(
      (
        await sqlActor(
          "select id,name,archived from public.product_categories where club_id=$1 order by id limit 7",
          [club],
        )
      ).rows,
    );
  }
  return new Response("Unexpected isolated SQL bridge request", { status: 403 });
};
const mf = new Miniflare(
  convertV4MiniflareOptions({
    workers: [
      {
        name: "app",
        modules: true,
        ...(compiled
          ? {
              modulesRoot: resolve(".output/server"),
              modules: compiledFiles.map((path) => ({
                type: "ESModule",
                path: resolve(".output/server", path),
              })),
            }
          : { script }),
        compatibilityFlags: ["nodejs_compat"],
        compatibilityDate: "2026-11-05",
        bindings,
        outboundService: "fake",
      },
      {
        name: "wrong-config",
        modules: true,
        script,
        compatibilityDate: "2026-11-05",
        bindings: { ...bindings, SUPABASE_URL: "https://other-project.example.invalid" },
        outboundService: "fake",
      },
      {
        name: "fake",
        modules: true,
        script: fake,
        compatibilityDate: "2026-11-05",
        ...(databaseMode ? { serviceBindings: { SQL: sqlService } } : {}),
      },
    ],
  }),
);
const base = gervisMode
  ? "https://gervis-test.invalid"
  : "https://snoop-pilot.dmorra024.workers.dev";
async function socket(token, wrongConfig = false, autoAck = true) {
  const r = await mf.dispatchFetch(base + "/api/snoop-deepgram/socket", {
    headers: {
      Origin: base,
      Upgrade: "websocket",
      ...(wrongConfig ? { "x-test-wrong-project": "true" } : {}),
    },
  });
  assert.equal(r.status, 101);
  const ws = r.webSocket;
  ws.binaryType = "arraybuffer";
  ws.accept();
  const events = [];
  ws.addEventListener("message", (e) => {
    const m =
      typeof e.data === "string" ? JSON.parse(e.data) : { type: "Audio", size: e.data.byteLength };
    events.push(m);
    if (autoAck && m.type === "AppProposal" && m.result.ok)
      ws.send(
        JSON.stringify({
          type: "AppActionResult",
          id: m.id,
          status: gervisMode && m.id === "draft-5" ? "rejected" : "prepared",
          applied: gervisMode && m.id !== "draft-5" ? [...Object.keys(m.result.proposal.member), ...Object.keys(m.result.proposal.product)] : [],
          skipped: [],
          code: gervisMode && m.id === "draft-5" ? "FORM_NOT_APPLIED" : "OK",
        }),
      );
  });
  ws.send(
    JSON.stringify({
      type: "AppStart",
      token,
      language: "it",
      sampleRate: 24000,
      consent: true,
      synthetic: true,
    }),
  );
  return {
    ws,
    events,
    acknowledge: () => {
      autoAck = true;
    },
  };
}
async function until(test, ms = 4000) {
  const end = Date.now() + ms;
  while (!test() && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
  assert(test(), "worker condition timed out");
}
try {
  const stats = async () => {
    const data = await (await (await mf.getWorker("fake")).fetch("https://metrics.invalid")).json();
    if (sqlDb)
      data.executionWrites = Number(
        (
          await sqlDb.query(
            "select count(*)::int n from public.snoop_voice_executions where completed_at is not null",
          )
        ).rows[0].n,
      );
    return data;
  };
  for (const scenario of ["staff", "otheruser", "otherclub", "revoked"]) {
    const s = await socket("synthetic." + scenario + ".token");
    await until(() => s.events.some((e) => e.type === "AppClosed"));
    assert(!s.events.some((e) => e.type === "AppReady"));
    s.ws.close();
  }
  assert.equal((await stats()).providerCalls, 0);
  if (!compiled) {
    const wrong = await socket("synthetic.authorized.token", true);
    await until(() => wrong.events.some((e) => e.type === "AppClosed"));
    assert(wrong.events.some((e) => e.code === "AUTH_CONFIG"));
    wrong.ws.close();
    assert.equal((await stats()).providerCalls, 0);
  }
  const s = await socket("synthetic.authorized.token", false, false);
  await until(() => s.events.some((e) => e.type === "AppReady"));
  s.ws.send(new ArrayBuffer(4800));
  await until(() => s.events.some((e) => e.type === "AppProposal" && e.result.ok));
  assert.equal(
    (await stats()).tools,
    0,
    "provider must not hear success before UI acknowledgement",
  );
  const first = s.events.find((e) => e.type === "AppProposal" && e.result.ok);
  if (gervisMode) {
    assert.equal(first.result.proposal.intent, "navigate");
    assert.equal(first.result.proposal.target, "member_create");
    assert.equal(s.events.filter(e => e.type === "AppProposal").length, 1,
      "no competing legacy shortcut on a natural Gervis utterance");
  }
  const receipt = JSON.stringify({
    type: "AppActionResult",
    id: first.id,
    status: gervisMode ? "opened" : "prepared",
    applied: gervisMode ? [] : ["first_name", "last_name"],
    skipped: [],
    code: "OK",
  });
  s.ws.send(receipt);
  s.ws.send(receipt);
  s.acknowledge();
  await until(() => s.events.some((e) => e.type === "Audio"));
  assert(
    s.events.some((e) => e.type === "AgentStartedSpeaking"),
    "new audio turn signal must reach the browser",
  );
  const concurrent = await socket("synthetic.authorized.token");
  await until(() => concurrent.events.some((e) => e.type === "AppClosed"));
  assert(concurrent.events.some((e) => e.code === "SESSION_LIMIT"));
  concurrent.ws.close();
  assert.equal((await stats()).providerCalls, 1);
  for (let turn = 0; turn < conversationTurns - 1; turn++) {
    // Nineteen full, unaccelerated 16-second gaps cross the five-minute boundary.
    await new Promise((r) => setTimeout(r, measureSession ? 16000 : closeRetryOnly || noThinking ? 20 : 14000));
    if (gervisMode) await until(() => s.events.filter(e => e.type === "Audio").length >= turn + 1);
    assert(
      !s.events.some((e) => e.type === "AppClosed"),
      "continuous conversation must survive beyond 90 seconds",
    );
    s.ws.send(new ArrayBuffer(4800));
    await until(
      () => s.events.filter((e) => e.type === "AppProposal" && e.result.ok).length === turn + 2,
    );
  }
  if (gervisMode) {
    // Exercise the same gateway over 20 synthetic turns, including a rejected
    // UI receipt followed by successful recovery. The provider and form receipts
    // are scripted: this does not prove live speech comprehension.
    const proposals = s.events.filter(e => e.type === "AppProposal" && e.result.ok);
    assert.equal(proposals.length, 20, "one proposal per natural conversation turn");
    assert.equal(proposals[0].result.proposal.intent, "navigate");
    assert.equal(proposals[0].result.proposal.target, "member_create");
    assert.equal(proposals[1].result.proposal.intent, "member");
    assert.equal(proposals[1].result.proposal.member.city, "Palma");
    assert(!s.events.some(e => e.type === "AppClosed"), "Gervis stays active after 20 commands and a rejected form receipt");
    await until(() => (s.events.filter(e => e.type === "Audio")).length >= 20);
    assert.equal((await stats()).tools, 20);
    // Same gateway, same session: actual transport normalization, rejection,
    // successful retry, and read-only reports without any page navigation.
    const extra = async (code) => {
      const previous = s.events.filter(e=>e.type==="Audio").length;
      const frame = new Uint8Array(4800); frame[0]=code; s.ws.send(frame.buffer);
      await until(()=>s.events.filter(e=>e.type==="Audio").length===previous+1,12000);
      assert(!s.events.some(e=>e.type==="AppClosed"),"Gervis must remain active after every tool outcome");
    };
    await extra(21);
    assert.equal(s.events.find(e=>e.id==="dni-format").result.proposal.member.dni_number,"12345678Z");
    await extra(22);
    assert.equal(s.events.find(e=>e.id==="literal-conflict").result.ok,false);
    await extra(23);
    assert.equal(s.events.find(e=>e.id==="literal-corrected").result.proposal.member.email,"anaprueba@example.test");
    await extra(24);
    assert.equal(s.events.find(e=>e.id==="stock-format").result.proposal.stock_movement.delta,"-2.50");
    await extra(25);
    assert.deepEqual(s.events.find(e=>e.id==="product-format").result.proposal.product,{name:"Synthetic item",stock:"2.5",buy_price:"3.50",sell_price:"7",destination:"almacen"});
    const beforeReads=s.events.filter(e=>e.type==="AppProposal").length;
    await extra(26);
    await extra(27);
    await extra(28);
    await extra(29);
    await extra(30);
    const dayFrame = new Uint8Array(4800); dayFrame[0]=1;
    s.ws.send(dayFrame.buffer);
    await until(()=>s.events.some(e=>e.type==="AppCashResult"&&e.summary.day==="2026-10-25"),12000);
    await until(()=>s.events.filter(e=>e.type==="Audio").length===31,12000);
    assert.equal(s.events.filter(e=>e.type==="AppProposal").length,beforeReads,"Historical/day/period reads cannot navigate the UI");
    assert(s.events.some(e=>e.type==="AppCashPeriodResult"&&e.summary.cents===0));
    assert.equal((await stats()).tools,31);
    await extra(31);
    assert.equal(s.events.find(e=>e.type==="AppActivityResult").summary.count,14);
    assert.equal(s.events.filter(e=>e.type==="AppProposal").length,beforeReads);
    assert.equal(s.events.filter(e=>e.type==="AppReadFailure"&&e.reason==="format").length,2);
    assert.equal((await stats()).tools,32);
    assert(!s.events.some(e=>e.type==="AppClosed"));
    const lastTurnAt = performance.now();
    if (measureIdle) {
      await until(() => s.events.some(e => e.type === "AppClosed"), 58000);
      assert.equal(s.events.find(e => e.type === "AppClosed")?.code, "IDLE_PAUSED");
      assert(performance.now()-lastTurnAt >= 44000, "premature idle pause");
    } else {
      s.ws.send("STOP");
      await until(() => s.events.some(e => e.code === "STOPPED"));
    }
    s.ws.close();
    const end = Date.now() + 5000;
    while ((await stats()).closeAttempts < 2 && Date.now() < end)
      await new Promise(resolve => setTimeout(resolve, 25));
    const metrics = await stats();
    assert.equal(metrics.closeAttempts, 2);
    assert.equal(metrics.closeDurations.length,2);
    assert.equal(metrics.closeDurations[0],metrics.closeDurations[1]);
    assert(metrics.closeDurations[0]>0 && Number.isSafeInteger(metrics.closeDurations[0]));
    if (measureSession || measureIdle) {
      const extensions = metrics.meterLog.filter(([operation]) => operation === "extend");
      assert.equal(metrics.meterLog.filter(([operation]) => operation === "start").length, 1);
      assert(extensions.length >= (measureSession ? 10 : 1));
      assert.deepEqual(extensions.map(([,sequence])=>sequence),extensions.map((_,i)=>i+1));
      assert(metrics.closeDurations[0] > (measureSession ? 300000 : 45000));
      console.log("Synthetic meter operations",JSON.stringify(metrics.meterLog));
    }
    console.log("Synthetic GERVIS meter connected milliseconds (no Deepgram billing)",metrics.closeDurations[0]);
    assert.equal(metrics.providerCalls, 1);
    assert.equal(metrics.forbiddenCalls, 0);
    assert.equal(metrics.executionWrites, 0);
    console.log("PASS isolated Workerd gateway: Gervis member form, 32 synthetic audio turns, argument repair, literal rejection/retry and historical reports without navigation or writes");
  } else {
  const cashAudio = new Uint8Array(4800);
  cashAudio[0] = 1;
  s.ws.send(cashAudio.buffer);
  await until(() =>
    s.events.some((e) => e.type === "AppCashResult" && e.summary.day === "2026-10-25"),
  ).catch(async (error) => {
    console.error(
      JSON.stringify({
        events: s.events
          .slice(-10)
          .map((e) => ({ type: e.type, code: e.code, resultCode: e.result?.code, day: e.cashDay })),
        stats: await stats(),
      }),
    );
    throw error;
  });
  assert(
    s.events.some((e) => e.type === "AppProposal" && e.cashDay === "2026-10-25"),
    "requested date must reach the existing report UI",
  );
  const lookupAudio = new Uint8Array(4800);
  lookupAudio[0] = 2;
  s.ws.send(lookupAudio.buffer);
  await until(() =>
    s.events.some(
      (e) =>
        e.type === "AppProposal" &&
        e.result.ok &&
        e.result.proposal.product?.category === "Flores Especial",
    ),
  );
  const periodAudio = new Uint8Array(4800);
  periodAudio[0] = 3;
  s.ws.send(periodAudio.buffer);
  await until(() =>
    s.events.some((e) => e.type === "AppCashPeriodResult" && e.summary.to === "2026-10-25"),
  );
  const beforeBotanical = (await stats()).tools;
  const botanicalAudio = new Uint8Array(4800);
  botanicalAudio[0] = 4;
  s.ws.send(botanicalAudio.buffer);
  await until(() => s.events.filter((e) => e.type === "Audio").length >= conversationTurns + 4);
  assert(
    (await stats()).tools > beforeBotanical,
    "provider must receive the actual sourced botanical result",
  );
  if (executionMode) {
    const input = new Uint8Array(4800);
    input[0] = 5;
    s.ws.send(input.buffer);
    await until(() => s.events.some((e) => e.type === "AppExecutionPrepared"));
    const prepared = s.events.find((e) => e.type === "AppExecutionPrepared");
    assert.equal((await stats()).executionWrites, 0);
    s.ws.send(JSON.stringify({ type: "AppExecutionRecover", id: prepared.id }));
    await until(
      () =>
        s.events.filter((e) => e.type === "AppExecutionPrepared" && e.id === prepared.id).length ===
        2,
    );
    assert.equal((await stats()).executionWrites, 0);
    const confirm = JSON.stringify({
      type: "AppExecutionConfirm",
      id: prepared.id,
      token: prepared.token,
      confirmed: true,
    });
    s.ws.send(confirm);
    s.ws.send(confirm);
    await until(() =>
      s.events.some((e) => e.type === "AppExecutionResult" && e.status === "completed"),
    );
    assert.equal((await stats()).executionWrites, 1);
    s.ws.send(JSON.stringify({ type: "AppExecutionRecover", id: prepared.id }));
    await until(
      () =>
        s.events.filter((e) => e.type === "AppExecutionResult" && e.status === "completed")
          .length === 2,
    );
    assert.equal((await stats()).executionWrites, 1);
    s.ws.send(JSON.stringify({ type: "AppExecutionCheck", id: prepared.id }));
    await until(
      () =>
        s.events.filter((e) => e.type === "AppExecutionResult" && e.status === "completed")
          .length === 3,
    );
    assert.equal((await stats()).executionWrites, 1);
  }
  if (registryMode) {
    const bytes = new Uint8Array(4800);
    bytes[0] = 6;
    s.ws.send(bytes.buffer);
    await until(() =>
      s.events.some((e) => e.type === "AppExecutionPrepared" && e.action === "category.update"),
    );
    assert(
      s.events.some(
        (e) => e.type === "AppPrivateRecords" && e.rows[0].name === "Synthetic category",
      ),
    );
    const p = s.events.find(
      (e) => e.type === "AppExecutionPrepared" && e.action === "category.update",
    );
    assert.equal((await stats()).executionWrites, 1);
    s.ws.send(
      JSON.stringify({ type: "AppExecutionConfirm", id: p.id, token: p.token, confirmed: true }),
    );
    await until(() =>
      s.events.some(
        (e) => e.type === "AppExecutionResult" && e.id === p.id && e.status === "completed",
      ),
    );
    assert.equal((await stats()).executionWrites, 2);
    s.ws.send(bytes.buffer);
    await until(
      () =>
        s.events.filter((e) => e.type === "AppExecutionPrepared" && e.action === "category.update")
          .length === 2,
    );
    const next = s.events.filter(
      (e) => e.type === "AppExecutionPrepared" && e.action === "category.update",
    )[1];
    const cancelAudio = new Uint8Array(4800);
    cancelAudio[0] = 7;
    s.ws.send(cancelAudio.buffer);
    await until(() =>
      s.events.some((e) => e.type === "AppExecutionCancelRequested" && e.id === next.id),
    );
    s.ws.send(JSON.stringify({ type: "AppExecutionCancel", id: next.id, token: next.token }));
    await until(() =>
      s.events.some(
        (e) => e.type === "AppExecutionResult" && e.id === next.id && e.status === "cancelled",
      ),
    );
    assert.equal((await stats()).executionWrites, 2);
    const beforeStatus = (await stats()).tools;
    const statusAudio = new Uint8Array(4800);
    statusAudio[0] = 8;
    s.ws.send(statusAudio.buffer);
    await until(
      () =>
        s.events.filter(
          (e) => e.type === "AppExecutionResult" && e.id === next.id && e.status === "cancelled",
        ).length === 2,
    );
    for (let n = 0; n < 50 && (await stats()).tools === beforeStatus; n++)
      await new Promise((r) => setTimeout(r, 20));
    assert.equal((await stats()).tools, beforeStatus + 1);
  }
  if (databaseMode) {
    for (const [code, action] of [
      [9, "finance.expense.create"],
      [10, "finance.expense.cancel"],
      [11, "category.create"],
      [12, "product.create"],
      [13, "product.update"],
    ]) {
      const bytes = new Uint8Array(4800);
      bytes[0] = code;
      s.ws.send(bytes.buffer);
      await until(() =>
        s.events.some((e) => e.type === "AppExecutionPrepared" && e.action === action),
      );
      const p = s.events.find((e) => e.type === "AppExecutionPrepared" && e.action === action);
      const before = code - 7;
      assert.equal((await stats()).executionWrites, before);
      const confirmation = JSON.stringify({
        type: "AppExecutionConfirm",
        id: p.id,
        token: p.token,
        confirmed: true,
      });
      s.ws.send(confirmation);
      s.ws.send(confirmation);
      await until(() =>
        s.events.some(
          (e) => e.type === "AppExecutionResult" && e.id === p.id && e.status === "completed",
        ),
      );
      assert.equal((await stats()).executionWrites, before + 1);
    }
    const expenses = (
      await sqlDb.query(
        "select description,amount_cents,cancelled_by,cancelled_at from public.snoop_expenses",
      )
    ).rows;
    assert.equal(expenses.length, 1);
    assert.equal(expenses[0].amount_cents, 12500);
    assert.equal(expenses[0].cancelled_by, uid);
    const products = (await sqlDb.query("select name,buy_price,sell_price,stock from public.products where name='Synthetic Binder' and club_id=$1",[club])).rows;
    assert.equal(products.length,1);
    assert.equal(Number(products[0].buy_price),4.2);
    assert.equal(Number(products[0].sell_price),13.5);
    assert.equal(Number(products[0].stock),0);
    assert.equal((await sqlDb.query("select count(*)::int n from public.stock_movements where product_id in (select id from public.products where name='Synthetic Binder' and club_id=$1)",[club])).rows[0].n,0);

    assert(expenses[0].cancelled_at);
    assert.equal(
      (await sqlDb.query("select count(*)::int n from public.cash_sessions")).rows[0].n,
      0,
    );
  }
  await until(
    () =>
      s.events.some((e) => e.type === "AppAudioHealth" && e.inputBytes > 0 && e.outputBytes > 0),
    5000,
  );
  const health = s.events.find(
    (e) => e.type === "AppAudioHealth" && e.inputBytes > 0 && e.outputBytes > 0,
  );
  assert.equal(
    health.inputBytes,
    health.forwardedInputBytes,
    "Authenticated input reached the provider socket",
  );
  assert.equal(health.inputBytes % 4800, 0);
  assert.deepEqual(
    Object.keys(health).sort(),
    [
      "type",
      "inputFrames",
      "inputBytes",
      "forwardedInputBytes",
      "outputFrames",
      "outputBytes",
      "providerUserMessages",
      "providerAssistantMessages",
    ].sort(),
  );
  s.ws.send("STOP");
  await until(() => s.events.some((e) => e.code === "STOPPED"));
  s.ws.close();
  const settleDeadline = Date.now() + 5000;
  while ((await stats()).closeAttempts < 2 && Date.now() < settleDeadline)
    await new Promise((r) => setTimeout(r, 25));
  const final = await stats();
  assert.equal(final.closeAttempts, 2, "gateway must retry the failed metering close once");
  assert.equal(
    final.closeDurations[0],
    final.closeDurations[1],
    "retry must not charge network outage time",
  );
  assert.equal(final.forbiddenCalls, 0);
  assert.equal(
    final.tools,
    conversationTurns +
      5 +
      (executionMode ? 1 : 0) +
      (registryMode ? 6 : 0) +
      (databaseMode ? 5 : 0),
  );
  assert.equal(final.providerCalls, 1);
  assert(!JSON.stringify(s.events).includes("test-provider-only"));
  if (sqlDb) {
    const actual = (
      await sqlDb.query(
        "select name,archived from public.product_categories where id='00000000-0000-4000-8000-000000000201'",
      )
    ).rows[0];
    assert.deepEqual(actual, { name: "Updated category", archived: true });
    assert.equal(
      (await sqlActor("select public.snoop_get_club_access_control() value")).rows[0].value.enabled,
      false,
    );
    assert.equal(
      (
        await sqlDb.query(
          "select count(*)::int n from public.snoop_voice_executions where completed_at is not null",
        )
      ).rows[0].n,
      7,
    );
  }
  console.log(
    (compiled ? "PASS compiled application Worker: " : "PASS isolated Workerd gateway: ") +
      (noThinking
        ? " twenty consecutive turns without optional AgentThinking"
        : closeRetryOnly
          ? " two synthetic turns"
          : " eight turns beyond 90s") +
      (executionMode
        ? databaseMode
          ? ", real shared gateway -> user-scoped transport -> original SQL RPC -> persisted readback; provider and authentication synthetic"
          : ", explicit server execution confirmation/status with synthetic backend; SQL persistence tested separately"
        : "") +
      ", explicit day/period cash reads and sourced botanical information, on-demand catalog lookup beyond initial snapshot, authenticated audio, one active session, failed close retried once with frozen duration, no production business writes or secret exposure" +
      (databaseMode
        ? " (provider/authentication simulated; SQL persistence real and isolated)"
        : " (provider/backend simulated)"),
  );
  }
} finally {
  await mf.dispose();
  await sqlDb?.close();
}
