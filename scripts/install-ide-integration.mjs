import { parseArgs } from 'node:util';
import { installIdeIntegration } from '../bridge/ide-integration.mjs';

try {
  const {values} = parseArgs({options:{profile:{type:'string'},workspace:{type:'string'},'profiles-dir':{type:'string'},remove:{type:'boolean'}}});
  const {path} = await installIdeIntegration({name:values.profile,workspace:values.workspace,directory:values['profiles-dir'],remove:values.remove});
  console.log(values.remove ? `Removed this reporting integration from ${path}.` :
    `Reporting configured in ${path}. Reload this project's MCP tools, then continue the paired conversation in your IDE.`);
} catch (error) { console.error(error.message); process.exitCode = 1; }
