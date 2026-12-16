// SNOOP Socio — isolated UI shell. All data must come from the future authenticated Socio API.
// No demo accounts, fabricated balances or operational QR tokens. No credentials in localStorage.
const app = document.getElementById('app');
const state = {page:'login',email:'',clubs:[],selected:null,menu:false,message:'',error:false,
  pending:false,me:null,wallet:null,movements:null,member:null,qrUrl:null,qrRequest:0,installPrompt:null,qrRefresh:null,sessionEpoch:0};
const endpoint = '/api/socio';
const enc = (v)=>encodeURIComponent(String(v));
const safe = (v)=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function notify(message,error=false){state.message=message;state.error=error;render();}
async function api(path,{method='GET',body}={}){
  const options={method,credentials:'include',cache:'no-store',headers:{'Accept':'application/json'}};
  if(body!==undefined){options.headers['Content-Type']='application/json';options.body=JSON.stringify(body);}
  let response;
  try{response=await fetch(endpoint+path,options);}
  catch{const error=Error('Sin conexión con SNOOP Socio. Comprueba internet y vuelve a intentarlo.');error.status=503;throw error;}
  // Refresh session exactly once on stale authentication; credentials remain in HttpOnly cookies.
  if(response.status===401&&!path.startsWith('/auth/')){
    const refreshed=await fetch(endpoint+'/auth/refresh',{method:'POST',credentials:'include',cache:'no-store',headers:{'Content-Type':'application/json'},body:'{}'});
    if(refreshed.ok)response=await fetch(endpoint+path,options);
  }
  let value=null;try{value=await response.json();}catch{}
  if(!response.ok){
    const err=Error(response.status===404||response.status===503?'Servicio de socios aún no disponible.':(value?.message||'No se pudo completar la solicitud.'));
    err.status=response.status;
    throw err;
  }
  return value;
}
function stopQr(){state.qrRequest++;if(state.qrRefresh){clearInterval(state.qrRefresh);state.qrRefresh=null;}if(state.qrUrl){URL.revokeObjectURL(state.qrUrl);state.qrUrl=null;}}
function resetClub(){state.sessionEpoch++;stopQr();state.selected=null;state.member=null;state.wallet=null;state.movements=null;state.menu=false;}
const iconPaths = {
 home:'M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm2 4h3v3H6Zm8 1h4m-4 4h4M6 15h4',
 clubs:'M3 9h18l-3-6H6L3 9v1a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0M5 13v8h14v-8m-9 8v-5h4v5',
 profile:'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1',
 menu:'M4 6h16M4 12h16M4 18h16',
 close:'M5 5l14 14M19 5 5 19',
 reload:'M20 5v5h-5m5 0a8 8 0 1 0-1 7',
 wallet:'M20 8H5a2 2 0 0 1 0-4h13v4M3 6v12a2 2 0 0 0 2 2h15V8m0 4h-5v4h5',
 next:'m9 6 6 6-6 6'
};
const icon = name => '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+iconPaths[name]+'"/></svg>';
function brand(){
 const logo = '<div class="brand-identity"><img class="brand-wordmark" src="./snoop-wordmark.svg" alt="SNOOP" width="172" height="24"/><div class="subbrand">SOCIO · CARNET DIGITAL</div></div>';
 const actions = state.me ? '<div class="relative"><button class="menu-trigger" data-action="toggle-menu" aria-label="Menú" aria-expanded="'+state.menu+'">'+icon(state.menu?'close':'menu')+'</button>'+
   (state.menu?'<nav class="menu" aria-label="Menú de socio"><button class="menu-item" data-action="clubs">Mis clubes</button><button class="menu-item" data-action="profile">Mi perfil</button><button class="menu-item" data-action="logout">Cerrar sesión</button></nav>':'')+'</div>' : '';
 return '<header class="brand">'+logo+actions+'</header>';
}
function shell(body){
 const authenticated = state.me?.authenticated === true;
 const navButton = (action,page,label) => '<button type="button" data-action="'+action+'" '+(action==='home'&&!state.selected?'disabled':'')+' aria-current="'+(state.page===page?'page':'false')+'">'+icon(action)+'<span>'+label+'</span></button>';
 const nav = authenticated ? '<nav class="socio-dock" aria-label="Navegación del socio">'+
   navButton('home','carnet','Carnet')+navButton('clubs','clubs','Clubes')+navButton('profile','profile','Perfil')+'</nav>' : '';
 const notice = state.message ? '<div class="status '+(state.error?'error':'')+'" role="'+(state.error?'alert':'status')+'">'+safe(state.message)+'</div>' : '';
 app.innerHTML='<main class="shell '+(authenticated?'authenticated':'guest')+'">'+brand()+
   '<div class="content">'+notice+body+'<div class="footer">SNOOP Socio · Acceso personal y privado</div></div>'+nav+'</main>';
}
function authPage(mode){const reg=mode==='register';shell('<section><h1 class="title">'+(reg?'Crea tu cuenta':'Bienvenido')+'</h1><p class="lede">Una cuenta para todos tus clubes SNOOP. Tus códigos son privados.</p></section>'+
'<section class="panel"><form id="auth-form" class="stack"><label class="field">Correo electrónico<input name="email" type="email" autocomplete="email" required maxlength="254" value="'+safe(state.email)+'"/></label>'+
'<label class="field">Contraseña<input name="password" type="password" autocomplete="'+(reg?'new-password':'current-password')+'" minlength="10" required maxlength="128"/>'+ (reg?'<small>Mínimo 10 caracteres.</small>':'')+'</label>'+
(reg?'<label class="field">Repite la contraseña<input name="confirm" type="password" autocomplete="new-password" minlength="10" required maxlength="128"/></label><label class="field">Código de invitación (opcional)<input name="invitation" autocomplete="one-time-code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" placeholder="6 cifras del correo"/><small>Con tu invitación activas el carnet y estableces esta contraseña. Si no tienes código, deja el campo vacío.</small></label>':'')+
'<button class="btn primary" type="submit" '+(state.pending?'disabled':'')+'>'+(state.pending?'Comprobando…':(reg?'Registrarme':'Iniciar sesión'))+'</button></form>'+
'<div class="divider"></div><button class="btn ghost" data-action="'+(reg?'login':'register')+'">'+(reg?'Ya tengo cuenta':'Crear una cuenta')+'</button></section>'+
'<p class="muted align-center">La dirección debe coincidir con la facilitada al club. La vinculación se verificará antes de mostrar cualquier carnet.</p>'+
'<button class="btn small end" data-action="install">Instalar SNOOP Socio</button>');}
function verifyPage(){shell('<section><div class="kicker">Comprueba tu correo</div><h1 class="title">Confirma tu dirección</h1><p class="lede">Si el registro es válido, recibirás las instrucciones para confirmar el correo. Después podrás iniciar sesión y vincular tus clubes.</p></section><button class="btn primary" data-action="login">Ir al inicio de sesión</button>');}
function linkPage(){shell('<section><div class="kicker">Vinculación segura</div><h1 class="title">Vincula tu carnet</h1><p class="lede">Tu cuenta está lista. Para acceder a la tarjeta de un club necesitamos comprobar que eres realmente su socio. Pide al personal un código de vinculación temporal.</p></section>'+
'<section class="panel"><form id="link-form" class="stack"><label class="field">Código de vinculación<input name="code" autocomplete="off" spellcheck="false" minlength="6" maxlength="64" required placeholder="Código facilitado en el club"/></label><button class="btn primary" type="submit" '+(state.pending?'disabled':'')+'>Vincular mi carnet</button></form></section>'+
'<button class="btn ghost" data-action="reload-clubs">Actualizar mis clubes</button>');}
function clubsPage(){shell('<section><div class="kicker">Tu cuenta, tus clubes</div><h1 class="title">Mis clubes</h1><p class="lede">Cada club tiene su propio carnet, número de socio y saldo independiente.</p></section>'+
'<div class="list">'+state.clubs.map(c=>'<button class="club-option '+(c.id===state.selected?'selected':'')+'" data-action="select-club" data-id="'+safe(c.id)+'"><div><strong>'+safe(c.name)+'</strong><span>'+(c.status==='active'?'Activo':safe(c.status||''))+'</span></div><span>Ver carnet'+icon('next')+'</span></button>').join('')+'</div>'+
'<button class="btn ghost" data-action="link">Vincular otro club</button>');}
function carnetPage(){const c=state.clubs.find(c=>c.id===state.selected);if(!c){state.page='clubs';return render();}const unavailable='No disponible: conecta y verifica el carnet.';shell(
'<section><div class="kicker">Mi carnet digital</div><h1 class="club-heading">'+safe(c.name)+'</h1></section>'+
'<div class="carnet-detail"><section class="carnet"><div class="qr-frame">'+
(state.qrUrl?'<img alt="QR temporal de socio" src="'+state.qrUrl+'"/>':'<div class="qr-empty">'+unavailable+'</div>')+'</div>'+
'<div class="number">'+(state.member?.memberNumber?'Socio Nº '+safe(state.member.memberNumber):'Carnet pendiente')+'</div>'+
'<p class="muted">'+(state.qrUrl?'Muestra este código al personal':'El QR solo aparece con una vinculación válida y conexión activa.')+'</p>'+
'<button class="btn small ghost" data-action="refresh-qr" '+(state.pending?'disabled':'')+'>'+icon('reload')+'Actualizar QR</button></section><div class="stack">'+
(c.walletEnabled?'<section class="wallet"><div><div class="wallet-title">'+icon('wallet')+'Saldo monedero</div><div class="wallet-amount">'+(state.wallet&&Number.isSafeInteger(state.wallet.balanceCents)?(state.wallet.balanceCents/100).toLocaleString('es-ES',{style:'currency',currency:'EUR'}):'No disponible')+'</div></div><button class="btn small ghost" data-action="movements">Movimientos</button></section>':'')+
'<button class="btn ghost end" data-action="clubs">Mis clubes</button></div></div>');}
function profilePage(){shell('<section><div class="kicker">Mi perfil</div><h1 class="title">Mi cuenta</h1><p class="lede">'+safe(state.me?.email||'')+'</p><p class="verification">'+(state.me?.emailVerified===true?'Correo verificado':'Correo pendiente de verificación')+'</p></section><button class="btn ghost" data-action="clubs">Mis clubes</button><button class="btn" data-action="logout">Cerrar sesión</button>');}
const movementDate = new Intl.DateTimeFormat('es-ES',{dateStyle:'medium',timeStyle:'short',timeZone:'Europe/Madrid'});
function movementTime(value) {
 const at = Date.parse(value);
 return Number.isFinite(at) ? movementDate.format(at) : 'Fecha no disponible';
}
function movementsPage(){
const rows=Array.isArray(state.movements)?state.movements:[];
const format=n=>(n/100).toLocaleString('es-ES',{style:'currency',currency:'EUR'});
const items=rows.map(r=>'<div class="club-option movement"><div><strong>'+safe(r.label||'Movimiento')+'</strong><span>'+safe(movementTime(r.createdAt))+'</span></div><div><strong>'+safe(format(r.deltaCents))+'</strong><span>Saldo '+safe(format(r.balanceCents))+'</span></div></div>').join('');
shell('<section><div class="kicker">Monedero</div><h1 class="title">Movimientos</h1><p class="lede">Historial del club seleccionado. Los saldos de otros clubes no se mezclan.</p></section>'+
(state.error&&state.message?'<button class="btn" data-action="movements">Reintentar</button>':state.movements===null?'<div class="status" role="status">Consultando movimientos…</div>':items?'<div class="list">'+items+'</div>':'<div class="status">No hay movimientos registrados.</div>')+
'<button class="btn end" data-action="home">Volver al carnet</button>');
}
function render(){switch(state.page){case'register':authPage('register');break;case'verify':verifyPage();break;case'link':linkPage();break;case'clubs':clubsPage();break;case'carnet':carnetPage();break;case'profile':profilePage();break;case'movements':movementsPage();break;default:authPage('login')}}
async function refreshClubs(){const data=await api('/clubs');state.clubs=Array.isArray(data?.clubs)?data.clubs.filter(c=>typeof c.id==='string'&&typeof c.name==='string'):[];const remembered=sessionStorage.getItem('snoop-socio-last-club');const next=state.clubs.find(c=>c.id===state.selected)||state.clubs.find(c=>c.id===remembered)||state.clubs[0];if(next){await selectClub(next.id);}else{resetClub();state.page='link';render();}}
async function selectClub(id){const c=state.clubs.find(c=>c.id===id);if(!c)return;state.sessionEpoch++;stopQr();state.selected=c.id;state.member=null;state.wallet=null;state.page='carnet';state.menu=false;sessionStorage.setItem('snoop-socio-last-club',id);render();await Promise.all([refreshCarnet(),refreshWallet()]);}
async function refreshCarnet(){
 const id=state.selected;
 if(!id||document.hidden||state.page!=='carnet')return;
 const requestId=++state.qrRequest;
 const current=()=>state.selected===id&&state.page==='carnet'&&!document.hidden&&state.qrRequest===requestId;
 try{
  const member=await api('/clubs/'+enc(id)+'/carnet');
  if(!current())return;
  state.member=member;
  const r=await fetch(endpoint+'/clubs/'+enc(id)+'/carnet/qr',{credentials:'include',cache:'no-store',headers:{Accept:'image/png'}});
  if(!current())return;
  const qrContentType=r.headers.get('content-type')||'';
  if(!r.ok||!(qrContentType.startsWith('image/png')||qrContentType.startsWith('image/svg+xml')))throw Error('No se puede generar el QR válido.');
  const blob=await r.blob();
  if(!blob.size||blob.size>500000)throw Error('QR inválido.');
  if(!current())return;
  const uri=URL.createObjectURL(blob);
  if(!current()){URL.revokeObjectURL(uri);return;}
  if(state.qrUrl)URL.revokeObjectURL(state.qrUrl);
  state.qrUrl=uri;state.message='';state.error=false;render();
  if(!state.qrRefresh)state.qrRefresh=setInterval(()=>{if(!document.hidden&&state.page==='carnet'&&!state.pending)void refreshCarnet();},20000);
 }catch(e){
  if(!current())return;
  stopQr();notify(e.message||'Carnet no disponible.',true);
 }
}
async function refreshWallet(){
 const id=state.selected,epoch=state.sessionEpoch;
 const c=state.clubs.find(c=>c.id===id);
 if(!c?.walletEnabled)return;
 const current=()=>state.sessionEpoch===epoch&&state.selected===id&&state.me?.authenticated===true;
 try{
  const wallet=await api('/clubs/'+enc(id)+'/wallet');
  if(current()){state.wallet=wallet;render();}
 }catch{if(current()){state.wallet=null;render();}}
}
async function refreshMovements(){
 const id=state.selected,epoch=state.sessionEpoch;if(!id)return;
 const current=()=>state.sessionEpoch===epoch&&state.selected===id&&state.page==='movements'&&state.me?.authenticated===true;
 try{const result=await api('/clubs/'+enc(id)+'/wallet/movements');
 if(!current())return;
 state.movements=Array.isArray(result?.items)?result.items.filter(r=>Number.isSafeInteger(r.deltaCents)&&Number.isSafeInteger(r.balanceCents)&&r.balanceCents>=0&&typeof r.createdAt==='string').slice(0,100):[];
 state.message='';state.error=false;render();
 }catch(e){if(current()){state.movements=[];notify(e.message||'No se pudo consultar el historial.',true);}}
}
async function authenticate(){
 try{
  state.me=await api('/me');
  if(!state.me?.authenticated){resetClub();state.me=null;state.clubs=[];state.page='login';render();return;}
  if(state.me.emailVerified===true){
   try{await api('/memberships/sync',{method:'POST',body:{}});}
   catch{/* Manual one-use staff link is the secure fallback when auto-link is unavailable. */}
  }
  await refreshClubs();
 }catch(e){
  resetClub();state.me=null;state.clubs=[];state.page='login';
  state.message=e?.status===401?'':(e?.message||'No se puede conectar con el servicio de socios.');
  state.error=Boolean(state.message);
  render();
 }
}
async function submitAuth(form){const values=new FormData(form);const email=String(values.get('email')||'').trim().toLowerCase();const password=String(values.get('password')||'');const reg=state.page==='register';const code=reg?String(values.get('invitation')||'').trim():'';if(reg&&password!==values.get('confirm'))return notify('Las contraseñas no coinciden.',true);state.email=email;state.pending=true;render();try{const result=await api('/auth/'+(reg?'signup':'login'),{method:'POST',body:code?{email,password,code}:{email,password}});state.pending=false;state.message='';if(code&&result?.activated!==true)throw Error('No se confirmó la activación. Solicita otra invitación si el código ha caducado.');if(reg&&!code){state.page='verify';render();}else{await authenticate();}}catch(e){state.pending=false;notify(e.message||'Error de acceso.',true);}}
async function submitLink(form){state.pending=true;render();try{await api('/link/claim',{method:'POST',body:{code:String(new FormData(form).get('code')||'').trim()}});state.pending=false;state.message='';await refreshClubs();}catch(e){state.pending=false;notify(e.message||'No se pudo vincular el carnet.',true);}}
document.addEventListener('submit',e=>{if(e.target.id==='auth-form'){e.preventDefault();void submitAuth(e.target);}if(e.target.id==='link-form'){e.preventDefault();void submitLink(e.target);}});
document.addEventListener('click',async e=>{const el=e.target.closest('[data-action]');if(!el)return;const a=el.dataset.action;if(a!=='toggle-menu'){state.message='';state.error=false;}state.menu=false;
switch(a){case'login':state.page='login';break;case'register':state.page='register';break;case'toggle-menu':state.menu=!document.querySelector('.menu');break;case'clubs':state.page='clubs';stopQr();break;case'profile':state.page='profile';stopQr();break;case'link':state.page='link';stopQr();break;case'home':state.page='carnet';void refreshCarnet();break;case'movements':state.page='movements';state.movements=null;stopQr();void refreshMovements();break;case'select-club':void selectClub(el.dataset.id);break;case'refresh-qr':void refreshCarnet();break;case'reload-clubs':void refreshClubs().catch(err=>notify(err.message,true));break;case'logout':try{await api('/auth/logout',{method:'POST',body:{}});resetClub();state.me=null;state.clubs=[];state.email='';state.page='login';sessionStorage.removeItem('snoop-socio-last-club');}catch(e){state.message='No se pudo cerrar sesión. Comprueba la conexión e inténtalo de nuevo.';state.error=true;}break;case'install':if(state.installPrompt){state.installPrompt.prompt();}else{state.message='Android: menú del navegador → Instalar. iPhone: Safari → Compartir → Añadir a pantalla de inicio.';}break;}render();});
document.addEventListener('keydown',event=>{
 if(event.key==='Escape'&&state.menu){
  state.menu=false;
  render();
  document.querySelector('.menu-trigger')?.focus();
 }
});
window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();state.installPrompt=e;});
document.addEventListener('visibilitychange',()=>{
 if(document.hidden)stopQr();
 if(state.page!=='carnet')return;
 // Revoking a blob URL alone leaves the decoded image on screen.
 if(document.hidden)render();else void refreshCarnet();
});
window.addEventListener('pagehide',()=>{stopQr();if(state.page==='carnet')render();});
window.addEventListener('pageshow',event=>{if(event.persisted&&state.page==='carnet')void refreshCarnet();});
if('serviceWorker'in navigator){navigator.serviceWorker.register('./sw.js').catch(()=>{});}
render();void authenticate();
