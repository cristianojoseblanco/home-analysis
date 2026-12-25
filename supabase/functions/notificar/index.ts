// Função "notificar" do Home Analysis (Supabase Edge Function).
//
// O banco chama esta função (pelo pg_net) quando entra um aviso na caixa
// de saída, e a cada minuto se algo ficou pendente. Ela:
//   1. cria as chaves do servidor de avisos (VAPID) na primeira vez;
//   2. a cada 15 min (motivo "chuva"): olha se vai chover na próxima hora
//      nas casas onde alguém quer o aviso de chuva chegando;
//   3. a cada hora (motivo "hora"), com o token do INMET: busca as leituras
//      da estação oficial escolhida;
//   4. faz o lembrete de guarda-chuva de quem está no horário;
//   5. entrega os avisos pendentes em cada aparelho (Web Push).
//
// Segurança:
//   • só atende quem manda o segredo certo no cabeçalho x-segredo (o banco
//     gera e guarda em privado.config; ninguém digita);
//   • entra no banco pelo endereço que o próprio Supabase dá às funções
//     (SUPABASE_DB_URL); nenhuma chave fica no código ou no repositório;
//   • o texto do aviso vai cifrado para cada aparelho.
//
// Publicação: .github/workflows/funcoes.yml (ou pelo painel, ver
// supabase/README.md), com a verificação de JWT desligada: quem chama é o
// banco, com o segredo próprio.

import postgres from 'npm:postgres@3.4.5';
import { cabecalhoVapid, cifrar, gerarChavesVapid, type ChavesVapid } from './webpush.ts';
import { chuvaDoOpenMeteo, decidirChuvaChegando, decidirGuardaChuva, urlChuva } from './guarda_chuva.js';
import { linhasInmet, URL_INMET, urlInmet } from './inmet.js';

// Por quanto tempo o serviço de push guarda o aviso se o celular estiver
// desligado. Passou disso, o aviso perde o sentido.
const VALIDADE_S: Record<string, number> = {
  sos: 6 * 3600, rega: 12 * 3600, placa: 6 * 3600, internet: 6 * 3600,
  banho: 15 * 60, guarda_chuva: 3 * 3600, teste: 10 * 60,
  quarto: 2 * 3600, encomenda: 12 * 3600, chegada: 6 * 3600, chuva: 3600,
  relatorio: 3 * 86400, ar: 2 * 3600,
};
const LOTE = 50;
const ORCAMENTO_MS = 25_000;   // depois disso não pega lote novo (a função tem limite de tempo)
const ESPERA_PUSH_MS = 10_000;

const urlBanco = Deno.env.get('SUPABASE_DB_URL');
const sql = urlBanco ? postgres(urlBanco, { prepare: false, max: 3, idle_timeout: 20, connect_timeout: 10, ssl: 'prefer' }) : null;

let segredoGuardado: string | null = null;

async function config(chave: string): Promise<string | null> {
  const [linha] = await sql!`select privado.config_texto(${chave}) as valor`;
  return linha?.valor ?? null;
}

function mesmoTexto(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  let dif = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) dif |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return dif === 0;
}

async function autorizado(req: Request): Promise<boolean> {
  const recebido = req.headers.get('x-segredo') ?? '';
  if (!recebido) return false;
  if (segredoGuardado && mesmoTexto(recebido, segredoGuardado)) return true;
  segredoGuardado = await config('segredo_notificador');   // pode ter mudado no banco
  return Boolean(segredoGuardado) && mesmoTexto(recebido, segredoGuardado!);
}

// As duas chaves ficam juntas numa linha só: duas chamadas ao mesmo tempo
// não conseguem misturar a pública de uma com a privada da outra.
async function garantirVapid(): Promise<ChavesVapid> {
  const [linha] = await sql!`select valor from privado.config where chave = 'vapid'`;
  if (linha) return JSON.parse(linha.valor);
  const novas = await gerarChavesVapid();
  await sql!`insert into privado.config (chave, valor) values ('vapid', ${JSON.stringify(novas)}) on conflict (chave) do nothing`;
  const [gravada] = await sql!`select valor from privado.config where chave = 'vapid'`;
  console.log('Chaves do servidor de avisos (VAPID) criadas.');
  return JSON.parse(gravada.valor);
}

