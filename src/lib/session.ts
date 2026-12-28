import {companyName} from './companies';
import type { Card,Locale } from './types';
export type AnswerKind='reference'|'llm';
export interface Filters { tags: string[]; match: 'any'|'all'; company: string; search: string; answers: AnswerKind[]; mode:'sequential'|'random'; seed:number; anchor:string }
const kinds:AnswerKind[]=['reference','llm'];
// The same rule decides the on-page LLM warning, the sidebar counts and the filter.
export function answerKind(card:Card,locale?:Locale):AnswerKind|undefined {
 if(card.answer?.status!=='ready'||(locale&&!card.answer.locales[locale]))return undefined;
 return card.llmOnly&&!(locale&&card.community?.[locale])?'llm':'reference';
}
export function readFilters(params: URLSearchParams): Filters {
 // Older shared links use ready=1 for "any answer", which now means both kinds.
 const answers=params.get('ready')==='1'?kinds:kinds.filter(kind=>params.getAll('answer').includes(kind));
 const seed = Number(params.get('seed') ?? 1);
 return { tags:[...new Set(params.getAll('tag').filter(Boolean))], match:params.get('match')==='all'?'all':'any', company:companyName(params.get('company')||''), search:params.get('search')||'', answers, mode:params.get('mode')==='random'?'random':'sequential', seed:Number.isSafeInteger(seed)?seed:1, anchor:params.get('anchor')||'' };
}
export function filterCards(cards: Card[], filters: Filters,locale?:Locale): Card[] {
 const query=filters.search.trim().toLocaleLowerCase();
 return cards.filter(card=>card.active && (!filters.company||card.companies.some(name=>companyName(name)===companyName(filters.company))) && (!filters.answers.length||filters.answers.includes(answerKind(card,locale)!)) &&
 (!filters.tags.length || (filters.match==='all' ? filters.tags.every(t=>card.tags.includes(t)) : filters.tags.some(t=>card.tags.includes(t)))) &&
 (!query || [card.id,card.original,card.topic,...card.tags,...Object.values(card.answer?.locales||{}).map(a=>a?.title||'')].join(' ').toLocaleLowerCase().includes(query)));
}
export function orderedIds(cards: Card[], mode: Filters['mode'], seed:number, anchor=''): string[] {
 const ids=[...cards].sort((a,b)=>a.number-b.number).map(c=>c.id);
 if(mode==='sequential') return ids;
 let value=seed>>>0;
 const random=()=>{value+=0x6D2B79F5;let x=value;x=Math.imul(x^(x>>>15),x|1);x^=x+Math.imul(x^(x>>>7),x|61);return ((x^(x>>>14))>>>0)/4294967296;};
 for(let i=ids.length-1;i>0;i--){const j=Math.floor(random()*(i+1));[ids[i],ids[j]]=[ids[j],ids[i]];}
 if(ids.includes(anchor)) return [anchor,...ids.filter(id=>id!==anchor)];
 return ids;
}
