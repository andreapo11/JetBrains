// Game server. For now it only serves the built pages (`npm run build && npm start`).
// Later stages add real-time game logic here.
import express from 'express';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const PORT = Number(process.env.PORT ?? 3000);
const app = express();
const http = createServer(app);

const dist = fileURLToPath(new URL('../dist', import.meta.url));
if (existsSync(dist)) app.use(express.static(dist));

http.listen(PORT, () => console.log(`Hide & Seek server running on http://localhost:${PORT}`));