// ---------------------------------------------------------------------------
// Lembrete de guarda-chuva
// ---------------------------------------------------------------------------
async function guardaChuva() {
  const pendentes = await sql!`
    select user_id, casa_id, latitude::float8 as latitude, longitude::float8 as longitude, dia::text as dia
    from privado.guarda_chuva_pendentes()`;
  if (!pendentes.length) return { pendentes: 0, avisados: 0, falhas: 0 };
  const base = (await config('url_open_meteo')) || 'https://api.open-meteo.com/v1/forecast';
  const previsoes = new Map<string, ReturnType<typeof chuvaDoOpenMeteo>>();
  let avisados = 0, falhas = 0;
  for (const p of pendentes) {
    const lugar = `${p.latitude.toFixed(2)},${p.longitude.toFixed(2)}`;
    try {
      if (!previsoes.has(lugar)) {
        const r = await fetch(urlChuva(p.latitude, p.longitude, base), { signal: AbortSignal.timeout(ESPERA_PUSH_MS) });
        if (!r.ok) throw new Error(`o Open-Meteo respondeu ${r.status}`);
        previsoes.set(lugar, chuvaDoOpenMeteo(await r.json()));
      }
      const d = decidirGuardaChuva(previsoes.get(lugar)!, { dia: p.dia });
      if (d.nivel === 'sem_previsao') throw new Error('previsão sem as horas de hoje');
      const [res] = await sql!`
        select privado.concluir_guarda_chuva(${p.user_id}, ${p.casa_id}, ${p.dia}::date, ${d.nivel}, ${d.titulo}, ${d.corpo}) as avisou`;
      if (res.avisou) avisados++;
    } catch (e) {
      falhas++;   // tenta de novo no próximo minuto (até 3 h depois do horário)
      console.error(`Guarda-chuva: ${(e as Error).message}`);
    }
  }
  return { pendentes: pendentes.length, avisados, falhas };
}

// ---------------------------------------------------------------------------
// Chuva chegando (a cada 15 minutos)
// ---------------------------------------------------------------------------
async function chuvaChegando() {
  const casas = await sql!`
    select casa_id, latitude::float8 as latitude, longitude::float8 as longitude from privado.chuva_casas()`;
  if (!casas.length) return { casas: 0, avisados: 0, falhas: 0 };
  const base = (await config('url_open_meteo')) || 'https://api.open-meteo.com/v1/forecast';
  let avisados = 0, falhas = 0;
  for (const c of casas) {
    try {
      const r = await fetch(urlChuva(c.latitude, c.longitude, base), { signal: AbortSignal.timeout(ESPERA_PUSH_MS) });
      if (!r.ok) throw new Error(`o Open-Meteo respondeu ${r.status}`);
      const d = decidirChuvaChegando(chuvaDoOpenMeteo(await r.json()));
      if (!d.vai) continue;
      const [res] = await sql!`
        select privado.concluir_chuva(${c.casa_id}, ${new Date(d.inicio!)}, ${new Date(d.fim!)}, ${d.titulo!}, ${d.corpo!}) as n`;
      avisados += Number(res.n) || 0;
    } catch (e) {
      falhas++;   // tenta de novo em 15 minutos
      console.error(`Chuva chegando: ${(e as Error).message}`);
    }
  }
  return { casas: casas.length, avisados, falhas };
}

// ---------------------------------------------------------------------------
// Estação oficial do INMET (a cada hora, só com o token configurado)
// ---------------------------------------------------------------------------
async function oficiais() {
  const token = await config('inmet_token');
  if (!token) return { estacoes: 0 };
  const base = (await config('url_inmet')) || URL_INMET;
  const pendentes = await sql!`select estacao, desde from privado.inmet_pendentes()`;
  let gravadas = 0;
  for (const p of pendentes) {
    try {
      const r = await fetch(urlInmet(p.estacao, new Date(p.desde).getTime(), Date.now(), token, base),
                            { signal: AbortSignal.timeout(20_000) });
      if (r.status === 204) continue;                  // nada novo
      if (!r.ok) throw new Error(r.status === 401 || r.status === 403
        ? `o INMET recusou o token (HTTP ${r.status})` : `o INMET respondeu HTTP ${r.status}`);
      const linhas = linhasInmet(await r.json());
      const [res] = await sql!`select privado.gravar_oficiais(${p.estacao}, ${sql!.json(linhas)}) as n`;
      gravadas += Number(res.n) || 0;
    } catch (e) {
      // a mensagem nunca leva o endereço (que tem o token)
      const msg = (e as Error).name === 'TimeoutError' ? 'o INMET não respondeu em 20 s' : (e as Error).message;
      await sql!`select privado.marcar_erro_inmet(${`${p.estacao}: ${msg}`})`;
      console.error(`INMET ${p.estacao}: ${msg}`);
    }
  }
  return { estacoes: pendentes.length, gravadas };
}

// ---------------------------------------------------------------------------
// Entrega dos avisos
// ---------------------------------------------------------------------------
interface Aparelho { endpoint: string; p256dh: string; auth: string }
interface Aviso {
  id: number; user_id: string; tipo: string; titulo: string; corpo: string; url: string | null;
  tag: string | null; ficticio: boolean; urgente: boolean; criada_em: string; aparelhos: Aparelho[];
}
interface Resultado { endpoint: string; ok: boolean; sumiu: boolean; passageiro: boolean; erro: string | null }

