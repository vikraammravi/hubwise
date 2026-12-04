import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import vm from "node:vm";
import ts from "typescript";
const actorId="11111111-1111-1111-1111-111111111111";
const targetId="22222222-2222-2222-2222-222222222222";
function load(path,require){const exports={};vm.runInNewContext(ts.transpileModule(fs.readFileSync(path,"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,{exports,require,Response,URL});return exports;}
function deletion(role="CENTRAL_ADMIN",signedIn=true,fail=false){
  const removed=[];
  const session={auth:{getUser:async()=>({data:{user:signedIn?{id:actorId}:null},error:null})},from(){const query={select(){return query;},eq(column,value){query.id=value;return query;},single:async()=>({data:query.id===actorId?{role,status:"active"}:{id:targetId},error:null})};return query;}};
  const api=load("src/server/business/users/delete-user.ts",name=>name==="server-only"?{}:name.includes("/server")?{createSupabaseServer:async()=>session}:name.includes("supabase/admin")?{createSupabaseAdmin:()=>({auth:{admin:{deleteUser:async id=>{removed.push(id);return {error:fail?new Error("failure"):null};}}}})}:{activeRole:profile=>profile.status==="active"?profile.role:null});
  return {removed,run:(id=targetId,origin="http://localhost:3000")=>api.DELETE(new Request(`http://localhost:3000/api/admin/users/${id}`,{method:"DELETE",headers:{origin}}),{params:Promise.resolve({id})})};
}
test("user deletion requires active admin, matching origin and a different account",async()=>{
  for(const role of ["BRANCH_MANAGER","BRANCH_EMPLOYEE"]){const api=deletion(role);assert.equal((await api.run()).status,403);assert.equal(api.removed.length,0);}
  assert.equal((await deletion("CENTRAL_ADMIN",false).run()).status,401);
  const api=deletion();assert.equal((await api.run(actorId)).status,400);assert.equal((await api.run(targetId,"https://other.invalid")).status,403);assert.equal(api.removed.length,0);
});
test("admin deletion removes the auth account and does not report success on failure",async()=>{
  const api=deletion();assert.equal((await api.run()).status,200);assert.deepEqual(api.removed,[targetId]);
  assert.equal((await deletion("CENTRAL_ADMIN",true,true).run()).status,400);
});
// Recovery link handling (/auth/confirm) is tested in src/app/auth/confirm/route.test.ts.
test("new password checks enforce length and matching confirmation",()=>{
  const api=load("src/lib/passwords.ts",()=>{});
  assert.throws(()=>api.validateNewPassword("short","short"));
  assert.throws(()=>api.validateNewPassword("secure-password","different-password"));
  assert.doesNotThrow(()=>api.validateNewPassword("secure-password","secure-password"));
});
