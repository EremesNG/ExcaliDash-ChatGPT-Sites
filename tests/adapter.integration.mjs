import { createRequire } from 'node:module';
import { readFileSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { setTimeout as delay } from 'node:timers/promises';
import { build } from '../frontend/node_modules/esbuild/lib/main.js';
import { API_ERROR_CODES } from '../server/error-codes.ts';

// Frozen AC-2 contract: code, unchanged HTTP status, exact English error text.
const errorContract=[
 ['INVALID_NAME',400,'Invalid name'],
 ['REQUEST_TOO_LARGE',413,'Request too large'],
 ['INVALID_JSON',400,'Invalid JSON'],
 ['INTERNAL_ERROR',500,'Internal server error'],
 ['AUTH_REQUIRED',401,'Sign in with ChatGPT'],
 ['CSRF_ORIGIN_REJECTED',403,'CSRF origin rejected'],
 ['DRAWING_NOT_FOUND',404,'Drawing not found'],
 ['INVALID_COLLECTION',400,'Invalid collection'],
 ['COLLECTION_NOT_FOUND',404,'Collection not found'],
 ['SCENE_UNAVAILABLE',500,'Scene file unavailable'],
 ['INVALID_FILES',400,'Invalid files'],
 ['INVALID_FILE_ID',400,'Invalid file ID'],
 ['INVALID_FILE',400,'Invalid file'],
 ['INVALID_IMAGE',400,'Invalid image'],
 ['IMAGE_TOO_LARGE',413,'Image too large'],
 ['UNTRUSTED_IMAGE_REFERENCE',400,'Untrusted image reference'],
 ['IMAGE_MISSING',400,'Image is missing'],
 ['INVALID_ELEMENTS',400,'Invalid elements'],
 ['INVALID_APP_STATE',400,'Invalid appState'],
 ['VERSION_CONFLICT',409,'VERSION_CONFLICT'],
 ['AUTH_MANAGED_BY_SITES',409,'Authentication is managed by ChatGPT Sites'],
 ['METHOD_NOT_ALLOWED',405,'Method not allowed'],
 ['INVALID_LIBRARY',400,'Invalid library'],
 ['SITE_PRIVATE',409,'This personal Site is private; use Sites access settings to change its audience'],
 ['FILE_NOT_FOUND',404,'File not found'],
 ['BACKUP_IMAGE_MISSING',500,'Backup image missing'],
 ['ARCHIVE_REQUIRED',400,'Archive required'],
 ['ARCHIVE_UPLOAD_TOO_LARGE',413,'Archive too large (20 MB maximum)'],
 ['INVALID_ARCHIVE',400,'Invalid archive'],
 ['ARCHIVE_TOO_MANY_ENTRIES',413,'Archive has too many entries'],
 ['UNSAFE_ARCHIVE_PATH',400,'Unsafe archive path'],
 ['ARCHIVE_EXPANDED_TOO_LARGE',413,'Archive expands beyond 40 MB'],
 ['MANIFEST_MISSING',400,'Missing manifest'],
 ['INVALID_MANIFEST',400,'Invalid manifest'],
 ['ARCHIVE_CONTENT_TOO_LARGE',413,'Archive too large'],
 ['DUPLICATE_MANIFEST_IDS',400,'Duplicate manifest IDs'],
 ['UNSAFE_DRAWING_PATH',400,'Unsafe drawing path'],
 ['DRAWING_MISSING_FROM_ARCHIVE',400,'Missing drawing'],
 ['DRAWING_TOO_LARGE',413,'Drawing too large'],
 ['INVALID_DRAWING_JSON',400,'Invalid drawing JSON'],
 ['INVALID_DRAWING',400,'Invalid drawing'],
 ['INVALID_SESSION',400,'Invalid session'],
 ['INVALID_EVENT',400,'Invalid event'],
 ['EVENT_TOO_LARGE',413,'Event too large'],
 ['INVALID_IMAGE_TYPE',400,'Invalid image type'],
 ['SNAPSHOT_NOT_FOUND',404,'Snapshot not found'],
 ['IMAGE_UNAVAILABLE',500,'Image unavailable'],
 ['FEATURE_UNAVAILABLE',409,'This feature is unavailable on this private personal Site'],
 ['ENDPOINT_NOT_FOUND',404,'Endpoint not found'],
 ['INVALID_GZIP',400,'Invalid gzip body'],
 ['UNSUPPORTED_CONTENT_ENCODING',415,'Unsupported content encoding'],
 ['INVALID_PREFERENCES',400,'Invalid preferences'],
 ['DRAWING_NOT_TRASHED',409,'Drawing is no longer in Trash'],
 ['INVALID_SCENE_CHANGES',400,'Invalid scene changes'],
 ['DELTA_MISMATCH',409,'DELTA_MISMATCH'],
];
// Save conflicts also tell the client which version it has to catch up with.
const conflictCodes=new Set(['VERSION_CONFLICT','DELTA_MISMATCH']);
const require=createRequire(import.meta.url),wr=createRequire(require.resolve('wrangler/package.json'));
const {Miniflare}=wr('miniflare');
mkdirSync('.sites-runtime/tests',{recursive:true});
const workerEntry=`
 import {api} from './server/api.ts';
 export default {fetch(request,env){
  if(!request.headers.has('x-test-interleave-save'))return api(request,env);
  const DB={
   prepare:env.DB.prepare.bind(env.DB),
   async batch(statements){
    const results=await env.DB.batch(statements);
    // Complete a real peer PUT after D1 commits, before the first handler resumes.
    const peer=await api(new Request(request.url,{
     method:'PUT',
     headers:{'oai-authenticated-user-id':request.headers.get('oai-authenticated-user-id'),'Content-Type':'application/json'},
     body:JSON.stringify({version:2,elements:[{id:'peer'}],preview:'<svg id="peer"/>'}),
    }),env);
    if(!peer.ok|| (await peer.json()).version!==3)throw new Error('Peer PUT did not commit revision 3');
    return results;
   },
  };
  return api(request,{...env,DB});
 }};
`;
await build({stdin:{contents:workerEntry,resolveDir:process.cwd()},bundle:true,format:'esm',platform:'browser',target:'es2022',define:{'import.meta.env.DEV':'false'},outfile:'.sites-runtime/tests/api.js'});
const options={modules:true,scriptPath:'.sites-runtime/tests/api.js',compatibilityDate:'2026-05-15',compatibilityFlags:['nodejs_compat'],d1Databases:{DB:'test-db'},r2Buckets:['BUCKET']};
const mf=new Miniflare(options);
const results=[];
try{
 const migrations=readdirSync('drizzle').filter(name=>name.endsWith('.sql')).sort();
 const initializeDatabase=async(instance,files=migrations)=>{
  const db=await instance.getD1Database('DB');
  for(const file of files){
   const sql=readFileSync('drizzle/'+file,'utf8');
   for(const statement of sql.split('--> statement-breakpoint').map(s=>s.trim()).filter(Boolean))await db.prepare(statement).run();
  }
 };
 await initializeDatabase(mf);
 const requestFor=(instance)=>async(path,method='GET',data,identity='alice',extra={})=>{const headers={...(identity?{'oai-authenticated-user-id':identity,'oai-authenticated-user-email':identity+'@example.test'}:{}),...extra};let body;if(data!==undefined){if(data instanceof FormData){const encoded=new Response(data);body=new Uint8Array(await encoded.arrayBuffer());headers['Content-Type']=encoded.headers.get('Content-Type');}else if(data instanceof Uint8Array)body=data;else{body=JSON.stringify(data);headers['Content-Type']='application/json';}}const r=await instance.dispatchFetch('http://site.test/api'+path,{method,headers,body});if(r.headers.get('content-type')?.includes('json')){const raw=await r.text();return {r,raw,data:JSON.parse(raw)};}return {r,data:await r.arrayBuffer()};};
 const request=requestFor(mf);
 const ok=(label)=>{results.push(label);console.log('PASS',label)};
 const apiError=({r,data},code)=>{
  const expected=errorContract.find(([expectedCode])=>expectedCode===code);
  assert.ok(expected,'Error code must be in the frozen contract: '+code);
  const [,status,error]=expected;
  assert.equal(r.status,status);
  const {currentVersion,...body}=data;
  assert.deepEqual(body,{error,code});
  assert.equal(Number.isInteger(currentVersion),conflictCodes.has(code));
  assert.equal(r.headers.get('cache-control'),'no-store');
  assert.equal(r.headers.get('x-content-type-options'),'nosniff');
 };
 assert.equal(errorContract.length,55);
 assert.equal(new Set(errorContract.map(([code])=>code)).size,55);
 assert.deepEqual(API_ERROR_CODES,Object.fromEntries(errorContract.map(([code,,error])=>[error,code])));
 ok('error catalogue matches all 55 frozen codes and exact messages');
 const editorScenario=async(outboundService,check)=>{
  const instance=new Miniflare({...options,outboundService});
  try{
   await initializeDatabase(instance);
   await check(requestFor(instance));
  }finally{await instance.dispose()}
 };
 const pinned={package:'@excalidraw/excalidraw',version:'0.18.0-6917251',commit:'69172518099dde53f96febec45971759576f4c3a',shortCommit:'6917251',releasedAt:'2026-12-17T16:49:23Z'};
 const sourceUrl='https://excalidraw.com/version.json';
 await editorScenario(()=>Response.json({version:'2026-12-17T16:49:23Z-6917251'}),async(request)=>{
  const before=Date.now();
  const {r,data}=await request('/system/editor');
  assert.equal(r.status,200);
  assert.equal(r.headers.get('cache-control'),'no-store');
  assert.deepEqual(data,{pinned,upstream:{version:'2026-12-17T16:49:23Z-6917251',shortCommit:'6917251',releasedAt:'2026-12-17T16:49:23Z'},status:'match',checkedAt:data.checkedAt,sourceUrl});
  assert.equal(new Date(data.checkedAt).toISOString(),data.checkedAt);
  assert.ok(Date.parse(data.checkedAt)>=before&&Date.parse(data.checkedAt)<=Date.now());
 });ok('editor status reports the pinned build and a matching production build');
 for(const [version,status,shortCommit,releasedAt] of [
  ['2026-12-18T00:00:00Z-69172518099DDE53F96FEBEC45971759576F4C3A','match','6917251','2026-12-18T00:00:00Z'],
  ['2026-12-18T00:00:00Z-a1b2c3d','newer','a1b2c3d','2026-12-18T00:00:00Z'],
  ['2026-12-17T16:49:24+00:00-a1b2c3d','newer','a1b2c3d','2026-12-17T16:49:24+00:00'],
  ['2026-12-16T00:00:00Z-a1b2c3d','different','a1b2c3d','2026-12-16T00:00:00Z'],
  ['2026-12-17T16:49:23Z-a1b2c3d','different','a1b2c3d','2026-12-17T16:49:23Z'],
 ]){
  await editorScenario(()=>Response.json({version}),async(request)=>{
   const {r,data}=await request('/system/editor');
   assert.equal(r.status,200);
   assert.equal(data.status,status,version);
   assert.deepEqual(data.upstream,{version,shortCommit,releasedAt});
   assert.deepEqual(data.pinned,pinned);
  });
 }ok('editor comparison handles newer, older, equal-time and case-insensitive hash prefixes');
 const unavailable=({r,data})=>{
  assert.equal(r.status,200);
  assert.equal(r.headers.get('cache-control'),'no-store');
  assert.deepEqual(data,{pinned,upstream:null,status:'unavailable',checkedAt:data.checkedAt,sourceUrl});
  assert.equal(new Date(data.checkedAt).toISOString(),data.checkedAt);
 };
 for(const outbound of [
  ()=>Response.json({version:'2026-12-17T16:49:23Z-6917251'},{status:503}),
  ()=>{throw new Error('Simulated upstream network failure')},
  ()=>new Response('not JSON'),
  ()=>Response.json({}),
  ()=>Response.json({version:'not-a-date-6917251'}),
  ()=>Response.json({version:'2026-13-17T16:49:23Z-6917251'}),
  ()=>Response.json({version:'2026-12-17T16:49:23Z-691725'}),
  ()=>Response.json({version:'2026-12-17T16:49:23Z-'+'a'.repeat(41)}),
  ()=>Response.json({version:'2026-12-17T16:49:23Z-nothex7'}),
  ()=>Response.json({version:123}),
 ])await editorScenario(outbound,async(request)=>unavailable(await request('/system/editor')));
 ok('editor upstream HTTP, network and parse failures degrade to unavailable');
 let delayed;
 try{
  await editorScenario(async()=>{delayed=delay(5000);await delayed;return Response.json({version:'2026-12-17T16:49:23Z-6917251'})},async(request)=>{
   const started=performance.now();
   unavailable(await request('/system/editor'));
   assert.ok(performance.now()-started<4500,'editor timeout must respond before the delayed upstream');
  });
 }finally{await delayed}
 ok('editor upstream timeout returns unavailable within a bounded time');
 for(const succeeds of [true,false]){
  let calls=0;
  await editorScenario(async(outbound)=>{
   calls++;
   assert.equal(outbound.url,sourceUrl);
   assert.equal(outbound.method,'GET');
   assert.equal(outbound.headers.get('accept'),'application/json');
   for(const name of ['cookie','authorization','oai-authenticated-user-id','oai-authenticated-user-email','oai-authenticated-user-full-name'])assert.equal(outbound.headers.has(name),false,name);
   assert.equal(await outbound.text(),'');
   return Response.json({version:'2026-12-17T16:49:23Z-6917251'},{status:succeeds?200:503});
  },async(request)=>{
   const first=await request('/system/editor','GET',undefined,'alice',{cookie:'session=private',authorization:'Bearer private'});
   const second=await request('/system/editor','GET',undefined,'bob');
   assert.equal(first.r.status,200);
   assert.equal(first.data.status,succeeds?'match':'unavailable');
   assert.equal(calls,1,'cached editor checks must not contact upstream again');
   assert.deepEqual(second.data,first.data);
  });
 }ok('editor checks cache success and failure across users without sending private request data');
 let authorizedCalls=0;
 await editorScenario(()=>{authorizedCalls++;return Response.json({version:'2026-12-17T16:49:23Z-6917251'})},async(request)=>{
  apiError(await request('/system/editor','GET',undefined,null),'AUTH_REQUIRED');
  apiError(await request('/system/editor','POST',{},'alice',{origin:'http://evil.test'}),'CSRF_ORIGIN_REJECTED');
  for(const method of ['POST','PUT','DELETE','OPTIONS'])apiError(await request('/system/editor',method),'METHOD_NOT_ALLOWED');
  assert.equal(authorizedCalls,0,'rejected editor requests must not contact upstream');
  assert.equal((await request('/system/editor')).data.status,'match');
  apiError(await request('/system/editor','GET',undefined,null),'AUTH_REQUIRED');
  assert.equal(authorizedCalls,1);
 });ok('editor endpoint requires Sites identity even when cached, accepts GET only and preserves origin checks');
 const upstream=JSON.parse(readFileSync('upstream.json','utf8'));assert.equal(upstream.version,readFileSync('VERSION','utf8').trim());const release=await request('/system/update');assert.deepEqual(release.data,{currentVersion:upstream.version,upstreamCommit:upstream.commit,adapterVersion:upstream.adapterVersion,updateMode:'manual-reviewed',channel:'stable',outboundEnabled:false,latestVersion:null,latestUrl:null,publishedAt:null,isUpdateAvailable:false});ok('system update response remains unchanged and matches the pinned upstream release');
 assert.deepEqual((await request('/auth/status','GET',undefined,null)).data,{authEnabled:true,enabled:true,registrationEnabled:false,authMode:'oidc_enforced',oidcEnabled:true,oidcEnforced:true,oidcProvider:'ChatGPT',bootstrapRequired:false,authOnboardingRequired:false});ok('public auth status contract remains unchanged');
 apiError(await request('/auth/me','GET',undefined,null),'AUTH_REQUIRED');assert.equal((await request('/auth/me')).data.user.id,'alice');ok('production rejects anonymous identity with a stable code; ChatGPT identity accepted');
 apiError(await request('/collections','POST',{name:'bad'},'alice',{origin:'http://evil.test'}),'CSRF_ORIGIN_REJECTED');ok('cross-origin mutations rejected');
 apiError(await request('/not-an-endpoint'),'ENDPOINT_NOT_FOUND');ok('unknown endpoints preserve their 404 error with a stable code');
 apiError(await request('/drawings/%'),'INTERNAL_ERROR');ok('unexpected exceptions remain generic 500 errors with INTERNAL_ERROR');
 const c=(await request('/collections','POST',{name:'Colección'})).data;assert.ok(c.id);assert.equal((await request('/collections')).data.length,1);assert.equal((await request('/collections','GET',undefined,'bob')).data.length,0);ok('collections persist and are isolated by owner');
 const d=(await request('/drawings','POST',{name:'Canvas',collectionId:c.id})).data;assert.ok(d.id);apiError(await request('/drawings/'+d.id,'GET',undefined,'bob'),'DRAWING_NOT_FOUND');ok('drawing ownership enforced');
 apiError(await request('/collections/'+c.id+'/shares','POST',{}),'SITE_PRIVATE');
 apiError(await request('/drawings/'+d.id+'/share','POST',{}),'FEATURE_UNAVAILABLE');
 ok('private sharing and unsupported features retain their 409 errors with distinct codes');
 const renameFixture=(await request('/drawings','POST',{name:'Before rename',elements:[{id:'original'}]})).data;
 const renamePath='/drawings/'+renameFixture.id;
 const renameVersion=renameFixture.version;
 const renamed=await request(renamePath,'PUT',{version:renameVersion,name:'First rename'});
 assert.equal(renamed.r.status,200);
 assert.equal(renamed.data.version,renameVersion,'a rename must not invalidate the scene an open editor is based on');
 assert.deepEqual(renamed.data.elements,[{id:'original'}]);
 assert.equal((await request(renamePath+'/history')).data.totalCount,0);
 apiError(await request(renamePath,'PUT',{version:renameVersion+1,name:'Wrong base'}),'VERSION_CONFLICT');
 const afterRename=(await request(renamePath)).data;
 assert.equal(afterRename.name,'First rename');
 assert.equal(afterRename.version,renamed.data.version);
 assert.deepEqual(afterRename.elements,renamed.data.elements);
 const renamedMinimal=await request(renamePath,'PUT',{version:afterRename.version,name:'Minimal rename'},'alice',{Prefer:'return=minimal'});
 assert.equal(renamedMinimal.r.status,200);
 assert.equal(renamedMinimal.data.name,'Minimal rename');
 assert.equal(renamedMinimal.data.version,afterRename.version);
 const sceneAfterRename=await request(renamePath,'PUT',{version:renameVersion,elements:[{id:'scene save'}]});
 assert.equal(sceneAfterRename.data.name,'Minimal rename');
 assert.equal(sceneAfterRename.data.version,renameVersion+1);
 apiError(await request(renamePath,'PUT',{version:renameVersion,name:'Stale rename'}),'VERSION_CONFLICT');
 assert.equal(Object.hasOwn(renamedMinimal.data,'elements'),false);
 assert.equal((await request(renamePath,'DELETE')).r.status,200);
 ok('metadata-only renames keep the scene version and history, and still honor an explicit version');
 const metadataCollection=(await request('/collections','POST',{name:'Temporary'})).data;
 const cacheFixture=(await request('/drawings','POST',{name:'Cache',collectionId:metadataCollection.id,preview:'<svg/>'})).data;
 const cachePath='/drawings/'+cacheFixture.id;
 const assertRevalidation=async(path,notFound='DRAWING_NOT_FOUND',hashBody=true)=>{
  const first=await request(path);
  assert.equal(first.r.status,200);
  assert.equal(first.r.headers.get('cache-control'),'private, no-cache');
  const tag=first.r.headers.get('etag');
  assert.match(tag,/^"[^"\s]+"$/);
  if(hashBody)assert.equal(tag,'"'+createHash('sha256').update(first.raw).digest('hex')+'"');
  for(const value of [tag,`"other,tag", W/${tag}`, '*']){
   const fresh=await request(path,'GET',undefined,'alice',{'If-None-Match':value});
   assert.equal(fresh.r.status,304);
   assert.equal(fresh.data.byteLength,0);
   assert.equal(fresh.r.headers.get('etag'),tag);
   assert.equal(fresh.r.headers.get('cache-control'),'private, no-cache');
  }
  const headers={'If-None-Match':tag};
  apiError(await request(path,'GET',undefined,'bob',headers),notFound);
  apiError(await request(path,'GET',undefined,null,headers),'AUTH_REQUIRED');
  return first;
 };
 const full=await assertRevalidation(cachePath);
 assert.equal(full.data.preview,'<svg/>');
 const omitted=await assertRevalidation(cachePath+'?omitPreview=1');
 assert.equal(Object.hasOwn(omitted.data,'preview'),false);
 assert.equal(omitted.data.hasPreview,true);
 assert.equal((await request('/drawings/'+d.id+'?omitPreview=1')).data.hasPreview,false);
 assert.equal((await request(cachePath+'?omitPreview=1','GET',undefined,'alice',{'If-None-Match':full.r.headers.get('etag')})).r.status,200);
 const preview=await assertRevalidation(cachePath+'/preview');
 assert.deepEqual(preview.data,{preview:'<svg/>',updatedAt:Date.parse(full.data.updatedAt)});
 let previous=full;
 for(const [mutate,key,expected] of [
  [()=>request(cachePath,'PUT',{name:'Renamed'}),'name','Renamed'],
  [()=>request('/auth/profile','PUT',{name:'Renamed Alice'}),'creatorName','Renamed Alice'],
  [()=>request('/collections/'+metadataCollection.id,'DELETE'),'collectionId',null],
 ]){
  assert.equal((await mutate()).r.status,200);
  const next=await request(cachePath,'GET',undefined,'alice',{'If-None-Match':previous.r.headers.get('etag')});
  assert.equal(next.r.status,200);
  assert.equal(next.data[key],expected);
  assert.equal(next.data.version,previous.data.version);
  assert.notEqual(next.r.headers.get('etag'),previous.r.headers.get('etag'));
  previous=next;
 }
 assert.equal((await request(cachePath,'DELETE')).r.status,200);
 ok('drawing and preview revalidate privately after ownership and hash the selected response, including metadata-only changes');
 const saveFixture=(await request('/drawings','POST',{name:'Save contract'})).data;
 const savePath='/drawings/'+saveFixture.id;
 const compressedHeaders={'Content-Type':'application/json','Content-Encoding':'gzip',Prefer:'respond-async, RETURN=MINIMAL'};
 const compressed=(value)=>gzipSync(JSON.stringify(value));
 const savedMinimal=await request(savePath,'PUT',compressed({version:1,elements:[{id:'gzip-é'}]}),'alice',compressedHeaders);
 assert.equal(savedMinimal.r.status,200);
 assert.deepEqual(savedMinimal.data,{id:saveFixture.id,name:'Save contract',userId:'alice',collectionId:null,accessLevel:'owner',version:2,createdAt:saveFixture.createdAt,updatedAt:savedMinimal.data.updatedAt});
 assert.equal(new Date(savedMinimal.data.updatedAt).toISOString(),savedMinimal.data.updatedAt);
 assert.deepEqual((await request(savePath)).data.elements,[{id:'gzip-é'}]);
 apiError(await request(savePath,'PUT',Buffer.from('not gzip'),'alice',compressedHeaders),'INVALID_GZIP');
 apiError(await request(savePath,'PUT',compressed({version:2}).subarray(0,-4),'alice',compressedHeaders),'INVALID_GZIP');
 apiError(await request(savePath,'PUT',gzipSync('unparseable JSON'),'alice',compressedHeaders),'INVALID_JSON');
 apiError(await request(savePath,'PUT',compressed({version:2,padding:'é'.repeat(8*1024*1024)}),'alice',compressedHeaders),'REQUEST_TOO_LARGE');
 apiError(await request(savePath,'PUT',{},'alice',{'Content-Encoding':'made-up'}),'UNSUPPORTED_CONTENT_ENCODING');
 apiError(await request(savePath,'PUT',compressed({version:1,elements:[]}),'alice',compressedHeaders),'VERSION_CONFLICT');
 apiError(await request(savePath,'PUT',compressed({version:2,elements:[]}),'bob',compressedHeaders),'DRAWING_NOT_FOUND');
 apiError(await request(savePath,'PUT',compressed({version:2,elements:[]}),'alice',{...compressedHeaders,Origin:'http://evil.test'}),'CSRF_ORIGIN_REJECTED');
 assert.equal((await request(savePath)).data.version,2);
 assert.equal((await request(savePath+'/history')).data.retentionDays,null);
 assert.equal((await request(savePath,'DELETE')).r.status,200);
 ok('minimal gzip saves preserve authorization and CAS; invalid encodings and inflated byte limits are enforced; history reports unlimited retention');

 for(const [label,changes,minimal] of [
  ['full',{elements:[{id:'first'}]},false],
  ['minimal',{elements:[{id:'first'}],name:'Renamed',preview:'<svg id="first"/>'},true],
 ]){
  const fixture=(await request('/drawings','POST',{name:'Interleaved save',elements:[{id:'original'}]})).data;
  const path='/drawings/'+fixture.id;
  const saved=await request(path,'PUT',{version:1,...changes},'alice',{'x-test-interleave-save':'1',...(minimal?{Prefer:'return=minimal'}:{})});
  assert.equal(saved.r.status,200);
  assert.equal((await request(path)).data.version,3,`${label}: peer committed before the response`);
  assert.equal(saved.data.version,2,`${label}: PUT must acknowledge its own committed revision`);
  if(minimal)assert.equal('elements'in saved.data,false);
  else assert.deepEqual(saved.data.elements,changes.elements??fixture.elements);
  assert.equal(saved.data.name,changes.name??fixture.name);
  await request(path,'DELETE');
 }
 ok('full and minimal scene PUTs acknowledge their own revisions despite an interleaved peer save');

 const shape=(id,version=1,extra={})=>({id,type:'rectangle',version,versionNonce:version,...extra});
 const newScene=async(name,scene)=>{
  const drawing=(await request('/drawings','POST',{name,...scene})).data;
  const path='/drawings/'+drawing.id;
  return {path,read:async()=>(await request(path)).data,events:async()=>(await request(path+'/events?sessionId=reader&since=0')).data,patch:(changes,identity='alice',headers={})=>request(path+'/scene','PATCH',{upserts:[],removedIds:[],...changes},identity,headers)};
 };
 const deltas=await newScene('Deltas',{elements:[shape('a'),shape('b'),shape('c')],appState:{viewBackgroundColor:'#fff',gridSize:20},preview:'<svg/>'});
 const patched=await deltas.patch({baseVersion:1,upserts:[shape('b',2),shape('d')],removedIds:['a'],moves:[['d',null]],check:{count:3,versions:4}},'alice',{'X-Socket-Id':'tab-1'});
 assert.equal(patched.r.status,200);
 assert.equal(patched.data.version,2);
 assert.equal('elements'in patched.data,false);
 const afterPatch=await deltas.read();
 assert.deepEqual(afterPatch.elements,[shape('d'),shape('b',2),shape('c')]);
 assert.deepEqual(afterPatch.appState,{viewBackgroundColor:'#fff',gridSize:20});
 assert.equal(afterPatch.preview,'<svg/>');
 const deltaHistory=(await request(deltas.path+'/history')).data;
 assert.equal(deltaHistory.totalCount,1);
 assert.deepEqual((await request(deltas.path+'/history/'+deltaHistory.snapshots[0].id)).data.elements,[shape('a'),shape('b'),shape('c')]);
 const relayed=await deltas.events();
 assert.equal(relayed.version,2);
 assert.deepEqual(relayed.events.map(({event,sessionId,payload})=>({event,sessionId,payload})),[{event:'scene-delta',sessionId:'tab-1',payload:{baseVersion:1,version:2,drawingId:deltas.path.split('/').pop(),upserts:[shape('b',2),shape('d')],removedIds:['a'],moves:[['d',null]]}}]);
 ok('scene patches save, snapshot and relay element additions, edits, removals and moves as one revision');

 apiError(await deltas.patch({baseVersion:1,upserts:[shape('late')]}),'VERSION_CONFLICT');
 assert.equal((await deltas.patch({baseVersion:1})).data.currentVersion,2);
 for(const mismatch of [
  {removedIds:['missing']},
  {removedIds:['b'],upserts:[shape('b',3)]},
  {upserts:[shape('x'),shape('x')]},
  {moves:[['missing',null]]},
  {moves:[['b','missing']]},
  {moves:[['b',null],['b','c']]},
  {upserts:[shape('x')],check:{count:3,versions:4}},
  {upserts:[shape('x')],check:{count:4,versions:4}},
 ])apiError(await deltas.patch({baseVersion:2,...mismatch}),'DELTA_MISMATCH');
 for(const invalid of [{},{baseVersion:'2'},{baseVersion:2,upserts:[{}]},{baseVersion:2,removedIds:[1]},{baseVersion:2,moves:[['b']]},{baseVersion:2,check:{count:'3',versions:1}}])apiError(await deltas.patch(invalid),'INVALID_SCENE_CHANGES');
 apiError(await deltas.patch({baseVersion:2,appState:[]}),'INVALID_APP_STATE');
 apiError(await deltas.patch({baseVersion:2,files:{evil:{dataURL:'https://evil.test/image.png'}}}),'UNTRUSTED_IMAGE_REFERENCE');
 apiError(await deltas.patch({baseVersion:2},'bob'),'DRAWING_NOT_FOUND');
 apiError(await deltas.patch({baseVersion:2},null),'AUTH_REQUIRED');
 apiError(await deltas.patch({baseVersion:2},'alice',{Origin:'http://evil.test'}),'CSRF_ORIGIN_REJECTED');
 apiError(await request(deltas.path+'/scene'),'METHOD_NOT_ALLOWED');
 assert.deepEqual(await deltas.read(),afterPatch);
 assert.equal((await deltas.events()).events.length,1);
 const racing=await Promise.all(['x','y'].map(id=>deltas.patch({baseVersion:2,upserts:[shape(id)]})));
 assert.deepEqual(racing.map(({r})=>r.status).sort(),[200,409]);
 apiError(racing.find(({r})=>r.status===409),'VERSION_CONFLICT');
 assert.equal((await deltas.read()).elements.length,4);
 assert.equal((await deltas.events()).events.length,2,'a losing save must not relay its delta');
 ok('scene patches that are stale, mismatched, malformed, foreign or racing change nothing');

 const pixel={id:'photo',mimeType:'image/png',dataURL:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg=='};
 const withFile=await deltas.patch({baseVersion:3,upserts:[shape('img',1,{type:'image',fileId:'photo'})],files:{photo:pixel},appState:{viewBackgroundColor:'#000',gridSize:null}});
 assert.equal(withFile.r.status,200);
 const stored=await deltas.read();
 assert.equal(stored.files.photo.dataURL,'/api/files/'+stored.id+'/photo');
 const fileEvent=(await deltas.events()).events.at(-1).payload;
 assert.equal(fileEvent.files.photo.dataURL,stored.files.photo.dataURL,'relayed deltas must reference images instead of embedding them');
 assert.deepEqual(fileEvent.appState,{viewBackgroundColor:'#000',gridSize:null});
 await deltas.patch({baseVersion:4,upserts:[shape('huge',1,{text:'x'.repeat(600*1024)})]});
 await request(deltas.path,'PUT',{version:5,elements:[shape('b',9)]},'alice',{'X-Socket-Id':'not valid!'});
 const announced=await deltas.events();
 assert.deepEqual(announced.events.slice(-2).map(({event,sessionId,payload})=>[event,sessionId,payload.version,'upserts'in payload]),[['scene-saved','server',5,false],['scene-saved','server',6,false]]);
 assert.equal(announced.version,6);
 ok('patched images are stored once; oversized deltas and full saves are announced without their content');

 const beforePreview=await deltas.read();
 const previewOnly=await request(deltas.path,'PUT',{preview:'<svg id="new"/>',expectedVersion:6},'alice',{Prefer:'return=minimal'});
 assert.equal(previewOnly.data.version,6);
 assert.equal('skipped'in previewOnly.data,false);
 assert.equal((await request(deltas.path+'/preview')).data.preview,'<svg id="new"/>');
 const stalePreview=await request(deltas.path,'PUT',{preview:'<svg id="stale"/>',expectedVersion:5},'alice',{Prefer:'return=minimal'});
 assert.equal(stalePreview.r.status,200);
 assert.equal(stalePreview.data.skipped,true);
 assert.deepEqual({...await deltas.read(),updatedAt:0},{...beforePreview,preview:'<svg id="new"/>',updatedAt:0});
 assert.equal((await request(deltas.path+'/history')).data.totalCount,5);
 const bucket=await mf.getR2Bucket('BUCKET');
 const sceneObjects=async()=>(await bucket.list({prefix:'alice/scenes/'+stored.id+'/'})).objects.length;
 assert.equal(await sceneObjects(),6,'a replaced preview must not leave its scene object behind');
 const reads=await Promise.all(Array.from({length:12},(_,i)=>i%3?request(deltas.path):request(deltas.path,'PUT',{preview:'<svg id="'+i+'"/>',expectedVersion:6})));
 assert.ok(reads.every(({r})=>r.status===200),'reads must survive a concurrent preview replacement');
 assert.equal(await sceneObjects(),6);
 const combined=(fields)=>request(deltas.path,'PUT',{name:'Combined',preview:'<svg id="combined"/>',...fields});
 const staleCombined=await combined({expectedVersion:5});
 assert.deepEqual([staleCombined.r.status,staleCombined.data.version,staleCombined.data.name],[200,6,beforePreview.name]);
 assert.notEqual((await request(deltas.path+'/preview')).data.preview,'<svg id="combined"/>');
 const eventsBefore=(await deltas.events()).events.length;
 const savedTogether=await combined({expectedVersion:6});
 assert.deepEqual([savedTogether.data.version,savedTogether.data.name,savedTogether.data.preview],[6,'Combined','<svg id="combined"/>']);
 apiError(await combined({version:5}),'VERSION_CONFLICT');
 apiError(await combined({collectionId:'missing'}),'COLLECTION_NOT_FOUND');
 const renames=await Promise.all(['R1','R2','R3'].map((name,i)=>request(deltas.path,'PUT',{name,preview:'<svg id="r'+i+'"/>'})));
 assert.deepEqual(renames.map(({r,data})=>[r.status,data.version,data.name]),[[200,6,'R1'],[200,6,'R2'],[200,6,'R3']]);
 assert.equal((await request(deltas.path+'/history')).data.totalCount,5);
 assert.equal((await deltas.events()).events.length,eventsBefore);
 assert.equal(await sceneObjects(),6);
 ok('a name or collection sent with a thumbnail keeps the version and history and obeys the same guards');
 ok('thumbnail saves keep the version and history, skip stale renders and stay consistent with concurrent reads');

 const restorable=await newScene('Restore',{elements:[shape('kept',1),shape('gone',1)],appState:{viewBackgroundColor:'#111'}});
 await restorable.patch({baseVersion:1,upserts:[shape('kept',7),shape('later',3)],removedIds:['gone'],appState:{viewBackgroundColor:'#222',defaultElementStyle:{strokeColor:'#1971c2'}}});
 const target=(await request(restorable.path+'/history')).data.snapshots[0];
 const restored=await request(restorable.path+'/history/'+target.id+'/restore','POST',{});
 assert.equal(restored.r.status,200);
 assert.equal(restored.data.version,3);
 assert.deepEqual(restored.data.elements.map(({id,version,isDeleted})=>[id,version,isDeleted===true]),[['kept',8,false],['gone',8,false],['later',8,true]]);
 assert.deepEqual(restored.data.appState,{viewBackgroundColor:'#111',defaultElementStyle:{strokeColor:'#1971c2'}});
 assert.equal((await restorable.events()).events.at(-1).event,'scene-saved');
 assert.equal((await request(restorable.path+'/history')).data.totalCount,2);
 apiError(await request(restorable.path+'/history/'+target.id+'/restore','POST',{},'bob'),'DRAWING_NOT_FOUND');
 ok('history restores supersede newer copies, tombstone later elements and keep board settings');

 const style={strokeColor:'#1971c2',strokeWidth:2};
 assert.equal((await request('/auth/preferences','PUT',{defaultElementStyle:style})).r.status,200);
 assert.deepEqual((await request('/auth/preferences')).data.preferences.defaultElementStyle,style);
 for(const bad of ['red',{},{strokeWidth:'wide'},{unknown:1}])apiError(await request('/auth/preferences','PUT',{defaultElementStyle:bad}),'INVALID_PREFERENCES');
 assert.deepEqual((await request('/auth/preferences')).data.preferences.defaultElementStyle,style);
 assert.equal((await request('/auth/preferences','PUT',{defaultElementStyle:null})).data.preferences.defaultElementStyle,null);
 const board=await newScene('Board style',{elements:[shape('a')],appState:{gridSize:20}});
 await request(board.path,'PUT',{version:1,appState:{gridSize:20,defaultElementStyle:style}});
 await request(board.path,'PUT',{version:2,elements:[shape('a',2)],appState:{gridSize:30}});
 assert.deepEqual((await board.read()).appState,{gridSize:30,defaultElementStyle:style});
 apiError(await request(board.path,'PUT',{version:3,appState:{defaultElementStyle:{strokeWidth:'wide'}}}),'INVALID_APP_STATE');
 await board.patch({baseVersion:3,appState:{gridSize:30,defaultElementStyle:null}});
 assert.deepEqual((await board.read()).appState,{gridSize:30});
 ok('account and board default styles are validated, survive ordinary saves and can be cleared');
 for(const {path} of [deltas,restorable,board])await request(path,'DELETE');
 assert.equal(await sceneObjects(),0);

 assert.equal((await request('/auth/preferences')).data.preferences.appendDroppedDrawings,false);
 const setPreference=await request('/auth/preferences','PUT',compressed({appendDroppedDrawings:true}),'alice',compressedHeaders);
 assert.equal(setPreference.r.status,200);
 assert.equal(setPreference.data.preferences.appendDroppedDrawings,true);
 apiError(await request('/auth/preferences','PUT',{appendDroppedDrawings:'false'}),'INVALID_PREFERENCES');
 assert.equal((await request('/auth/preferences')).data.preferences.appendDroppedDrawings,true);
 assert.equal((await request('/auth/preferences','GET',undefined,'bob')).data.preferences.appendDroppedDrawings,false);
 assert.equal((await request('/auth/preferences','PUT',{appendDroppedDrawings:false})).data.preferences.appendDroppedDrawings,false);
 ok('boolean drop-to-append preference defaults off, persists across requests and is isolated by user');

 const trashFixture=(await request('/drawings','POST',{name:'Trash guard',elements:[{id:'before-trash'}]})).data;
 const trashPath='/drawings/'+trashFixture.id, guardedDelete=trashPath+'?requireTrashed=1';
 assert.equal((await request(trashPath,'PUT',{version:1,elements:[{id:'after-save'}]})).r.status,200);
 const snapshot=(await request(trashPath+'/history')).data.snapshots[0];
 apiError(await request(guardedDelete,'DELETE'),'DRAWING_NOT_TRASHED');
 assert.equal((await request(trashPath)).data.id,trashFixture.id);
 await request(trashPath,'PUT',{collectionId:'trash'});
 apiError(await request(guardedDelete,'DELETE',undefined,'bob'),'DRAWING_NOT_FOUND');
 await request(trashPath,'PUT',{collectionId:null});
 apiError(await request(guardedDelete,'DELETE'),'DRAWING_NOT_TRASHED');
 const intact=(await request(trashPath)).data;
 assert.equal(intact.name,'Trash guard');
 assert.deepEqual(intact.elements,[{id:'after-save'}]);
 assert.deepEqual((await request(trashPath+'/history/'+snapshot.id)).data.elements,[{id:'before-trash'}]);
 await request(trashPath,'PUT',{collectionId:'trash'});
 assert.equal((await request(guardedDelete,'DELETE')).r.status,200);
 apiError(await request(trashPath),'DRAWING_NOT_FOUND');
 ok('permanent deletion with requireTrashed rejects untrashed, restored and foreign drawings');
 const e={id:'shape',type:'rectangle',version:1,versionNonce:1,x:10,y:20,width:100,height:100};
 let saved=(await request('/drawings/'+d.id,'PUT',{version:d.version,elements:[e],appState:{viewBackgroundColor:'#fff'}})).data;assert.equal(saved.elements.length,1);assert.equal(saved.version,2);
 apiError(await request('/drawings/'+d.id,'PUT',{version:1,elements:[]}),'VERSION_CONFLICT');assert.equal((await request('/drawings/'+d.id)).data.elements.length,1);ok('R2 scene persistence and optimistic conflict protection');
 const pair=await Promise.all([request('/drawings/'+d.id,'PUT',{version:2,elements:[{...e,x:20}]}),request('/drawings/'+d.id,'PUT',{version:2,elements:[{...e,x:30}]})]);assert.deepEqual(pair.map(x=>x.r.status).sort(),[200,409]);apiError(pair.find(x=>x.r.status===409),'VERSION_CONFLICT');ok('simultaneous D1 writes have exactly one winner');
 let h=(await request('/drawings/'+d.id+'/history')).data;assert.equal(h.totalCount,2);let s=(await request('/drawings/'+d.id+'/history/'+h.snapshots[1].id)).data;assert.equal(s.elements.length,0);assert.equal((await request('/drawings/'+d.id+'/history/'+h.snapshots[1].id+'/restore','POST',{})).r.status,200);assert.equal((await request('/drawings/'+d.id)).data.elements.every(x=>x.isDeleted),true);assert.equal((await request('/drawings/'+d.id+'/history')).data.totalCount,3);ok('history read and restore preserve a reversible snapshot');
 const image=Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==','base64'));
 const up=await request('/drawings/'+d.id+'/files/image1','PUT',image,'alice',{'Content-Type':'image/png'});assert.equal(up.r.status,200);const f={id:'image1',mimeType:'image/png',dataURL:up.data.url,created:1};saved=(await request('/drawings/'+d.id,'PUT',{files:{image1:f}})).data;assert.equal(Object.keys(saved.files).length,1);assert.equal((await request('/files/'+d.id+'/image1')).data.byteLength,image.length);assert.equal((await request('/files/'+d.id+'/image1','GET',undefined,'bob')).r.status,404);ok('R2 image upload, private download, and file reference persistence');
 await assertRevalidation('/files/'+d.id+'/image1','DRAWING_NOT_FOUND',false);
 ok('files revalidate privately only after authorization');
 assert.equal((await request('/drawings/'+d.id,'PUT',{files:{evil:{dataURL:'https://evil.test/image.png'}}})).r.status,400);assert.equal((await request('/drawings/'+d.id)).data.files.image1.dataURL,up.data.url);ok('external file references rejected without losing existing images');
 const dup=(await request('/drawings/'+d.id+'/duplicate','POST',{})).data;assert.ok(dup.id&&dup.id!==d.id);assert.ok(dup.files.image1.dataURL.includes(dup.id));ok('duplicate preserves image bytes with independent file references');
 await request('/library','PUT',{items:[{id:'lib'}]});assert.equal((await request('/library')).data.items[0].id,'lib');await request('/auth/preferences','PUT',{theme:'dark',language:'en'});assert.equal((await request('/auth/preferences')).data.preferences.theme,'dark');ok('library and preferences persist in D1');
 await request('/drawings/'+d.id,'PUT',{collectionId:'trash'});assert.equal((await request('/drawings?collectionId=trash')).data.totalCount,1);await request('/drawings/'+d.id,'PUT',{collectionId:null});assert.equal((await request('/drawings?collectionId=null')).data.totalCount,1);ok('trash and restore; unorganized collection filtering');
 await request('/drawings/'+d.id+'/events?sessionId=session-a','POST',{event:'element-update',payload:{elements:[e],username:'spoof'}});const ev=(await request('/drawings/'+d.id+'/events?sessionId=session-b&since=0')).data;assert.equal(ev.events.find(e=>e.event==='element-update').payload.elements[0].id,'shape');assert.notEqual(ev.events.find(e=>e.event==='element-update').payload.username,'spoof');assert.equal((await request('/drawings/'+d.id+'/events?sessionId=session-c','GET',undefined,'bob')).r.status,404);ok('cross-session collaboration event delivery and ownership');
 const backup=await request('/export/excalidash');assert.equal(backup.r.status,200);const {default:JSZip}=await import('jszip');const zip=await JSZip.loadAsync(backup.data);const manifest=JSON.parse(await zip.file('excalidash.manifest.json').async('string'));assert.equal(manifest.drawings.length,2);const scene=JSON.parse(await zip.file(manifest.drawings[0].filePath).async('string'));assert.ok(scene.files.image1.dataURL.startsWith('data:image/png;base64,'));ok('original .excalidash ZIP manifest and embedded image export');
 const form=(bytes=backup.data)=>{const f=new FormData();f.set('archive',new File([bytes],'backup.excalidash'));return f;};
 apiError(await request('/import/excalidash/verify','POST',form(new Uint8Array(20*1024*1024+1))),'ARCHIVE_UPLOAD_TOO_LARGE');
 const tooManyCollections=new JSZip();tooManyCollections.file('excalidash.manifest.json',JSON.stringify({format:'excalidash',formatVersion:1,collections:Array.from({length:501},(_,i)=>({id:'collection-'+i})),drawings:[]}));
 apiError(await request('/import/excalidash/verify','POST',form(await tooManyCollections.generateAsync({type:'uint8array'}))),'ARCHIVE_CONTENT_TOO_LARGE');
 ok('archive upload and content limits preserve distinct 413 messages and codes');
 assert.equal((await request('/import/excalidash/verify','POST',form(),'bob')).data.valid,true);assert.equal((await request('/import/excalidash','POST',form(),'bob')).r.status,200);assert.equal((await request('/drawings','GET',undefined,'bob')).data.totalCount,2);assert.equal((await request('/drawings')).data.totalCount,2);ok('backup verify/import round trip preserves owners and originals');
 await request('/collections/'+c.id,'DELETE');assert.equal((await request('/drawings/'+dup.id)).data.collectionId,null);await request('/drawings/'+dup.id,'DELETE');assert.equal((await request('/drawings/'+dup.id)).r.status,404);assert.equal((await request('/files/'+dup.id+'/image1')).r.status,404);ok('collection removal unorganizes drawings; permanent deletion cleans file access');
 const upgrade=new Miniflare(options);
 try{
  const [initial,migration]=migrations;
  assert.equal(initial,'0000_thick_baron_zemo.sql');
  await initializeDatabase(upgrade,[initial]);
  const oldRequest=requestFor(upgrade);
  const db=await upgrade.getD1Database('DB');
  const index=()=>db.prepare("SELECT sql FROM sqlite_master WHERE type='index' AND name='drawings_collection_updated_at'").first('sql');
  assert.equal(await index(),null);
  const collection=(await oldRequest('/collections','POST',{name:'Legacy Collection'})).data;
  const seeded=(await oldRequest('/drawings','POST',{name:'Legacy Drawing',collectionId:collection.id,elements:[e],preview:'<svg/>'})).data;
  const legacyPath='/drawings/'+seeded.id;
  const legacyElement={...e,x:42};
  const saved=await oldRequest(legacyPath,'PUT',{version:1,elements:[legacyElement],appState:{viewBackgroundColor:'#111'}});
  assert.equal(saved.r.status,200);
  const before=await oldRequest(legacyPath);
  const history=(await oldRequest(legacyPath+'/history')).data;
  assert.equal(history.totalCount,1);
  const snapshotPath=legacyPath+'/history/'+history.snapshots[0].id;
  assert.match(migration??'',/^0001_.*\.sql$/,'an append-only upgrade migration is required');
  await initializeDatabase(upgrade,[migration]);
  assert.match(await index(),/ON `drawings` \(`collectionId`,`updatedAt`\)/i);
  assert.deepEqual((await oldRequest(legacyPath)).data,before.data);
  assert.deepEqual((await oldRequest('/collections')).data.map(({id,name})=>({id,name})),[{id:collection.id,name:'Legacy Collection'}]);
  const next=await oldRequest(legacyPath,'PUT',{version:2,elements:[{...legacyElement,x:55}]});
  assert.equal(next.r.status,200);
  assert.equal(next.data.version,3);
  assert.equal(next.data.collectionId,collection.id);
  assert.deepEqual(next.data.appState,{viewBackgroundColor:'#111'});
  assert.equal(next.data.preview,'<svg/>');
  assert.deepEqual((await oldRequest(snapshotPath)).data.elements,[e]);
  assert.equal((await oldRequest(legacyPath+'/history')).data.totalCount,2);
 }finally{await upgrade.dispose()}
 ok('0001 upgrades a seeded 0000 database without losing drawing, collection or snapshot data');
 writeFileSync('tests/adapter-results.json',JSON.stringify({passed:results.length,results},null,2));
 console.log(`${results.length} integration checks passed`);
}finally{await mf.dispose()}
