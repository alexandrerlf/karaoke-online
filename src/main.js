import { createApp } from './server.js';

const port = Number(process.env.PORT) || 3000;
const app = createApp({
  youtubeKey: process.env.YOUTUBE_API_KEY,
  publicUrl: process.env.PUBLIC_URL?.replace(/\/+$/, ''),
});
app.listen(port, () => console.log(`Karaokê em http://localhost:${port}`));
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => app.closeAll().then(() => process.exit(0)));
}
