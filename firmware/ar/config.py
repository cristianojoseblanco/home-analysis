# Configuração da placa do ar do quarto (CO₂, temperatura e umidade com o SCD41).
# Nada secreto aqui: o Wi-Fi e o token ficam no secrets.py, que só existe na placa.

NOME_FIRMWARE = 'ar-1.0'

# App (Supabase). A chave pública pode aparecer: quem protege os dados é o banco.
URL_SUPABASE = 'https://hymrtwnfdnrbboweyris.supabase.co'
CHAVE_PUBLICA = 'sb_publishable_fvph6bA9aKBs_OcglJ89DQ_BZIyXA8N'

# Pinos (iguais aos da placa das plantas: o SCD41 vai no mesmo I2C)
PINO_SDA = 21
PINO_SCL = 22
PINO_LED = 2

# O SCD41 corrige a medida pela pressão do ar; sem barômetro, usa a altitude.
ALTITUDE_M = 760              # São Bernardo do Campo (no apartamento de São Paulo, ~760 a 800 m)
OFFSET_TEMPERATURA_C = None   # None = padrão de fábrica (4 °C); ajuste comparando com um termômetro

# Ritmo
INTERVALO_PADRAO_S = 300   # vale até o app dizer o intervalo da placa (a placa do ar começa em 5 min)
LOTE = 48                  # leituras por envio quando há fila
MAX_FILA = 2016            # sem internet, guarda até 7 dias de leituras de 5 em 5 minutos

# Manutenção
NTP = 'pool.ntp.org'
WATCHDOG_APOS_MIN = 30     # depois de 30 min ligada, reinicia sozinha se travar (0 = nunca)
REINICIAR_A_CADA_H = 24    # reinício preventivo uma vez por dia (0 = nunca)
