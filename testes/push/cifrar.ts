// Usado por teste_cifra.py: lê {endpoint, p256dh, auth, texto} na entrada e
// devolve o corpo cifrado e o cabeçalho VAPID, como a função faria.
import { cabecalhoVapid, cifrar, gerarChavesVapid, b64urlEnc } from '../../supabase/functions/notificar/webpush.ts';

const pedido = JSON.parse(new TextDecoder().decode(await new Response(Deno.stdin.readable).arrayBuffer()));
const chaves = await gerarChavesVapid();
const saida = [];
for (const t of pedido.textos) {
  const corpo = await cifrar(new TextEncoder().encode(t), pedido.p256dh, pedido.auth);
  saida.push({ corpo: b64urlEnc(corpo), vapid: await cabecalhoVapid(pedido.endpoint, chaves, 'https://exemplo.com/') });
}
console.log(JSON.stringify(saida));
