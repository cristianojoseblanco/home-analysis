// Web Push sem biblioteca, só com WebCrypto:
//   • VAPID (RFC 8292): o servidor se identifica para o serviço de push
//     (Apple, Google, Mozilla) com um JWT assinado em ES256;
//   • aes128gcm (RFC 8291 + RFC 8188): o texto do aviso vai cifrado com as
//     chaves do aparelho; o serviço de push não consegue ler.

// Bytes sempre com ArrayBuffer comum (o WebCrypto não aceita SharedArrayBuffer).
export type Bytes = Uint8Array<ArrayBuffer>;
const utf8 = (s: string): Bytes => new Uint8Array(new TextEncoder().encode(s));

export function b64urlEnc(b: Uint8Array): string {
  let s = '';
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function b64urlDec(t: string): Bytes {
  let s = t.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}

function juntar(...partes: Uint8Array[]): Bytes {
  const saida = new Uint8Array(partes.reduce((n, p) => n + p.length, 0));
  let i = 0;
  for (const p of partes) { saida.set(p, i); i += p.length; }
  return saida;
}

export interface ChavesVapid {
  publica: string;            // ponto P-256 sem compressão (65 bytes), em base64url
  privada: JsonWebKey;        // { kty, crv, d, x, y }
}

export async function gerarChavesVapid(): Promise<ChavesVapid> {
  const par = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', par.privateKey);
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', par.publicKey));
  return { publica: b64urlEnc(raw), privada: { kty: 'EC', crv: 'P-256', d: jwk.d, x: jwk.x, y: jwk.y } };
}

// Cabeçalho Authorization para um endereço de push. O JWT vale 12 horas
// (o máximo permitido é 24) e vai para a origem do endereço (aud).
export async function cabecalhoVapid(endpoint: string, chaves: ChavesVapid, contato: string,
  agoraS = Math.floor(Date.now() / 1000)): Promise<string> {
  const aud = new URL(endpoint).origin;
  const cab = b64urlEnc(utf8(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const corpo = b64urlEnc(utf8(JSON.stringify({ aud, exp: agoraS + 12 * 3600, sub: contato })));
  const chave = await crypto.subtle.importKey('jwk', { ...chaves.privada, ext: true },
    { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  // WebCrypto devolve a assinatura como r||s (64 bytes), que é o formato do JWS
  const assinatura = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, chave, utf8(`${cab}.${corpo}`)));
  return `vapid t=${cab}.${corpo}.${b64urlEnc(assinatura)}, k=${chaves.publica}`;
}

async function hkdf(sal: Bytes, ikm: Bytes, info: Bytes, bytes: number): Promise<Bytes> {
  const chave = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: sal, info }, chave, bytes * 8));
}

export const TAMANHO_REGISTRO = 4096;

// Cifra o texto do aviso para um aparelho (p256dh e auth vêm da inscrição
// do navegador). Devolve o corpo do POST: cabeçalho (sal, rs, chave
// pública temporária) + texto cifrado, num registro só.
export async function cifrar(texto: Uint8Array, p256dh: string, auth: string,
  opcoes: { sal?: Bytes; parLocal?: CryptoKeyPair } = {}): Promise<Bytes> {
  const uaPublica = b64urlDec(p256dh);
  const segredoAuth = b64urlDec(auth);
  if (uaPublica.length !== 65 || uaPublica[0] !== 4) throw new Error('chave p256dh do aparelho inválida');
  if (segredoAuth.length !== 16) throw new Error('segredo auth do aparelho inválido');
  if (texto.length + 1 + 16 > TAMANHO_REGISTRO) throw new Error('aviso grande demais');

  const parLocal = opcoes.parLocal ?? await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublica = new Uint8Array(await crypto.subtle.exportKey('raw', parLocal.publicKey));
  const chaveUa = await crypto.subtle.importKey('raw', uaPublica, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: chaveUa }, parLocal.privateKey, 256));

  // RFC 8291 §3.4: IKM a partir do segredo ECDH e do auth do aparelho
  const ikm = await hkdf(segredoAuth, ecdh, juntar(utf8('WebPush: info\0'), uaPublica, asPublica), 32);
  const sal: Bytes = opcoes.sal ?? crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(sal, ikm, utf8('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(sal, ikm, utf8('Content-Encoding: nonce\0'), 12);

  // registro único: texto + delimitador 0x02 (último registro)
  const chaveAes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const cifrado = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, chaveAes, juntar(texto, new Uint8Array([2]))));

  const cabecalho = new Uint8Array(16 + 4 + 1 + 65);
  cabecalho.set(sal, 0);
  new DataView(cabecalho.buffer).setUint32(16, TAMANHO_REGISTRO);
  cabecalho[20] = 65;
  cabecalho.set(asPublica, 21);
  return juntar(cabecalho, cifrado);
}
