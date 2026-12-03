import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { saveProfile } from '../bridge/reporter-profile.mjs';
import { readToken } from '../examples/connector-client.mjs';

const {values} = parseArgs({options:{profile:{type:'string'},workspace:{type:'string'},origin:{type:'string',default:'http://127.0.0.1:4738'}}});
try {
  const token = await readToken('Paste the local reporting key and press Enter: ');
  const saved = await saveProfile(values.profile, values.origin, token);
  const path = script => fileURLToPath(new URL(script, import.meta.url));
  const quote = value => "'" + value.replaceAll("'", process.platform === 'win32' ? "''" : "'\\''") + "'";
  console.log(`Connected ${saved.provider} to ${saved.project}.`);
  if (values.workspace) {
    const {installIdeIntegration} = await import('../bridge/ide-integration.mjs');
    await installIdeIntegration({name:values.profile,workspace:values.workspace});
    console.log('Reload the project MCP configuration in your IDE and continue the original chat.');
  } else {
    console.log(`To enable reporting in the original IDE chat, run this from its project root, then reload the project MCP configuration:\nnode ${quote(path('./install-ide-integration.mjs'))} --profile ${values.profile} --workspace .`);
  }
  console.log(`Alternatively, continue this same chat in its IDE terminal:\nnode ${quote(path('./work-session.mjs'))} --profile ${values.profile}`);
} catch (error) { console.error(error.message); process.exitCode = 1; }
