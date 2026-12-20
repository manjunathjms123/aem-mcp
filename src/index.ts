import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { registerTools } from './tools.js';
import { registerDirectoryTools } from './permission-tools.js';
import { registerOsgiTools } from './osgi-tools.js';

const server = new McpServer({
  name: 'aem-mcp',
  version: '1.0.0',
});

registerTools(server);
registerDirectoryTools(server);
registerOsgiTools(server);

const transport = new StdioServerTransport();
await server.connect(transport);
