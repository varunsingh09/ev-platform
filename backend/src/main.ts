import { createApp } from './app.js';
import { config } from './common/config.js';

const app = await createApp();
await app.listen(config.port);
