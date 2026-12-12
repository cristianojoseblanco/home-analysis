// Configuração pública do Supabase.
// A chave aqui é a PÚBLICA (publishable/anon): pode ficar no GitHub,
// porque quem protege os dados são as regras de acesso (RLS).
// NUNCA coloque a chave secreta (secret/service_role) neste arquivo.

export const SUPABASE_URL = 'COLE_AQUI_A_PROJECT_URL';
export const SUPABASE_KEY = 'COLE_AQUI_A_CHAVE_PUBLICA';

// Prazo (dias) que o app mostra para a limpeza da localização do SOS.
export const DIAS_LIMPEZA_SOS = 30;
