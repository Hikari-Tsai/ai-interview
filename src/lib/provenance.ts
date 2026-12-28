import type {Answer,Question} from './types.ts';
// True when no article backs the answer: only the question itself, in the upstream repository, is cited.
// Derived from the citations so the reader warning cannot be forgotten or drift from the data.
export function isLlmOnly(answer:Pick<Answer,'sourceUrls'>,q:Pick<Question,'source'>):boolean{
 return !answer.sourceUrls.some(url=>url!==q.source.repo&&!url.startsWith(`${q.source.repo}/`));
}
