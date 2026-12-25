/** Writes docs/openapi.json; Postman and Insomnia import it as a ready collection. Needs a running server with SWAGGER_ENABLED=true. */
import { writeFile } from 'node:fs/promises';
const { PORT, SWAGGER_PATH, SWAGGER_USER, SWAGGER_PASSWORD } = process.env;
const res = await fetch(`http://localhost:${PORT || 3000}/${(SWAGGER_PATH || 'docs').replace(/^\/+|\/+$/g, '')}/openapi.json`, {
  headers: SWAGGER_USER ? { authorization: `Basic ${Buffer.from(`${SWAGGER_USER}:${SWAGGER_PASSWORD}`).toString('base64')}` } : {},
});
if (!res.ok) throw new Error(`The server answered ${res.status}. Is SWAGGER_ENABLED=true?`);
await writeFile('../docs/openapi.json', JSON.stringify(await res.json(), null, 1));
