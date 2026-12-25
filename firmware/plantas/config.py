# Configuração da placa das plantas.
# Nada secreto aqui: o Wi-Fi e o token ficam no secrets.py, que só existe na placa.

NOME_FIRMWARE = 'plantas-1.0'

# App (Supabase). A chave pública pode aparecer: quem protege os dados é o banco.
URL_SUPABASE = 'https://hymrtwnfdnrbboweyris.supabase.co'
CHAVE_PUBLICA = 'sb_publishable_fvph6bA9aKBs_OcglJ89DQ_BZIyXA8N'

# Pinos (mapa no guia de montagem)
PINO_SDA = 21
PINO_SCL = 22
PINO_LED = 2

# Em que pino está o sensor de solo de cada vaso.
# A chave é solo_<planta>, igual ao app: solo_cacto, solo_babosa, solo_erva_baleeira.
SOLO = {
    'solo_cacto': 34,
    'solo_babosa': 35,
}
AMOSTRAS_SOLO = 64

# Ritmo
INTERVALO_PADRAO_S = 600   # vale até o app dizer o intervalo da placa
LOTE = 48                  # leituras por envio quando há fila
MAX_FILA = 1008            # sem internet, guarda até 7 dias de leituras

# Manutenção
NTP = 'pool.ntp.org'
WATCHDOG_APOS_MIN = 30     # depois de 30 min ligada, reinicia sozinha se travar (0 = nunca)
REINICIAR_A_CADA_H = 24    # reinício preventivo uma vez por dia (0 = nunca)
