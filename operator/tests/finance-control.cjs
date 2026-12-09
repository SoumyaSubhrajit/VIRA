// Isolated database; never reads real finance records or sends real emails.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict'),Module=require('node:module'),ts=require('typescript');
const root=path.resolve(__dirname,'..');
process.env.SCHEDULER_DB_PATH=path.join(fs.mkdtempSync(path.join(os.tmpdir(),'vira-finance-test-')),'test.sqlite');
const resolve=Module._resolveFilename;
Module._resolveFilename=function(name,...args){return resolve.call(this,name.startsWith('@/')?path.join(root,name.slice(2)):name,...args);};
require.extensions['.ts']=(mod,file)=>mod._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,file);
let sends=0;
const gmailPath=require.resolve('../lib/google/gmail.ts');
require.cache[gmailPath]={id:gmailPath,filename:gmailPath,loaded:true,exports:{sendWithConnectedGmail:async()=>{sends++;return {sent:true,attempted:true};}}};
const db=require('../lib/finance/db.ts'),control=require('../lib/finance/control.ts'),email=require('../lib/finance/email.ts'),fold=require('../lib/finance/foldCategorizer.ts');
const add=(sourceId,merchant,amount=100,occurredAt='2026-09-08T10:00:00.000Z')=>db.saveFinanceTransaction({sourceId,merchant,amount,occurredAt,source:'statement',direction:'debit',category:'Misc',reference:null,subject:'',sender:''});
async function main(){
  await add('1','Amazon');await add('2','Amazon');await add('3','Unknown Person');
  let rows=await db.getFinanceHistoryTransactions('2026-09');
  assert.equal(rows.find(r=>r.sourceId==='1').category,'Shopping');assert.equal(rows.find(r=>r.sourceId==='3').category,'Unclassified');
  await control.reviewTransaction({sourceId:'1',category:'Education',purpose:'Books for study',remember:true});
  rows=await db.getFinanceHistoryTransactions('2026-09');
  assert.equal(rows.find(r=>r.sourceId==='2').category,'Education');assert.equal(rows.find(r=>r.sourceId==='2').purpose,'');
  await control.reviewTransaction({sourceId:'2',category:'Gifts & Family',purpose:'Birthday gift',remember:true});
  assert.equal((await db.getFinanceHistoryTransactions('2026-09')).find(r=>r.sourceId==='1').category,'Education');
  await add('4','Amazon');assert.equal((await db.getFinanceHistoryTransactions('2026-09')).find(r=>r.sourceId==='4').category,'Gifts & Family');
  assert.equal((await db.getFinanceMonthSummaries())[0].spent,400);
  await fold.saveFoldCategoryOverride({sourceId:'fold-1',category:'Food & Drinks',merchant:'Swiggy Corner'});
  assert.equal((await fold.getFoldCategoryOverrides()).get('fold-1'),'Food & Drinks');
  await fold.saveFoldCategoryOverride({sourceId:'fold-1',category:'Groceries',merchant:'Swiggy Corner'});
  assert.equal((await fold.getFoldCategoryOverrides()).get('fold-1'),'Groceries');
  await assert.rejects(fold.saveFoldCategoryOverride({sourceId:'fold-2',category:'Not A Category',merchant:'X'}));
  await assert.rejects(fold.saveFoldCategoryOverride({sourceId:'',category:'Other',merchant:'X'}));
  await assert.rejects(control.saveFinancePreferences({dailyLimit:-1,emailEnabled:true,emailTime:'21:00'}));
  await control.saveFinancePreferences({dailyLimit:500,emailEnabled:true,emailTime:'21:00'});
  await add('5','Boundary',25,'2026-09-07T18:30:00.000Z');await add('6','Previous day',50,'2026-09-07T18:29:59.000Z');
  assert.equal((await control.dailyFinance(new Date('2026-09-08T16:00:00Z'))).spent,425);
  assert.equal((await email.dispatchFinanceEmail(new Date('2026-09-08T10:00:00Z'))).status,'not-due');
  assert.equal((await email.dispatchFinanceEmail(new Date('2026-09-08T16:00:00Z'))).status,'sent');
  assert.equal((await email.dispatchFinanceEmail(new Date('2026-09-08T16:01:00Z'))).status,'already-sent');assert.equal(sends,1);

  // Finance AI must fall back to Gemini when the preferred OpenAI call fails.
  const llm=require('../lib/finance/llm.ts');
  const realFetch=global.fetch, realOpenAi=process.env.OPENAI_API_KEY, realGemini=process.env.GEMINI_API_KEY;
  const calls=[];
  process.env.OPENAI_API_KEY='sk-test-openai-key-1234567890';
  process.env.GEMINI_API_KEY='AIza-test-gemini-key-1234567890';
  global.fetch=async (url)=>{
    calls.push(String(url));
    if(String(url).includes('api.openai.com')){
      return new Response(JSON.stringify({error:{message:'quota exceeded'}}),{status:429,headers:{'content-type':'application/json'}});
    }
    return new Response(JSON.stringify({candidates:[{content:{parts:[{text:'{"ok":true}'}]}}]}),{status:200,headers:{'content-type':'application/json'}});
  };
  try {
    const result=await llm.generateFinanceText({system:'Return JSON.',user:'{}',json:true});
    assert.equal(result.provider,'gemini');
    assert.equal(result.text,'{"ok":true}');
    assert(calls.some((url)=>url.includes('api.openai.com')));
    assert(calls.some((url)=>url.includes('generativelanguage.googleapis.com')));
  } finally {
    global.fetch=realFetch;
    if(realOpenAi===undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY=realOpenAi;
    if(realGemini===undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY=realGemini;
  }

  console.log('PASS: category suggestions, merchant rules, per-payment purposes, confirmed overrides, fold category overrides, preserved totals, validation, IST boundary, email timing, deduplication and AI provider fallback.');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
