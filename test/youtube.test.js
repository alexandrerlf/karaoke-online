import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lookupVideo, parseVideoId, searchVideos } from '../src/youtube.js';

test('reconhece os formatos de link', () => {
  const id = 'dQw4w9WgXcQ';
  for (const link of [`https://www.youtube.com/watch?v=${id}&t=3`, `https://youtu.be/${id}?si=x`,
    `youtube.com/shorts/${id}`, `https://m.youtube.com/watch?list=a&v=${id}`]) {
    assert.equal(parseVideoId(link), id, link);
  }
  for (const no of ['evidências', 'https://evil.com/watch?v=' + id, 'https://youtu.be/curto', '', 'a b']) {
    assert.equal(parseVideoId(no), null, no);
  }
});

test('busca pede karaokê, só vídeos incorporáveis, e decodifica títulos', async () => {
  let asked;
  const fetch = async (url) => {
    asked = new URL(url).searchParams;
    return Response.json({ items: [{ id: { videoId: 'x' }, snippet: { title: 'A &amp; B&#39;s', channelTitle: 'C' } }] });
  };
  const [r] = await searchVideos('garçom', { key: 'k', fetch });
  assert.equal(asked.get('q'), 'garçom karaokê');
  assert.equal(asked.get('videoEmbeddable'), 'true');
  assert.equal(r.title, "A & B's");
});

test('sem chave ou sem cota orienta a colar o link', async () => {
  await assert.rejects(searchVideos('x', {}), /Cole o link/);
  const fetch = async () => new Response('quota', { status: 403 });
  await assert.rejects(searchVideos('x', { key: 'k', fetch }), /limite de hoje/);
});

test('vídeo que não pode ser incorporado é recusado; queda de rede não impede', async () => {
  await assert.rejects(lookupVideo('x', { fetch: async () => new Response('', { status: 401 }) }), /não pode tocar/);
  const v = await lookupVideo('x', { fetch: async () => { throw new Error('rede'); } });
  assert.equal(v.title, 'Vídeo do YouTube');
});