async function enviarPara(a: Aparelho, texto: Uint8Array, aviso: Aviso, vapid: (endpoint: string) => Promise<string>): Promise<Resultado> {
  try {
    const corpo = await cifrar(texto, a.p256dh, a.auth);
    const r = await fetch(a.endpoint, {
      method: 'POST',
      headers: {
        Authorization: await vapid(a.endpoint),
        TTL: String(VALIDADE_S[aviso.tipo] ?? 3600),
        Urgency: aviso.urgente ? 'high' : 'normal',
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
      },
      body: corpo,
      signal: AbortSignal.timeout(ESPERA_PUSH_MS),
    });
    const ok = r.status >= 200 && r.status < 300;
    const resposta = ok ? '' : (await r.text()).slice(0, 160);
    if (ok) await r.body?.cancel().catch(() => {});
    return {
      endpoint: a.endpoint, ok,
      sumiu: r.status === 404 || r.status === 410,          // aparelho desinscrito ou app apagado
      passageiro: r.status === 429 || r.status >= 500,       // tenta de novo depois
      erro: ok ? null : `HTTP ${r.status}${resposta ? `: ${resposta}` : ''}`,
    };
  } catch (e) {
    return { endpoint: a.endpoint, ok: false, sumiu: false, passageiro: true, erro: `sem conexão: ${(e as Error).message}` };
  }
}

async function entregarUm(aviso: Aviso, vapid: (endpoint: string) => Promise<string>) {
  if (!aviso.aparelhos.length) {
    await sql!`select privado.registrar_entrega(${aviso.id}, 0, ${'nenhum aparelho com avisos ligados'}, false)`;
    return { entregues: 0, semAparelho: true };
  }
  const texto = new TextEncoder().encode(JSON.stringify({
    id: aviso.id, titulo: aviso.titulo, corpo: aviso.corpo, url: aviso.url, tag: aviso.tag,
    tipo: aviso.tipo, ficticio: aviso.ficticio, urgente: aviso.urgente, criada_em: aviso.criada_em,
  }));
  const resultados = await Promise.all(aviso.aparelhos.map((a) => enviarPara(a, texto, aviso, vapid)));
  for (const r of resultados) {
    if (r.sumiu) await sql!`select privado.remover_inscricao(${r.endpoint})`;
    else await sql!`select privado.marcar_inscricao(${r.endpoint}, ${r.ok})`;
  }
  const entregues = resultados.filter((r) => r.ok).length;
  const erros = [...new Set(resultados.filter((r) => r.erro).map((r) => r.erro))].join('; ') || null;
  const tentarDeNovo = entregues === 0 && resultados.some((r) => r.passageiro);
  await sql!`select privado.registrar_entrega(${aviso.id}, ${entregues}, ${erros}, ${tentarDeNovo})`;
  return { entregues, semAparelho: false };
}

async function entregar(chaves: ChavesVapid, contato: string) {
  const inicio = Date.now();
  const jwts = new Map<string, Promise<string>>();    // um JWT por serviço de push nesta chamada
  const vapid = (endpoint: string) => {
    const aud = new URL(endpoint).origin;
    if (!jwts.has(aud)) jwts.set(aud, cabecalhoVapid(endpoint, chaves, contato));
    return jwts.get(aud)!;
  };
  let avisos = 0, aparelhos = 0, semAparelho = 0;
  while (Date.now() - inicio < ORCAMENTO_MS) {
    const lote = await sql!`select privado.pegar_notificacoes(${LOTE}) as aviso`;
    if (!lote.length) break;
    const res = await Promise.all(lote.map(({ aviso }) => entregarUm(aviso as Aviso, vapid)));
    avisos += lote.length;
    aparelhos += res.reduce((s, r) => s + r.entregues, 0);
    semAparelho += res.filter((r) => r.semAparelho).length;
    if (lote.length < LOTE) break;
  }
  return { avisos, aparelhos, semAparelho };
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('Use POST.', { status: 405 });
  if (!sql) return Response.json({ ok: false, erro: 'SUPABASE_DB_URL ausente' }, { status: 500 });
  try {
    if (!(await autorizado(req))) return new Response('Proibido.', { status: 403 });
    const motivo = String((await req.json().catch(() => ({})))?.motivo ?? '');
    const chaves = await garantirVapid();
    const contato = (await config('contato_vapid')) || 'https://cristianojoseblanco.github.io/home-analysis/';
    const chuva = motivo === 'chuva' ? await chuvaChegando() : undefined;
    const inmet = motivo === 'hora' ? await oficiais() : undefined;
    const guarda = await guardaChuva();
    const entrega = await entregar(chaves, contato);
    return Response.json({ ok: true, motivo, chuva, inmet, guarda_chuva: guarda, entrega });
  } catch (e) {
    console.error(e);
    return Response.json({ ok: false, erro: String((e as Error)?.message ?? e) }, { status: 500 });
  }
});
