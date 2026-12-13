# Câmera do portão

## Fase 1 — agora: comprar a câmera certa
A câmera grava sozinha no cartão e é vista pelo app da marca. Ela já é escolhida
para encaixar na fase 2 sem trocar nada.

Checklist de compra:
- [ ] Externa, IP66 ou IP67
- [ ] Visão noturna infravermelha (de preferência com luz colorida ao detectar movimento)
- [ ] Cartão microSD (gravação local, sem pagar nuvem)
- [ ] **RTSP ou ONVIF** — obrigatório para a fase 2
- [ ] **Substream** (segundo vídeo em resolução menor) — usado pela detecção
- [ ] De preferência cabo de rede (PoE); Wi-Fi só se o sinal chegar bem no portão

Na instalação:
- Trocar a senha padrão; não abrir a porta RTSP para a internet no roteador
- Apontar só para o portão e a entrada (sem filmar vizinhos)
- Furar parede/muro e ter tomada perto — combinar antes (exceção à regra "sem obra")

## Fase 2 — com o mini PC (servidor da casa)
```
Câmera (RTSP) ──► Mini PC: Frigate (detecta pessoa, carro, animal; grava trechos)
                     └─► script nosso ──► Supabase (foto pequena + evento) ──► App
```
- Frigate lê o **substream** para detectar e o stream principal para gravar
- A cada evento: foto pequena no Storage privado do Supabase + linha na tabela de eventos
- App: card "Câmera do portão" com eventos e foto em tempo real, filtros (pessoas, noite)
- Ver ao vivo de fora de casa: **Tailscale** (rede privada), sem abrir portas
- Fotos com prazo: apagar automaticamente depois de 30 dias (como a localização do SOS)

## Fase 3 — ESP32 e ciência
- Sensor magnético no portão: "portão aberto às 18:42", que pode pedir uma foto da câmera
- Campainha com foto (ESP32-CAM)
- Pessoas e carros por hora e dia da semana (Poisson), horários fora do padrão (anomalias),
  cruzamento com "Saí / Cheguei em casa" do app
