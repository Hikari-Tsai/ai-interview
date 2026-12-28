import test from 'node:test';
import assert from 'node:assert/strict';
import { answerKind, filterCards, orderedIds, readFilters } from '../src/lib/session.ts';
import type { Card } from '../src/lib/types.ts';
const cards = [
 {id:'Q0003',number:3,tags:['rag','production'],companies:['OpenAI'],original:'Deploy a retrieval system',active:true},
 {id:'Q0001',number:1,tags:['llm'],companies:['Meta'],original:'Attention mechanism',active:true},
 {id:'Q0002',number:2,tags:['rag'],companies:['OpenAI'],original:'Chunking strategy',active:true},
 {id:'Q0004',number:4,tags:['rag'],companies:[],original:'Old',active:false},
] as Card[];
test('default order uses immutable question number and excludes retired cards',()=>{
 assert.deepEqual(orderedIds(filterCards(cards,readFilters(new URLSearchParams())), 'sequential', 1), ['Q0001','Q0002','Q0003']);
});
test('any and all filters produce different bounded decks',()=>{
 const base=readFilters(new URLSearchParams('tag=rag&tag=production'));
 assert.deepEqual(filterCards(cards,base).map(c=>c.id),['Q0003','Q0002']);
 assert.deepEqual(filterCards(cards,{...base,match:'all'}).map(c=>c.id),['Q0003']);
});
test('search handles localized titles and combines with company',()=>{
 const localized=[{...cards[0],answer:{locales:{'zh-TW':{title:'檢索系統'}}}}] as Card[];
 assert.equal(filterCards(localized,{...readFilters(new URLSearchParams()),search:'檢索',company:'OpenAI'}).length,1);
 assert.equal(filterCards(localized,{...readFilters(new URLSearchParams()),company:'Meta'}).length,0);
});
test('answer filters separate reference-backed from LLM-only answers per language',()=>{
 const locales={'zh-TW':{title:'題目'},en:{title:'Question'}};
 const answered=[
  {...cards[1],answer:{status:'ready',locales}},
  {...cards[2],answer:{status:'ready',locales},llmOnly:true},
  {...cards[0],answer:{status:'ready',locales},llmOnly:true,community:{en:{}}},
  {...cards[0],id:'Q0005',number:5,answer:{status:'stale',locales}},
  {...cards[0],id:'Q0006',number:6},
 ] as unknown as Card[];
 const ids=(query:string,locale:'zh-TW'|'en'|'ja'='zh-TW')=>filterCards(answered,readFilters(new URLSearchParams(query)),locale).map(c=>c.id);
 assert.deepEqual(ids('answer=reference'),['Q0001']);
 assert.deepEqual(ids('answer=llm'),['Q0002','Q0003']);
 assert.deepEqual(ids('answer=llm','en'),['Q0002'],'a community answer replaces the LLM answer in its own language');
 assert.deepEqual(ids('answer=reference','en'),['Q0001','Q0003']);
 assert.deepEqual(ids('answer=reference&answer=llm'),['Q0001','Q0002','Q0003']);
 assert.deepEqual(ids('ready=1'),['Q0001','Q0002','Q0003'],'older shared links still mean any answer');
 assert.deepEqual(ids('answer=llm','ja'),[]);
 assert.deepEqual(ids('answer=evil').length,5);
 assert.equal(answerKind(answered[3],'en'),undefined);
});
test('seeded random contains every eligible card once and is reproducible',()=>{
 const deck=filterCards(cards,readFilters(new URLSearchParams()));
 const first=orderedIds(deck,'random',234);
 assert.equal(new Set(first).size,3);
 assert.deepEqual(first,orderedIds(deck,'random',234));
 assert.deepEqual([...first].sort(),['Q0001','Q0002','Q0003']);
});
test('random retains an eligible anchor, and never adds an ineligible anchor',()=>{
 assert.equal(orderedIds(cards.slice(0,3),'random',999,'Q0002')[0],'Q0002');
 assert.ok(!orderedIds(cards.slice(0,2),'random',999,'Q0099').includes('Q0099'));
});
test('malformed URL values get safe defaults and tags are deduplicated',()=>{
 const f=readFilters(new URLSearchParams('tag=rag&tag=rag&match=no&mode=evil&seed=NaN'));
 assert.deepEqual(f.tags,['rag']); assert.equal(f.match,'any'); assert.equal(f.mode,'sequential'); assert.equal(f.seed,1);
});
