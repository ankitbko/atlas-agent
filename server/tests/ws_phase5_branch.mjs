// Phase 5 branching round-trip (control-frame path, no model turn needed).
// Verifies: create what-if branch -> activeBranchId changes + branch added; switch to canon and
// back. branchId stamping of timeline events is covered by the offline unit test.
const ws = new WebSocket("ws://localhost:8088/invocations_ws");
let world=null, createdId=null;
const active=()=>world?.meta?.activeBranchId;
const ids=()=>(world?.branches||[]).map(b=>b.id);
function apply(doc,ops){for(const op of ops){const p=op.path.split("/").slice(1).map(s=>s.replace(/~1/g,"/").replace(/~0/g,"~"));let o=doc;for(let i=0;i<p.length-1;i++)o=o[p[i]];const l=p[p.length-1];if(op.op==="add"){if(l==="-"&&Array.isArray(o))o.push(op.value);else if(Array.isArray(o))o.splice(Number(l),0,op.value);else o[l]=op.value;}else if(op.op==="replace")o[l]=op.value;}return doc;}
const label="What-If "+Math.random().toString(36).slice(2,7);
let step=0, results={};
function next(){
  if(step===0){ console.log("baseline active:",active(),"| branches:",ids()); results.baseline=active();
    step=1; ws.send(JSON.stringify({type:"branch_timeline",label})); }
}
ws.onopen=()=>ws.send(JSON.stringify({type:"hello",worldId:"world_branch"}));
ws.onmessage=(ev)=>{const e=JSON.parse(ev.data);
 if(e.type==="STATE_SNAPSHOT"){world=e.snapshot; if(step===0) next();}
 else if(e.type==="STATE_DELTA"){if(world)world=apply(world,e.delta);}
 else if(e.type==="CUSTOM"&&e.name==="branch_changed"){
   if(step===1){ createdId=e.value.activeBranchId; results.created=createdId;
     console.log("created branch:",createdId,"| active:",active(),"| branches:",ids());
     step=2; setTimeout(()=>ws.send(JSON.stringify({type:"switch_branch",branchId:"main"})),50); }
   else if(step===2){ results.switchedMain=active();
     console.log("switched to canon | active:",active());
     step=3; setTimeout(()=>ws.send(JSON.stringify({type:"switch_branch",branchId:createdId})),50); }
   else if(step===3){ results.switchedBack=active();
     console.log("switched back | active:",active());
     const pass = results.created && results.created!==results.baseline
       && ids().includes(createdId) && results.switchedMain==="main" && results.switchedBack===createdId;
     console.log("\n── PHASE 5 BRANCH RESULTS ──");
     console.log("created new branch     :", results.created&&results.created!==results.baseline?"✓":"✗");
     console.log("branch in branches[]   :", ids().includes(createdId)?"✓":"✗");
     console.log("switch to canon        :", results.switchedMain==="main"?"✓":"✗");
     console.log("switch back to what-if :", results.switchedBack===createdId?"✓":"✗");
     console.log("\nRESULT:", pass?"PASS ✓":"FAIL ✗");
     setTimeout(()=>{ws.close();process.exit(pass?0:2);},200); }
 }
};
setTimeout(()=>{console.log("timeout");process.exit(3);},20000);
