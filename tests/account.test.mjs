import fs from 'node:fs';
import ts from 'typescript';
import assert from 'node:assert/strict';
const compile=path=>ts.transpile(fs.readFileSync(path,'utf8'),{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS});
const roles={};new Function('exports',compile('src/lib/roles.ts'))(roles);
const person=(role,status='active')=>({id:role,role,status});
for(const [module] of roles.MODULES){assert.equal(roles.canAccess(person('superuser'),module,3),true);assert.equal(roles.canAccess(person('superuser','inactive'),module),false);}
assert.equal(roles.canAccess(person('staff'),'equipment',2),false);
const changed={...person('staff'),permissions:{...roles.defaultPermissions('staff'),equipment:2}};
assert.equal(roles.canAccess(changed,'equipment',2),true);assert.equal(roles.canAccess(changed,'equipment',3),false);
assert.equal(roles.canManageUser(person('admin'),person('superuser')),false);assert.equal(roles.canManageUser(person('superuser'),person('superuser')),false);assert.equal(roles.canManageUser(person('admin'),person('staff')),true);
assert.equal(roles.passwordError('short'),roles.passwordError('lowercase1'));assert.equal(roles.passwordError('Password1'),null);
for(const key of roles.ROLE_ORDER)assert.ok(roles.ROLE_NAMES[key]&&!/[a-z]/.test(roles.ROLE_NAMES[key]));
let scenario={actor:person('superuser'),target:{...person('staff'),email:'staff@example.com',full_name:'Staff'},definitions:{},mutations:0};let handler;
const admin={auth:{getUser:async token=>({data:{user:token==='valid'?{id:scenario.actor.id}:null},error:token==='valid'?null:Error('bad')}),admin:{createUser:async()=>{scenario.mutations++;return {data:{user:{id:'new'}},error:null}},deleteUser:async()=>({error:null}),updateUserById:async()=>{scenario.mutations++;return {error:null}}}},from(table){let key;let userId;const chain={select(){return chain},eq(column,value){if(column==='key')key=value;if(column==='id')userId=value;return chain},single:async()=>({data:table==='app_roles'?{permissions:scenario.definitions[key]||roles.defaultPermissions(key)}:userId===scenario.actor.id?scenario.actor:scenario.target,error:null}),order:async()=>({data:[scenario.actor,scenario.target],error:null}),upsert(){return chain},update(){scenario.mutations++;return chain}};return chain}};
new Function('require','Deno','exports',compile('supabase/functions/account-admin/index.ts'))(()=>({createClient:()=>admin}),{env:{get:()=>''},serve:fn=>handler=fn},{});
const request=(body,token='valid')=>handler(new Request('https://local.test',{method:'POST',headers:{'content-type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(body)}));
assert.equal((await request({action:'list'},'')).status,401);
assert.equal((await request({action:'list'},'invalid')).status,401);
scenario.actor=person('superuser','inactive');assert.equal((await request({action:'list'})).status,403);
scenario.actor=person('staff');assert.equal((await request({action:'list'})).status,403);
scenario.actor=person('superuser');assert.equal((await request({action:'list'})).status,200);
assert.equal((await request({action:'password',id:'superuser',password:'Password1'})).status,403);
assert.equal((await request({action:'create',email:'new@example.com',full_name:'New',password:'Password1',role:'superuser'})).status,403);
assert.equal((await request({action:'create',email:'new@example.com',full_name:'New',password:'short',role:'staff'})).status,400);
scenario.actor=person('admin');scenario.definitions.admin={...roles.defaultPermissions('admin'),users:2};scenario.definitions.staff={...roles.defaultPermissions('staff'),users:3};
assert.equal((await request({action:'password',id:'staff',password:'Password1'})).status,403,'Cannot seize lower-ranked account with broader permissions');assert.equal(scenario.mutations,0);
scenario.definitions.staff=roles.defaultPermissions('staff');assert.equal((await request({action:'password',id:'staff',password:'Password1'})).status,200);assert.equal(scenario.mutations,1);
const sql=fs.readFileSync('supabase/migrations/20261026020000_account_and_role_access.sql','utf8');
for(const module of roles.MODULES)assert.ok(sql.includes("'"+module[0]+"'"));
assert.ok(sql.includes('AS RESTRICTIVE'));assert.ok(sql.includes('REVOKE UPDATE, DELETE ON public.users'));assert.ok(sql.includes('actor.id = target.id'));assert.ok(sql.includes("p_key = 'superuser'"));
console.log('PASS: role levels, disabled accounts, Russian labels, protected owners, no self-management, verified tokens, password validation, privilege dominance, SQL guards');
for (const module of ['users','staff','calendar','events','budgets','specifications','equipment','contacts','templates','dashboard','logistics']) {
  const manager = person('clerk');
  assert.equal(roles.canAccess(manager, module), true);
  assert.equal(roles.canAccess(manager, module, 2), true);
  assert.equal(roles.canAccess(manager, module, 3), true);
  assert.equal(roles.canAccess(person('clerk', 'inactive'), module), false);
  assert.equal(roles.canAccess({ ...manager, permissions: { ...roles.defaultPermissions('clerk'), [module]: 0 } }, module), false);
}
assert.equal(roles.canManageUser(person('clerk'), person('staff')), true);
assert.equal(roles.canManageUser(person('clerk'), person('admin')), false);
assert.equal(roles.canAccess(person('clerk'), 'roles'), false);

for (const key of ['roles','payments','personnel-report','settings']) assert.equal(roles.canAccess(person('clerk'),key),false);
