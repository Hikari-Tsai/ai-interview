import Anthropic from '@anthropic-ai/sdk';

export const DEFAULT_MODEL='claude-opus-5-6';
const string={type:'string'};
const object=(properties:Record<string,unknown>)=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false});
const locale=object({title:string,intent:string,hint:{type:'array',items:string},summary:string,principle:string,tradeoff:string,implementation:string,production:string,supplementNote:string});
// Structure only. Lengths, citations and formulas are still enforced by validateAnswer.
export const answerFormat={type:'json_schema' as const,schema:object({sourceUrls:{type:'array',items:string},locales:object({'zh-TW':locale,en:locale,ja:locale})})};
export const commitFormat={type:'json_schema' as const,schema:object({subject:string,body:string})};

export function claudeSettings(env:NodeJS.ProcessEnv=process.env){return {key:env.ANTHROPIC_API_KEY||undefined,model:env.CLAUDE_MODEL||DEFAULT_MODEL};}

/** Only a normally finished response may be used; anything else is reported and retried later. */
export function completedText(message:Anthropic.Message):string{
 if(message.stop_reason==='refusal')throw new Error('Model refused to generate this answer.');
 if(message.stop_reason==='max_tokens')throw new Error('Model output reached the token limit; review CLAUDE_MAX_TOKENS before retrying.');
 if(message.stop_reason!=='end_turn')throw new Error(`Model did not finish normally (${message.stop_reason}); no answer saved.`);
 const text=message.content.flatMap(block=>block.type==='text'?[block.text]:[]).join('');
 if(!text.trim())throw new Error('Model returned no answer text.');
 return text;
}
