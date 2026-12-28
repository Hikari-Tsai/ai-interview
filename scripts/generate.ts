import { readDirectory,readJson,writeJson,limitFromEnv } from './lib/io.ts';
import { loadText,fetchArticle,sourcePath } from './lib/sources.ts';
import { answerInputHash,answerContentHash,validateAnswer,shouldGenerate,buildPrompt,PROMPT_VERSION,boundSources } from './lib/answers.ts';
import {hash} from './lib/pipeline.ts';
import {findNewlyStale} from './lib/freshness.ts';
import Anthropic from '@anthropic-ai/sdk';
import {answerFormat,claudeSettings,completedText} from './lib/claude.ts';
import type { Answer, Question, SourceRecord } from '../src/lib/types.ts';
type Job={status:'ready'|'pending'|'failed';attempts:number;inputHash?:string;sourceHash?:string;nextRetryAt?:string;error?:string;updatedAt:string};
async function main(){
 const {key,model}=claudeSettings();
 const client=key?new Anthropic({apiKey:key}):undefined;
 const force=process.argv.includes('--force');
 const selected=new Set((process.env.GENERATION_IDS??'').split(',').filter(Boolean));
 const state=await readJson<Record<string,Job>>('data/state/generation.json',{});
 const maxTokens=limitFromEnv('CLAUDE_MAX_TOKENS',48000,64000);
 const sourceCharacters=limitFromEnv('LLM_SOURCE_CHAR_LIMIT',120000,120000);
 if(maxTokens<100||sourceCharacters<1000)throw new Error('Generation budgets must be at least 100 output tokens and 1000 source characters');
 const cap=limitFromEnv('GENERATION_LIMIT',10,1000);const fetchCap=limitFromEnv('GENERATION_SOURCE_FETCH_LIMIT',10,200);
 let generated=0,attempted=0,fetched=0;
 for(const q of (await readDirectory<Question>('data/questions')).filter(q=>q.active&&(!selected.size||selected.has(q.id)))) {
  const answerFile=`data/answers/${q.id}.json`;
  const old=await readJson<Answer|undefined>(answerFile,undefined);
  const override=await readJson<{pin:boolean;answer:Answer}|undefined>(`data/overrides/${q.id}.json`,undefined);
  const records=(await Promise.all(q.links.map(l=>readJson<SourceRecord|undefined>(sourcePath(l.url),undefined)))).filter((r):r is SourceRecord=>!!r);
  const grounded=records.filter(r=>r.contentHash);
  if(override?.pin){
   const checked=validateAnswer(override.answer,q,q.links.map(l=>l.url),true);
   const expected=checked.model==='codex-source-reviewed'?answerContentHash(q):answerInputHash(q,grounded.map(r=>({url:r.url,contentHash:r.contentHash})),checked.model,checked.promptVersion);
   await writeJson(answerFile,checked.inputHash===expected?checked:{...checked,status:'stale'});
   continue;
  }
  let dependencyHash=hash(grounded.map(r=>({url:r.url,contentHash:r.contentHash})).sort((a,b)=>a.url.localeCompare(b.url)));
  const previous=state[q.id];
  if(old?.status==='ready'&&old.model==='codex-source-reviewed'&&old.promptVersion===PROMPT_VERSION&&old.inputHash===answerContentHash(q)&&!force&&(!previous?.sourceHash||previous.sourceHash===dependencyHash)) {
   validateAnswer(old,q,q.links.map(l=>l.url),true);
   state[q.id]={status:'ready',attempts:0,inputHash:old.inputHash,sourceHash:dependencyHash,updatedAt:previous?.updatedAt??new Date().toISOString()};continue;
  }
  // A ready answer is checked against the model and prompt that wrote it, so changing either
  // does not take published answers offline. Use --force (optionally with GENERATION_IDS) to upgrade them.
  const writtenBy=old?.status==='ready'?old:{model,promptVersion:PROMPT_VERSION};
  let inputHash=answerInputHash(q,grounded.map(r=>({url:r.url,contentHash:r.contentHash})),writtenBy.model,writtenBy.promptVersion);
  if(!force&&!shouldGenerate(old,inputHash)){try{validateAnswer(old,q,grounded.map(r=>r.url),true);continue;}catch{/* invalid old output is retried */}}
  // Preserve last good content while accurately labeling its freshness.
  if(old&&old.status!=='stale')await writeJson(answerFile,{...old,status:'stale'});
  // Questions whose links can never supply text are answered from model knowledge and shown with a warning.
  // Links not fetched yet, or that failed, stay pending so a temporary outage cannot downgrade an answer.
  const llmOnly=!grounded.length&&q.links.every(l=>records.some(r=>r.url===l.url&&r.status==='unsupported'));
  if(!grounded.length&&!llmOnly){state[q.id]={...previous,status:'pending',attempts:previous?.attempts??0,inputHash,error:'No supported extracted source material is available yet.',updatedAt:previous?.status==='pending'?previous.updatedAt:new Date().toISOString()};continue;}
  if(!client){state[q.id]={...previous,status:'pending',attempts:previous?.attempts??0,inputHash,error:'Configure ANTHROPIC_API_KEY.',updatedAt:previous?.status==='pending'?previous.updatedAt:new Date().toISOString()};continue;}
  if(attempted>=cap||(!force&&previous?.nextRetryAt&&Date.parse(previous.nextRetryAt)>Date.now()))continue;
  try {
   const sources:{url:string;text:string}[]=[];
   for(let record of grounded){
    let text=await loadText(record);
    if(!text&&fetched<fetchCap){record=await fetchArticle(record.url,record);fetched++;await writeJson(sourcePath(record.url),record);text=await loadText(record);}
    if(!text)throw new Error('Article snapshot unavailable within fetch limit; retry next run.');
    sources.push({url:record.url,text});
   }
   // Never fabricate a source-backed answer from an inaccessible link label.
   if(!sources.length&&!llmOnly)throw new Error('No extracted article text available; waiting for supported source material.');
   const actualRecords=await Promise.all(sources.map(s=>readJson<SourceRecord>(sourcePath(s.url),null as any)));
   inputHash=answerInputHash(q,actualRecords.map(r=>({url:r.url,contentHash:r.contentHash})),model);
   dependencyHash=hash(actualRecords.map(r=>({url:r.url,contentHash:r.contentHash})).sort((a,b)=>a.url.localeCompare(b.url)));
   attempted++;
   const lengthFeedback=previous?.error?.startsWith('Long-form length')
    ?`\nA previous attempt failed the length check: ${previous.error} Regenerate from the supplied original sources. Aim for the middle of each language's requested range. Add missing explanations, assumptions and concrete examples when short; remove repetition when long. Do not merely pad the text.`:'';
   // Streaming keeps long generations from hitting HTTP timeouts; max_tokens covers thinking and visible text.
   const message=await client.messages.stream({model,max_tokens:maxTokens,output_config:{effort:'high',format:answerFormat},system:'You write careful interview study notes and valid JSON.',messages:[{role:'user',content:buildPrompt(q,boundSources(sources,sourceCharacters))+lengthFeedback}]},{signal:AbortSignal.timeout(900000)}).finalMessage();
   const text=completedText(message);
   let payload:unknown;
   try{payload=JSON.parse(text);}catch{throw new Error('Model returned invalid JSON; no answer saved.');}
   if(!payload||typeof payload!=='object'||Array.isArray(payload))throw new Error('Model returned an invalid answer object.');
   // Original-question provenance is deterministic; article citations remain model-selected and validated.
   const cited=(payload as {sourceUrls?:unknown}).sourceUrls;
   const sourceUrls=Array.isArray(cited)?[...new Set([...cited,q.source.url,q.source.repo])]:cited;
   const answer=validateAnswer({...payload,sourceUrls,questionId:q.id,inputHash,status:'ready',generatedAt:new Date().toISOString(),model,promptVersion:PROMPT_VERSION},q,sources.map(s=>s.url));
   await writeJson(answerFile,answer);
   state[q.id]={status:'ready',attempts:(previous?.attempts??0)+1,inputHash,sourceHash:dependencyHash,updatedAt:new Date().toISOString()};generated++;
   console.log(`${q.id}: generated ${PROMPT_VERSION} (${generated}/${cap})`);
  } catch(e:any) {
   const attempts=(previous?.attempts??0)+1;
   state[q.id]={...previous,status:'failed',attempts,inputHash,error:String(e.message).slice(0,500),updatedAt:new Date().toISOString(),nextRetryAt:new Date(Date.now()+Math.min(86400000,3600000*2**Math.min(attempts-1,5))).toISOString()};
   console.error(`${q.id}: ${state[q.id].error}`);
  }
  await writeJson('data/state/generation.json',state);
 }
 // Later jobs may refresh shared source metadata after earlier questions were seen.
 // Mark affected answers stale now so validation can commit the successful batch.
 const questions=await readDirectory<Question>('data/questions');
 const answers=await readDirectory<Answer>('data/answers');
 const records=await readDirectory<SourceRecord>('data/sources');
 const pinnedIds=new Set((await readDirectory<{pin:boolean;answer:Answer}>('data/overrides')).filter(item=>item.pin).map(item=>item.answer.questionId));
 const newlyStale=findNewlyStale(questions,answers,records,pinnedIds);
 for(const id of newlyStale){
  const answer=answers.find(item=>item.questionId===id)!;
  await writeJson(`data/answers/${id}.json`,{...answer,status:'stale'});
  // Keep retry eligibility and the previous successful source baseline.
  const previous=state[id];
  state[id]={...previous,status:'pending',attempts:previous?.attempts??0,updatedAt:new Date().toISOString()};
  console.log(`${id}: marked stale after a shared source changed during generation`);
 }
 await writeJson('data/state/generation.json',state);
 console.log(`Generated ${generated}; attempted ${attempted}; ${Object.values(state).filter(j=>j.status!=='ready').length} pending/failed jobs. ${client?`Model: ${model}.`:'No model requests made: ANTHROPIC_API_KEY is missing.'}`);
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
