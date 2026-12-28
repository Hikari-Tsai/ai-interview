import {writeFileSync} from 'node:fs';
import {collectChanges,commitMessage} from './lib/commit-summary';
import {claudeSettings} from './lib/claude';
const destination=process.argv[2];
if(!destination)throw new Error('Provide the commit message output path.');
const message=await commitMessage(collectChanges(),claudeSettings());
writeFileSync(destination,message,{mode:0o600});
