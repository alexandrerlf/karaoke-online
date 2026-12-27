const ID = /^[\w-]{11}$/;
const HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com']);

export class YoutubeError extends Error {}

export function parseVideoId(text) {
  let url;
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  let id = null;
  if (url.hostname === 'youtu.be') id = url.pathname.split('/')[1];
  else if (HOSTS.has(url.hostname)) {
    const [, kind, value] = url.pathname.split('/');
    id = kind === 'watch' ? url.searchParams.get('v')
      : ['shorts', 'embed', 'live'].includes(kind) ? value : null;
  }
  return id && ID.test(id) ? id : null;
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" };
const decode = (s) => s.replace(/&(amp|lt|gt|quot|#39);/g, (_, e) => ENTITIES[e]);

export async function searchVideos(q, { key, fetch = globalThis.fetch }) {
  if (!key) throw new YoutubeError('A busca não está ligada. Cole o link de um vídeo do YouTube.');
  const params = new URLSearchParams({
    part: 'snippet', type: 'video', videoEmbeddable: 'true', videoSyndicated: 'true',
    maxResults: '12', q: /karaok/i.test(q) ? q : `${q} karaokê`, key,
  });
  let res;
  try {
    res = await fetch(`https://www.googleapis.com/youtube/v3/search?${params}`, {
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw new YoutubeError('O YouTube não respondeu. Tente de novo ou cole o link do vídeo.');
  }
  if (!res.ok) {
    console.error('YouTube search failed', res.status, (await res.text()).slice(0, 500));
    throw new YoutubeError(res.status === 403 || res.status === 429
      ? 'A busca atingiu o limite de hoje. Cole o link de um vídeo do YouTube.'
      : 'A busca falhou. Tente de novo ou cole o link do vídeo.');
  }
  const { items = [] } = await res.json();
  return items.filter((i) => i.id?.videoId).map((i) => ({
    videoId: i.id.videoId,
    title: decode(i.snippet.title),
    channel: decode(i.snippet.channelTitle),
  }));
}

/** Título de um vídeo colado, sem precisar de chave. */
export async function lookupVideo(id, { fetch = globalThis.fetch } = {}) {
  const url = encodeURIComponent(`https://www.youtube.com/watch?v=${id}`);
  let res;
  try {
    res = await fetch(`https://www.youtube.com/oembed?format=json&url=${url}`, {
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    return { videoId: id, title: 'Vídeo do YouTube', channel: '' };
  }
  if ([400, 401, 403, 404].includes(res.status)) {
    throw new YoutubeError('Esse vídeo não existe ou não pode tocar fora do YouTube. Tente outra versão.');
  }
  if (!res.ok) return { videoId: id, title: 'Vídeo do YouTube', channel: '' };
  const data = await res.json();
  return { videoId: id, title: data.title, channel: data.author_name };
}
